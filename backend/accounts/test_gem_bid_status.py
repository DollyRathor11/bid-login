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

    def test_listed_as_cancelled_on_gem_is_on_no_page_even_after_its_end(self):
        self.bid("OPEN", 2)
        self.bid("ENDED", -2)
        item = lambda number: {"bid_no": number, "found": False, "cancelled": True}
        self.assertEqual(self.scan(item("OPEN"), item("ENDED"))["cancelled"], ["OPEN", "ENDED"])
        self.assertEqual(self.scan(item("OPEN"))["cancelled"], [])
        self.assertEqual((self.user_page(), self.admin_page(), self.missed()), ([], [], []))
        self.assertEqual(self.numbers(GemAssignments.admin_representation_cancellations, self.admin), [])
        # Seen on GeM again: back where it was.
        self.scan({"bid_no": "OPEN", "found": True, "end_date": ""})
        self.assertEqual(self.user_page(), ["OPEN"])

    def test_only_not_found_never_hides_a_bid(self):
        self.bid("B", 2)
        for hours in (0, 1, 2, 3, 4):
            self.assertEqual(self.scan({"bid_no": "B", "found": False}, hours=hours)["cancelled"], [])
        self.assertEqual(self.user_page(), ["B"])
        # An earlier version's guess (3 scans) is undone, or confirmed by GeM.
        GemBidOpportunity.objects.update(gem_cancelled_at=self.now, gem_missing_scans=3)
        self.scan({"bid_no": "B", "found": False})
        self.assertEqual(self.user_page(), ["B"])
        GemBidOpportunity.objects.update(gem_cancelled_at=self.now, gem_missing_scans=3)
        self.scan({"bid_no": "B", "found": False, "cancelled": True})
        self.scan({"bid_no": "B", "found": False})
        self.assertEqual(self.user_page(), [])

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

    def test_nearest_end_date_is_read_first(self):
        for number, days in (("LATER", 9), ("ENDED LONG AGO", -9), ("TODAY", 0.2), ("JUST ENDED", -0.5), ("TOMORROW", 0.9), ("SOON", 3)):
            self.bid(number, days)
        # A reply already received does not push a bid back.
        GemBidAssignment.objects.filter(opportunity__bid_no="TODAY").update(
            representation_returned_at=self.now, representation_replies=[{"query": "q", "reply": "r"}])
        self.assertEqual(GemAssignments.reply_pending_bid_nos(),
                         ["TODAY", "TOMORROW", "SOON", "LATER", "JUST ENDED", "ENDED LONG AGO"])
        self.assertEqual(GemAssignments.ending_soon_bid_nos(), {"TODAY", "TOMORROW"})

    def test_scan_reads_ended_bids_for_15_days_and_last(self):
        for number, days, marked in (("ENDED", -10, True), ("OLD", -16, True), ("OPEN", 2, True), ("NOT MARKED", 2, False)):
            self.bid(number, days, marked)
        self.assertEqual(GemAssignments.reply_pending_bid_nos(), ["OPEN", "ENDED"])
        self.scan(*[{"bid_no": "NOT MARKED", "found": False}])
        self.assertEqual(GemBidOpportunity.objects.get(bid_no="NOT MARKED").gem_missing_scans, 0)


class GemCancelledShowsNowhereTests(TransactionTestCase):
    """A bid GeM cancelled is in no list, card, search or form of any role."""

    def setUp(self):
        from .views import AioGem
        Aio._ensure_table()
        Toner._ensure_table()
        AioGem._ensure_gem_tables()
        self.admin = User.objects.create(username="sir", email="s@x.y", role="admin")
        self.user = User.objects.create(username="u", email="u@x.y", role="user")
        self.end = timezone.now() + timedelta(days=5)
        for number in ("GEM/2026/B/1", "GEM/2026/B/2"):
            opportunity = GemBidOpportunity.objects.create(
                bid_no=number, product_type="desktop", product_name="Desktops", end_date=self.end)
            GemBidAssignment.objects.create(opportunity=opportunity, assigned_to=self.user, assigned_by=self.admin,
                                            representation_marked_at=timezone.now(),
                                            representation_replies=[{"query": "q", "reply": "r"}])
        from .models import DesktopBid, PrinterBid, WorkstationBid
        self.models = (DesktopBid, WorkstationBid, PrinterBid, Aio.AioBid, Toner.TonerBid)
        for model in self.models:
            for number in ("GEM/2026/B/1", " gem/2026/b/2 "):
                model.objects.create(bid_no=number, user=self.user, status="complete", date=self.end.date())

    def cancel(self):
        GemBidOpportunity.objects.filter(bid_no="GEM/2026/B/2").update(gem_cancelled_at=timezone.now())

    def test_every_pricing_form_is_hidden_and_kept(self):
        self.assertEqual([model.objects.count() for model in self.models], [2] * 5)
        self.cancel()
        for model in self.models:
            self.assertEqual([row.bid_no for row in model.objects.all()], ["GEM/2026/B/1"], model)
            self.assertEqual(model._base_manager.count(), 2)
            self.assertEqual(model.objects.exclude(status="draft").update(qty=3), 1)
        GemBidOpportunity.objects.update(gem_cancelled_at=None)
        self.assertEqual([model.objects.count() for model in self.models], [2] * 5)

    def test_search_post_bid_and_upload_lists(self):
        from .models import GemBidResult, GemClarificationResult, GemCounterOffer, GemRepresentationResult
        from .views import AdminBidSearch, AioGem, Gem, GemClarifications, GemCounterOffers, GemResults
        for number in ("GEM/2026/B/1", "GEM/2026/B/2"):
            GemBidResult.objects.create(bid_no=number, product_type="desktop", is_disqualified=True, disqualified_at=timezone.now())
            GemClarificationResult.objects.create(bid_no=number, product_type="desktop")
            GemCounterOffer.objects.create(bid_no=number, product_type="desktop")
            GemRepresentationResult.objects.create(bid_no=number, product_type="desktop", end_date=self.end)
        desktop, aio = self.models[0], Aio.AioBid
        for bid in desktop.objects.all():
            Gem.GemUploadJob.objects.create(bid=bid, product_type="desktop", triggered_by=self.admin)
        for bid in aio.objects.all():
            AioGem.AioGemUploadJob.objects.create(bid=bid, triggered_by=self.admin)
        pages = {
            "search": (AdminBidSearch, AdminBidSearch.admin_bid_search, {"q": "GEM/2026"}),
            "assignments": (GemAssignments, GemAssignments.gem_bid_assignments, {}),
            "disqualified": (GemResults, GemResults.gem_bid_results, {}),
            "clarification": (GemClarifications, GemClarifications.gem_clarification_results, {}),
            "counter": (GemCounterOffers, GemCounterOffers.gem_counter_offers, {}),
            "my representation": (GemRepresentations, GemRepresentations.gem_representation_results, {}),
            "jobs": (Gem, Gem.gem_jobs, {}),
            "aio jobs": (AioGem, AioGem.aio_gem_jobs, {}),
        }

        def shown(name):
            module, view, params = pages[name]
            with patch.object(module, "_require_role", return_value=(self.admin, None)), \
                    patch.object(GemAssignments, "sheet_rows", return_value=({}, True)):
                response = view(RequestFactory().get("/", params))
            self.assertEqual(response.status_code, 200, name)
            return response.content.decode().lower()

        for name in pages:
            self.assertIn("gem/2026/b/2", shown(name), name)
        self.cancel()
        for name in pages:
            self.assertNotIn("gem/2026/b/2", shown(name), name)
            self.assertIn("gem/2026/b/1", shown(name), name)
