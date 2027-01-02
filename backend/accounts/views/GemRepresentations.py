import json
import os
import re
import tempfile
import time

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from ..gem_cancelled import without_gem_cancelled
from ..models import GemBidAssignment, GemBidResult, GemRepresentationResult
from .Gem import _require_role
from ..bid_models import with_model_numbers
from .GemAssignments import ending_soon_bid_nos, reply_pending_bid_nos, save_bid_statuses, save_published_replies, sync_my_representation_replies
from .GemResults import _parse_datetime


# The hourly reply scan runs in the extension of every Chrome where Acxxel is
# logged in. The bids go to one computer an hour (the first to ask); a
# computer that cannot open GeM All Bids gives them back. Kept in a file so
# every server worker sees it.
REPLY_SCAN_LEASE_SECONDS = 55 * 60
# Longer than a scan can go without saving a bid (its longest wait for GeM).
REPLY_SCAN_KEEP_SECONDS = 15 * 60
REPLY_SCAN_LEASE_FILE = os.path.join(tempfile.gettempdir(), "representation_reply_scan_lease.json")


def _leases():
    """{"until": any computer's scan, "status_until": a scan that also reads
    whether the bids were cancelled or extended, "left": bids the last scan
    did not reach}."""
    try:
        with open(REPLY_SCAN_LEASE_FILE, encoding="utf-8") as handle:
            saved = json.load(handle)
        return {**{key: float(saved.get(key, 0)) for key in ("until", "status_until")},
                "left": [str(item) for item in saved.get("left") or []]}
    except (OSError, ValueError, TypeError, AttributeError):
        return {"until": 0.0, "status_until": 0.0, "left": []}


def _set_leases(**changes):
    try:
        leases = {**_leases(), **changes}
        with open(REPLY_SCAN_LEASE_FILE, "w", encoding="utf-8") as handle:
            json.dump(leases, handle)
    except OSError:
        pass


def take_reply_scan(bid_numbers, now=None, reads_status=False, force=False, soon=()):
    """The bids for an auto scan, or [] while another computer has this
    hour's scan. Taken only when there is something to scan. reads_status: an
    extension that also reads cancelled/extended bids; an older one never
    keeps the hour from it. force: Check Replies Now, pressed by a person. bid_numbers are in the
    order to read them; soon: the ones about to end."""
    now = now or time.time()
    if not bid_numbers:
        return [], False
    if not force and _leases()["status_until" if reads_status else "until"] > now:
        return [], True
    until = now + REPLY_SCAN_LEASE_SECONDS
    _set_leases(until=until, **({"status_until": until} if reads_status else {}))
    if not reads_status:
        return bid_numbers, False
    # Always every bid, nearest End Date first. After a scan GeM cut off, the
    # bids it did not reach come right after those about to end: starting over
    # each time would never reach them.
    left = set(_leases()["left"])

    def turn(bid_no):
        key = bid_no.strip().upper()
        return 0 if not left or key in soon else 1 if key in left else 2

    return sorted(bid_numbers, key=turn), False


def keep_reply_scan(now=None):
    """A scan still saving keeps the hour's turn, however long it takes, so
    no second computer starts beside it."""
    now = now or time.time()
    until = now + REPLY_SCAN_KEEP_SECONDS
    leases = _leases()
    if now < leases["status_until"] < until:
        _set_leases(until=max(until, leases["until"]), status_until=until)


def save_reply_scan_left(bid_numbers):
    """GeM can stop answering midway: the next scan does these bids early."""
    rows = bid_numbers if isinstance(bid_numbers, list) else []
    _set_leases(left=[str(item).strip().upper() for item in rows[:2000]])


def release_reply_scan(reads_status=False):
    """Given back: an older extension never gives back a newer one's scan."""
    if reads_status:
        _set_leases(until=0, status_until=0)
    elif _leases()["status_until"] <= time.time():
        _set_leases(until=0)


def _reply_scan_request(request):
    """The calls of the hourly reply scan: its bids, its replies, giving it back."""
    if request.method == "GET":
        return bool(request.GET.get("reply_pending") and request.GET.get("auto"))
    if request.method != "POST":
        return False
    try:
        body = json.loads(request.body or "{}")
    except (TypeError, ValueError):
        return False
    return isinstance(body, dict) and body.get("action") in ("published_replies", "bid_status", "reply_scan_release", "reply_scan_left")


# A bid is deleted from the representation list once its GeM End Date has
# passed (a bid whose End Date was not read stays).
def delete_ended_representations(now=None):
    deleted, _ = GemRepresentationResult.objects.filter(end_date__lt=now or timezone.now()).delete()
    return deleted


def _representation_data(result):
    return {
        "id": result.id,
        "bid_no": result.bid_no,
        "product_type": result.product_type,
        "item_name": result.item_name,
        "quantity": result.quantity,
        "department": result.department,
        "start_date": result.start_date.isoformat() if result.start_date else "",
        "end_date": result.end_date.isoformat() if result.end_date else "",
        "representations": result.representations if isinstance(result.representations, list) else [],
        "submitted_at": result.submitted_at.isoformat() if result.submitted_at else "",
        "last_synced_at": result.last_synced_at.isoformat(),
    }


def bid_quantities(bid_nos):
    """{BID NO: quantity} from the product bids priced for these bids, else
    from the Post Bid results, clarifications or counter offers."""
    from ..models import DesktopBid, PrinterBid, WorkstationBid
    from .Aio import AioBid, _ensure_table as ensure_aio_table
    from .Toner import TonerBid, _ensure_table as ensure_toner_table

    wanted = {str(value or "").strip() for value in bid_nos} - {""}
    if not wanted:
        return {}
    ensure_aio_table()
    ensure_toner_table()
    quantities = {}
    from ..models import GemBidResult, GemClarificationResult, GemCounterOffer

    sources = [(model, "qty") for model in (DesktopBid, WorkstationBid, PrinterBid, AioBid, TonerBid)]
    sources += [(model, "quantity") for model in (GemBidResult, GemClarificationResult, GemCounterOffer)]
    for model, field in sources:
        for bid_no, qty in model.objects.filter(bid_no__in=wanted).values_list("bid_no", field):
            key = str(bid_no).strip().upper()
            if qty and key not in quantities:
                quantities[key] = qty
    return quantities


def replied_assignment_rows(skip_bid_nos, product_type=""):
    """Bids whose GeM replies the hourly reply scan saved on the assignment
    but which are not in My Representation (filed from another GeM login),
    shaped like My Representation rows ("from_replies"):
    a delete hides them (my_representation_hidden_at). Ended bids are left
    out, as My Representation drops them."""
    skip = {str(bid_no or "").strip().upper() for bid_no in skip_bid_nos}
    queryset = (
        GemBidAssignment.objects.select_related("opportunity")
        .filter(representation_marked_at__isnull=False, my_representation_hidden_at__isnull=True,
                opportunity__gem_cancelled_at__isnull=True)
        .exclude(status="skipped")
        .filter(Q(opportunity__end_date__isnull=True) | Q(opportunity__end_date__gte=timezone.now()))
    )
    if product_type:
        queryset = queryset.filter(opportunity__product_type=product_type)
    best = {}
    for row in queryset:
        replies = [item for item in row.representation_replies or [] if isinstance(item, dict) and item.get("reply")]
        key = row.opportunity.bid_no.strip().upper()
        if replies and key not in skip and len(replies) > len(best.get(key, (None, []))[1]):
            best[key] = (row, replies)
    quantities = bid_quantities(row.opportunity.bid_no for row, _ in best.values())
    results = []
    for row, replies in best.values():
        opportunity = row.opportunity
        results.append({
            "id": f"reply-{row.id}",
            "from_replies": True,
            "bid_no": opportunity.bid_no,
            "product_type": opportunity.product_type,
            "item_name": opportunity.product_name,
            "quantity": quantities.get(opportunity.bid_no.strip().upper()),
            "department": opportunity.department,
            "start_date": opportunity.bid_date.isoformat() if opportunity.bid_date else "",
            "end_date": opportunity.end_date.isoformat() if opportunity.end_date else "",
            "representations": [{
                "bid_section": item.get("section", ""),
                "representation": item.get("query", ""),
                "reply": item.get("reply", ""),
                "reply_published_on": item.get("published_on", ""),
            } for item in replies],
            "submitted_at": row.representation_marked_at.isoformat(),
            "last_synced_at": (row.representation_returned_at or row.representation_marked_at).isoformat(),
        })
    return results


def _clean_rows(value):
    """Rows of the My Representations table, with blank rows dropped."""
    rows = []
    for row in value if isinstance(value, list) else []:
        if not isinstance(row, dict):
            continue
        entry = {
            "bid_section": str(row.get("bid_section", "")).strip(),
            "representation": str(row.get("representation", "")).strip(),
            "submitted_on": str(row.get("submitted_on", "")).strip(),
        }
        if entry["representation"]:
            rows.append(entry)
    return rows


def _query_key(value):
    return re.sub(r"[^a-z0-9]+", "", str(value or "").lower())


def _same_query(ours, theirs):
    """GeM's public list holds every seller's queries, so only the same text is
    ours. Either side may be cut off, but a short prefix proves nothing."""
    first, second = _query_key(ours), _query_key(theirs)
    if not first or not second:
        return False
    if first == second:
        return True
    shorter, longer = sorted((first, second), key=len)
    return len(shorter) >= 40 and longer.startswith(shorter)


def _has_pending_reply(rows):
    return any(isinstance(row, dict) and not row.get("reply") for row in rows or [])


def _apply_replies(rows, replies, published_on):
    """Puts each published reply on our matching representation; returns how
    many of our representations received one."""
    count = 0
    for row in rows:
        match = next((item for item in replies if _same_query(row.get("representation"), item.get("query"))), None)
        reply = str((match or {}).get("reply", "")).strip()
        if reply:
            row["reply"] = reply
            row["reply_published_on"] = published_on
            count += 1
    return count


def _carry_replies(rows, existing):
    """A new My Representation scan must not lose replies already saved."""
    for row in rows:
        previous = next((item for item in existing or [] if item.get("reply")
                         and _same_query(row.get("representation"), item.get("representation"))), None)
        if previous:
            row["reply"] = previous["reply"]
            row["reply_published_on"] = previous.get("reply_published_on", "")


def _save_replies(body):
    results = body.get("results", [])
    if not isinstance(results, list):
        return JsonResponse({"error": "results must be a list."}, status=400)
    replies = 0
    bids = []
    missing = []
    with transaction.atomic():
        for item in results:
            if not isinstance(item, dict):
                continue
            rows = item.get("rows")
            result = GemRepresentationResult.objects.select_for_update().filter(
                bid_no=str(item.get("bid_no", "")).strip(),
            ).first()
            if result is None:
                missing.append(str(item.get("bid_no", "")).strip())
                continue
            if not isinstance(rows, list):
                continue
            published = [row for row in rows if isinstance(row, dict)]
            ours = result.representations if isinstance(result.representations, list) else []
            count = _apply_replies(ours, published, str(item.get("published_on", "")).strip())
            if count:
                result.representations = ours
                result.save(update_fields=["representations", "last_synced_at"])
                replies += count
                bids.append(result.bid_no)
    return JsonResponse({"replies": replies, "bid_numbers": bids, "missing": missing})


@csrf_exempt
@require_http_methods(["GET", "POST", "DELETE"])
def gem_representation_results(request):
    user, error = _require_role(request, {"admin", "analyser", "management", "user"})
    if error:
        return error
    if user.role == "user" and not _reply_scan_request(request):
        # A user's Chrome runs only the hourly reply scan.
        return JsonResponse({"error": "You are not authorized for this action."}, status=403)

    if request.method == "GET":
        delete_ended_representations()
        scope = without_gem_cancelled(GemRepresentationResult.objects.all())
        # My Representation scan reads only the bids users marked "For
        # Representation" that have not ended yet.
        if request.GET.get("marked"):
            marked = GemBidAssignment.objects.filter(
                representation_marked_at__isnull=False, opportunity__gem_cancelled_at__isnull=True,
            ).filter(
                Q(opportunity__end_date__isnull=True) | Q(opportunity__end_date__gte=timezone.now())
            ).order_by("representation_marked_at")
            return JsonResponse({"bid_numbers": list(marked.values_list("opportunity__bid_no", flat=True))})
        # Representation Replies scan: every marked bid not ended, waiting for
        # a reply or already replied, nearest End Date first (reply_pending_bid_nos).
        if request.GET.get("reply_pending"):
            if request.GET.get("auto"):
                bid_numbers, taken = take_reply_scan(
                    reply_pending_bid_nos(), reads_status=bool(request.GET.get("status")), force=bool(request.GET.get("now")),
                    soon=ending_soon_bid_nos())
                return JsonResponse({"bid_numbers": bid_numbers, "taken": taken})
            return JsonResponse({"bid_numbers": reply_pending_bid_nos()})
        if request.GET.get("pending_replies"):
            return JsonResponse({"bid_numbers": [
                item.bid_no for item in scope if _has_pending_reply(item.representations)
            ]})
        product_type = request.GET.get("product", "").strip().lower()
        if product_type not in dict(GemBidResult.PRODUCT_CHOICES):
            product_type = ""
        if product_type:
            scope = scope.filter(product_type=product_type)
        results = [_representation_data(item) for item in scope[:2000]]
        # Plus every bid with a GeM reply filed from another GeM login.
        results += replied_assignment_rows(
            GemRepresentationResult.objects.values_list("bid_no", flat=True), product_type)
        return JsonResponse({"summary": {"total": len(results)}, "results": with_model_numbers(results)})

    try:
        body = json.loads(request.body or "{}")
    except (TypeError, ValueError):
        return JsonResponse({"error": "Invalid JSON payload."}, status=400)

    if request.method == "DELETE":
        raw_ids = body.get("ids", [])
        if not isinstance(raw_ids, list):
            return JsonResponse({"error": "ids must be a list."}, status=400)
        result_ids, assignment_ids = [], []
        for value in raw_ids:
            text = str(value)
            target = assignment_ids if text.startswith("reply-") else result_ids
            try:
                target.append(int(text[len("reply-"):] if text.startswith("reply-") else text))
            except (TypeError, ValueError):
                continue
        if not result_ids and not assignment_ids:
            return JsonResponse({"error": "Select at least one bid."}, status=400)
        rows = GemRepresentationResult.objects.filter(id__in=result_ids)
        deleted_ids = list(rows.values_list("id", flat=True))
        rows.delete()
        # A bid listed for its replies: hide it (every assignment of the bid),
        # keeping the replies and the user's badge.
        hidden = []
        for assignment in GemBidAssignment.objects.select_related("opportunity").filter(id__in=assignment_ids):
            GemBidAssignment.objects.filter(opportunity=assignment.opportunity).update(my_representation_hidden_at=timezone.now())
            hidden.append(f"reply-{assignment.id}")
        deleted_ids += hidden
        return JsonResponse({"deleted": len(deleted_ids), "deleted_ids": deleted_ids})

    if isinstance(body, dict) and body.get("action") == "reply_scan_release":
        release_reply_scan(reads_status=bool(body.get("status")))
        return JsonResponse({"released": True})

    if isinstance(body, dict) and body.get("action") == "reply_scan_left":
        save_reply_scan_left(body.get("bid_numbers"))
        return JsonResponse({"saved": True})

    if isinstance(body, dict) and body.get("action") == "bid_status":
        keep_reply_scan()
        return JsonResponse(save_bid_statuses(body.get("bids", [])))

    if isinstance(body, dict) and body.get("action") == "published_replies":
        return JsonResponse(save_published_replies(body.get("results", []), user))

    if isinstance(body, dict) and body.get("action") == "replies":
        response = _save_replies(body)
        sync_my_representation_replies(user)
        return response

    rows = body.get("results", body if isinstance(body, list) else [])
    if not isinstance(rows, list):
        return JsonResponse({"error": "results must be a list."}, status=400)

    saved = []
    created = 0
    updated = 0
    rejections = []
    with transaction.atomic():
        for row in rows:
            if not isinstance(row, dict):
                continue
            bid_no = str(row.get("bid_no", "")).strip()
            if not bid_no:
                rejections.append({"bid_no": "", "reason": "missing_bid_no"})
                continue
            representations = _clean_rows(row.get("representations"))
            # A bid whose My Representations table is empty is not tracked.
            if not representations:
                rejections.append({"bid_no": bid_no, "reason": "no_representations"})
                continue
            existing = GemRepresentationResult.objects.filter(bid_no=bid_no).first()
            if existing:
                _carry_replies(representations, existing.representations)
            product_type = str(row.get("product_type", "desktop")).lower()
            defaults = {
                "product_type": product_type if product_type in dict(GemBidResult.PRODUCT_CHOICES) else "other",
                "item_name": re.sub(r"^\s*s\s*:\s*", "", str(row.get("item_name", "")), flags=re.I)[:500],
                "quantity": row.get("quantity") or None,
                "department": str(row.get("department", "")),
                "start_date": _parse_datetime(row.get("start_date")),
                "end_date": _parse_datetime(row.get("end_date")),
                "representations": representations,
                "submitted_at": _parse_datetime(row.get("submitted_at")),
            }
            result, was_created = GemRepresentationResult.objects.update_or_create(bid_no=bid_no, defaults=defaults)
            saved.append(result.bid_no)
            created += int(was_created)
            updated += int(not was_created)
    sync_my_representation_replies(user)
    return JsonResponse({
        "saved": len(saved),
        "created": created,
        "updated": updated,
        "rejected": len(rejections),
        "rejections": rejections,
        "bid_numbers": saved,
    })
