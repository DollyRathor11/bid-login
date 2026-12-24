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


BID_NO_PATTERN = re.compile(r"GEM/\d{4}/[A-Z]/\d+")


def _bid_key(value):
    """GEM/2026/B/123 from a cell, also when it has spaces inside or text
    around it ("GEM/2026/B/ 123", "GEM/2026/B/123 (bunch)")."""
    text = str(value or "").strip().upper()
    match = BID_NO_PATTERN.match(re.sub(r"\s+", "", text))
    return match.group(0) if match else text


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


def _is_bid(value):
    return _bid_key(value).startswith("GEM/")


def parse_tabs(tabs, problems=None):
    """{BID NO: {"status", "issues", "filed", "tab"}} from (tab title, rows)
    pairs, rows as lists of cell values with the header row first.

    No bid row is skipped for how the tab is laid out: the header is the
    first row naming "Bid No" or a status column (a tab once had 842 typed
    over "Bid No" and none of its 173 bids were read); the bid numbers are
    read from the column holding most GEM/ numbers, whatever its heading;
    a row whose bid number moved to another column is read from there. A tab
    read without its status column, or without a header at all, is added to
    problems (a list) so it can be fixed in the sheet."""
    found = {}
    problems = [] if problems is None else problems
    for title, rows in tabs:
        rows = [list(row) for row in rows]
        header, start = [], 0
        for index, row in enumerate(rows[:20]):
            cells = [str(cell or "").strip().lower() for cell in row]
            if any(cell.startswith("bid no") or "status" in cell for cell in cells):
                header, start = cells, index + 1
                break
        rows = rows[start:]
        counts = {}
        for row in rows:
            for index, value in enumerate(row):
                if _is_bid(value):
                    counts[index] = counts.get(index, 0) + 1
        if not counts:
            continue
        bid_col = _column(header, "bid no")
        if counts.get(bid_col, 0) < max(counts.values()):
            bid_col = max(counts, key=counts.get)
        status_col = _column(header, "representation status")
        if status_col is None:
            status_col = _column(header, "status")
        issues_col = _column(header, "restrictive issues")
        if not header:
            problems.append(f"{title}: no header row; bids read without a status")
        elif status_col is None:
            problems.append(f"{title}: no Representation status column")
        for row in rows:
            value = row[bid_col] if bid_col < len(row) else ""
            if not _is_bid(value):
                value = next((cell for cell in row if _is_bid(cell)), "")
            bid_no = _bid_key(value)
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


def parse_workbook(data, problems=None):
    """The sheet's rows by bid number from the downloaded .xlsx bytes: every
    tab in the file, whatever it is named, new tabs included."""
    from openpyxl import load_workbook

    workbook = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        return parse_tabs(((sheet.title, sheet.iter_rows(values_only=True)) for sheet in workbook.worksheets),
                          problems)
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
        problems = []
        rows = parse_workbook(_fetch(SHEET_XLSX_URL), problems)
        for problem in problems:
            logger.warning("Representation sheet tab read without a status: %s", problem)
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
