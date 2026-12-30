"""The bid details Google Sheet that fills Step 1 when a user clicks
"Participate" on Bid To Be Participated.

The sheet ("Desktop Bid - Step 1 & Step 2 Headings") is shared as "Anyone
with the link - Viewer", so it is downloaded as one .xlsx without a key, the
same way as the representation sheet. Every tab is read: a tab's header row
is the first row with a "Bid Number" cell, and every row under it with a GeM
bid number is a bid. A bid can have several rows (one per item); all of them
are returned, the first one fills Step 1.

The sheet is read again when the last read is two minutes old, so a row
added just now shows up on the next click.
"""
import io
import logging
import os
import threading
import time

from .representation_sheet import _bid_key, _fetch, _is_bid

logger = logging.getLogger(__name__)

SHEET_ID = os.environ.get("BID_DETAILS_SHEET_ID", "1pkSB6BNUI01rD0ORwz7-GEBirQGbM_hU_LCyz-nadxY")
SHEET_XLSX_URL = f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=xlsx"
CACHE_SECONDS = 2 * 60
RETRY_SECONDS = 60

# Step 1 field -> sheet heading (matched without case and spaces).
STEP1_COLUMNS = {
    "bid_no": "bid number",
    "dept_name": "department name",
    "organization": "organization name",
    "address": "address",
    "qty": "quantity",
    "pincode": "buyer pincode",
    "atc": "atc details",
}

_lock = threading.Lock()
_cache = {"bids": {}, "read_at": 0.0, "retry_at": 0.0, "ok": False}


def _norm(value):
    return " ".join(str(value or "").split()).lower()


def _text(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def parse_tabs(tabs):
    """{BID NO: [{heading: value}, ...]} from (tab title, rows) pairs."""
    bids = {}
    for title, rows in tabs:
        header = None
        for row in rows:
            cells = [_text(cell) for cell in row]
            if header is None:
                if any(_norm(cell) == "bid number" for cell in cells):
                    header = cells
                continue
            bid_index = next(i for i, cell in enumerate(header) if _norm(cell) == "bid number")
            if bid_index >= len(cells) or not _is_bid(cells[bid_index]):
                continue
            record = {heading: (cells[i] if i < len(cells) else "")
                      for i, heading in enumerate(header) if heading}
            record["_tab"] = title
            bids.setdefault(_bid_key(cells[bid_index]), []).append(record)
    return bids


def _read_sheet():
    import openpyxl
    book = openpyxl.load_workbook(io.BytesIO(_fetch(SHEET_XLSX_URL)), read_only=True, data_only=True)
    try:
        return parse_tabs((sheet.title, list(sheet.iter_rows(values_only=True))) for sheet in book.worksheets)
    finally:
        book.close()


def sheet_bids():
    """Every bid in the sheet; a fresh read when the last one is old. If
    Google cannot be reached the last rows read are used."""
    with _lock:
        now = time.time()
        if now - _cache["read_at"] > CACHE_SECONDS and now >= _cache["retry_at"]:
            try:
                _cache["bids"] = _read_sheet()
                _cache["read_at"] = time.time()
                _cache["ok"] = True
            except Exception:
                logger.exception("Bid details sheet could not be read")
                # Don't make every page wait on Google again: retry in a minute.
                _cache["retry_at"] = time.time() + RETRY_SECONDS
        if not _cache["ok"]:
            raise RuntimeError("The bid details sheet has not been read yet.")
        return _cache["bids"]


def step1_fields(record):
    """The Step 1 form values from one sheet row."""
    by_heading = {_norm(heading): value for heading, value in record.items()}
    fields = {field: by_heading.get(heading, "") for field, heading in STEP1_COLUMNS.items()}
    fields["bid_no"] = _bid_key(fields["bid_no"])
    fields["pincode"] = "".join(ch for ch in fields["pincode"] if ch.isdigit())[:6]
    return fields
