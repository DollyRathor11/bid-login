from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET

from ..bunch_membership import exclude_repeated_desktop_bids
from ..dashboard_metrics import PRODUCTS, analyser_dashboard_bids, dashboard_status, ended_reanalyse_ids
from .BunchBids import bunch_dashboard_summary
from .Gem import _require_role
from .ProductDashboard import _model


@require_GET
def analyser_dashboard(request):
    actor, error = _require_role(request, {"analyser"})
    if error:
        return error
    if request.GET.get("top") == "1":
        # The product this analyser has the most bids in: the dashboard opens
        # on it. Counted as the cards count; a tie or no bids keeps Desktop.
        counts = {}
        for key in PRODUCTS:
            bids = analyser_dashboard_bids(_model(key), actor)
            counts[key] = (exclude_repeated_desktop_bids(bids) if key == "desktop" else bids).count()
        top = max(PRODUCTS, key=lambda key: counts[key])
        return JsonResponse({"product": top if counts[top] else "desktop", "counts": counts})
    product = request.GET.get("product", "desktop")
    if product not in PRODUCTS and product != "bunch":
        return JsonResponse({"error": "Unknown product"}, status=400)
    if product != "bunch":
        bids = analyser_dashboard_bids(_model(product), actor)
        if product == "desktop":
            bids = exclude_repeated_desktop_bids(bids)
    if request.GET.get("rows") == "1":
        if product == "bunch":
            return JsonResponse({"error": "Use the bunch bids list for grouped rows"}, status=400)
        status = request.GET.get("status", "all")
        wanted = {"re-analyze": "reAnalyze"}.get(status, status)
        if wanted not in ("all", "pending", "approved", "reAnalyze", "rejected"):
            return JsonResponse({"error": "Invalid status"}, status=400)
        from .Desktop import _bid_data
        from .Workstation import _workstation_bid_data
        from .Printer import _printer_bid_data
        from .Aio import _json as aio_data
        from .Toner import _json as toner_data
        serializer = {"desktop": _bid_data, "workstation": _workstation_bid_data, "printer": _printer_bid_data, "aio": aio_data, "toner": toner_data}[product]
        rows = []
        ended = ended_reanalyse_ids(bids) if wanted == "reAnalyze" else set()
        for bid in bids.iterator():
            label = dashboard_status(bid)
            if wanted == "all" or (label == wanted and getattr(bid, "pk", None) not in ended):
                rows.append({**serializer(bid, request), "dashboard_status": label})
        return JsonResponse({"bids": rows})
    try:
        year = int(request.GET.get("year") or timezone.localdate().year)
        if not 1 <= year <= 9999:
            raise ValueError
    except (TypeError, ValueError):
        return JsonResponse({"error": "Invalid year"}, status=400)
    if product == "bunch":
        return JsonResponse(bunch_dashboard_summary(request, actor, year))
    stats = {"total": 0, "pending": 0, "approved": 0, "reAnalyze": 0, "rejected": 0}
    months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    monthly = [{"month": month, "monthNumber": index + 1, **{key: 0 for key in stats}} for index, month in enumerate(months)]
    years = {timezone.localdate().year, year}
    ended = ended_reanalyse_ids(bids)
    for bid in bids.iterator():
        label = dashboard_status(bid)
        stats["total"] += 1
        if getattr(bid, "pk", None) not in ended:
            stats[label] += 1
        if bid.created_at:
            created = timezone.localtime(bid.created_at)
            years.add(created.year)
            if created.year == year:
                monthly[created.month - 1]["total"] += 1
                monthly[created.month - 1][label] += 1
    return JsonResponse({"stats": stats, "monthly": monthly, "years": sorted(years, reverse=True)})
