"""The representation tracker Google Sheet, read with every tab.

The sheet is shared as "Anyone with the link - Viewer", so it is
downloaded as one .xlsx without a key; every tab in it is read. A tab's
"Bid No" and "Representation status" columns tell whether a
representation was filed for a bid. A bid can be on several tabs (a
later run lists it again): a tab that says it was filed wins, otherwise
the first tab (the newest, leftmost) with a status.

The sheet is read once an hour. The rows are kept in a file shared by
every server worker, so all pages show the same status. When they are an
hour old the next page load still answers with them and a new read runs
in the background; only the very first read is waited for. If Google
cannot be reached the last rows read are kept and it is tried again
after a few minutes.
"""
import http.client
import io
import json
import logging
import os
import re
import socket
import tempfile
import threading
import time
from urllib.parse import urljoin, urlsplit

logger = logging.getLogger(__name__)

SHEET_ID = os.environ.get("REPRESENTATION_SHEET_ID", "1v9wrKqi38oG3SpmiVULHWISq6VQT0uoTEBHcfdO1Vk8")
SHEET_XLSX_URL = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=xlsx"
CACHE_SECONDS = 60 * 60       # read the sheet once an hour
RETRY_SECONDS = 5 * 60        # after a failed read
TIMEOUT_SECONDS = 30
CACHE_FILE = os.path.join(tempfile.gettempdir(), f"representation_sheet_{SHEET_ID}.json")

_lock = threading.Lock()
_cache = {"rows": {}, "read_at": 0.0, "ok": False, "next_read_at": 0.0}
_refreshing = threading.Event()


class _IPv4FirstHTTPSConnection(http.client.HTTPSConnection):
    """Connects over IPv4 first: where IPv6 is broken, the default connect
    waits on it until the timeout."""

    def connect(self):
        try:
            address = socket.getaddrinfo(self.host, self.port, socket.AF_INET, socket.SOCK_STREAM)[0][4]
            sock = socket.create_connection(address, self.timeout)
        except OSError:
            return super().connect()
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def _fetch(url, timeout=TIMEOUT_SECONDS):
    """GETs url (following Google's redirect to the file) and returns the bytes."""
    for _ in range(5):
        parts = urlsplit(url)
        connection = _IPv4FirstHTTPSConnection(parts.hostname, parts.port or 443, timeout=timeout)
        try:
            connection.request("GET", parts.path + ("?" + parts.query if parts.query else ""),
                               headers={"User-Agent": "Mozilla/5.0 (bid-project)"})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308):
                url = urljoin(url, response.getheader("Location"))
                continue
            if response.status != 200:
                raise ValueError(f"HTTP {response.status}")
            return response.read()
        finally:
            connection.close()
    raise ValueError("too many redirects")


def _bid_key(value):
    return str(value or "").strip().upper()


def is_filed(status):
    """Whether a "Representation status" says a representation was filed.

    "Filed 19-12-2026", "Open - FILED on GeM" and "Already filed (earlier
    run)" are filed, and so is "Not filed - already filed earlier" (not
    filed again in that run). "Not filed - no restrictive ATC" and
    "Drafted - awaiting approval (not yet filed)" are not.
    """
    text = re.sub(r"\s+", " ", str(status or "").lower())
    if "already filed" in text:
        return True
    if re.search(r"\bnot (?:yet )?filed\b", text):
        return False
    return bool(re.search(r"\bfiled\b", text))


def _column(header, *names):
    for index, cell in enumerate(header):
        if any(name in cell for name in names):
            return index
    return None


def parse_tabs(tabs):
    """{BID NO: {"status", "issues", "filed", "tab"}} from (tab title, rows)
    pairs, rows as lists of cell values with the header row first."""
    found = {}
    for title, rows in tabs:
        rows = iter(rows)
        header = None
        for row in rows:  # the header is the first row naming "Bid No"
            cells = [str(cell or "").strip().lower() for cell in row]
            if any(cell == "bid no" or cell.startswith("bid no") for cell in cells):
                header = cells
                break
        if header is None:
            continue
        bid_col = _column(header, "bid no")
        status_col = _column(header, "representation status")
        issues_col = _column(header, "restrictive issues")
        for row in rows:
            row = list(row)
            bid_no = _bid_key(row[bid_col] if bid_col < len(row) else "")
            if not bid_no.startswith("GEM/"):
                continue
            cell = lambda col: str(row[col] or "").strip() if col is not None and col < len(row) else ""
            status = cell(status_col)
            entry = {"status": status, "issues": cell(issues_col), "filed": is_filed(status), "tab": str(title)}
            current = found.get(bid_no)
            # Filed beats not filed; a status beats none; else the first tab.
            if current is None or (entry["filed"], bool(status)) > (current["filed"], bool(current["status"])):
                found[bid_no] = entry
    return found


def parse_workbook(data):
    """The sheet's rows by bid number from the downloaded .xlsx bytes."""
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        return parse_tabs((sheet.title, sheet.iter_rows(values_only=True)) for sheet in workbook.worksheets)
    finally:
        workbook.close()


def _read_file():
    try:
        with open(CACHE_FILE, encoding="utf-8") as handle:
            data = json.load(handle)
        return {"rows": data["rows"], "read_at": float(data["read_at"]), "ok": bool(data["ok"]),
                "next_read_at": float(data["next_read_at"])}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def _write_file(state):
    try:
        handle, path = tempfile.mkstemp(dir=os.path.dirname(CACHE_FILE), suffix=".tmp")
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            json.dump(state, out)
        os.replace(path, CACHE_FILE)
    except OSError as error:
        logger.warning("Representation sheet cache could not be saved: %s", error)


def refresh():
    """Reads the whole sheet now and saves the rows; keeps the last rows
    read if it fails. Returns whether the read worked."""
    now = time.time()
    try:
        rows = parse_workbook(_fetch(SHEET_XLSX_URL))
        if not rows:
            raise ValueError("no bids found: the sheet is not shared or its headers changed")
        state = {"rows": rows, "read_at": now, "ok": True, "next_read_at": now + CACHE_SECONDS}
    except Exception as error:  # keep the last rows read
        logger.warning("Representation sheet could not be read: %s", error)
        with _lock:
            state = {**_cache, "ok": False, "next_read_at": now + RETRY_SECONDS}
    with _lock:
        _cache.update(state)
    _write_file(state)
    return state["ok"]


def _refresh_in_background():
    if _refreshing.is_set():
        return
    _refreshing.set()

    def run():
        try:
            refresh()
        finally:
            _refreshing.clear()

    threading.Thread(target=run, name="representation-sheet", daemon=True).start()


def sheet_rows():
    """The sheet's rows by bid number, and whether the latest read worked."""
    with _lock:
        now = time.time()
        if now >= _cache["next_read_at"]:
            saved = _read_file()  # another worker may have read it already
            if saved and saved["read_at"] >= _cache["read_at"]:
                _cache.update(saved)
        due = now >= _cache["next_read_at"]
        first = not _cache["read_at"]
    if due and first:
        refresh()  # nothing to show yet: wait for the first read
    elif due:
        _refresh_in_background()
    with _lock:
        return _cache["rows"], _cache["ok"]


def sheet_row(bid_no):
    return sheet_rows()[0].get(_bid_key(bid_no))
