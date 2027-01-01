from datetime import timedelta

from django.db.models import Q
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.http import require_GET

from ..dashboard_metrics import PRODUCTS, dashboard_status, ended_reanalyse_ids
from .BunchBids import admin_groups_for_user, bunch_dashboard_status, bunch_groups, bunch_metric_statuses
from .Gem import _require_role
from .GemAssignments import active_assignments, assignment_matches_product
from .ProductDashboard import _model


STATUS_LABELS = {"reAnalyze": "re-analyze"}


def _group_row(group, labels):
    """A bid of the dashboard's card list, from a bunch_groups group."""
    first = group["items"][0]
    return {
        "bid_no": group["bid_no"], "products": group["products"], "is_bunch": group["is_bunch"],
        "dept_name": first.get("dept_name") or "", "end_date": first.get("end_date"),
        "statuses": sorted(labels), "updated_at": group["updated_at"],
        "items": [{"product": item.get("product_kind", item["product"]), "status": item["status"]} for item in group["items"]],
    }


def _user_bid_activity(request, user, product):
    """(labels, when, row, ended) for each bid the user's cards count; row()
    gives what the card's list shows for that bid (built only when asked for).
    ended: sent back for re-analysis and its End Date passed, so it is not on
    the Re-Analyze card (see ended_reanalyse_ids)."""
    if product == "bunch":
        for group in bunch_groups(request, user, dashboard=True):
            labels = {bunch_dashboard_status(group)}
            yield labels, group["updated_at"], lambda group=group, labels=labels: _group_row(group, labels), group.get("ended")
        return
    if product == "all":
        # "All" counts as admin's "All" does for this user, so both show one
        # number: bids that reached admin, a bunch counted once.
        for group in admin_groups_for_user(request, user.username):
            labels = bunch_metric_statuses(group, "admin")
            yield labels, group["updated_at"], lambda group=group, labels=labels: _group_row(group, labels), group.get("ended")
        return
    model = _model(product)
    ownership = Q(user_id=user.id)
    if any(field.name == "username" for field in model._meta.fields):
        ownership |= Q(user__isnull=True, username=user.username)
    bids = list(model.objects.filter(ownership).exclude(status="draft").iterator())
    ended = ended_reanalyse_ids(bids)
    for bid in bids:
        label = dashboard_status(bid)
        when = bid.updated_at or bid.created_at
        yield {label}, when, lambda bid=bid, label=label, when=when: {
            "bid_no": (bid.bid_no or "").strip(), "products": [product], "is_bunch": False,
            "dept_name": bid.dept_name or "", "end_date": getattr(bid, "date", None) or getattr(bid, "end_date", None),
            "statuses": [label], "updated_at": when,
            "items": [{"product": product, "status": STATUS_LABELS.get(label, label)}],
        }, bid.pk in ended


def _card_labels(labels, ended):
    return labels - {"reAnalyze"} if ended else labels


@require_GET
def user_dashboard(request):
    user, error = _require_role(request, {"user"})
    if error:
        return error
    if request.GET.get("top") == "1":
        # The product this user has the most bids in: the dashboard opens on
        # it. Counted as the cards count; a tie keeps the earlier product, no
        # bids keeps "All Bids".
        counts = {key: sum(1 for _ in _user_bid_activity(request, user, key)) for key in PRODUCTS}
        top = max(PRODUCTS, key=lambda key: counts[key])
        return JsonResponse({"product": top if counts[top] else "all", "counts": counts})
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
    if request.GET.get("rows") == "1":
        # The bids behind one card: ?status=all|pending|approved|reAnalyze|rejected.
        status = request.GET.get("status", "all")
        if status != "all" and status not in stats:
            return JsonResponse({"error": "Unknown status"}, status=400)
        bids = [row() for labels, _when, row, ended in _user_bid_activity(request, user, product)
                if status == "all" or status in _card_labels(labels, ended)]
        bids.sort(key=lambda row: row["updated_at"] or timezone.now(), reverse=True)
        return JsonResponse({"bids": bids})
    for labels, activity_at, _row, ended in _user_bid_activity(request, user, product):
        stats["total"] += 1
        for label in _card_labels(labels, ended):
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
