from django.db import connection
from django.test import TestCase

from .models import PrinterBid
from .views.Aio import AioBid
from .views.GemAssignments import _approved_bid_nos, pricing_stages
from .views.Toner import TonerBid


class PricingStageSpacingTests(TestCase):
    """A pricing saved with spaces or another case around its bid number
    still shows on the user's Bid To Be Participated (GEM/2026/B/8406797)."""

    @classmethod
    def setUpClass(cls):
        tables = connection.introspection.table_names()
        with connection.schema_editor() as editor:
            for model in (AioBid, TonerBid):
                if model._meta.db_table not in tables:
                    editor.create_model(model)
        super().setUpClass()

    def test_leading_space_still_reaches_admin(self):
        PrinterBid.objects.create(date="2026-12-22", bid_no=" GEM/2026/B/8406797", status="complete", review_status="reviewed")
        self.assertEqual(pricing_stages(["GEM/2026/B/8406797"]), {"GEM/2026/B/8406797": "admin"})

    def test_spacing_and_case_still_count_as_approved(self):
        PrinterBid.objects.create(date="2026-12-22", bid_no=" gem/2026/b/1 ", status="complete", review_status="approved")
        self.assertEqual(_approved_bid_nos(["GEM/2026/B/1"]), {"GEM/2026/B/1"})
