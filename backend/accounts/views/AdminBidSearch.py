from django.http import JsonResponse
from django.views.decorators.http import require_GET

from ..bunch_membership import normalized_number
from ..dashboard_metrics import PRODUCTS, dashboard_status
from ..models import GemBidOpportunity, UpsBid
from .Gem import _require_role
from .ProductDashboard import _model


def bid_stage(bid):
    status = dashboard_status(bid)
    if bid.status == "draft":
        return "Draft", "User"
    if status == "approved":
        return "Approved", "Approved"
    if status == "rejected":
        return "Rejected", "Rejected"
    if status == "reAnalyze":
        return "Re-Analyze", "Analyser"
    if getattr(bid, "review_status", "") == "reviewed" or bid.status == "analyzed":
        return "Pending approval", "Admin"
    return "Pending analysis", "Analyser"


def approval_form_status(bid):
    status = dashboard_status(bid)
    return {"reAnalyze": "re-analyze", "rejected": "bid_rejected"}.get(status, status)


@require_GET
def admin_bid_search_detail(request, product, bid_id):
    _, error = _require_role(request, {"admin"})
    if error:
        return error
    if product not in (*PRODUCTS, "ups"):
        return JsonResponse({"error": "Unknown product."}, status=404)
    model = UpsBid if product == "ups" else _model(product)
    bid = model.objects.filter(pk=bid_id).first()
    if not bid:
        return JsonResponse({"error": "Bid form not found."}, status=404)

    from .Aio import _json as aio_data
    from .Desktop import _bid_data
    from .Printer import _printer_bid_data
    from .Toner import _json as toner_data
    from .Ups import serialize_ups
    from .Workstation import _workstation_bid_data

    serializer = {
        "desktop": _bid_data, "aio": aio_data, "workstation": _workstation_bid_data,
        "printer": _printer_bid_data, "toner": toner_data, "ups": serialize_ups,
    }[product]
    status, stage = bid_stage(bid)
    details = serializer(bid, request)
    if request.GET.get("format") == "approval":
        return JsonResponse([{
            **details, "status": approval_form_status(bid), "can_admin_review": stage in ("Admin", "Approved"),
        }], safe=False)
    return JsonResponse({"details": details, "status": status, "stage": stage})


@require_GET
def admin_bid_search(request):
    _, error = _require_role(request, {"admin"})
    if error:
        return error
    query = request.GET.get("q", "").strip()
    if len(query) < 3 or len(query) > 150:
        return JsonResponse({"error": "Enter at least 3 and at most 150 characters of the bid number."}, status=400)

    # Search every product, independent of dashboard filters. Include hidden and
    # completed assignments so historical bids can still be located.
    rows, found_numbers = [], set()
    opportunities = list(GemBidOpportunity.objects.filter(bid_no__icontains=query, gem_cancelled_at__isnull=True).select_related("assignment__assigned_to")[:51])
    by_number = {normalized_number(o.bid_no): o for o in opportunities}
    truncated = len(opportunities) > 50
    for product in (*PRODUCTS, "ups"):
        model = UpsBid if product == "ups" else _model(product)
        bids = list(model.objects.filter(bid_no__icontains=query).select_related("user").order_by("-updated_at", "-pk")[:51])
        truncated = truncated or len(bids) > 50
        for bid in bids[:50]:
            number = normalized_number(bid.bid_no)
            found_numbers.add(number)
            opportunity = by_number.get(number)
            assignment = getattr(opportunity, "assignment", None) if opportunity else None
            status, stage = bid_stage(bid)
            form_status = approval_form_status(bid)
            rows.append({
                "key": f"{product}-{bid.pk}", "id": bid.pk, "bid_no": bid.bid_no,
                "product": product, "status": status, "stage": stage,
                "approval_tab": "rejected" if form_status == "bid_rejected" else form_status,
                "user": bid.user.username if bid.user else getattr(bid, "username", "") or "",
                "assigned_user": assignment.assigned_to.username if assignment else "",
                "analyser": bid.analyser_username or "",
                "participation": assignment.get_status_display() if assignment else "Not recorded",
            })
    for opportunity in opportunities[:50]:
        if normalized_number(opportunity.bid_no) in found_numbers:
            continue
        assignment = getattr(opportunity, "assignment", None)
        rows.append({
            "key": f"assignment-{opportunity.pk}", "bid_no": opportunity.bid_no,
            "product": opportunity.product_type or opportunity.product_name,
            "user": "", "analyser": "",
            "assigned_user": assignment.assigned_to.username if assignment else "",
            "participation": assignment.get_status_display() if assignment else "Not assigned",
            "status": assignment.get_status_display() if assignment else "Not assigned",
            "stage": "User" if assignment and assignment.status in ("assigned", "in_progress") else "No submitted form found",
        })
    return JsonResponse({"results": rows, "truncated": truncated})
