import json
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from django.test import SimpleTestCase

from . import representation_sheet as sheet

HEADER = ["Bid No", "Bid Date", "Restrictive issues (DPIIT para)", "Representation status"]


class FiledStatusTests(SimpleTestCase):
    def test_filed_statuses(self):
        for status in ("Filed 19-12-2026 (section Terms and Conditions)", "Filed on GeM 12-12-2026",
                       "Open - FILED on GeM 02-12-2026 ~10:20 AM", "Open \u2013 FILED on GeM 02-12-2026",
                       "Already filed (earlier run) - skipped", "Already filed (see earlier tab)",
                       "Not filed - already filed earlier (My Representations)"):
            self.assertTrue(sheet.is_filed(status), status)

    def test_not_filed_statuses(self):
        for status in ("", "Not filed - bunch bid (excluded)", "Not filed - no restrictive ATC",
                       "Drafted - awaiting approval (not filed)", "Drafted - awaiting approval (not yet filed)",
                       "Not drafted", "Open - not drafted (no grounds)",
                       "Not filed - representation window closed"):
            self.assertFalse(sheet.is_filed(status), status)


class ParseTabsTests(SimpleTestCase):
    def test_reads_every_tab(self):
        rows = sheet.parse_tabs([
            ("Representation-open", [HEADER, ["GEM/2026/B/1", "", "", "Open - not drafted"]]),
            ("Desktop 17-19Dec", [HEADER, [" gem/2026/b/2 ", "", "Brand named", "Filed 19-12-2026"]]),
            ("Bunch bids", [["Bid No", "Item 1"], ["GEM/2026/B/3", "Desktop"]]),
            ("Notes", [["no header here"], ["GEM/2026/B/4"]]),
        ])
        # A tab without a header still gives its bids (without a status).
        self.assertEqual(set(rows), {"GEM/2026/B/1", "GEM/2026/B/2", "GEM/2026/B/3", "GEM/2026/B/4"})
        self.assertEqual(rows["GEM/2026/B/4"]["status"], "")
        self.assertEqual(rows["GEM/2026/B/2"], {"status": "Filed 19-12-2026", "issues": "Brand named",
                                                "filed": True, "tab": "Desktop 17-19Dec"})
        self.assertEqual(rows["GEM/2026/B/3"]["status"], "")

    def test_tab_whose_bid_no_heading_was_typed_over_is_read(self):
        rows = sheet.parse_tabs([
            ("Desktop+AIO+Adv 21-23Dec", [
                [842.0, "Bid Date", "Restrictive issues", "Representation status"],
                ["GEM/2026/B/8425061", "22-12", "MII No", "Filed 23-12-2026 - verified in My Representations"],
                ["GEM/2026/B/8424657", "22-12", "", "Not filed - no restrictive ATC"],
            ]),
        ])
        self.assertTrue(rows["GEM/2026/B/8425061"]["filed"])
        self.assertEqual(rows["GEM/2026/B/8425061"]["issues"], "MII No")
        self.assertFalse(rows["GEM/2026/B/8424657"]["filed"])

    def test_a_new_tab_laid_out_differently_loses_no_bid(self):
        problems = []
        rows = sheet.parse_tabs([
            ("Any new name 25-27Dec", [
                ["Run of 25 Dec"], [],  # title lines above the header
                ["S.No", "GeM Bid", "Status of Representation", "Notes"],
                [1, "GEM/2026/B/101", "Filed 25-12-2026", "cites GEM/2026/B/999"],
                [2, " gem/2026/b/ 102 ", "Not filed - bunch bid (excluded)", ""],
                [3, "GEM/2026/B/103 (bunch)", "", ""],
                ["GEM/2026/B/104", "", "Filed 26-12-2026", ""],  # bid in another column
            ]),
        ], problems)
        self.assertEqual(set(rows), {"GEM/2026/B/101", "GEM/2026/B/102", "GEM/2026/B/103", "GEM/2026/B/104"})
        self.assertTrue(rows["GEM/2026/B/101"]["filed"])
        self.assertFalse(rows["GEM/2026/B/102"]["filed"])
        self.assertTrue(rows["GEM/2026/B/104"]["filed"])
        self.assertEqual(problems, [])

    def test_tab_without_a_status_column_is_reported(self):
        problems = []
        sheet.parse_tabs([("Bunch bids", [["Bid No", "Item 1"], ["GEM/2026/B/3", "Desktop"]])], problems)
        self.assertEqual(problems, ["Bunch bids: no Representation status column"])

    def test_filed_tab_wins_over_other_tabs(self):
        rows = sheet.parse_tabs([
            ("AIO+Desktop 18-20Dec", [HEADER, ["GEM/2026/B/9", "", "", "Drafted - awaiting approval (not filed)"]]),
            ("AIO 18-19Dec FILED", [HEADER, ["GEM/2026/B/9", "", "", "Filed 20-12-2026 06:20 PM"]]),
            ("Older", [HEADER, ["GEM/2026/B/9", "", "", "Not filed - no restrictive ATC"]]),
        ])
        self.assertTrue(rows["GEM/2026/B/9"]["filed"])
        self.assertEqual(rows["GEM/2026/B/9"]["tab"], "AIO 18-19Dec FILED")

    def test_first_tab_with_a_status_wins_when_none_filed(self):
        rows = sheet.parse_tabs([
            ("All desktop bids", [["Bid No", "Item"], ["GEM/2026/B/5", "Desktop"]]),
            ("Newer", [HEADER, ["GEM/2026/B/5", "", "", "Not filed - bunch bid (excluded)"]]),
            ("Older", [HEADER, ["GEM/2026/B/5", "", "", "Not drafted"]]),
        ])
        self.assertEqual(rows["GEM/2026/B/5"]["tab"], "Newer")


class HourlyReadTests(SimpleTestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        patches = [
            patch.object(sheet, "CACHE_FILE", str(Path(self.folder.name) / "cache.json")),
            patch.dict(sheet._cache, {"rows": {}, "read_at": 0.0, "ok": False, "next_read_at": 0.0}),
        ]
        for item in patches:
            item.start()
            self.addCleanup(item.stop)

    def test_first_read_waits_then_rows_are_kept_for_an_hour(self):
        with patch.object(sheet, "_fetch", return_value=b"x") as fetch, \
                patch.object(sheet, "parse_workbook", return_value={"GEM/2026/B/1": {"filed": True}}):
            self.assertEqual(sheet.sheet_rows(), ({"GEM/2026/B/1": {"filed": True}}, True))
            sheet.sheet_rows()
        self.assertEqual(fetch.call_count, 1)
        saved = json.loads(Path(sheet.CACHE_FILE).read_text(encoding="utf-8"))
        self.assertAlmostEqual(saved["next_read_at"] - saved["read_at"], 3600)

    def test_after_an_hour_old_rows_are_shown_and_a_read_runs_in_background(self):
        sheet._cache.update(rows={"GEM/2026/B/1": {}}, read_at=time.time() - 4000, ok=True,
                            next_read_at=time.time() - 400)
        with patch.object(sheet, "_refresh_in_background") as background, patch.object(sheet, "refresh") as now:
            self.assertEqual(sheet.sheet_rows(), ({"GEM/2026/B/1": {}}, True))
        background.assert_called_once()
        now.assert_not_called()

    def test_a_newer_read_by_another_worker_is_used(self):
        sheet._cache.update(rows={"OLD": {}}, read_at=1.0, ok=True, next_read_at=2.0)
        Path(sheet.CACHE_FILE).write_text(json.dumps({"rows": {"NEW": {}}, "read_at": time.time(), "ok": True,
                                                     "next_read_at": time.time() + 3600}), encoding="utf-8")
        with patch.object(sheet, "_refresh_in_background") as background:
            self.assertEqual(sheet.sheet_rows(), ({"NEW": {}}, True))
        background.assert_not_called()

    def test_failed_read_keeps_last_rows_and_retries_soon(self):
        sheet._cache.update(rows={"GEM/2026/B/1": {}}, read_at=1.0, ok=True, next_read_at=2.0)
        with patch.object(sheet, "_fetch", side_effect=OSError("down")):
            self.assertFalse(sheet.refresh())
        self.assertEqual(sheet._cache["rows"], {"GEM/2026/B/1": {}})
        self.assertFalse(sheet._cache["ok"])
        self.assertLess(sheet._cache["next_read_at"] - time.time(), 301)


class FiledStatusOnBidsTests(SimpleTestCase):
    """A bid is filed when the sheet says so on any tab, or when GeM's My
    Representations shows a representation for it."""

    def rows(self, sheet_rows, on_gem):
        from .views import GemAssignments
        data = [{"bid_no": bid_no, "representation_marked": True, "representation_replies": []}
                for bid_no in ("GEM/2026/B/1", "GEM/2026/B/2", "GEM/2026/B/3")]
        with patch.object(GemAssignments, "sheet_rows", return_value=(sheet_rows, True)), \
                patch.object(GemAssignments, "gem_filed_bid_nos", return_value=on_gem):
            return {row["bid_no"]: row["representation"] for row in GemAssignments.with_representation(data)}

    def test_sheet_or_gem_makes_a_bid_filed(self):
        result = self.rows(
            {"GEM/2026/B/1": {"filed": True, "status": "Filed 19-12-2026", "tab": "Desktop 17-19Dec"},
             "GEM/2026/B/2": {"filed": False, "status": "Not filed - no restrictive ATC", "tab": "Older"}},
            {"GEM/2026/B/3"},
        )
        self.assertTrue(result["GEM/2026/B/1"]["filed"])
        self.assertEqual(result["GEM/2026/B/1"]["sheet_tab"], "Desktop 17-19Dec")
        self.assertFalse(result["GEM/2026/B/2"]["filed"])
        self.assertTrue(result["GEM/2026/B/3"]["filed"])
        self.assertEqual(result["GEM/2026/B/3"]["sheet_status"], "Filed: found in GeM My Representations")


class ReplyScanBidsTests(SimpleTestCase):
    """The reply scan reads every marked bid, so a representation filed but
    missing from the sheet never misses its reply. FILED ones go first."""

    def test_every_marked_bid_is_read_filed_first(self):
        from types import SimpleNamespace
        from .views import GemAssignments
        bid = lambda number, returned=None, replies=(): SimpleNamespace(
            opportunity=SimpleNamespace(bid_no=number), representation_marked_at=1,
            representation_returned_at=returned, status="assigned", representation_replies=list(replies))
        rows = [
            bid("GEM/2026/B/1"),                        # sheet: not filed
            bid("GEM/2026/B/2"),                        # not in the sheet
            bid("GEM/2026/B/3"),                        # sheet: filed
            bid("GEM/2026/B/4", 2, [{"reply": "x"}]),   # already replied
            bid("GEM/2026/B/5"),                        # filed on GeM
            bid("GEM/2026/B/6", 2),                     # sent back by admin: not read
            bid(" gem/2026/b/2 "),                      # same bid, another user
        ]
        queryset = SimpleNamespace(
            select_related=lambda *a: queryset, filter=lambda *a, **k: queryset,
            exclude=lambda *a, **k: queryset, order_by=lambda *a: rows)
        sheet = {"GEM/2026/B/1": {"filed": False}, "GEM/2026/B/3": {"filed": True}}
        with patch.object(GemAssignments, "sheet_rows", return_value=(sheet, True)), \
                patch.object(GemAssignments, "gem_filed_bid_nos", return_value={"GEM/2026/B/5"}), \
                patch.object(GemAssignments.GemBidAssignment, "objects", queryset):
            self.assertEqual(GemAssignments.reply_pending_bid_nos(),
                             ["GEM/2026/B/3", "GEM/2026/B/5", "GEM/2026/B/2", "GEM/2026/B/1", "GEM/2026/B/4"])


class ReplyScanLeaseTests(SimpleTestCase):
    """The hourly reply scan goes to one computer an hour."""

    def setUp(self):
        from .views import GemRepresentations
        self.views = GemRepresentations
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        item = patch.object(GemRepresentations, "REPLY_SCAN_LEASE_FILE", str(Path(folder.name) / "lease.json"))
        item.start()
        self.addCleanup(item.stop)

    def test_one_computer_an_hour(self):
        take = self.views.take_reply_scan
        self.assertEqual(take(["GEM/2026/B/1"], now=1000), (["GEM/2026/B/1"], False))
        self.assertEqual(take(["GEM/2026/B/1"], now=1000 + 60), ([], True))
        self.assertEqual(take(["GEM/2026/B/1"], now=1000 + 55 * 60 + 1), (["GEM/2026/B/1"], False))

    def test_nothing_waiting_takes_nothing(self):
        self.assertEqual(self.views.take_reply_scan([], now=1000), ([], False))
        self.assertEqual(self.views.take_reply_scan(["GEM/2026/B/1"], now=1001), (["GEM/2026/B/1"], False))

    def test_given_back_goes_to_the_next_computer(self):
        self.views.take_reply_scan(["GEM/2026/B/1"], now=1000)
        self.views.release_reply_scan()
        self.assertEqual(self.views.take_reply_scan(["GEM/2026/B/1"], now=1001), (["GEM/2026/B/1"], False))

    def test_an_older_extension_never_blocks_the_cancel_check(self):
        take, bids = self.views.take_reply_scan, ["GEM/2026/B/1"]
        now = time.time()
        self.assertEqual(take(bids, now=now), (bids, False))
        self.assertEqual(take(bids, now=now + 60, reads_status=True), (bids, False))
        self.assertEqual(take(bids, now=now + 120, reads_status=True), ([], True))
        self.assertEqual(take(bids, now=now + 120), ([], True))
        self.views.release_reply_scan()
        self.assertEqual(take(bids, now=now + 180, reads_status=True), ([], True))
        self.assertEqual(take(bids, now=now + 180, reads_status=True, force=True), (bids, False))
        self.views.release_reply_scan(reads_status=True)
        self.assertEqual(take(bids, now=now + 240, reads_status=True), (bids, False))

    def test_every_scan_has_every_bid_the_ones_not_reached_early(self):
        bids = ["GEM/2026/B/1", "GEM/2026/B/2", "GEM/2026/B/3"]
        self.views.take_reply_scan(bids, now=1000, reads_status=True)
        self.views.save_reply_scan_left(["gem/2026/b/3", "GEM/2026/B/9", "GEM/2026/B/1"])
        self.assertEqual(self.views.take_reply_scan(bids, now=1001, reads_status=True), ([], True))
        self.assertEqual(self.views.take_reply_scan(bids, now=9000, reads_status=True),
                         (["GEM/2026/B/1", "GEM/2026/B/3", "GEM/2026/B/2"], False))
        # A bid about to end is always first.
        self.assertEqual(self.views.take_reply_scan(bids, now=13000, reads_status=True, soon={"GEM/2026/B/2"}),
                         (["GEM/2026/B/2", "GEM/2026/B/1", "GEM/2026/B/3"], False))
        # An older extension never reports what it left, so it gets every bid.
        self.assertEqual(self.views.take_reply_scan(bids, now=18000), (bids, False))
        self.views.save_reply_scan_left([])
        self.assertEqual(self.views.take_reply_scan(bids, now=19000, reads_status=True), (bids, False))

    def test_a_long_scan_keeps_its_turn_while_it_saves(self):
        take, bids, minute = self.views.take_reply_scan, ["GEM/2026/B/1"], 60
        self.views.keep_reply_scan(now=1000)
        self.assertEqual(take(bids, now=1000, reads_status=True), (bids, False))
        for at in (20, 50, 60, 70):
            self.views.keep_reply_scan(now=1000 + at * minute)
        self.assertEqual(take(bids, now=1000 + 84 * minute, reads_status=True), ([], True))
        self.assertEqual(take(bids, now=1000 + 86 * minute, reads_status=True), (bids, False))

    def test_a_user_may_only_make_the_reply_scan_calls(self):
        from django.test import RequestFactory
        allowed = self.views._reply_scan_request
        factory = RequestFactory()
        self.assertTrue(allowed(factory.get("/x/?reply_pending=1&auto=1")))
        self.assertFalse(allowed(factory.get("/x/?reply_pending=1")))
        self.assertFalse(allowed(factory.get("/x/")))
        post = lambda body: factory.post("/x/", json.dumps(body), content_type="application/json")
        self.assertTrue(allowed(post({"action": "published_replies", "results": []})))
        self.assertTrue(allowed(post({"action": "reply_scan_release"})))
        self.assertTrue(allowed(post({"action": "reply_scan_left", "bid_numbers": []})))
        self.assertFalse(allowed(post({"results": []})))
        self.assertFalse(allowed(factory.delete("/x/")))


class SavedRepliesTests(SimpleTestCase):
    def test_same_reply_from_either_scan_is_one_reply(self):
        from .views.GemAssignments import _reply_key
        from_page = {"section": "Bid Eligibility Criteria", "query": "Ground 1: Excessive turnover. The bid asks...",
                     "reply": "The criteria have been fixed as per GEM."}
        from_my_representation = {"section": "Eligibility", "query": "Ground 1: Excessive turnover The bid asks",
                                  "reply": "The criteria have been fixed as per GEM"}
        self.assertEqual(_reply_key(from_page), _reply_key(from_my_representation))
        other = {**from_page, "query": "Ground 2: EMD asked from OEM"}
        self.assertNotEqual(_reply_key(from_page), _reply_key(other))

    def test_replied_bids_keep_getting_new_replies(self):
        from types import SimpleNamespace
        from .views.GemAssignments import representation_replied
        bid = lambda **values: SimpleNamespace(**{"representation_marked_at": 1, "representation_returned_at": 2,
                                                  "status": "assigned", "representation_replies": [{"reply": "x"}], **values})
        self.assertTrue(representation_replied(bid()))
        self.assertFalse(representation_replied(bid(representation_replies=[])))  # sent back by admin
        self.assertFalse(representation_replied(bid(representation_returned_at=None)))  # still waiting
        self.assertFalse(representation_replied(bid(status="skipped")))


class CancelledRepresentationTests(SimpleTestCase):
    def test_cancelled_bid_keeps_its_reason(self):
        from datetime import datetime, timezone as tz
        from types import SimpleNamespace
        from .views.GemAssignments import _cancellation_data
        when = datetime(2026, 12, 21, 10, 0, tzinfo=tz.utc)
        row = SimpleNamespace(id=1, bid_no="GEM/2026/B/1", product_type="desktop", item="Desktop", department="Dept",
                              bid_date=None, end_date=when, pdf_url="", assigned_to="ravi",
                              representation_marked_at=when, representation_reason="Brand named",
                              reason="Buyer already issued a corrigendum", cancelled_by="admin", cancelled_at=when)
        data = _cancellation_data(row)
        self.assertEqual(data["reason"], "Buyer already issued a corrigendum")
        self.assertEqual(data["cancelled_by"], "admin")
        self.assertEqual(data["bid_date"], "")
        self.assertEqual(data["end_date"], when.isoformat())


class PricingStageTests(SimpleTestCase):
    def test_desktop_workstation_printer_stages(self):
        from accounts.views.GemAssignments import _review_stage
        self.assertEqual(_review_stage("draft", "pending"), "draft")
        self.assertEqual(_review_stage("configured", "pending"), "draft")
        self.assertEqual(_review_stage("complete", "pending"), "analyser")
        self.assertEqual(_review_stage("complete", "reviewed"), "admin")
        self.assertEqual(_review_stage("complete", "re-analyze"), "re_analyze")
        self.assertEqual(_review_stage("complete", "bid_rejected"), "rejected")
        self.assertEqual(_review_stage("complete", "approved"), "approved")

    def test_aio_toner_stages(self):
        from accounts.views.GemAssignments import _single_status_stage
        self.assertEqual(_single_status_stage("submitted"), "draft")
        self.assertEqual(_single_status_stage("complete"), "analyser")
        self.assertEqual(_single_status_stage("analyzed"), "admin")
        self.assertEqual(_single_status_stage("rejected"), "re_analyze")
        self.assertEqual(_single_status_stage("bid_rejected"), "rejected")
