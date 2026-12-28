import json
from types import SimpleNamespace
from unittest.mock import Mock, patch

from django.test import RequestFactory, SimpleTestCase

from .views.UserDashboard import user_dashboard
from .views.ProductDashboard import admin_post_bid_summary


class UserDashboardAssignmentTests(SimpleTestCase):
    def test_admin_selected_user_counts_match_user_dashboard(self):
        user = SimpleNamespace(id=17, username="selected", role="user")
        other = SimpleNamespace(id=18, username="other", role="user")
        rows = [SimpleNamespace(assigned_to=actor, status=status, opportunity=SimpleNamespace(product_type=product))
                for actor, product, status in ((user, "desktop", "assigned"), (user, "printer", "in_progress"),
                                               (other, "desktop", "assigned"))]
        model = Mock()
        model._meta.fields = []
        model.objects.filter.return_value.exclude.return_value.iterator.return_value = iter(())
        with patch("accounts.views.UserDashboard._require_role", return_value=(user, None)), patch("accounts.views.UserDashboard._model", return_value=model), patch("accounts.views.UserDashboard.admin_groups_for_user", return_value=[]), patch("accounts.views.UserDashboard.active_assignments", return_value=rows[:2]), patch("accounts.views.Gem._require_role", return_value=(SimpleNamespace(role="admin"), None)), patch("accounts.views.GemAssignments.active_assignments", return_value=rows), patch("accounts.views.GemAssignments.missed_assignments", return_value=[]), patch("accounts.views.GemAssignments.representation_rows", return_value=[]), patch("accounts.views.GemAssignments.representation_pending_for_admin", return_value=[]), patch("accounts.models.GemBidAssignment.objects.filter"), patch("accounts.models.User.objects.filter") as managers:
            managers.return_value.count.return_value = 1
            for product in ("all", "desktop", "printer", "workstation", "aio", "toner"):
                request = RequestFactory().get("/", {"product": product})
                own = json.loads(user_dashboard(request).content)
                summary = json.loads(admin_post_bid_summary(request).content)
                self.assertEqual(own["assigned"], summary["assigned_by_user"].get(user.username, 0))
                self.assertEqual(summary["assigned_total"], sum(summary["assigned_by_user"].values()))

    def test_count_matches_visible_list_and_selected_product(self):
        user = SimpleNamespace(id=17, username="user", role="user")
        visible = [SimpleNamespace(opportunity=SimpleNamespace(product_type=product))
                   for product in ("desktop", "desktop", "printer", "aio")]
        model = Mock()
        model._meta.fields = []
        model.objects.filter.return_value.exclude.return_value.iterator.return_value = iter(())
        with patch("accounts.views.UserDashboard._require_role", return_value=(user, None)), patch("accounts.views.UserDashboard._model", return_value=model), patch("accounts.views.UserDashboard.admin_groups_for_user", return_value=[]), patch("accounts.views.UserDashboard.active_assignments", return_value=visible) as get_visible:
            for product, expected in (("all", 4), ("desktop", 2), ("printer", 1), ("aio", 1), ("toner", 0), ("workstation", 0)):
                with self.subTest(product=product):
                    response = user_dashboard(RequestFactory().get("/", {"product": product, "user_id": "999"}))
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(json.loads(response.content)["assigned"], expected)
                    get_visible.assert_called_with(user)

    def test_assignments_removed_from_list_are_removed_from_card(self):
        user = SimpleNamespace(id=17, username="user", role="user")
        model = Mock()
        model._meta.fields = []
        model.objects.filter.return_value.exclude.return_value.iterator.return_value = iter(())
        assignment = SimpleNamespace(opportunity=SimpleNamespace(product_type="desktop"))
        with patch("accounts.views.UserDashboard._require_role", return_value=(user, None)), patch("accounts.views.UserDashboard._model", return_value=model), patch("accounts.views.UserDashboard.admin_groups_for_user", return_value=[]), patch("accounts.views.UserDashboard.active_assignments", side_effect=[[assignment], []]):
            request = RequestFactory().get("/", {"product": "desktop"})
            self.assertEqual(json.loads(user_dashboard(request).content)["assigned"], 1)
            self.assertEqual(json.loads(user_dashboard(request).content)["assigned"], 0)

    def test_active_leaves_out_participated_and_sent_to_analyser_bids(self):
        """Active = assigned, End Date not passed (user_visible_assignments),
        not participated, not waiting on a representation and not yet sent to
        the analyser."""
        from .views import GemAssignments

        def row(bid_no, status="assigned"):
            return SimpleNamespace(status=status, opportunity=SimpleNamespace(bid_no=bid_no))

        rows = [row("GEM/2026/B/1"), row("GEM/2026/B/2", "in_progress"), row("GEM/2026/B/3", "participated"),
                row(" gem/2026/b/4 "), row("GEM/2026/B/5")]
        with patch.object(GemAssignments, "user_visible_assignments", return_value=rows) as visible, \
                patch.object(GemAssignments, "representation_pending", side_effect=lambda r: r.opportunity.bid_no == "GEM/2026/B/5"), \
                patch.object(GemAssignments, "_sent_to_analyser_bid_nos", return_value={"GEM/2026/B/4"}) as sent:
            active = GemAssignments.active_assignments("someone")
        visible.assert_called_once_with("someone")
        self.assertEqual(set(sent.call_args.args[0]), {"GEM/2026/B/1", "GEM/2026/B/2", " gem/2026/b/4 "})
        self.assertEqual([item.opportunity.bid_no for item in active], ["GEM/2026/B/1", "GEM/2026/B/2"])

    def test_a_product_bid_still_with_the_user_is_not_sent_to_analyser(self):
        from .views import GemAssignments

        self.assertEqual(GemAssignments.WITH_USER_STATUSES, {"draft", "configured", "submitted"})

    def test_active_assignments_page_lists_only_the_cards_bids(self):
        """GET gem/bid-assignments/?active=1 (the page the Active card opens)
        keeps only active_assignments, and counts each user's active bids."""
        from unittest.mock import MagicMock
        from .views import GemAssignments

        queryset = MagicMock()
        queryset.filter.return_value = queryset
        queryset.__getitem__.return_value = []
        active = [SimpleNamespace(pk=5, assigned_to_id=17, hidden_for_admin=False),
                  SimpleNamespace(pk=6, assigned_to_id=17, hidden_for_admin=True)]
        users = MagicMock()
        users.order_by.return_value.values.return_value = [{"id": 17, "username": "u", "email": "u@x"}]
        with patch.object(GemAssignments, "_require_role", return_value=(SimpleNamespace(role="admin"), None)), \
                patch.object(GemAssignments, "active_assignments", return_value=active), \
                patch.object(GemAssignments.GemBidAssignment.objects, "select_related", return_value=queryset), \
                patch.object(GemAssignments.User.objects, "filter", return_value=users), \
                patch.object(GemAssignments, "with_representation", side_effect=lambda rows: rows):
            data = json.loads(GemAssignments.gem_bid_assignments(RequestFactory().get("/", {"active": "1"})).content)
        queryset.filter.assert_any_call(pk__in=[5, 6])
        self.assertEqual(data["employees"][0]["active_count"], 1)

    def test_bid_to_be_participated_lists_what_the_card_counts(self):
        """The user's Bid To Be Participated list is active_assignments, the
        same rows the Bids Assigned to User card counts."""
        from .views import GemAssignments

        user = SimpleNamespace(role="user", username="u")
        rows = [SimpleNamespace(pk=1), SimpleNamespace(pk=2)]
        with patch.object(GemAssignments, "_require_role", return_value=(user, None)), \
                patch.object(GemAssignments, "sync_my_representation_replies"), \
                patch.object(GemAssignments, "active_assignments", return_value=rows) as active, \
                patch.object(GemAssignments, "_assignment_data", side_effect=lambda row: {"id": row.pk}), \
                patch.object(GemAssignments, "with_representation", side_effect=lambda r: r), \
                patch.object(GemAssignments, "with_pricing_stage", side_effect=lambda r: r):
            data = json.loads(GemAssignments.gem_bid_assignments(RequestFactory().get("/")).content)
        active.assert_called_once_with(user)
        self.assertEqual([row["id"] for row in data["results"]], [1, 2])

    def test_user_all_counts_as_admin_all(self):
        """User "All" counts the groups admin's All shows for that user: a bunch
        once, each of its item statuses counted as admin counts them."""
        user = SimpleNamespace(id=17, username="u", role="user")
        groups = [
            {"items": [{"status": "approved"}, {"status": "pending"}], "updated_at": None},
            {"items": [{"status": "re-analyze"}], "updated_at": None},
        ]
        with patch("accounts.views.UserDashboard._require_role", return_value=(user, None)), \
                patch("accounts.views.UserDashboard.admin_groups_for_user", return_value=groups) as admin_view, \
                patch("accounts.views.UserDashboard.active_assignments", return_value=[]):
            stats = json.loads(user_dashboard(RequestFactory().get("/", {"product": "all"})).content)["stats"]
        admin_view.assert_called_once()
        self.assertEqual(stats, {"total": 2, "pending": 1, "approved": 1, "reAnalyze": 1, "rejected": 0})

    def test_card_list_shows_the_bids_the_card_counts(self):
        """?rows=1&status=x lists exactly the bids counted on card x; a bid
        with an approved and a rejected item is on both lists."""
        user = SimpleNamespace(id=17, username="u", role="user")

        def group(bid_no, *statuses):
            return {"bid_no": bid_no, "products": ["printer"], "is_bunch": True, "updated_at": None,
                    "items": [{"product": "printer", "status": s, "dept_name": "D", "end_date": None} for s in statuses]}

        groups = [group("B1", "approved", "rejected"), group("B2", "approved"), group("B3", "pending")]

        def rows(status):
            with patch("accounts.views.UserDashboard._require_role", return_value=(user, None)), \
                    patch("accounts.views.UserDashboard.admin_groups_for_user", return_value=groups):
                response = user_dashboard(RequestFactory().get("/", {"product": "all", "rows": "1", "status": status}))
            return sorted(row["bid_no"] for row in json.loads(response.content)["bids"])

        self.assertEqual(rows("all"), ["B1", "B2", "B3"])
        self.assertEqual(rows("approved"), ["B1", "B2"])
        self.assertEqual(rows("rejected"), ["B1"])
        self.assertEqual(rows("reAnalyze"), [])

    def test_admin_analyser_desktop_view_leaves_out_repeated_desktop_bids(self):
        from .views import ProductDashboard

        request = RequestFactory().get("/", {"analyser": "a"})
        model = Mock()
        filtered = model.objects.exclude.return_value.filter.return_value
        with patch.object(ProductDashboard, "_model", return_value=model), \
                patch("accounts.bunch_membership.exclude_repeated_desktop_bids", return_value="no-repeats") as exclude:
            self.assertEqual(ProductDashboard._admin_dashboard_queryset(request, "desktop"), "no-repeats")
            exclude.assert_called_once_with(filtered)
            self.assertIs(ProductDashboard._admin_dashboard_queryset(request, "aio"), filtered)

    def test_bunch_choice_finds_bids_saved_under_their_main_product(self):
        """A bunch bid is saved under its main product type, so "Bunch" must be
        told from the item list, never from product_type == "bunch_bid"."""
        from .views.GemAssignments import matches_product

        bunch = ("desktop", "Entry and Mid Level Desktop Computer, All in One Personal Computers")
        single = ("desktop", "Entry and Mid Level Desktop Computer")
        self.assertTrue(matches_product(*bunch, "bunch_bid"))
        self.assertFalse(matches_product(*single, "bunch_bid"))
        self.assertTrue(matches_product(*single, "desktop"))
        self.assertTrue(matches_product(*bunch, "desktop"))
        self.assertFalse(matches_product(*single, "aio"))
        self.assertTrue(matches_product(*single, "all"))


class DashboardOpensOnBusiestProductTests(SimpleTestCase):
    def test_analyser_opens_on_the_product_with_most_bids(self):
        from .views import AnalyserDashboard

        counts = {"desktop": 0, "aio": 2, "workstation": 1, "printer": 113, "toner": 0}

        def bids(model, actor):
            queryset = Mock()
            queryset.count.return_value = counts[model]
            return queryset

        def top(value_counts):
            counts.update(value_counts)
            with patch.object(AnalyserDashboard, "_require_role", return_value=(SimpleNamespace(role="analyser", username="a"), None)), \
                    patch.object(AnalyserDashboard, "_model", side_effect=lambda key: key), \
                    patch.object(AnalyserDashboard, "analyser_dashboard_bids", side_effect=bids), \
                    patch.object(AnalyserDashboard, "exclude_repeated_desktop_bids", side_effect=lambda q: q):
                response = AnalyserDashboard.analyser_dashboard(RequestFactory().get("/", {"top": "1"}))
            return json.loads(response.content)["product"]

        self.assertEqual(top({}), "printer")
        self.assertEqual(top({"printer": 0, "aio": 0, "workstation": 0}), "desktop")

    def test_user_opens_on_the_product_with_most_bids(self):
        counts = {"desktop": 3, "aio": 0, "workstation": 9, "printer": 1, "toner": 0}
        user = SimpleNamespace(id=1, username="u", role="user")
        with patch("accounts.views.UserDashboard._require_role", return_value=(user, None)), \
                patch("accounts.views.UserDashboard._user_bid_activity",
                      side_effect=lambda request, u, key: iter([None] * counts[key])):
            response = user_dashboard(RequestFactory().get("/", {"top": "1"}))
        self.assertEqual(json.loads(response.content)["product"], "workstation")
