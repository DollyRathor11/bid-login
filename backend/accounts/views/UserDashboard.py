from datetime import timedelta

from django.db.models import Q
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET

from ..dashboard_metrics import PRODUCTS, dashboard_status
from .BunchBids import admin_groups_for_user, bunch_dashboard_status, bunch_groups, bunch_metric_statuses
from .Gem import _require_role
from .GemAssignments import active_assignments, assignment_matches_product
from .ProductDashboard import _model


def _user_bid_activity(request, user, product):
    """(labels, when) for each bid the user's cards count."""
    if product == "bunch":
        for group in bunch_groups(request, user, dashboard=True):
            yield {bunch_dashboard_status(group)}, group["updated_at"]
        return
    if product == "all":
        # "All" counts as admin's "All" does for this user, so both show one
        # number: bids that reached admin, a bunch counted once.
        for group in admin_groups_for_user(request, user.username):
            yield bunch_metric_statuses(group, "admin"), group["updated_at"]
        return
    for key in (product,):
        model = _model(key)
        ownership = Q(user_id=user.id)
        if any(field.name == "username" for field in model._meta.fields):
            ownership |= Q(user__isnull=True, username=user.username)
        bids = model.objects.filter(ownership).exclude(status="draft")
        for bid in bids.iterator():
            yield {dashboard_status(bid)}, bid.updated_at or bid.created_at


@require_GET
def user_dashboard(request):
    user, error = _require_role(request, {"user"})
    if error:
        return error
    product = request.GET.get("product", "all")
    if product not in ("all", "bunch", *PRODUCTS):
        return JsonResponse({"error": "Unknown product"}, status=400)
    today = timezone.localdate()
    sunday = today - timedelta(days=(today.weekday() + 1) % 7)
    daily = {}
    for index in range(7):
        day = sunday + timedelta(days=index)
        daily[day.isoformat()] = {"date": day.isoformat(), "day": day.strftime("%a"), "total": 0, "pending": 0, "approved": 0, "reAnalyze": 0, "rejected": 0}
    stats = {"total": 0, "pending": 0, "approved": 0, "reAnalyze": 0, "rejected": 0}
    for labels, activity_at in _user_bid_activity(request, user, product):
        stats["total"] += 1
        for label in labels:
            stats[label] += 1
        if activity_at:
            day = timezone.localtime(activity_at).date().isoformat()
            if day in daily:
                daily[day]["total"] += 1
                for label in labels:
                    daily[day][label] += 1
    # Same rule as admin's Total Post-Bid Assignments (Active) and the Bid To
    # Be Participated list (see active_assignments).
    assignments = active_assignments(user)
    assigned_product = "bunch_bid" if product == "bunch" else product
    assigned = sum(1 for row in assignments if assignment_matches_product(row, assigned_product))
    return JsonResponse({"stats": stats, "assigned": assigned, "daily": list(daily.values())})
