import json
from datetime import timedelta
from unittest.mock import patch

from django.test import RequestFactory, TransactionTestCase
from django.utils import timezone

from .models import GemBidAssignment, GemBidOpportunity, GemRepresentationCancellation, User
from .views import Aio, GemAssignments, GemRepresentations, Toner


class GemBidStatusTests(TransactionTestCase):
    """The reply scan also says whether a marked bid was extended or
    cancelled on GeM. Only a cancel (admin's or GeM's) takes a bid off the
    Representation page; its End Date passing does not."""

    def setUp(self):
        Aio._ensure_table()
        Toner._ensure_table()
        self.now = timezone.now()
        self.user = User.objects.create(username="u", email="u@x.y", role="user")
        self.admin = User.objects.create(username="sir", email="s@x.y", role="admin")
        for item in (patch.object(GemAssignments, "sheet_rows", return_value=({}, True)),
                     patch.object(GemAssignments, "sync_my_representation_replies"),
                     patch.object(GemAssignments, "sheet_bids", return_value={}),
                     patch.object(GemAssignments, "MISSED_FROM", self.now - timedelta(days=60))):
            item.start()
            self.addCleanup(item.stop)

    def bid(self, number, days, marked=True):
        opportunity = GemBidOpportunity.objects.create(
            bid_no=number, product_type="desktop", product_name="Advanced Desktops", end_date=self.now + timedelta(days=days))
        return GemBidAssignment.objects.create(
            opportunity=opportunity, assigned_to=self.user, assigned_by=self.admin,
            representation_marked_at=self.now - timedelta(days=20) if marked else None)

    def call(self, view, actor, params=None, body=None):
        request = (RequestFactory().post("/", json.dumps(body), content_type="application/json") if body is not None
                   else RequestFactory().get("/", params or {}))
        with patch.object(GemAssignments, "_require_role", return_value=(actor, None)), \
                patch.object(GemRepresentations, "_require_role", return_value=(actor, None)):
            response = view(request)
        return response.status_code, json.loads(response.content)

    def numbers(self, view, actor, **params):
        return sorted(row["bid_no"] for row in self.call(view, actor, params)[1]["results"])

    def user_page(self):
        return self.numbers(GemAssignments.gem_bid_assignments, self.user, representation="1")

    def admin_page(self):
        return self.numbers(GemAssignments.admin_representation_bids, self.admin)

    def missed(self):
        return sorted(row.opportunity.bid_no for row in GemAssignments.missed_assignments())

    def scan(self, *bids, hours=0):
        """One scan, sent as a user's Chrome sends it, `hours` from now."""
        with patch.object(GemAssignments.timezone, "now", return_value=self.now + timedelta(hours=hours)):
            status, data = self.call(GemRepresentations.gem_representation_results, self.user,
                                     body={"action": "bid_status", "bids": list(bids)})
        self.assertEqual(status, 200)
        return data

    def test_cancelled_on_gem_leaves_every_list_after_three_scans(self):
        self.bid("B", 2)
        gone = {"bid_no": "B", "found": False}
        for hours, cancelled in ((0, []), (0.1, []), (1, []), (1.2, []), (2, ["B"])):
            self.assertEqual(self.user_page(), ["B"])
            self.assertEqual(self.scan(gone, hours=hours)["cancelled"], cancelled)
        self.assertEqual((self.user_page(), self.admin_page()), ([], []))
        rows = self.call(GemAssignments.admin_representation_cancellations, self.admin)[1]["results"]
        self.assertEqual([(row["bid_no"], row["cancelled_by"]) for row in rows], [("B", "GeM")])
        GemBidOpportunity.objects.update(end_date=self.now - timedelta(hours=1))
        self.assertEqual((self.user_page(), self.missed()), ([], []))
        # Revive, and being seen on GeM again, both bring it back.
        self.assertTrue(self.call(GemAssignments.admin_representation_cancellations, self.admin,
                                  body={"action": "revive", "id": rows[0]["id"]})[1]["revived"])
        self.assertEqual(self.user_page(), ["B"])
        GemBidOpportunity.objects.update(gem_cancelled_at=self.now)
        self.scan({"bid_no": "B", "found": True, "end_date": ""})
        self.assertEqual(self.user_page(), ["B"])

    def test_listed_as_cancelled_on_gem_is_cancelled_at_once_even_after_its_end(self):
        self.bid("OPEN", 2)
        self.bid("ENDED", -2)
        item = lambda number: {"bid_no": number, "found": False, "cancelled": True}
        self.assertEqual(self.scan(item("OPEN"), item("ENDED"))["cancelled"], ["OPEN", "ENDED"])
        self.assertEqual(self.scan(item("OPEN"))["cancelled"], [])
        self.assertEqual((self.user_page(), self.admin_page(), self.missed()), ([], [], []))
        rows = self.call(GemAssignments.admin_representation_cancellations, self.admin)[1]["results"]
        self.assertTrue(all("Cancelled Bids/RA" in row["reason"] for row in rows) and len(rows) == 2)

    def test_found_in_between_starts_the_count_again(self):
        self.bid("B", 2)
        gone, there = {"bid_no": "B", "found": False}, {"bid_no": "B", "found": True}
        for hours, item in ((0, gone), (1, gone), (2, there), (3, gone), (4, gone)):
            self.assertEqual(self.scan(item, hours=hours)["cancelled"], [])

    def test_ended_bid_stays_and_is_never_missed(self):
        self.bid("B", -1)
        for hours in (0, 1, 2, 3):
            self.scan({"bid_no": "B", "found": False}, hours=hours)
        self.assertEqual((self.user_page(), self.admin_page(), self.missed()), (["B"], ["B"], []))

    def test_only_bids_not_on_the_representation_page_are_missed(self):
        self.bid("NEVER MARKED", -1, marked=False)
        self.bid("WAITING", -1)
        for number, days in (("BACK BEFORE END", -3), ("REPLIED AFTER END", -0.5)):
            row = self.bid(number, -1)
            row.representation_returned_at = self.now + timedelta(days=days)
            row.save()
        self.assertEqual(self.missed(), ["BACK BEFORE END", "NEVER MARKED"])
        self.assertEqual(self.user_page(), ["REPLIED AFTER END", "WAITING"])

    def test_extension_updates_the_end_date(self):
        self.bid("B", -1)
        later = (self.now + timedelta(days=7)).replace(microsecond=0)
        self.assertEqual(self.scan({"bid_no": " b ", "found": True, "end_date": later.isoformat()})["extended"], ["B"])
        self.assertEqual((self.user_page(), self.missed()), (["B"], []))
        row = self.call(GemAssignments.gem_bid_assignments, self.user, {"representation": "1"})[1]["results"][0]
        self.assertTrue(row["end_date_extended"])
        # An earlier, past or unreadable date changes nothing.
        for value in ((self.now + timedelta(days=3)).isoformat(), (self.now - timedelta(days=3)).isoformat(), "", "x"):
            self.assertEqual(self.scan({"bid_no": "B", "found": True, "end_date": value})["extended"], [])
        self.assertEqual(GemBidOpportunity.objects.get().end_date, later)

    def test_admin_cancels_an_ended_bid_and_it_is_not_missed(self):
        assignment = self.bid("B", -1)
        status, _ = self.call(GemAssignments.gem_bid_assignments, self.admin,
                              body={"action": "representation_reject", "assignment_id": assignment.id, "reason": "No"})
        self.assertEqual(status, 200)
        self.assertEqual((self.user_page(), self.admin_page(), self.missed()), ([], [], []))
        self.assertEqual(GemRepresentationCancellation.objects.count(), 1)

    def test_scan_reads_ended_bids_for_15_days_and_last(self):
        for number, days, marked in (("ENDED", -10, True), ("OLD", -16, True), ("OPEN", 2, True), ("NOT MARKED", 2, False)):
            self.bid(number, days, marked)
        self.assertEqual(GemAssignments.reply_pending_bid_nos(), ["OPEN", "ENDED"])
        self.scan(*[{"bid_no": "NOT MARKED", "found": False}])
        self.assertEqual(GemBidOpportunity.objects.get(bid_no="NOT MARKED").gem_missing_scans, 0)
