"""The representation tracker Google Sheet, read as CSV.

The sheet is shared as "Anyone with the link - Viewer", so it is read
without a key. Its "Bid No" and "Representation status" columns tell
whether a representation was filed for a bid. Rows are kept for a few
minutes so a page load does not wait on Google every time; if Google
cannot be reached the last rows read are used.
"""
import csv
import http.client
import io
import logging
import os
import socket
import threading
import time
from urllib.parse import urljoin, urlsplit

logger = logging.getLogger(__name__)

SHEET_CSV_URL = os.environ.get(
    "REPRESENTATION_SHEET_CSV_URL",
    "https://docs.google.com/spreadsheets/d/1v9wrKqi38oG3SpmiVULHWISq6VQT0uoTEBHcfdO1Vk8/export?format=csv&gid=0",
)
CACHE_SECONDS = 300
TIMEOUT_SECONDS = 10

_lock = threading.Lock()
_cache = {"rows": {}, "read_at": 0.0, "ok": False}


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
    """GETs url (following Google's redirect to the CSV) and returns the text."""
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
            return response.read().decode("utf-8-sig")
        finally:
            connection.close()
    raise ValueError("too many redirects")


def _bid_key(value):
    return str(value or "").strip().upper()


def parse_sheet(text):
    """{BID NO: {"status", "issues", "filed"}} from the sheet's CSV text."""
    rows = {}
    for row in csv.DictReader(io.StringIO(text)):
        bid_no = _bid_key(row.get("Bid No"))
        if not bid_no.startswith("GEM/"):
            continue
        status = str(row.get("Representation status") or "").strip()
        rows[bid_no] = {
            "status": status,
            "issues": str(row.get("Restrictive issues found") or "").strip(),
            # "Open - FILED on GeM ..." is filed; "Open - not drafted" is not.
            "filed": "filed" in status.lower() and "not filed" not in status.lower(),
        }
    return rows


def sheet_rows():
    """The sheet's rows by bid number, and whether the latest read worked."""
    with _lock:
        if time.time() - _cache["read_at"] < CACHE_SECONDS:
            return _cache["rows"], _cache["ok"]
        try:
            text = _fetch(SHEET_CSV_URL)
            if "Bid No" not in text.splitlines()[0]:
                raise ValueError("the sheet is not shared or its header changed")
            _cache.update(rows=parse_sheet(text), ok=True)
        except Exception as error:  # keep the last rows read
            logger.warning("Representation sheet could not be read: %s", error)
            _cache["ok"] = False
        _cache["read_at"] = time.time()
        return _cache["rows"], _cache["ok"]


def sheet_row(bid_no):
    return sheet_rows()[0].get(_bid_key(bid_no))
