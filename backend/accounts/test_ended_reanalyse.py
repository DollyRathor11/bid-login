import json
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import patch

from django.test import RequestFactory, TransactionTestCase
from django.utils import timezone

from .models import DesktopBid, GemBidAssignment, GemBidOpportunity, PrinterBid, User, WorkstationBid
from .views import Aio, AnalyserDashboard, BunchBids, Desktop, Printer, ProductDashboard, Toner, UserDashboard, Workstation
from .views.GemAssignments import missed_assignments

LISTS = {"desktop": Desktop.list_desktop_bids, "workstation": Workstation.list_workstation_bids,
         "printer": Printer.list_printer_bids, "aio": Aio.list_aio_bids, "toner": Toner.list_toner_bids}
MODELS = {"desktop": DesktopBid, "workstation": WorkstationBid, "printer": PrinterBid, "aio": Aio.AioBid, "toner": Toner.TonerBid}


class EndedReanalyseTests(TransactionTestCase):
    """A bid sent back for re-analysis leaves the Re-Analyze tabs and cards
    once its End Date passes, and is in Bids Missed instead."""

    def setUp(self):
        self.now = timezone.now()
        self.user = User.objects.create(username="u", email="u@x.y", role="user")
        since = patch("accounts.views.GemAssignments.MISSED_FROM", self.now - timedelta(days=30))
        since.start()
        self.addCleanup(since.stop)
        # AIO and Toner make their tables on first use.
        Aio._ensure_table()
        Toner._ensure_table()

    def pricing(self, product, bid_no, state="re-analyze", typed_end=None):
        values = {"bid_no": bid_no, "user": self.user, "analyser_username": "a",
                  "date": typed_end or (self.now + timedelta(days=9)).date()}
        model = MODELS[product]
        fields = {field.name for field in model._meta.fields}
        if "review_status" in fields:
            values.update(status="complete", review_status=state)
        else:
            values["status"] = state
        if "qty" in fields:
            values["qty"] = 1
        return model.objects.create(**values)

    def gem(self, product, bid_no, days, status="assigned", assigned=True):
        opportunity = GemBidOpportunity.objects.create(
            bid_no=bid_no, product_type=product, end_date=self.now + timedelta(days=days),
            product_name={"desktop": "Advanced Desktops", "printer": "Computer Printers", "aio": "All in One Personal Computers",
                          "workstation": "Fixed Computer Workstation", "toner": "Toner Cartridges"}[product])
        if assigned:
            GemBidAssignment.objects.create(opportunity=opportunity, assigned_to=self.user, assigned_by=self.user, status=status)

    def call(self, view, params, role="admin", args=()):
        actor = self.user if role == "user" else SimpleNamespace(id=1, role=role, username="a")
        names = ("accounts.views.Gem._require_role", "accounts.views.BunchBids._require_role",
                 "accounts.views.AnalyserDashboard._require_role", "accounts.views.UserDashboard._require_role")
        patches = [patch(name, return_value=(actor, None)) for name in names]
        for item in patches:
            item.start()
        try:
            return json.loads(view(RequestFactory().get("/", params), *args).content)
        finally:
            for item in patches:
                item.stop()

    def numbers(self, rows):
        return sorted(row["bid_no"].strip() for row in rows)

    def test_every_product_tab_card_and_missed(self):
        for product in MODELS:
            with self.subTest(product=product):
                ended, running = f"{product}-ENDED", f"{product}-OPEN"
                self.pricing(product, ended)
                self.pricing(product, running)
                self.gem(product, ended, -1)
                self.gem(product, running, 2)
                for role in ("admin", "analyser"):
                    self.assertEqual(self.numbers(self.call(LISTS[product], {"status": "re-analyze", "role": role})), [running])
                for who in ({}, {"user": "u"}, {"analyser": "a"}):
                    self.assertEqual(self.numbers(self.call(ProductDashboard.admin_dashboard_bids, {"status": "re-analyze", **who}, args=(product,))), [running])
                    self.assertEqual(len(self.call(ProductDashboard.admin_dashboard_bids, {"status": "all", **who}, args=(product,))), 2)
                    stats = self.call(ProductDashboard._stats, who, args=(product,))
                    self.assertEqual((stats["reAnalyze"], stats["pending"], stats["total"]), (1, 0, 2))
                for view, role in ((AnalyserDashboard.analyser_dashboard, "analyser"), (UserDashboard.user_dashboard, "user")):
                    stats = self.call(view, {"product": product}, role)["stats"]
                    self.assertEqual((stats["reAnalyze"], stats["total"]), (1, 2))
                    status = "re-analyze" if role == "analyser" else "reAnalyze"
                    self.assertEqual(len(self.call(view, {"product": product, "rows": "1", "status": status}, role)["bids"]), 1)
                self.assertIn(ended, [row.opportunity.bid_no for row in missed_assignments()])
                self.assertNotIn(running, [row.opportunity.bid_no for row in missed_assignments()])
        stats = self.call(Desktop.admin_desktop_stats, {})
        self.assertEqual((stats["reAnalyze"], stats["total"]), (1, 2))
        # The "All" view and its cards.
        every = self.call(BunchBids.admin_bunch_dashboard, {"scope": "all"})
        self.assertEqual((every["stats"]["reAnalyze"], every["stats"]["total"]), (5, 10))
        rows = self.call(BunchBids.admin_bunch_dashboard, {"scope": "all", "rows": "1", "status": "re-analyze"})["results"]
        self.assertEqual(self.numbers(rows), sorted(f"{product}-OPEN" for product in MODELS))

    def test_bunch_leaves_reanalyse_but_stays_in_its_other_tabs(self):
        self.pricing("desktop", "BUNCH")
        self.pricing("workstation", "BUNCH", "approved")
        self.gem("desktop", "BUNCH", -1)
        for role in ("admin", "analyser"):
            count = lambda status: self.call(BunchBids.bunch_bids, {"status": status}, role)["count"]
            self.assertEqual([count("re-analyze"), count("approved"), count("all")], [0, 1, 1])
        self.assertEqual([row.opportunity.bid_no for row in missed_assignments()], ["BUNCH"])

    def test_approved_then_sent_back_is_missed_but_approved_is_not(self):
        self.pricing("desktop", "SENT BACK")
        self.pricing("desktop", "APPROVED", "approved")
        for number in ("SENT BACK", "APPROVED", "NEVER PRICED"):
            self.gem("desktop", number, -1, status="participated")
        self.assertEqual([row.opportunity.bid_no for row in missed_assignments()], ["SENT BACK"])

    def test_typed_end_date_is_used_only_without_gems(self):
        past = (self.now - timedelta(days=5)).date()
        self.pricing("desktop", "NOT ON GEM", typed_end=past)
        self.pricing("desktop", "EXTENDED", typed_end=past)
        self.gem("desktop", " extended ", 3)
        self.assertEqual(self.numbers(self.call(LISTS["desktop"], {"status": "re-analyze", "role": "admin"})), ["EXTENDED"])
