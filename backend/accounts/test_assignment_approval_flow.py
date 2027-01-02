from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase

from .models import GemBidAssignment, GemBidOpportunity, User
from .bid_status import BID_REJECTED
from .views.GemAssignments import _product_decisions, complete_user_assignment_for_bid, missed_assignments, user_visible_assignments


class AssignmentApprovalFlowTests(SimpleTestCase):
    # The pricing form models first read which bids GeM cancelled.
    databases = {"default"}

    def test_submission_or_analysis_cannot_complete_unapproved_assignment(self):
        with patch("accounts.views.GemAssignments._approved_bid_nos", return_value=set()), patch("accounts.views.GemAssignments.GemBidAssignment.objects") as assignments:
            self.assertEqual(complete_user_assignment_for_bid("GEM/2026/B/123"), 0)
            assignments.select_related.assert_not_called()
            assignments.filter.assert_not_called()

    def test_admin_approval_completes_assignment_and_records_correct_reason(self):
        user = User(id=17, username="owner", role="user")
        row = GemBidAssignment(id=10, assigned_to=user, status="assigned",
                               opportunity=GemBidOpportunity(bid_no="GEM/2026/B/123", product_name="Advanced Desktops (Q2)"))
        with patch("accounts.views.GemAssignments._approved_bid_nos", return_value={"GEM/2026/B/123"}), patch("accounts.views.GemAssignments._product_decisions", return_value={}), patch("accounts.views.GemAssignments._bid_decision", return_value="participated"), patch("accounts.views.GemAssignments.GemBidAssignment.objects") as assignments, patch("accounts.views.GemAssignments.GemBidAssignmentHistory.objects.bulk_create") as history, patch("accounts.views.GemAssignments.transaction.atomic"):
            assignments.select_related.return_value.filter.return_value = [row]
            self.assertEqual(complete_user_assignment_for_bid("GEM/2026/B/123"), 1)
            self.assertTrue(assignments.filter.return_value.update.call_args.kwargs["hidden_for_user"])
            self.assertEqual(history.call_args.args[0][0].action, "auto_completed_after_admin_approval")

    def test_legacy_auto_hidden_unapproved_bids_can_return_but_approved_stay_hidden(self):
        user = User(id=17, username="owner", role="user")
        from types import SimpleNamespace
        rows = [SimpleNamespace(opportunity=SimpleNamespace(bid_no=number, product_name="Advanced Desktops (Q2)", product_type="desktop", schedule_wise=False))
                for number in ("PENDING", "APPROVED")]
        queryset = MagicMock()
        queryset.annotate.return_value = queryset
        queryset.filter.return_value = queryset
        queryset.exclude.return_value = queryset
        queryset.__iter__.return_value = iter(rows)
        with patch("accounts.views.GemAssignments.GemBidAssignment.objects.select_related", return_value=queryset), patch("accounts.views.GemAssignments._product_decisions", return_value={"APPROVED": {"desktop": "approved"}}):
            visible = user_visible_assignments(user)
            self.assertEqual([row.opportunity.bid_no for row in visible], ["PENDING"])
            visibility = next(call.args[0] for call in queryset.filter.call_args_list if call.args)
            self.assertIn("auto_completed_after_bid_submission", str(visibility))
            self.assertIn("hidden_for_user", str(visibility))
            queryset.filter.assert_any_call(assigned_to=user)

    def _rows_queryset(self, rows):
        queryset = MagicMock()
        queryset.annotate.return_value = queryset
        queryset.filter.return_value = queryset
        queryset.exclude.return_value = queryset
        queryset.__iter__.return_value = iter(rows)
        return queryset

    def _listed(self, listing, rows, decisions):
        with patch("accounts.views.GemAssignments.GemBidAssignment.objects.select_related",
                   return_value=self._rows_queryset(rows)), \
                patch("accounts.views.GemAssignments._product_decisions", return_value=decisions):
            return [row.opportunity.bid_no for row in listing()]

    @staticmethod
    def _bid(bid_no, items, schedule_wise=False):
        from types import SimpleNamespace
        return SimpleNamespace(opportunity=SimpleNamespace(
            bid_no=bid_no, product_name=items, product_type="", schedule_wise=schedule_wise))

    def test_admin_decisions_for_single_bunch_and_schedule_bids(self):
        both = "Advanced Desktops (Q2), A4 and Legal Size Multifunction Printer (MFP) (Q2)"
        one = "Advanced Desktops (Q2)"
        ups = "Advanced Desktops (Q2), Line Interactive UPS With AVR (V2) (Q2)"
        cases = [
            # (bid, items, schedule wise, product decisions, still open)
            ("NOT PRICED", one, False, {}, True),
            ("WITH ANALYSER", one, False, {"desktop": "open"}, True),
            ("SINGLE APPROVED", one, False, {"desktop": "approved"}, False),
            ("SINGLE REJECTED", one, False, {"desktop": "rejected"}, False),
            ("BUNCH ONE REJECTED", both, False, {"desktop": "rejected", "printer": "open"}, False),
            ("BUNCH FIRST APPROVED", both, False, {"desktop": "approved", "printer": "open"}, True),
            ("BUNCH FIRST APPROVED, OTHER NEVER PRICED", both, False, {"desktop": "approved"}, True),
            ("BUNCH ALL APPROVED", both, False, {"desktop": "approved", "printer": "approved"}, False),
            ("BUNCH APPROVED THEN REJECTED", both, False, {"desktop": "approved", "printer": "rejected"}, False),
            ("SCHEDULE ONE REJECTED, ONE WITH ANALYSER", both, True, {"desktop": "rejected", "printer": "open"}, True),
            ("SCHEDULE ONE REJECTED, ONE NEVER PRICED", both, True, {"desktop": "rejected"}, True),
            ("SCHEDULE FIRST APPROVED", both, True, {"desktop": "approved", "printer": "open"}, True),
            ("SCHEDULE APPROVED AND REJECTED", both, True, {"desktop": "approved", "printer": "rejected"}, False),
            ("SCHEDULE ALL REJECTED", both, True, {"desktop": "rejected", "printer": "rejected"}, False),
            ("BUNCH UPS PRICED, NOT DECIDED", ups, False, {"desktop": "approved", "ups": "open"}, True),
            ("BUNCH UPS REJECTED", ups, False, {"desktop": "approved", "ups": "rejected"}, False),
            ("BUNCH UPS NEVER PRICED", ups, False, {"desktop": "approved"}, False),
        ]
        rows = [self._bid(bid_no, items, schedule_wise) for bid_no, items, schedule_wise, _, _ in cases]
        decisions = {bid_no: products for bid_no, _, _, products, _ in cases}
        still_open = [bid_no for bid_no, _, _, _, open_ in cases if open_]
        # Open bids stay in Bid To Be Participated and, once ended, are missed.
        self.assertEqual(self._listed(user_visible_assignments, rows, decisions), still_open)
        self.assertEqual(self._listed(missed_assignments, rows, decisions), still_open)

    def test_a_bunch_is_completed_only_when_its_last_product_is_approved(self):
        both = "Advanced Desktops (Q2), A4 and Legal Size Multifunction Printer (MFP) (Q2)"
        row = self._bid("GEM/2026/B/9", both)
        with patch("accounts.views.GemAssignments._approved_bid_nos", return_value={"GEM/2026/B/9"}), \
                patch("accounts.views.GemAssignments._product_decisions",
                      return_value={"GEM/2026/B/9": {"desktop": "approved", "printer": "open"}}), \
                patch("accounts.views.GemAssignments.GemBidAssignment.objects") as assignments:
            assignments.select_related.return_value.filter.return_value = [row]
            self.assertEqual(complete_user_assignment_for_bid("GEM/2026/B/9"), 0)
            assignments.filter.return_value.update.assert_not_called()

    def test_product_decisions_read_every_product_bid(self):
        found = iter([
            [("GEM/2026/B/1", "approved")],                                   # desktop
            [],                                                               # workstation
            [(" gem/2026/b/1 ", BID_REJECTED), ("GEM/2026/B/2", "reviewed")],  # printer
            [("GEM/2026/B/2", "rejected")],                                   # aio, re-analysis
            [("GEM/2026/B/3", BID_REJECTED)],                                 # toner
            [("GEM/2026/B/3", "analyzed")],                                   # ups
        ])

        def matching(queryset, wanted):
            result = MagicMock()
            result.values_list.return_value = next(found)
            return result

        with patch("accounts.views.GemAssignments._matching_bid_nos", side_effect=matching), \
                patch("accounts.views.Aio._ensure_table"), patch("accounts.views.Toner._ensure_table"):
            self.assertEqual(_product_decisions(["GEM/2026/B/1", "GEM/2026/B/2", "GEM/2026/B/3"]), {
                "GEM/2026/B/1": {"desktop": "approved", "printer": "rejected"},
                "GEM/2026/B/2": {"printer": "open", "aio": "open"},
                "GEM/2026/B/3": {"toner": "rejected", "ups": "open"},
            })
