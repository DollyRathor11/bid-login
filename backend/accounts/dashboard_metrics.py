from django.db.models.functions import Lower, Trim
from django.utils import timezone

from .bid_status import BID_REJECTED
from .bunch_membership import normalized_number
from .models import GemBidAssignment, GemBidOpportunity

PRODUCTS = ("desktop", "aio", "workstation", "printer", "toner")


def analyser_dashboard_bids(model, actor):
    return model.objects.exclude(status="draft").filter(analyser_username=actor.username)


def dashboard_assignments(product="all"):
    """Total assignments include completed and hidden rows, in both dashboards."""
    rows = GemBidAssignment.objects.filter(opportunity__gem_cancelled_at__isnull=True)
    if product != "all":
        rows = rows.filter(opportunity__product_type=product)
    return rows


def dashboard_status(bid):
    if hasattr(bid, "review_status"):
        return {"approved": "approved", "re-analyze": "reAnalyze", BID_REJECTED: "rejected"}.get(bid.review_status, "pending")
    return {"approved": "approved", "rejected": "reAnalyze", "re-analyze": "reAnalyze", BID_REJECTED: "rejected"}.get(bid.status, "pending")


def ended_bid_keys(end_dates):
    """Of these {bid number: End Date typed in the pricing form}, the numbers
    (normalized_number) whose End Date has passed. GeM's End Date decides, so
    an extended bid is open again; the typed one only when GeM's is unknown."""
    typed = {}
    for number, date in end_dates:
        key = normalized_number(number)
        if key:
            typed[key] = max(filter(None, (typed.get(key), date)), default=None)
    if not typed:
        return set()
    gem = dict(GemBidOpportunity.objects.filter(end_date__isnull=False)
               .annotate(_number=Lower(Trim("bid_no"))).filter(_number__in=list(typed))
               .values_list("_number", "end_date"))
    now, today = timezone.now(), timezone.localdate()
    return {key for key, date in typed.items()
            if (gem[key] <= now if key in gem else bool(date and date < today))}


def ended_reanalyse_ids(bids):
    """Ids of the bids sent back for re-analysis whose End Date has passed:
    nobody can work on them any more, so they leave every Re-Analyze tab and
    card. An assigned one is in Bids Missed (missed_assignments)."""
    rows = [bid for bid in bids if dashboard_status(bid) == "reAnalyze"]
    date = lambda bid: getattr(bid, "date", None) or getattr(bid, "end_date", None)
    ended = ended_bid_keys((getattr(bid, "bid_no", ""), date(bid)) for bid in rows)
    return {bid.pk for bid in rows if ended and normalized_number(bid.bid_no) in ended}


def without_ended_reanalyse(queryset):
    """The bids a Re-Analyze tab lists (see ended_reanalyse_ids)."""
    ended = ended_reanalyse_ids(queryset)
    return queryset.exclude(pk__in=ended) if ended else queryset
