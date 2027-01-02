import json
from datetime import timedelta
from unittest.mock import patch

from django.test import RequestFactory, TransactionTestCase
from django.utils import timezone

from .models import GemBidAssignment, GemBidOpportunity, User
from .views import Aio, GemAssignments, Toner


class EndedRepresentationStaysTests(TransactionTestCase):
    """A bid on the user's Representation page stays there after its End Date."""

    def setUp(self):
        Aio._ensure_table()
        Toner._ensure_table()
        self.now = timezone.now()
        self.user = User.objects.create(username="u", email="u@x.y", role="user")

    def bid(self, number, days, marked=True, returned=None, status="assigned", user=None):
        opportunity = GemBidOpportunity.objects.create(
            bid_no=number, product_type="desktop", product_name="Advanced Desktops", end_date=self.now + timedelta(days=days))
        GemBidAssignment.objects.create(
            opportunity=opportunity, assigned_to=user or self.user, assigned_by=self.user, status=status,
            representation_marked_at=self.now - timedelta(days=20) if marked else None,
            representation_returned_at=self.now + timedelta(days=returned) if returned is not None else None,
            representation_replies=[{"reply": "x"}] if returned is not None else [])

    def page(self, params):
        with patch.object(GemAssignments, "_require_role", return_value=(self.user, None)), \
                patch.object(GemAssignments, "sync_my_representation_replies"), \
                patch.object(GemAssignments, "sheet_rows", return_value=({}, True)), \
                patch.object(GemAssignments, "sheet_bids", return_value={}):
            response = GemAssignments.gem_bid_assignments(RequestFactory().get("/", params))
        return sorted(row["bid_no"] for row in json.loads(response.content)["results"])

    def test_ended_bids_stay_on_representation_only(self):
        other = User.objects.create(username="o", email="o@x.y", role="user")
        self.bid("OPEN WAITING", 3)
        self.bid("ENDED WAITING", -5)
        self.bid("REPLIED AFTER END", -5, returned=-2)
        self.bid("REPLIED BEFORE END", -5, returned=-8)
        self.bid("OPEN REPLIED", 3, returned=-1)
        self.bid("ENDED NEVER MARKED", -5, marked=False)
        self.bid("ENDED CANCELLED", -5, status="skipped")
        self.bid("ENDED OTHER USER", -5, user=other)
        self.assertEqual(self.page({"representation": "1"}), ["ENDED WAITING", "OPEN WAITING", "REPLIED AFTER END", "REPLIED BEFORE END"])
        self.assertEqual(self.page({}), ["OPEN REPLIED"])
        self.assertEqual([row.opportunity.bid_no for row in GemAssignments.missed_assignments()], ["ENDED NEVER MARKED"])

    def test_replied_and_participated_bid_does_not_come_back(self):
        self.bid("PARTICIPATED", -5, returned=-8, status="participated")
        self.assertEqual(self.page({"representation": "1"}), [])
        self.assertEqual(GemAssignments.missed_assignments(), [])
