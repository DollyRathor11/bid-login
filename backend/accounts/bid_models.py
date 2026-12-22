"""Model numbers priced for GeM bid numbers, so a bid list can be searched by
model number as well as bid number.

Desktop, Workstation, Printer and UPS keep the model in model_number; AIO and
Toner keep it in two parts (model_no prefix + model). Bid numbers are keyed
upper case and stripped, so spacing or case never hides a match.
"""
import re


def search_key(value):
    """Letters and digits only, upper case: "ultra 7-265" finds "ULTRA7-265"."""
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def bid_key(value):
    return str(value or "").strip().upper()


def _model_pairs():
    """(bid_no, model) of every priced product bid with a model."""
    from .models import DesktopBid, PrinterBid, WorkstationBid
    from .ups_models import UpsBid
    from .views.Aio import AioBid, _ensure_table as ensure_aio_table
    from .views.Toner import TonerBid, _ensure_table as ensure_toner_table

    ensure_aio_table()
    ensure_toner_table()
    for model in (DesktopBid, WorkstationBid, PrinterBid, UpsBid):
        yield from model.objects.exclude(model_number__isnull=True).exclude(model_number="").values_list("bid_no", "model_number")
    for model in (AioBid, TonerBid):
        for bid_no, prefix, rest in model.objects.values_list("bid_no", "model_no", "model"):
            # A prefix alone ("AXL-AIO000-") is the blank default, not a model.
            if str(rest or "").strip():
                yield bid_no, f"{prefix or ''}{rest}".strip()


def models_by_bid():
    """{BID NO: [model, ...]} for every priced bid."""
    found = {}
    for bid_no, model in _model_pairs():
        key, model = bid_key(bid_no), str(model or "").strip()
        if key and model and model not in found.setdefault(key, []):
            found[key].append(model)
    return found


def with_model_numbers(rows, bid_field="bid_no"):
    """Adds "model_numbers" (the models priced for the row's bid) to each row."""
    found = models_by_bid() if rows else {}
    for row in rows:
        row["model_numbers"] = found.get(bid_key(row.get(bid_field)), [])
    return rows


def bid_keys_with_model(search):
    """BID NOs (upper case) whose priced model contains the search."""
    needle = search_key(search)
    if not needle:
        return set()
    return {bid_key(bid_no) for bid_no, model in _model_pairs() if needle in search_key(model)}
