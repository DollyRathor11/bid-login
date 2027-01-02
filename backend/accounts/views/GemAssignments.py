import json
import re
from collections import Counter
from datetime import datetime, timedelta, timezone as dt_timezone

from django.db import transaction
from django.db.models import OuterRef, Q, Subquery
from django.db.models.functions import Trim, Upper
from django.http import JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from ..models import (
    GemBidAssignment, GemBidAssignmentHistory, GemBidOpportunity, GemRepresentationCancellation,
    GemRepresentationResult, User,
)
from ..bid_status import BID_REJECTED
from ..representation_sheet import sheet_rows, _bid_key
from ..bid_details_sheet import sheet_bids
from .Gem import _require_role
from .GemOpportunityCleanup import delete_expired_bid_opportunities
from .GemOpportunities import _date, corrigendum_data


FINAL_STATUSES = {"participated", "skipped", "expired"}
VALID_STATUSES = {value for value, _ in GemBidAssignment.STATUS_CHOICES}


def complete_user_assignment_for_bid(bid_no, user=None):
    """Complete an assignment once admin has decided the whole bid as
    participated (see _bid_decision): a bunch only when its last product is
    approved, not on its first approval."""
    normalized_bid_no = str(bid_no or "").strip()
    if not normalized_bid_no:
        return 0
    if normalized_bid_no.upper() not in _approved_bid_nos([normalized_bid_no]):
        return 0
    rows = GemBidAssignment.objects.select_related("opportunity").filter(
        opportunity__bid_no__iexact=normalized_bid_no,
        hidden_for_user=False,
    )
    if user is not None:
        rows = rows.filter(assigned_to=user)
    rows = list(rows)
    if not rows:
        return 0
    products = _product_decisions([normalized_bid_no]).get(normalized_bid_no.upper(), {})
    rows = [row for row in rows if _bid_decision(row.opportunity, products) == "participated"]
    if not rows:
        return 0
    now = timezone.now()
    with transaction.atomic():
        GemBidAssignment.objects.filter(id__in=[row.id for row in rows]).update(
            status="participated", completed_at=now, hidden_for_user=True, updated_at=now,
        )
        GemBidAssignmentHistory.objects.bulk_create([
            GemBidAssignmentHistory(
                assignment=row, action="auto_completed_after_admin_approval",
                from_user=row.assigned_to, to_user=row.assigned_to,
                old_status=row.status, new_status="participated", changed_by=row.assigned_to,
            ) for row in rows
        ])
    return len(rows)


def _matching_bid_nos(queryset, wanted):
    """Rows whose bid number is one of these, ignoring spaces around it and
    case: a pricing saved as " GEM/2026/B/8406797" still matches."""
    keys = {str(value or "").strip().upper() for value in wanted} - {""}
    return queryset.annotate(_bid_key=Upper(Trim("bid_no"))).filter(_bid_key__in=keys)


def _approved_bid_nos(bid_nos):
    """Of these bid numbers, the ones admin has approved in any product,
    upper-cased and stripped so spacing or case never hides a match."""
    from ..models import DesktopBid, PrinterBid, WorkstationBid
    from .Aio import AioBid, _ensure_table as ensure_aio_table
    from .Toner import TonerBid, _ensure_table as ensure_toner_table

    wanted = {str(value or "").strip() for value in bid_nos} - {""}
    if not wanted:
        return set()
    ensure_aio_table()
    ensure_toner_table()
    approved = set()
    for queryset in (
        DesktopBid.objects.filter(review_status="approved"),
        WorkstationBid.objects.filter(review_status="approved"),
        PrinterBid.objects.filter(review_status="approved"),
        AioBid.objects.filter(status="approved"),
        TonerBid.objects.filter(status="approved"),
    ):
        approved.update(
            str(value).strip().upper()
            for value in _matching_bid_nos(queryset, wanted).values_list("bid_no", flat=True)
        )
    return approved


# The pricing table each bid product is priced in; A3 MFP, Scanner and
# Plotter are priced as Printer. UPS is left out: a bunch's UPS counts only
# when a UPS pricing was made for it (see _product_decisions).
PRICED_AS = {
    "desktop": "desktop", "workstation": "workstation", "aio": "aio", "toner": "toner",
    "printer": "printer", "a3_mfp": "printer", "scanner": "printer", "plotter": "printer",
}


def _product_decisions(bid_nos):
    """{BID NO: {product: "approved" | "rejected" | "open"}}, from the product
    bids made for these bid numbers (upper-cased and stripped): what admin
    decided on each product. "rejected" is the final "Reject Bid", never
    AIO/Toner's sent-back-for-re-analysis."""
    from ..models import DesktopBid, PrinterBid, UpsBid, WorkstationBid
    from .Aio import AioBid, _ensure_table as ensure_aio_table
    from .Toner import TonerBid, _ensure_table as ensure_toner_table

    wanted = {str(value or "").strip() for value in bid_nos} - {""}
    if not wanted:
        return {}
    ensure_aio_table()
    ensure_toner_table()
    rank = {"open": 0, "rejected": 1, "approved": 2}
    found = {}
    for product, model, field in (
        ("desktop", DesktopBid, "review_status"), ("workstation", WorkstationBid, "review_status"),
        ("printer", PrinterBid, "review_status"), ("aio", AioBid, "status"), ("toner", TonerBid, "status"),
        ("ups", UpsBid, "status"),
    ):
        for bid_no, value in _matching_bid_nos(model.objects.all(), wanted).values_list("bid_no", field):
            decision = "approved" if value == "approved" else "rejected" if value == BID_REJECTED else "open"
            products = found.setdefault(str(bid_no).strip().upper(), {})
            if rank[decision] >= rank[products.get(product, "open")]:
                products[product] = decision
    return found


def _bid_products(opportunity):
    """The priced products a bid holds, from the item list the scan saved."""
    from .GemOpportunityRules import classify_opportunity_item

    classification = classify_opportunity_item(opportunity.product_name, getattr(opportunity, "schedule_wise", False))
    types = classification["product_types"] if classification else [getattr(opportunity, "product_type", "")]
    return {PRICED_AS[value] for value in types if value in PRICED_AS}


def _bid_decision(opportunity, products):
    """What admin decided on a bid, from its products' decisions:
    "participated", "rejected" or "open" (not decided yet).

    A single or bunch bid is rejected as a whole once any one product is
    finally rejected ("Reject Bid"), and participated once every product is
    approved. A schedule-wise (item wise) bunch is not cancelled by one
    rejected product: it is decided once every product is approved or
    rejected, participated when at least one was approved. Until then, with
    a product still with the analyser or never priced, the bid is open: in
    Bid To Be Participated until its End Date, then missed."""
    needed = _bid_products(opportunity) | set(products)
    decided = [products.get(product, "open") for product in needed]
    if not getattr(opportunity, "schedule_wise", False):
        if "rejected" in decided:
            return "rejected"
        return "participated" if decided and all(value == "approved" for value in decided) else "open"
    if not decided or "open" in decided:
        return "open"
    return "participated" if "approved" in decided else "rejected"


def _undecided_rows(rows):
    """The assignments admin has not decided yet (see _bid_decision): they
    stay in Bid To Be Participated, and once ended are counted as missed."""
    decisions = _product_decisions(row.opportunity.bid_no for row in rows)
    return [row for row in rows
            if _bid_decision(row.opportunity, decisions.get(row.opportunity.bid_no.strip().upper(), {})) == "open"]


# Where a bid's pricing stands, for the user's Bid To Be Participated
# (key, label). A bid stays there until admin approves it.
PRICING_STAGES = {
    "not_started": "Pricing Not Started",
    "draft": "Draft (Not Submitted)",
    "analyser": "With Analyser",
    "admin": "With Admin",
    "re_analyze": "Re-Analyze (With Analyser)",
    "rejected": "Rejected by Admin",
    "approved": "Approved",
}


def _review_stage(status, review_status):
    """Desktop, Workstation and Printer: status plus review_status."""
    if review_status == "approved":
        return "approved"
    if review_status == BID_REJECTED:
        return "rejected"
    if status != "complete":
        return "draft"
    return {"reviewed": "admin", "re-analyze": "re_analyze"}.get(review_status, "analyser")


def _single_status_stage(status):
    """AIO and Toner keep the whole flow in one status field."""
    return {
        "draft": "draft", "submitted": "draft", "complete": "analyser", "analyzed": "admin",
        "rejected": "re_analyze", "re-analyze": "re_analyze", BID_REJECTED: "rejected",
        "approved": "approved", "participated": "approved",
    }.get(status, "draft")


def pricing_stages(bid_nos):
    """{BID NO: stage key} from the product bids made for these bid numbers;
    with several (bunch bids), the one changed last."""
    from ..models import DesktopBid, PrinterBid, WorkstationBid
    from .Aio import AioBid, _ensure_table as ensure_aio_table
    from .Toner import TonerBid, _ensure_table as ensure_toner_table

    wanted = {str(value or "").strip() for value in bid_nos} - {""}
    if not wanted:
        return {}
    ensure_aio_table()
    ensure_toner_table()
    latest = {}
    sources = (
        (DesktopBid, lambda bid: _review_stage(bid.status, bid.review_status)),
        (WorkstationBid, lambda bid: _review_stage(bid.status, bid.review_status)),
        (PrinterBid, lambda bid: _review_stage(bid.status, bid.review_status)),
        (AioBid, lambda bid: _single_status_stage(bid.status)),
        (TonerBid, lambda bid: _single_status_stage(bid.status)),
    )
    for model, stage_of in sources:
        for bid in _matching_bid_nos(model.objects.all(), wanted):
            key = str(bid.bid_no).strip().upper()
            changed = getattr(bid, "updated_at", None) or getattr(bid, "created_at", None)
            stamp = changed.timestamp() if changed else 0
            if key not in latest or stamp >= latest[key][0]:
                latest[key] = (stamp, stage_of(bid))
    return {key: stage for key, (_, stage) in latest.items()}


def with_pricing_stage(data_rows):
    """Adds "pricing_stage" {key, label} to each row."""
    stages = pricing_stages(row["bid_no"] for row in data_rows)
    for row in data_rows:
        key = stages.get(row["bid_no"].strip().upper(), "not_started")
        row["pricing_stage"] = {"key": key, "label": PRICING_STAGES[key]}
    return data_rows


def user_visible_assignments(user=None, ended=False):
    """A user's Bid To Be Participated: their assignments whose End Date has
    not passed (ended=True: has passed) and which admin has not decided yet
    (see _undecided_rows). A bid cancelled on GeM is on no list."""
    latest_action = GemBidAssignmentHistory.objects.filter(assignment_id=OuterRef("pk")).order_by("-changed_at", "-id").values("action")[:1]
    queryset = (
        GemBidAssignment.objects.select_related("opportunity", "assigned_to", "assigned_by")
        .annotate(last_assignment_action=Subquery(latest_action))
        .filter(**{f"opportunity__end_date__{'lte' if ended else 'gt'}": timezone.now()})
        .filter(opportunity__gem_cancelled_at__isnull=True)
        .filter(Q(hidden_for_user=False) | Q(hidden_for_user=True, last_assignment_action="auto_completed_after_bid_submission"))
        .exclude(status="skipped")
    )
    if user is not None:
        queryset = queryset.filter(assigned_to=user)
    rows = list(queryset)
    return _undecided_rows(rows)


# A product bid in one of these states is still with the user; any later
# state means the user sent it to the analyser.
WITH_USER_STATUSES = {"draft", "configured", "submitted"}


def _sent_to_analyser_bid_nos(bid_nos):
    """Of these bid numbers, the ones whose pricing the user already sent to
    the analyser in any product, upper-cased and stripped."""
    from ..models import DesktopBid, PrinterBid, UpsBid, WorkstationBid
    from .Aio import AioBid, _ensure_table as ensure_aio_table
    from .Toner import TonerBid, _ensure_table as ensure_toner_table

    wanted = {str(value or "").strip() for value in bid_nos} - {""}
    if not wanted:
        return set()
    ensure_aio_table()
    ensure_toner_table()
    sent = set()
    for model in (DesktopBid, WorkstationBid, PrinterBid, AioBid, TonerBid, UpsBid):
        rows = _matching_bid_nos(model.objects.exclude(status__in=WITH_USER_STATUSES), wanted)
        sent.update(str(bid_no).strip().upper() for bid_no in rows.values_list("bid_no", flat=True))
    return sent


def active_assignments(user=None):
    """Total Post-Bid Assignments (Active), the user's Bids Assigned to User
    card and their Bid To Be Participated list: bids assigned to a user whose
    End Date has not passed, which the user has neither participated in nor
    sent to the analyser, and which are not waiting on a representation (those
    are on the Representation page)."""
    rows = [row for row in user_visible_assignments(user)
            if row.status != "participated" and not representation_pending(row)]
    sent = _sent_to_analyser_bid_nos(row.opportunity.bid_no for row in rows)
    return [row for row in rows if str(row.opportunity.bid_no or "").strip().upper() not in sent]


# Bids Missed counts only bids whose End Date falls on or after this
# moment (15 Dec 2026, 4:00 PM IST); older ones are not counted.
MISSED_FROM = datetime(2026, 12, 15, 16, 0, tzinfo=dt_timezone(timedelta(hours=5, minutes=30)))


def _reanalyse_bid_nos(bid_nos):
    """Of these bid numbers, the ones with a pricing now sent back for
    re-analysis in any product, upper-cased and stripped."""
    from ..models import DesktopBid, PrinterBid, UpsBid, WorkstationBid
    from .Aio import AioBid, _ensure_table as ensure_aio_table
    from .Toner import TonerBid, _ensure_table as ensure_toner_table

    wanted = {str(value or "").strip() for value in bid_nos} - {""}
    if not wanted:
        return set()
    ensure_aio_table()
    ensure_toner_table()
    return {
        str(bid_no).strip().upper()
        for model, field in ((DesktopBid, "review_status"), (WorkstationBid, "review_status"), (PrinterBid, "review_status"),
                             (AioBid, "status"), (TonerBid, "status"), (UpsBid, "status"))
        for bid_no in _matching_bid_nos(model.objects.filter(**{f"{field}__in": ["re-analyze", "rejected"]}), wanted)
        .values_list("bid_no", flat=True)
    }


def missed_assignments():
    """Assigned bids whose End Date passed without being participated
    nor decided by admin (see _undecided_rows): the bid was missed. A bid
    approved once and then sent back for re-analysis keeps its "participated"
    status, but was missed too if it ended there. A representation bid is never
    missed, replied or not: it stays on that page (ended_on_representation)."""
    rows = list(
        GemBidAssignment.objects.select_related("opportunity", "assigned_to", "assigned_by")
        .filter(opportunity__end_date__lte=timezone.now(), opportunity__end_date__gte=MISSED_FROM)
        .filter(opportunity__gem_cancelled_at__isnull=True)
        .exclude(status="skipped")
    )
    number = lambda row: str(row.opportunity.bid_no or "").strip().upper()
    participated = {number(row) for row in rows if getattr(row, "status", "") == "participated"}
    left_out = participated - _reanalyse_bid_nos(participated)
    return _undecided_rows([row for row in rows if number(row) not in left_out and not ended_on_representation(row)])


def _category(value):
    item = str(value or "").lower()
    matches = {
        "printer": bool(re.search(r"printer|multifunction|\bmfp\b", item)),
        "aio": bool(re.search(r"all[ -]*in[ -]*one|\baio\b", item)),
        "workstation": "workstation" in item,
        "high_end_desktop": bool(re.search(r"high[ -]*(?:end|level)[^,;]*desktop|advanced[ -]*desktop", item)),
        "entry_mid_desktop": bool(re.search(r"(?:entry|mid(?:dle)?)[^,;]*desktop", item)),
        "toner": bool(re.search(r"toner|cartridge", item)),
    }
    found = [key for key, matched in matches.items() if matched]
    if re.search(r"bunch|\bboq\b", item) or len(found) > 1 or "," in item:
        return "bunch_bid"
    if found:
        return found[0]
    return "entry_mid_desktop" if "desktop computer" in item else "other"


def matches_product(product_type, product_name, wanted):
    """Whether a bid belongs to a dashboard product choice: "all", "bunch_bid"
    (a bid holding several products, told by its item list, since a bunch is
    saved under its main product type) or one product type."""
    if wanted in ("", "all"):
        return True
    if wanted == "bunch_bid":
        return _category(product_name) == "bunch_bid"
    return product_type == wanted


def assignment_matches_product(row, wanted):
    if wanted in ("", "all"):
        return True
    if wanted != "bunch_bid":
        return row.opportunity.product_type == wanted
    return matches_product(row.opportunity.product_type, row.opportunity.product_name, wanted)


def _assignment_data(row):
    opportunity = row.opportunity
    return {
        "id": row.id,
        "opportunity_id": opportunity.id,
        "bid_no": opportunity.bid_no,
        "item": opportunity.product_name,
        "product_type": opportunity.product_type,
        "schedule_wise": opportunity.schedule_wise,
        "category": _category(opportunity.product_name),
        "bid_date": opportunity.bid_date.isoformat() if opportunity.bid_date else "",
        "end_date": opportunity.end_date.isoformat() if opportunity.end_date else "",
        "pdf_url": opportunity.pdf_url,
        **corrigendum_data(opportunity),
        "end_date_extended": opportunity.end_date_extended_at is not None,
        "previous_end_date": opportunity.previous_end_date.isoformat() if opportunity.previous_end_date else "",
        "assigned_to": {"id": row.assigned_to_id, "username": row.assigned_to.username, "email": row.assigned_to.email},
        "assigned_by": row.assigned_by.username,
        "status": row.status,
        "assigned_at": row.assigned_at.isoformat(),
        "updated_at": row.updated_at.isoformat(),
        "representation_marked": row.representation_marked_at is not None,
        "representation_marked_at": row.representation_marked_at.isoformat() if row.representation_marked_at else "",
        "representation_reason": row.representation_reason,
        # Back in Bid To Be Participated after the representation: a reply was
        # published on GeM, or admin sent it back to the bidder.
        "representation_returned": row.representation_returned_at is not None,
        "representation_returned_at": row.representation_returned_at.isoformat() if row.representation_returned_at else "",
        "representation_replies": [item for item in row.representation_replies or [] if isinstance(item, dict)],
    }


def representation_pending(row):
    """On the Representation page (user) and Representation Bids (admin):
    marked, not back in Bid To Be Participated and not rejected."""
    return (row.representation_marked_at is not None and row.representation_returned_at is None
            and row.status != "skipped")


def ended_on_representation(row):
    """An ended bid kept on the Representation page, never in Bids Missed: it
    was there when its End Date passed, or GeM's reply had sent it back to Bid
    To Be Participated and it was not participated. A bid admin sent back
    without a reply is an ordinary one again."""
    if getattr(row, "representation_marked_at", None) is None:
        return False
    if row.representation_returned_at is None or row.representation_returned_at >= row.opportunity.end_date:
        return True
    return representation_replied(row) and row.status != "participated"


def user_representation_assignments(user):
    """The user's Representation page: bids waiting on a representation. A
    bid whose End Date passes there stays there, also when its reply comes
    after that (Bid To Be Participated lists no ended bid)."""
    ended = [row for row in user_visible_assignments(user, ended=True) if ended_on_representation(row)]
    return [row for row in user_visible_assignments(user) if representation_pending(row)] + ended


def representation_pending_for_admin(data_rows):
    """Admin sees only the marked bids still waiting: no reply published yet
    and not sent back or cancelled. A replied bid goes to its user only."""
    return [row for row in data_rows
            if row.get("representation_marked") and not row.get("representation_returned") and row.get("status") != "skipped"]


def gem_filed_bid_nos(bid_nos):
    """Of these bids, the ones (upper case) the My Representation scan found
    representations for on GeM: filed even if the sheet does not say so."""
    keys = {str(bid_no or "").strip().upper() for bid_no in bid_nos if bid_no}
    if not keys:
        return set()
    query = Q()
    for key in keys:
        query |= Q(bid_no__iexact=key)
    return {
        result.bid_no.strip().upper()
        for result in GemRepresentationResult.objects.filter(query).only("bid_no", "representations")
        if any(isinstance(row, dict) and row.get("representation") for row in result.representations or [])
    }


def with_representation(data_rows):
    """Adds "representation" to marked bids: whether a representation was
    filed (the representation Google Sheet says FILED for the bid, on any
    tab, or GeM's My Representations shows one) and how many replies GeM
    has published."""
    marked = [row for row in data_rows if row.get("representation_marked")]
    if not marked:
        return data_rows
    sheet, sheet_ok = sheet_rows()
    on_gem = gem_filed_bid_nos(row["bid_no"] for row in marked)
    for row in marked:
        key = row["bid_no"].strip().upper()
        sheet_row = sheet.get(key) or {}
        filed_on_gem = key in on_gem and not sheet_row.get("filed")
        row["representation"] = {
            "filed": bool(sheet_row.get("filed")) or key in on_gem,
            "in_sheet": bool(sheet_row) or filed_on_gem,
            "sheet_status": "Filed: found in GeM My Representations" if filed_on_gem else sheet_row.get("status", ""),
            "sheet_tab": "" if filed_on_gem else sheet_row.get("tab", ""),
            "sheet_read": sheet_ok,
            "replies": len(row.get("representation_replies") or []),
        }
    return data_rows


def representation_replied(row):
    """Back with the user because GeM published a reply (not sent back by
    admin): later replies on the bid are still added to it."""
    return (row.representation_marked_at is not None and row.representation_returned_at is not None
            and row.status != "skipped" and bool(row.representation_replies))


# An ended bid is still looked up on GeM this long, for a late extension.
ENDED_SCAN_DAYS = 15
# A bid not on GeM before its End Date counts as cancelled after this many
# scans in a row, each at least this long after the last one counted.
CANCELLED_AFTER_SCANS = 3
MISSING_SCAN_GAP = timedelta(minutes=45)


def save_bid_statuses(bids):
    """What the Representation Replies scan saw of each marked bid on GeM's
    All Bids: {"bid_no", "found", "end_date"} (End Date from the bid's card;
    the PDF keeps the original one after an extension).

    Listed under GeM's "Cancelled Bids/RA" ("cancelled": true): cancelled.
    Found with a later End Date: extended, the new date is saved. Not found
    before its End Date in CANCELLED_AFTER_SCANS scans: cancelled on GeM. After
    the End Date "not found" proves nothing, as GeM's list drops ended bids.
    A cancelled bid that is found again is live again."""
    extended, cancelled = [], []
    now = timezone.now()
    with transaction.atomic():
        for item in bids if isinstance(bids, list) else []:
            if not isinstance(item, dict):
                continue
            row = GemBidOpportunity.objects.select_for_update().filter(
                bid_no__iexact=str(item.get("bid_no", "")).strip(), assignment__representation_marked_at__isnull=False,
            ).first()
            if row is None:
                continue
            if item.get("found") is True:
                row.gem_missing_scans, row.gem_missing_at, row.gem_cancelled_at = 0, None, None
                end_date = _date(item.get("end_date"))
                if (end_date and now < end_date <= now + timedelta(days=365)
                        and (row.end_date is None or end_date > row.end_date)):
                    if row.end_date:
                        row.previous_end_date, row.end_date_extended_at = row.end_date, now
                        extended.append(row.bid_no)
                    row.end_date = end_date
                    GemRepresentationResult.objects.filter(bid_no__iexact=row.bid_no.strip()).update(end_date=end_date)
            elif item.get("cancelled") is True:
                if row.gem_cancelled_at:
                    continue
                row.gem_cancelled_at, row.gem_missing_scans = now, 0
                cancelled.append(row.bid_no)
            elif item.get("found") is False and not row.gem_cancelled_at and row.end_date and row.end_date > now:
                if row.gem_missing_at and now - row.gem_missing_at < MISSING_SCAN_GAP:
                    continue
                row.gem_missing_scans += 1
                row.gem_missing_at = now
                if row.gem_missing_scans >= CANCELLED_AFTER_SCANS:
                    row.gem_cancelled_at = now
                    cancelled.append(row.bid_no)
            else:
                continue
            row.save()
    return {"extended": extended, "cancelled": cancelled}


def reply_pending_bid_nos():
    """Bids the Representation Replies scan reads: every marked bid not
    ended, or ended in the last ENDED_SCAN_DAYS (GeM can extend it late; these
    are read last), still waiting or already replied (so every later reply is saved
    too). GeM's public All Bids page shows the replies without a login, so a
    bid is read even when the representation sheet has no FILED row for it:
    a representation filed but not written in the sheet never misses its
    reply. Waiting bids first; within them FILED (sheet or GeM's My
    Representations) first, then bids the sheet does not list, then the
    ones it says were not filed."""
    sheet, _ = sheet_rows()
    rows = [
        row for row in GemBidAssignment.objects.select_related("opportunity")
        .filter(representation_marked_at__isnull=False)
        .exclude(status="skipped")
        .filter(Q(opportunity__end_date__isnull=True)
                | Q(opportunity__end_date__gt=timezone.now() - timedelta(days=ENDED_SCAN_DAYS)))
        .order_by("representation_marked_at")
        if representation_pending(row) or representation_replied(row)
    ]
    on_gem = gem_filed_bid_nos(row.opportunity.bid_no for row in rows)

    def filing(row):
        key = row.opportunity.bid_no.strip().upper()
        entry = sheet.get(key)
        if (entry or {}).get("filed") or key in on_gem:
            return 0
        return 1 if entry is None else 2

    now = timezone.now()
    has_ended = lambda row: bool(getattr(row.opportunity, "end_date", None) and row.opportunity.end_date <= now)
    rows.sort(key=lambda row: (has_ended(row), row.representation_returned_at is not None, filing(row)))
    bid_nos, seen = [], set()
    for row in rows:
        key = row.opportunity.bid_no.strip().upper()
        if key not in seen:
            seen.add(key)
            bid_nos.append(row.opportunity.bid_no)
    return bid_nos


def _reply_key(row):
    """The same reply, whichever scan read it: the start of its query and the
    reply, letters and digits only (the section is named differently by the
    My Representation scan and GeM's reply page)."""
    simple = lambda value: re.sub(r"[^a-z0-9]+", "", str(value or "").lower())
    return simple(row.get("query"))[:60], simple(row.get("reply"))


def save_published_replies(results, changed_by):
    """Saves every reply GeM published on a marked bid. A waiting bid with a
    reply goes back to its user's Bid To Be Participated; on a bid already
    back with a reply, replies not saved yet are added to it."""
    saved, bids, missing, unchanged = 0, [], [], []
    with transaction.atomic():
        for item in results if isinstance(results, list) else []:
            if not isinstance(item, dict):
                continue
            bid_no = str(item.get("bid_no", "")).strip()
            published_on = str(item.get("published_on", "")).strip()
            rows = [
                {
                    "section": str(row.get("section", "")).strip(),
                    "query": str(row.get("query", "")).strip(),
                    "reply": str(row.get("reply", "")).strip(),
                    "published_on": published_on,
                }
                for row in item.get("rows") or [] if isinstance(row, dict) and str(row.get("reply", "")).strip()
            ]
            assignments = [
                row for row in GemBidAssignment.objects.select_for_update().select_related("assigned_to")
                .filter(opportunity__bid_no__iexact=bid_no)
                if representation_pending(row) or representation_replied(row)
            ]
            if not assignments:
                missing.append(bid_no)
                continue
            if not rows:
                continue
            added_here = 0
            for assignment in assignments:
                if representation_pending(assignment):
                    new_rows, action = rows, "representation_reply_received"
                    assignment.representation_replies = rows
                    assignment.representation_returned_at = timezone.now()
                    fields = ["representation_replies", "representation_returned_at", "updated_at"]
                else:
                    existing = [row for row in assignment.representation_replies or [] if isinstance(row, dict)]
                    known = {_reply_key(row) for row in existing}
                    new_rows = [row for row in rows if _reply_key(row) not in known]
                    if not new_rows:
                        continue
                    action = "representation_reply_added"
                    assignment.representation_replies = existing + new_rows
                    fields = ["representation_replies", "updated_at"]
                assignment.save(update_fields=fields)
                GemBidAssignmentHistory.objects.create(
                    assignment=assignment, action=action,
                    from_user=assignment.assigned_to, to_user=assignment.assigned_to,
                    old_status=assignment.status, new_status=assignment.status,
                    changed_by=changed_by,
                )
                added_here = max(added_here, len(new_rows))
            if added_here:
                saved += added_here
                bids.append(bid_no)
            else:
                unchanged.append(bid_no)
    return {"replies": saved, "bid_numbers": bids, "missing": missing, "unchanged": unchanged}


def sync_my_representation_replies(changed_by):
    """A reply the My Representation scan saved (Post Bid > My Representation)
    also reaches the user: the waiting marked bid gets the replies and goes
    back to its user's Bid To Be Participated, as with the reply scan.
    Returns how many bids got a reply."""
    pending = [
        row for row in GemBidAssignment.objects.select_related("opportunity")
        .filter(representation_marked_at__isnull=False)
        .exclude(status="skipped")
        if representation_pending(row) or representation_replied(row)
    ]
    keys = {row.opportunity.bid_no.strip().upper() for row in pending}
    if not keys:
        return 0
    query = Q()
    for key in keys:
        query |= Q(bid_no__iexact=key)
    results = []
    for result in GemRepresentationResult.objects.filter(query):
        rows = [row for row in result.representations or []
                if isinstance(row, dict) and str(row.get("reply", "")).strip()]
        if not rows:
            continue
        results.append({
            "bid_no": result.bid_no,
            "published_on": next((str(row.get("reply_published_on", "")) for row in rows
                                  if row.get("reply_published_on")), ""),
            "rows": [{"section": row.get("bid_section", ""), "query": row.get("representation", ""),
                      "reply": row.get("reply", "")} for row in rows],
        })
    if not results:
        return 0
    return len(save_published_replies(results, changed_by)["bid_numbers"])


@csrf_exempt
@require_http_methods(["GET", "POST"])
def gem_bid_assignments(request):
    user, error = _require_role(request, {"admin", "user", "management"})
    if error:
        return error

    if request.method == "GET":
        if user.role == "user" and not request.GET.get("status"):
            # A bid the user sent "For Representation" leaves Bid To Be
            # Participated and shows on their Representation page instead
            # (?representation=1) until a reply comes or admin sends it back.
            want_pending = request.GET.get("representation") == "1"
            sync_my_representation_replies(user)
            # Bid To Be Participated lists exactly what the Bids Assigned to
            # User card counts (active_assignments).
            rows = (user_representation_assignments(user)
                    if want_pending else active_assignments(user))
            results = with_representation([_assignment_data(row) for row in rows])
            if not want_pending:
                # Bid To Be Participated: where each bid's pricing stands.
                results = with_pricing_stage(results)
            # Users see only that a reply came; the reply is read in Post Bid.
            for row in results:
                row["representation_reply_count"] = len(row.get("representation_replies") or [])
                row["representation_replies"] = []
            if not want_pending:
                # Whether the bid details Google Sheet has the bid yet: its
                # Participate button then fills Step 1 from the sheet.
                try:
                    in_sheet = sheet_bids()
                except Exception:
                    in_sheet = None
                for row in results:
                    row["in_sheet"] = None if in_sheet is None else _bid_key(row.get("bid_no")) in in_sheet
            return JsonResponse({"employees": [], "results": results})
        assignments = GemBidAssignment.objects.select_related("opportunity", "assigned_to", "assigned_by")
        if user.role == "user":
            assignments = assignments.filter(assigned_to=user, hidden_for_user=False)
        elif user.role == "admin":
            assignments = assignments.filter(hidden_for_admin=False)
        elif user.role == "management":
            assignments = assignments.filter(hidden_for_management=False)
        status = request.GET.get("status", "").strip()
        if status in VALID_STATUSES:
            assignments = assignments.filter(status=status)
        elif user.role == "user":
            assignments = assignments.exclude(status="skipped")
        employee_id = request.GET.get("employee", "").strip()
        if employee_id.isdigit() and user.role in ("admin", "management"):
            assignments = assignments.filter(assigned_to_id=int(employee_id))
        # ?active=1 (the Total Post-Bid Assignments (Active) page): only the
        # bids that card counts, see active_assignments.
        active_only = request.GET.get("active") == "1" and user.role in ("admin", "management")
        active_rows = active_assignments() if active_only else []
        if active_only:
            assignments = assignments.filter(pk__in=[row.pk for row in active_rows])

        employees = []
        if user.role in ("admin", "management"):
            employees = list(User.objects.filter(role="user").order_by("username", "id").values("id", "username", "email"))
            employee_counts = Counter(
                row.assigned_to_id for row in active_rows if not row.hidden_for_admin
            ) if active_only else Counter(
                GemBidAssignment.objects.exclude(status__in=FINAL_STATUSES)
                .values_list("assigned_to_id", flat=True)
            )
            for employee in employees:
                employee["active_count"] = employee_counts.get(employee["id"], 0)
        return JsonResponse({
            "employees": employees,
            "results": with_representation([_assignment_data(row) for row in assignments[:5000]]),
        })

    try:
        body = json.loads(request.body or "{}")
    except (TypeError, ValueError):
        return JsonResponse({"error": "Invalid JSON payload."}, status=400)
    action = str(body.get("action") or "assign")

    if action == "assign":
        if user.role not in ("admin", "management"):
            return JsonResponse({"error": "Only an admin or management can assign bids."}, status=403)
        opportunity_ids = list(dict.fromkeys(body.get("opportunity_ids") or []))
        if not opportunity_ids:
            return JsonResponse({"error": "Select at least one bid."}, status=400)
        employee = User.objects.filter(id=body.get("assigned_to"), role="user").first()
        if not employee:
            return JsonResponse({"error": "Select a valid user."}, status=400)
        now = timezone.localtime()
        with transaction.atomic():
            opportunities = list(GemBidOpportunity.objects.select_for_update().filter(
                id__in=opportunity_ids, is_deleted=False, assignment__isnull=True, end_date__gt=now,
            ))
            if len(opportunities) != len(opportunity_ids):
                return JsonResponse({"error": "One or more bids are expired or already assigned. Refresh and try again."}, status=409)
            GemBidAssignment.objects.bulk_create([
                GemBidAssignment(opportunity=opportunity, assigned_to=employee, assigned_by=user)
                for opportunity in opportunities
            ], batch_size=500)
            created = list(GemBidAssignment.objects.filter(
                opportunity_id__in=opportunity_ids
            ))
            GemBidAssignmentHistory.objects.bulk_create([
                GemBidAssignmentHistory(
                    assignment=assignment, action="assigned", to_user=employee,
                    new_status="assigned", changed_by=user,
                ) for assignment in created
            ], batch_size=500)
        return JsonResponse({"assigned": len(created), "assignment_ids": [row.id for row in created]})

    if action == "bulk_hide":
        assignment_ids = list(dict.fromkeys(body.get("assignment_ids") or []))
        if not assignment_ids or len(assignment_ids) > 200:
            return JsonResponse({"error": "Select between 1 and 200 bids."}, status=400)
        rows = GemBidAssignment.objects.select_related("assigned_to").filter(id__in=assignment_ids)
        if user.role == "user":
            rows = rows.filter(assigned_to=user)
        rows = list(rows)
        if len(rows) != len(assignment_ids):
            return JsonResponse({"error": "One or more selected bids are not available to this account."}, status=403)
        field = {
            "user": "hidden_for_user",
            "analyser": "hidden_for_analyser",
            "admin": "hidden_for_admin",
            "management": "hidden_for_management",
        }[user.role]
        now = timezone.now()
        with transaction.atomic():
            GemBidAssignment.objects.filter(id__in=assignment_ids).update(**{field: True, "updated_at": now})
            GemBidAssignmentHistory.objects.bulk_create([
                GemBidAssignmentHistory(
                    assignment=row, action=f"hidden_by_{user.role}",
                    from_user=row.assigned_to, to_user=row.assigned_to,
                    old_status=row.status, new_status=row.status, changed_by=user,
                ) for row in rows
            ])
        return JsonResponse({"hidden": len(rows)})

    assignment = GemBidAssignment.objects.select_related("assigned_to").filter(id=body.get("assignment_id")).first()
    if not assignment:
        return JsonResponse({"error": "Assignment not found."}, status=404)
    if user.role == "user" and assignment.assigned_to_id != user.id:
        return JsonResponse({"error": "This bid is assigned to another user."}, status=403)

    if action == "status":
        if user.role != "user":
            return JsonResponse({"error": "Only the assigned user can update participation status."}, status=403)
        new_status = str(body.get("status") or "")
        if new_status not in VALID_STATUSES:
            return JsonResponse({"error": "Invalid assignment status."}, status=400)
        old_status = assignment.status
        assignment.status = new_status
        assignment.completed_at = timezone.now() if new_status in FINAL_STATUSES else None
        assignment.save(update_fields=["status", "completed_at", "updated_at"])
        GemBidAssignmentHistory.objects.create(
            assignment=assignment, action="status_changed", from_user=assignment.assigned_to,
            to_user=assignment.assigned_to, old_status=old_status, new_status=new_status, changed_by=user,
        )
        return JsonResponse({"updated": True})

    if action == "representation":
        # Only the user the bid is assigned to marks it for representation.
        if user.role != "user":
            return JsonResponse({"error": "Only the assigned user can mark a bid for representation."}, status=403)
        marked = bool(body.get("marked", True))
        if marked == (assignment.representation_marked_at is not None):
            return JsonResponse({"updated": False, "representation_marked": marked})
        reason = str(body.get("reason") or "").strip()
        if marked and not reason:
            return JsonResponse({"error": "Write why this bid needs a representation."}, status=400)
        if len(reason) > 2000:
            return JsonResponse({"error": "Keep the reason under 2000 characters."}, status=400)
        assignment.representation_marked_at = timezone.now() if marked else None
        assignment.representation_reason = reason if marked else ""
        assignment.save(update_fields=["representation_marked_at", "representation_reason", "updated_at"])
        GemBidAssignmentHistory.objects.create(
            assignment=assignment,
            action="marked_for_representation" if marked else "unmarked_for_representation",
            from_user=assignment.assigned_to, to_user=assignment.assigned_to,
            old_status=assignment.status, new_status=assignment.status, changed_by=user,
        )
        data = with_representation([_assignment_data(assignment)])[0]
        return JsonResponse({"updated": True, "representation_marked": marked, "result": data})

    if action in ("representation_send", "representation_reject"):
        # Admin decides on a bid still waiting on its representation: back to
        # the bidder's Bid To Be Participated, or rejected (closed).
        if user.role not in ("admin", "management"):
            return JsonResponse({"error": "Only an admin or management can do this."}, status=403)
        if not representation_pending(assignment):
            return JsonResponse({"error": "This bid can no longer be changed here. Refresh and try again."}, status=409)
        if action == "representation_reject":
            # Cancel Bid deletes the bid: its assignment, history and saved
            # representation data. The opportunity row stays only as a
            # deleted marker, so a later GeM scan does not bring it back.
            # What the bid was and why it was cancelled are kept for the
            # Representation Cancel Bid page.
            reason = str(body.get("reason") or "").strip()[:2000]
            if not reason:
                return JsonResponse({"error": "Write why this bid is being cancelled."}, status=400)
            opportunity = assignment.opportunity
            with transaction.atomic():
                GemRepresentationCancellation.objects.create(
                    bid_no=opportunity.bid_no.strip(),
                    product_type=opportunity.product_type or "",
                    item=(opportunity.product_name or "")[:500],
                    department=opportunity.department or "",
                    bid_date=opportunity.bid_date,
                    end_date=opportunity.end_date,
                    pdf_url=opportunity.pdf_url or "",
                    assigned_to=assignment.assigned_to.username,
                    representation_marked_at=assignment.representation_marked_at,
                    representation_reason=assignment.representation_reason or "",
                    reason=reason,
                    cancelled_by=user.username,
                )
                GemRepresentationResult.objects.filter(bid_no__iexact=opportunity.bid_no.strip()).delete()
                assignment.delete()
                GemBidOpportunity.objects.filter(id=opportunity.id).update(is_deleted=True)
            return JsonResponse({"updated": True, "deleted": True})
        old_status = assignment.status
        assignment.representation_returned_at = timezone.now()
        assignment.save(update_fields=["representation_returned_at", "updated_at"])
        GemBidAssignmentHistory.objects.create(
            assignment=assignment, action="representation_sent_to_bidder",
            from_user=assignment.assigned_to, to_user=assignment.assigned_to,
            old_status=old_status, new_status=assignment.status, changed_by=user,
        )
        return JsonResponse({"updated": True})

    if action == "hide":
        field = {
            "user": "hidden_for_user",
            "analyser": "hidden_for_analyser",
            "admin": "hidden_for_admin",
            "management": "hidden_for_management",
        }[user.role]
        setattr(assignment, field, True)
        assignment.save(update_fields=[field, "updated_at"])
        GemBidAssignmentHistory.objects.create(
            assignment=assignment, action=f"hidden_by_{user.role}",
            from_user=assignment.assigned_to, to_user=assignment.assigned_to,
            old_status=assignment.status, new_status=assignment.status, changed_by=user,
        )
        return JsonResponse({"hidden": True})

    if action == "reassign" and user.role in ("admin", "management"):
        employee = User.objects.filter(id=body.get("assigned_to"), role="user").first()
        if not employee:
            return JsonResponse({"error": "Select a valid user."}, status=400)
        previous = assignment.assigned_to
        previous_status = assignment.status
        assignment.assigned_to = employee
        assignment.status = "assigned"
        assignment.completed_at = None
        assignment.save(update_fields=["assigned_to", "status", "completed_at", "updated_at"])
        GemBidAssignmentHistory.objects.create(
            assignment=assignment, action="reassigned", from_user=previous, to_user=employee,
            old_status=previous_status, new_status="assigned", changed_by=user,
        )
        return JsonResponse({"updated": True})

    return JsonResponse({"error": "Unsupported action."}, status=400)


def representation_rows(queryset):
    """Marked-for-representation assignments as data rows, each with its
    filed status (representation sheet) and the replies GeM published. An
    ended bid stays until admin cancels it or decides its pricing, as on the
    user's Representation page; one cancelled on GeM is left out."""
    rows = list(
        queryset.select_related("opportunity", "assigned_to", "assigned_by")
        .filter(representation_marked_at__isnull=False, opportunity__gem_cancelled_at__isnull=True)
        .order_by("-representation_marked_at")
    )
    now = timezone.now()
    ended = [row for row in rows if row.opportunity.end_date and row.opportunity.end_date <= now]
    decided = {row.pk for row in ended} - {row.pk for row in _undecided_rows(ended)}
    rows = [row for row in rows if row.pk not in decided]
    data_rows = with_representation([_assignment_data(row) for row in rows])
    for source, row in zip(rows, data_rows):
        row["department"] = source.opportunity.department or ""
    return data_rows


def _representation_response(data_rows):
    return JsonResponse({"results": data_rows})


def _cancellation_data(row):
    stamp = lambda value: value.isoformat() if value else ""
    return {
        "id": row.id,
        "bid_no": row.bid_no,
        "product_type": row.product_type,
        "item": row.item,
        "department": row.department,
        "bid_date": stamp(row.bid_date),
        "end_date": stamp(row.end_date),
        "pdf_url": row.pdf_url,
        "assigned_to": row.assigned_to,
        "representation_marked_at": stamp(row.representation_marked_at),
        "representation_reason": row.representation_reason,
        "reason": row.reason,
        "cancelled_by": row.cancelled_by,
        "cancelled_at": stamp(row.cancelled_at),
    }


def _gem_cancellation_data(row):
    """A marked bid cancelled on GeM itself, as a row of the same page. Its
    assignment is kept, so it comes back if GeM shows the bid again."""
    data = _assignment_data(row)
    return {
        **{key: data[key] for key in ("bid_no", "product_type", "item", "bid_date", "end_date", "pdf_url",
                                      "representation_marked_at", "representation_reason")},
        "id": f"gem-{row.id}", "on_gem": True,
        "department": row.opportunity.department or "",
        "assigned_to": row.assigned_to.username,
        "reason": (f"Cancelled on GeM: the bid was not found on GeM's All Bids in {CANCELLED_AFTER_SCANS} scans in a row before its End Date."
                   if row.opportunity.gem_missing_scans else "Cancelled on GeM: GeM lists this bid under Cancelled Bids/RA."),
        "cancelled_by": "GeM", "cancelled_at": row.opportunity.gem_cancelled_at.isoformat(),
    }


def gem_cancelled_assignments():
    return (GemBidAssignment.objects.select_related("opportunity", "assigned_to", "assigned_by")
            .filter(representation_marked_at__isnull=False, opportunity__gem_cancelled_at__isnull=False)
            .exclude(status="skipped"))


def revive_cancelled_bid(cancellation, revived_by):
    """Revival: undoes Cancel Bid. The bid is live again and assigned to the
    same user, marked for representation at the same time with the same
    reason, so it is back with admin in Representation Bids. The cancelled
    record is removed. Returns an error text, or "" when revived."""
    end_date = cancellation.end_date
    if end_date and end_date <= timezone.now():
        return "This bid's End Date has passed, so it cannot be revived."
    assignee = (User.objects.filter(username=cancellation.assigned_to, role="user").first()
                or User.objects.filter(username=cancellation.assigned_to).first())
    if assignee is None:
        return f"User {cancellation.assigned_to} no longer exists, so the bid cannot be revived."
    with transaction.atomic():
        opportunity = GemBidOpportunity.objects.filter(bid_no__iexact=cancellation.bid_no.strip()).first()
        if opportunity is None:
            opportunity = GemBidOpportunity.objects.create(
                bid_no=cancellation.bid_no.strip(), bid_date=cancellation.bid_date, end_date=end_date,
                product_name=cancellation.item, department=cancellation.department,
                product_type=cancellation.product_type, pdf_url=cancellation.pdf_url,
            )
        elif GemBidAssignment.objects.filter(opportunity=opportunity).exists():
            return "This bid is already assigned again, so it cannot be revived."
        else:
            opportunity.is_deleted = False
            opportunity.save(update_fields=["is_deleted"])
        assignment = GemBidAssignment.objects.create(
            opportunity=opportunity, assigned_to=assignee, assigned_by=revived_by,
            representation_marked_at=cancellation.representation_marked_at or timezone.now(),
            representation_reason=cancellation.representation_reason,
        )
        GemBidAssignmentHistory.objects.create(
            assignment=assignment, action="representation_revived", from_user=assignee, to_user=assignee,
            old_status="", new_status=assignment.status, changed_by=revived_by,
        )
        cancellation.delete()
    return ""


@csrf_exempt
@require_http_methods(["GET", "POST"])
def admin_representation_cancellations(request):
    """Bids admin cancelled from Representation Bids and marked bids cancelled
    on GeM, newest first, each with the reason. POST {"action": "revive", "id"}: Revival."""
    user, error = _require_role(request, {"admin", "management"})
    if error:
        return error
    if request.method == "POST":
        try:
            body = json.loads(request.body or "{}")
        except (TypeError, ValueError):
            return JsonResponse({"error": "Invalid JSON payload."}, status=400)
        if body.get("action") != "revive":
            return JsonResponse({"error": "Unknown action."}, status=400)
        if str(body.get("id")).startswith("gem-"):
            number = str(body["id"])[len("gem-"):]
            row = gem_cancelled_assignments().filter(id=number).first() if number.isdigit() else None
            if row is None:
                return JsonResponse({"error": "This bid was already revived. Refresh the page."}, status=404)
            GemBidOpportunity.objects.filter(id=row.opportunity_id).update(
                gem_cancelled_at=None, gem_missing_scans=0, gem_missing_at=None)
            return JsonResponse({"revived": True})
        cancellation = GemRepresentationCancellation.objects.filter(id=body.get("id")).first()
        if cancellation is None:
            return JsonResponse({"error": "This bid was already revived. Refresh the page."}, status=404)
        problem = revive_cancelled_bid(cancellation, user)
        if problem:
            return JsonResponse({"error": problem}, status=409)
        return JsonResponse({"revived": True})
    rows = [_cancellation_data(row) for row in GemRepresentationCancellation.objects.all()[:5000]]
    rows += [_gem_cancellation_data(row) for row in gem_cancelled_assignments()[:5000]]
    rows.sort(key=lambda row: row["cancelled_at"], reverse=True)
    return JsonResponse({"results": rows})


@require_http_methods(["GET"])
def admin_representation_bids(request):
    """Every bid a user marked "For Representation", for admin and
    management, optionally for one user."""
    user, error = _require_role(request, {"admin", "management"})
    if error:
        return error
    sync_my_representation_replies(user)
    queryset = GemBidAssignment.objects.filter(
        **{"hidden_for_admin" if user.role == "admin" else "hidden_for_management": False}
    )
    username = request.GET.get("user", "").strip()
    if username:
        queryset = queryset.filter(assigned_to__username=username)
    # One product, or several comma-separated (Printer: printer,a3_mfp).
    products = ["bunch_bid" if item == "bunch" else item
                for item in (part.strip() for part in request.GET.get("product", "all").split(",")) if item]
    data_rows = representation_pending_for_admin(representation_rows(queryset))
    if products and "all" not in products:
        data_rows = [row for row in data_rows
                     if any(matches_product(row["product_type"], row["item"], product) for product in products)]
    return _representation_response(data_rows)
