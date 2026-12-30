from django.http import JsonResponse
from django.views.decorators.http import require_GET

from ..bid_details_sheet import sheet_bids, step1_fields
from ..representation_sheet import _bid_key
from .Gem import _require_role


@require_GET
def bid_sheet_details(request):
    """GET ?bid_no=GEM/2026/B/123 -> the bid's rows in the bid details
    Google Sheet: "step1" fills Step 1 of the Create Bid page when the user
    clicks Participate; "rows" has every column of every row for the bid."""
    user, error = _require_role(request, ["user", "admin", "management", "analyser"])
    if error:
        return error
    bid_no = _bid_key(request.GET.get("bid_no"))
    if not bid_no.startswith("GEM/"):
        return JsonResponse({"error": "A GeM bid number is required."}, status=400)
    try:
        rows = sheet_bids().get(bid_no, [])
    except Exception:
        return JsonResponse({"error": "The Google Sheet could not be read. Please try again."}, status=502)
    if not rows:
        return JsonResponse({"found": False, "bid_no": bid_no, "step1": {"bid_no": bid_no}, "rows": []})
    return JsonResponse({"found": True, "bid_no": bid_no, "step1": step1_fields(rows[0]), "rows": rows})
