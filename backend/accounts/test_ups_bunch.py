import json
import tempfile
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

import fitz
from django.core import signing
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from .models import DesktopBid, UpsBid, User
from .ups_specs import SCHEMAS, specs_fields
from .views.BunchBids import bunch_status, eligible_groups
from .views.Ups import validate_file, validate_metadata, validate_specs
from .views.UpsDocuments import personalize


def valid_specs(ups_type="line_interactive", large=False):
    specs = {"capacity_range": "above_10" if large else "up_to_10"} if ups_type == "online_with_battery" else {}
    for field in specs_fields(ups_type, specs):
        if field["required"]:
            specs[field["key"]] = field["options"][0]
    return specs


class UpsValidationTests(SimpleTestCase):
    def test_all_three_categories_and_both_battery_ranges(self):
        for category in SCHEMAS:
            with self.subTest(category=category):
                validate_specs(category, valid_specs(category))
        validate_specs("online_with_battery", valid_specs("online_with_battery", large=True))

    def test_without_battery_cannot_retain_battery_fields(self):
        specs = valid_specs("online_without_battery")
        specs["battery_type"] = "SMF"
        with self.assertRaises(ValueError):
            validate_specs("online_without_battery", specs)

    def test_missing_rating_rejected(self):
        for field in ("rating",):
            specs = valid_specs("online_with_battery")
            specs.pop(field)
            with self.assertRaises(ValueError):
                validate_specs("online_with_battery", specs)

    def test_capacity_range_not_required(self):
        specs = valid_specs("online_with_battery")
        specs.pop("capacity_range")
        validate_specs("online_with_battery", specs)

    def test_buyer_exact_values_are_allowed(self):
        specs = valid_specs()
        specs["rating"] = "2.5 KVA as required by buyer"
        validate_specs("line_interactive", specs)

    def test_multiselect_requires_a_list(self):
        specs = valid_specs()
        specs["protections"] = "Overload"
        with self.assertRaises(ValueError):
            validate_specs("line_interactive", specs)

    def test_invalid_pincode_quantity_and_date_range_rejected(self):
        base = {"bid_no": "GEM/UPS/123", "dept_name": "Test", "organization": "Test", "address": "Test", "pincode": "226020", "qty": 1}
        for change in ({"pincode": "123"}, {"qty": 0}, {"qty": "1.5"}, {"start_date": "2026-11-17", "end_date": "2026-11-16"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate_metadata({**base, **change})

    def test_upload_rejects_disguised_pdf(self):
        with self.assertRaises(ValueError):
            validate_file(SimpleUploadedFile("bad.pdf", b"not a PDF", content_type="application/pdf"))

    def test_grouping_normalizes_case_and_outer_spaces_but_requires_different_products(self):
        rows = [{"bid_no": " GEM/123 ", "product": "desktop"}, {"bid_no": "gem/123", "product": "aio"},
                {"bid_no": "GEM/456", "product": "printer"}, {"bid_no": "GEM/456", "product": "printer"},
                {"bid_no": "GEM/789", "product": "ups"}]
        groups = eligible_groups(rows)
        self.assertEqual(set(groups), {"gem/123", "gem/789"})
        self.assertEqual(len(groups["gem/123"]), 2)

    def test_mixed_group_is_not_approved_early(self):
        self.assertEqual(bunch_status([{"status": "approved"}, {"status": "pending"}]), "pending")
        self.assertEqual(bunch_status([{"status": "approved"}, {"status": "approved"}]), "approved")
        self.assertEqual(bunch_status([{"status": "approved"}, {"status": "re-analyze"}]), "re-analyze")

    def test_printer_and_multifunction_are_distinct_products(self):
        rows = [{"bid_no": "GEM/123", "product": "printer", "product_kind": "printer"}, {"bid_no": "GEM/123", "product": "printer", "product_kind": "multifunction_printer"}]
        self.assertEqual(len(eligible_groups(rows)["gem/123"]), 2)

    def test_document_personalization_removes_previous_buyer_and_bid(self):
        with fitz.open() as document:
            page = document.new_page()
            page.insert_text((72, 110), "To,\nOLD BUYER\nOLD ORGANIZATION\nOLD ADDRESS\n\nTender No: GEM/2026/B/OLD Dated: 01-01-2026")
            page.insert_text((72, 300), "Subject: General Certificate\nOriginal declaration stays here.")
            bid = SimpleNamespace(dept_name="UPS DEPARTMENT", organization="UPS ORGANIZATION", address="NEW ADDRESS", pincode="226020", bid_no="GEM/UPS/NEW", start_date="2026-11-17")
            personalize(document, bid)
            result = page.get_text()
            self.assertIn("GEM/UPS/NEW", result)
            self.assertIn("UPS DEPARTMENT", result)
            self.assertNotIn("OLD BUYER", result)
            self.assertNotIn("GEM/2026/B/OLD", result)
            self.assertIn("Original declaration stays here.", result)


class UpsWorkflowTests(TestCase):
    def setUp(self):
        self.owner = User.objects.create(username="ups-owner", email="ups-owner@test.invalid", password="unused", role="user")
        self.other = User.objects.create(username="ups-other", email="ups-other@test.invalid", password="unused", role="user")
        self.analyser = User.objects.create(username="ups-analyser", email="ups-analyser@test.invalid", password="unused", role="analyser")
        self.admin = User.objects.create(username="ups-admin", email="ups-admin@test.invalid", password="unused", role="admin")
        self.payload = {"bid_no": "GEM/UPS/123", "dept_name": "Test Department", "organization": "Test Organization", "address": "Test Address", "pincode": "226020", "qty": 2, "ups_type": "line_interactive", "specs": valid_specs()}

    def client_for(self, user):
        token = signing.dumps({"user_id": user.pk, "role": user.role}, salt="gem-api-auth")
        return Client(HTTP_AUTHORIZATION=f"Bearer {token}")

    def create_bid(self):
        response = self.client_for(self.owner).post("/api/ups-bids/create/", data=json.dumps(self.payload), content_type="application/json")
        self.assertEqual(response.status_code, 201, response.content)
        return response.json()["id"]

    def submit_bid(self, bid_id):
        response = self.client_for(self.owner).post(f"/api/ups-bids/{bid_id}/documents/", {"selected_general_docs": '["manufacturer_auth"]'})
        self.assertEqual(response.status_code, 200, response.content)

    def test_user_ups_library_lists_and_serves_original_pdf(self):
        bid_id = self.create_bid()
        client = self.client_for(self.owner)
        filename = "UPS Certificate (1).pdf"
        doc_id = f"library:{filename}"
        with tempfile.TemporaryDirectory() as temporary, override_settings(BASE_DIR=Path(temporary)):
            folder = Path(temporary) / "data" / "ups document"
            folder.mkdir(parents=True)
            with fitz.open() as document:
                document.new_page().insert_text((48, 60), "Original certificate")
                original = document.tobytes()
            (folder / filename).write_bytes(original)
            schema = client.get("/api/ups-bids/schema/").json()
            self.assertEqual(schema["documents"], [{"id": doc_id, "label": "UPS Certificate (1)"}])
            preview = client.post(f"/api/ups-bids/{bid_id}/generate-docs/",
                                  json.dumps({"doc_type": doc_id}), content_type="application/json")
            self.assertEqual(preview.status_code, 200)
            self.assertEqual(preview["Content-Type"], "application/pdf")
            self.assertEqual(b"".join(preview.streaming_content), original)
            submitted = client.post(f"/api/ups-bids/{bid_id}/documents/",
                                    {"selected_general_docs": json.dumps([doc_id])})
            self.assertEqual(submitted.status_code, 200, submitted.content)
            self.assertEqual(submitted.json()["selected_general_docs"], [doc_id])

    def review(self, user, bid_id, data):
        return self.client_for(user).post(f"/api/ups-bids/{bid_id}/review/", data=json.dumps(data), content_type="application/json")

    def test_admin_bid_search_preview_returns_the_saved_ups_form(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        url = f"/api/admin/dashboard/bid-search/ups/{bid_id}/"
        self.assertEqual(self.client_for(self.owner).get(url).status_code, 403)
        response = self.client_for(self.admin).get(url)
        self.assertEqual(response.status_code, 200, response.content)
        data = response.json()
        self.assertEqual(data["status"], "Pending analysis")
        self.assertEqual(data["details"]["bid_no"], self.payload["bid_no"])
        self.assertEqual(data["details"]["specs"], self.payload["specs"])
        self.assertEqual(self.client_for(self.admin).get(url, {"format": "approval"}).json(),
                         [{**data["details"], "status": "pending", "can_admin_review": False}])

    def test_desktop_search_preview_uses_pending_or_approved_form_status(self):
        bid = DesktopBid.objects.create(bid_no="GEM/DESKTOP/PREVIEW", date=timezone.localdate(),
                                        status="complete", review_status="reviewed", total_price=12345)
        client = self.client_for(self.admin)
        url = f"/api/admin/dashboard/bid-search/desktop/{bid.pk}/"
        pending = client.get(url, {"format": "approval"})
        self.assertEqual(pending.status_code, 200, pending.content)
        self.assertEqual(pending.json()[0]["status"], "pending")
        self.assertTrue(pending.json()[0]["can_admin_review"])
        DesktopBid.objects.filter(pk=bid.pk).update(review_status="approved")
        approved = client.get(url, {"format": "approval"})
        self.assertEqual(approved.status_code, 200, approved.content)
        self.assertEqual(approved.json()[0]["status"], "approved")
        self.assertTrue(approved.json()[0]["can_admin_review"])
        self.assertEqual(approved.json()[0]["total_price"], 12345)

    def send_admin(self, bid_id, **data):
        saved = self.review(self.analyser, bid_id, {"action": "save_analysis", **data})
        self.assertEqual(saved.status_code, 200, saved.content)
        return self.review(self.analyser, bid_id, {"action": "send_admin", "selected_analyser_docs": ["warranty", "technical_compliance", "data_sheet"]})

    def test_submit_analyse_approve_and_lock(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        denied = self.review(self.admin, bid_id, {"action": "approved", "unit_price": "5000", "local_content": "40"})
        self.assertEqual(denied.status_code, 409)
        response = self.send_admin(bid_id, model_number="UPS-001")
        self.assertEqual(response.status_code, 200, response.content)
        for action in ("approved", "re-analyze"):
            self.assertEqual(self.review(self.admin, bid_id, {"action": action, "local_content": "40"}).status_code, 400)
        response = self.review(self.admin, bid_id, {"action": "approved", "unit_price": "5000", "local_content": "0", "epbg": "0", "approved_price": "5000"})
        self.assertEqual(response.status_code, 200, response.content)
        bid = UpsBid.objects.get(pk=bid_id)
        self.assertEqual((bid.status, bid.analyser_username, bid.admin_username), ("approved", self.analyser.username, self.admin.username))
        self.assertEqual(bid.local_content, Decimal(0))
        self.assertEqual(self.review(self.analyser, bid_id, {"action": "send_admin", "model_number": "CHANGED"}).status_code, 409)

    def test_admin_pricing_validation_and_persisted_changes(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        self.assertEqual(self.send_admin(bid_id).status_code, 200)
        base = {"local_content": "0", "approved_price": "5100"}
        for action in ("approved", "re-analyze"):
            for epbg in ("", "5"):
                response = self.review(self.admin, bid_id, {**base, "action": action, "epbg": epbg})
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "analyzed")
        for local in ("", "101", "-1"):
            response = self.review(self.admin, bid_id, {**base, "action": "approved", "epbg": "0", "local_content": local})
            self.assertEqual(response.status_code, 400)
        response = self.review(self.admin, bid_id, {**base, "action": "approved", "epbg": "5", "epbg_price": "100", "freight_price": "50", "margin": "200", "dept_name": "Updated department"})
        self.assertEqual(response.status_code, 200, response.content)
        bid = UpsBid.objects.get(pk=bid_id)
        self.assertEqual(bid.dept_name, "Updated department")
        self.assertEqual(Decimal(bid.admin_pricing["approved_price"]), Decimal("5100"))
        updated = self.review(self.admin, bid_id, {"action": "approved", "epbg": "0", "margin": "0"})
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(Decimal(updated.json()["approved_price"]), Decimal("5100"))

    def test_admin_can_approve_ups_without_local_content(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        self.assertEqual(self.send_admin(bid_id).status_code, 200)
        response = self.review(self.admin, bid_id, {"action": "approved", "epbg": "0", "approved_price": "5000"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(UpsBid.objects.get(pk=bid_id).local_content)

    def test_reject_requires_reason_but_not_pricing(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        self.assertEqual(self.send_admin(bid_id).status_code, 200)
        self.assertEqual(self.review(self.admin, bid_id, {"action": "bid_rejected"}).status_code, 400)
        response = self.review(self.admin, bid_id, {"action": "bid_rejected", "note": "Wrong specifications"})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(UpsBid.objects.get(pk=bid_id).admin_note, "Wrong specifications")

    def test_user_model_number_is_saved_and_available_to_staff(self):
        self.payload["model_number"] = "UPS-USER-100"
        bid_id = self.create_bid()
        self.assertEqual(UpsBid.objects.get(pk=bid_id).model_number, "UPS-USER-100")
        self.submit_bid(bid_id)
        response = self.client_for(self.analyser).get(f"/api/ups-bids/{bid_id}/")
        self.assertEqual(response.json()["model_number"], "UPS-USER-100")
        self.assertEqual(self.send_admin(bid_id, model_number="UPS-REVIEW-200").status_code, 200)
        response = self.client_for(self.admin).get(f"/api/ups-bids/{bid_id}/")
        self.assertEqual(response.json()["model_number"], "UPS-REVIEW-200")

    def test_analyser_can_send_ups_without_model_or_price(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        response = self.send_admin(bid_id)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "analyzed")

    def test_approved_bunch_price_paper_has_one_page_per_approved_product(self):
        bid_id = self.create_bid()
        UpsBid.objects.filter(pk=bid_id).update(status="approved", admin_pricing={"approved_price": "12500"})
        DesktopBid.objects.create(bid_no=self.payload["bid_no"], date=timezone.localdate(),
                                  status="complete", review_status="approved", total_price=25000)
        url = "/api/bunch-bids/approved-price-paper/"
        query = {"bid_no": self.payload["bid_no"]}
        self.assertEqual(self.client_for(self.owner).get(url, query).status_code, 403)
        analyser = self.client_for(self.analyser)
        preview = analyser.get(url, {**query, "format": "json"})
        self.assertEqual(preview.status_code, 200, preview.content)
        self.assertEqual([item["product_name"] for item in preview.json()["items"]], ["Desktop", "UPS"])
        response = analyser.get(url, query)
        self.assertEqual(response.status_code, 200, response.content)
        with fitz.open(stream=response.content, filetype="pdf") as document:
            self.assertEqual(document.page_count, 2)
            self.assertIn("INR 25000", document[0].get_text())
            self.assertIn("INR 12500", document[1].get_text())

    def test_only_assigned_analyser_can_delete_approved_ups(self):
        bid_id = self.create_bid()
        url = f"/api/ups-bids/{bid_id}/delete-approved/"
        analyser = self.client_for(self.analyser)
        self.assertEqual(analyser.delete(url).status_code, 404)
        UpsBid.objects.filter(pk=bid_id).update(status="approved", analyser_username="another-analyser")
        self.assertEqual(analyser.delete(url).status_code, 403)
        UpsBid.objects.filter(pk=bid_id).update(analyser_username=self.analyser.username)
        self.assertEqual(analyser.delete(url).status_code, 200)
        self.assertFalse(UpsBid.objects.filter(pk=bid_id).exists())

    def test_bulk_delete_checks_assignment_for_every_approved_ups(self):
        ids = [self.create_bid(), self.create_bid()]
        UpsBid.objects.filter(pk__in=ids).update(status="approved", analyser_username=self.analyser.username)
        UpsBid.objects.filter(pk=ids[1]).update(analyser_username="another-analyser")
        client = self.client_for(self.analyser)
        url = "/api/ups-bids/bulk-delete-approved/"
        body = json.dumps({"ids": ids})
        self.assertEqual(client.delete(url, body, content_type="application/json").status_code, 403)
        self.assertEqual(UpsBid.objects.filter(pk__in=ids).count(), 2)
        UpsBid.objects.filter(pk=ids[1]).update(analyser_username=self.analyser.username)
        self.assertEqual(client.delete(url, body, content_type="application/json").status_code, 200)
        self.assertFalse(UpsBid.objects.filter(pk__in=ids).exists())

    def test_admin_bunch_delete_removes_only_approved_members(self):
        approved_ups = self.create_bid()
        pending_ups = self.create_bid()
        UpsBid.objects.filter(pk=approved_ups).update(status="approved")
        UpsBid.objects.filter(pk=pending_ups).update(status="complete")
        desktop = DesktopBid.objects.create(bid_no=self.payload["bid_no"], date=timezone.localdate(),
                                             status="complete", review_status="approved")
        url = "/api/bunch-bids/delete-approved/"
        body = json.dumps({"bid_numbers": [self.payload["bid_no"]]})
        self.assertEqual(self.client_for(self.analyser).delete(url, body, content_type="application/json").status_code, 403)
        response = self.client_for(self.admin).delete(url, body, content_type="application/json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["deleted_products"], 2)
        self.assertTrue(UpsBid.objects.filter(pk=pending_ups).exists())
        self.assertFalse(UpsBid.objects.filter(pk=approved_ups).exists())
        self.assertFalse(DesktopBid.objects.filter(pk=desktop.pk).exists())

    def test_next_saves_specs_but_does_not_send_to_admin(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        specs = {**self.payload["specs"], "rating": "0.8"}
        saved = self.review(self.analyser, bid_id, {"action": "save_analysis", "specs": specs})
        self.assertEqual(saved.status_code, 200, saved.content)
        bid = UpsBid.objects.get(pk=bid_id)
        self.assertEqual(bid.status, "complete")
        self.assertEqual(bid.specs["rating"], "0.8")
        self.assertIsNotNone(bid.analysis_saved_at)
        self.assertEqual(bid.selected_analyser_docs, [])
        denied = self.review(self.admin, bid_id, {"action": "approved", "unit_price": "5000", "local_content": "40"})
        self.assertEqual(denied.status_code, 409)

    def test_analyser_metadata_edits_reach_admin_after_documents_step(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        edits = {
            "bid_no": "GEM/UPS/456", "dept_name": "Updated Department",
            "organization": "Updated Organization", "address": "Updated Address",
            "pincode": "226021", "qty": 3, "atc": "Updated ATC\nSecond line",
            "start_date": "2026-11-23", "end_date": "2026-11-30",
        }
        invalid = self.review(self.analyser, bid_id, {"action": "save_analysis", **edits, "qty": 0})
        self.assertEqual(invalid.status_code, 400)
        self.assertEqual(UpsBid.objects.get(pk=bid_id).bid_no, self.payload["bid_no"])
        sent = self.send_admin(bid_id, **edits)
        self.assertEqual(sent.status_code, 200, sent.content)
        admin_view = self.client_for(self.admin).get(f"/api/ups-bids/{bid_id}/")
        self.assertEqual(admin_view.status_code, 200, admin_view.content)
        data = admin_view.json()
        self.assertEqual(data["status"], "analyzed")
        self.assertEqual({key: data[key] for key in edits}, edits)

    def test_document_submission_cannot_skip_next_or_use_invalid_documents(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        response = self.review(self.analyser, bid_id, {"action": "send_admin", "selected_analyser_docs": ["warranty"]})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "complete")
        self.assertEqual(self.review(self.analyser, bid_id, {"action": "save_analysis"}).status_code, 200)
        for docs in (None, "warranty", ["unknown"], ["manufacturer_auth"]):
            with self.subTest(docs=docs):
                response = self.review(self.analyser, bid_id, {"action": "send_admin", "selected_analyser_docs": docs})
                self.assertEqual(response.status_code, 400)
        self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "complete")

    def test_final_documents_are_persisted_and_sent_only_at_final_submit(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        self.assertEqual(self.review(self.analyser, bid_id, {"action": "save_analysis"}).status_code, 200)
        response = self.review(self.analyser, bid_id, {"action": "send_admin", "selected_analyser_docs": ["warranty", "data_sheet", "warranty"]})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()["selected_analyser_docs"], ["warranty", "data_sheet"])
        self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "analyzed")

    def test_analyser_pdfs_use_saved_ups_specs_and_preview_does_not_submit(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        client = self.client_for(self.analyser)
        url = f"/api/ups-bids/{bid_id}/generate-docs/"
        response = client.post(url, json.dumps({"doc_type": "data_sheet"}), content_type="application/json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.review(self.analyser, bid_id, {"action": "save_analysis", "model_number": "UPS-BID-001"}).status_code, 200)
        with tempfile.TemporaryDirectory() as temporary, override_settings(MEDIA_ROOT=temporary):
            for doc in ("warranty", "technical_compliance", "data_sheet"):
                with self.subTest(doc=doc):
                    preview = client.post(url, json.dumps({"doc_type": doc, "preview": True}), content_type="application/json")
                    self.assertEqual(preview.status_code, 200)
                    self.assertEqual(preview["Content-Type"], "application/pdf")
                    self.assertEqual(preview["Cache-Control"], "no-store")
                    with fitz.open(stream=preview.content, filetype="pdf") as pdf:
                        if doc != "technical_compliance":
                            self.assertIn(self.payload["bid_no"], pdf[0].get_text())
                        if doc == "data_sheet":
                            first_page = pdf[0]
                            self.assertTrue(first_page.get_images())
                            self.assertIn("UPS Product Data Sheet", first_page.get_text())
                            self.assertIn("UPS-BID-001", first_page.get_text())
                            self.assertIn("POWER & PERFORMANCE", first_page.get_text())
                    response = client.post(url, json.dumps({"doc_type": doc}), content_type="application/json")
                    self.assertEqual(response.status_code, 200, response.content)
                    files = list((Path(temporary) / "generated" / "ups").glob(f"*_{doc}_*.pdf"))
                    self.assertEqual(len(files), 1)
                    with fitz.open(files[0]) as pdf:
                        text = "\n".join(page.get_text() for page in pdf)
                    if doc == "technical_compliance":
                        self.assertIn("TECHNICAL SPECIFICATIONS", text)
                    else:
                        self.assertIn(self.payload["bid_no"], text)
                        self.assertIn("Line Interactive UPS", text)
                        self.assertIn("Standard Warranty for the UPS", text)
            self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "complete")
            denied = self.client_for(self.owner).post(url, json.dumps({"doc_type": "warranty"}), content_type="application/json")
            self.assertEqual(denied.status_code, 403)

    def test_technical_compliance_preview_fills_table_from_saved_bid(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        saved = self.review(self.analyser, bid_id, {
            "action": "save_analysis", "model_number": "UPS-BID-TEST",
            "specs": {**self.payload["specs"], "rating": "0.8", "warranty": "5 years"},
        })
        self.assertEqual(saved.status_code, 200, saved.content)
        response = self.client_for(self.analyser).post(
            f"/api/ups-bids/{bid_id}/generate-docs/",
            json.dumps({"doc_type": "technical_compliance", "preview": True}),
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response["Content-Type"], "application/pdf")
        with fitz.open(stream=response.content, filetype="pdf") as pdf:
            from django.conf import settings
            with fitz.open(Path(settings.BASE_DIR) / "data" / "tecnical.pdf") as original:
                self.assertEqual(len(pdf), len(original))
                cover = pdf[0].get_text()
                self.assertEqual(cover.count("UPS-BID-TEST"), original[0].get_text().count("UT1200E"))
                self.assertNotIn("UT1200E", cover)
                self.assertIn("PRODUCT CALLOUTS", cover)
            table = pdf[1].get_text()
            for value in ("TECHNICAL SPECIFICATIONS", "Model Name", "UPS-BID-TEST",
                          "UPS Rating (KVA)", "0.8", "Standard Warranty for the UPS", "5 years"):
                self.assertIn(value, table)
            self.assertNotIn("UT1200E", table)
            self.assertNotIn("Generator Compatibility", table)

    def test_approved_ups_atc_bundle_includes_selected_documents_only(self):
        bid_id = self.create_bid()
        url = f"/api/ups-bids/{bid_id}/generate-docs/"
        client = self.client_for(self.analyser)
        body = json.dumps({"doc_type": "approved_atc_documents"})
        self.assertEqual(client.post(url, body, content_type="application/json").status_code, 404)
        UpsBid.objects.filter(pk=bid_id).update(status="approved", selected_analyser_docs=["warranty"])
        with tempfile.TemporaryDirectory() as temporary, override_settings(MEDIA_ROOT=temporary):
            response = client.post(url, body, content_type="application/json")
            self.assertEqual(response.status_code, 200, response.content)
            output = next((Path(temporary) / "generated" / "ups").glob("*.pdf"))
            with fitz.open(output) as pdf:
                self.assertGreater(len(pdf), 1)
                self.assertIn("WARRANTY", pdf[0].get_text())
                self.assertNotIn("DATA SHEET", pdf[0].get_text())

    def test_approved_ups_all_documents_has_paginated_desktop_style_index(self):
        bid_id = self.create_bid()
        with tempfile.TemporaryDirectory() as temporary, override_settings(BASE_DIR=Path(temporary), MEDIA_ROOT=temporary):
            folder = Path(temporary) / "data" / "ups document"
            folder.mkdir(parents=True)
            long_name = "ISO Certificate - Cyber Power Systems India Pvt Ltd"
            filenames = [long_name + ".pdf", *(f"UPS Certificate {number:02}.pdf" for number in range(19))]
            with fitz.open() as certificate:
                for number in range(2):
                    certificate.new_page().insert_text((48, 60), f"Original UPS page {number + 1}")
                for name in filenames:
                    certificate.save(folder / name)
            UpsBid.objects.filter(pk=bid_id).update(status="approved",
                                                    selected_general_docs=[f"library:{name}" for name in filenames],
                                                    selected_analyser_docs=["warranty"])
            response = self.client_for(self.analyser).post(
                f"/api/ups-bids/{bid_id}/generate-docs/",
                json.dumps({"doc_type": "approved_all_documents"}), content_type="application/json",
            )
            self.assertEqual(response.status_code, 200, response.content)
            output = next((Path(temporary) / "generated" / "ups").glob("*.pdf"))
            with fitz.open(output) as pdf:
                for page in (pdf[0], pdf[1]):
                    for label in ("S.NO.", "DOCUMENTS", "PAGE FROM", "PAGE TO"):
                        self.assertIn(label, page.get_text())
                self.assertIn("NON-ATC DOCUMENTS", pdf[0].get_text())
                self.assertIn(long_name, " ".join(pdf[0].get_text().split()))
                self.assertIn("UPS Certificate 00\n1\n2", pdf[0].get_text())
                self.assertIn("ATC DOCUMENTS\n21\nWARRANTY", pdf[1].get_text())
                self.assertIn("Original UPS page 1", pdf[2].get_text())
                self.assertTrue(pdf[3].get_text().endswith("\n2\n"))

    def test_admin_local_content_preview_does_not_change_saved_bid(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        url = f"/api/ups-bids/{bid_id}/generate-docs/"
        admin = self.client_for(self.admin)
        self.assertEqual(admin.post(url, json.dumps({"doc_type": "make_in_india", "local_content": ""}), content_type="application/json").status_code, 400)
        self.assertEqual(self.client_for(self.owner).post(url, json.dumps({"doc_type": "make_in_india", "local_content": "40"}), content_type="application/json").status_code, 403)
        with tempfile.TemporaryDirectory() as temporary, override_settings(MEDIA_ROOT=temporary):
            response = admin.post(url, json.dumps({"doc_type": "make_in_india", "local_content": "40"}), content_type="application/json")
            self.assertEqual(response.status_code, 200, response.content)
            files = list((Path(temporary) / "generated" / "ups").glob("*.pdf"))
            with fitz.open(files[0]) as document:
                self.assertIn("Local Content: 40%", document[0].get_text())
            self.assertIsNone(UpsBid.objects.get(pk=bid_id).local_content)

    def test_ownership_roles_and_documents_enforced(self):
        bid_id = self.create_bid()
        self.assertEqual(Client().get("/api/ups-bids/schema/").status_code, 401)
        self.assertEqual(self.client_for(self.other).get(f"/api/ups-bids/{bid_id}/").status_code, 404)
        self.assertEqual(self.client_for(self.other).post(f"/api/ups-bids/{bid_id}/documents/", {"selected_general_docs": '["manufacturer_auth"]'}).status_code, 404)
        response = self.client_for(self.owner).post(f"/api/ups-bids/{bid_id}/documents/", {"selected_general_docs": "[]"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "draft")
        self.assertEqual(self.client_for(self.owner).get("/api/bunch-bids/").status_code, 403)
        self.assertEqual(self.review(self.owner, bid_id, {"action": "send_admin", "model_number": "UPS"}).status_code, 403)

    def test_reanalysis_returns_to_original_analyser_and_reject_is_final(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        self.assertEqual(self.send_admin(bid_id, model_number="UPS-001").status_code, 200)
        self.assertEqual(self.review(self.admin, bid_id, {"action": "re-analyze", "unit_price": "5000", "epbg": "0", "note": "Check backup"}).status_code, 200)
        self.assertIsNone(UpsBid.objects.get(pk=bid_id).analysis_saved_at)
        self.assertEqual(self.send_admin(bid_id, model_number="UPS-002").status_code, 200)
        self.assertEqual(self.review(self.admin, bid_id, {"action": "bid_rejected", "note": "Does not meet specification"}).status_code, 200)
        self.assertEqual(UpsBid.objects.get(pk=bid_id).status, "bid_rejected")

    @patch("accounts.views.BunchBids._model")
    def test_bunch_api_combines_existing_product_with_ups(self, model):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        legacy_bid = SimpleNamespace(pk=987, bid_no="gem/ups/123 ", dept_name="Desktop Dept", qty=1, user=self.owner,
                                     analyser_username="Other Analyser", model_number="DT-1", status="complete", review_status="approved", updated_at=timezone.now(), upload_document=None)
        def legacy_model(product):
            queryset = Mock()
            queryset.select_related.return_value = queryset
            queryset.filter.return_value = queryset
            queryset.iterator.return_value = iter([legacy_bid] if product == "desktop" else [])
            manager = Mock()
            manager.exclude.return_value = queryset
            return SimpleNamespace(objects=manager)
        model.side_effect = legacy_model
        response = self.client_for(self.admin).get("/api/bunch-bids/", {"q": "GEM/UPS/123", "status": "approved"})
        self.assertEqual(response.status_code, 200, response.content)
        groups = response.json()["results"]
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0]["products"], ["desktop"])
        self.assertEqual(groups[0]["status"], "approved")
        self.assertEqual({r["status"] for r in groups[0]["items"]}, {"approved"})

    @patch("accounts.views.BunchBids.PRODUCTS", ())
    def test_admin_bunch_hides_ups_until_final_analyser_submission(self):
        bid_id = self.create_bid()
        self.submit_bid(bid_id)
        query = {"bid_no": self.payload["bid_no"]}
        admin = self.client_for(self.admin)
        analyser = self.client_for(self.analyser)
        self.assertEqual(admin.get("/api/bunch-bids/", query).json()["count"], 0)
        self.assertEqual(analyser.get("/api/bunch-bids/", query).json()["count"], 1)
        self.assertEqual(self.review(self.analyser, bid_id, {"action": "save_analysis"}).status_code, 200)
        self.assertEqual(admin.get("/api/bunch-bids/", query).json()["count"], 0)
        self.assertEqual(self.send_admin(bid_id).status_code, 200)
        data = admin.get("/api/bunch-bids/", query).json()
        self.assertEqual(data["count"], 1)
        self.assertTrue(data["results"][0]["items"][0]["can_review"])
        self.assertEqual(analyser.get("/api/bunch-bids/", {**query, "status": "pending"}).json()["count"], 0)

    def test_admin_bunch_counts_match_card_lists_for_mixed_statuses(self):
        approved = self.create_bid()
        pending = self.create_bid()
        unsubmitted = self.create_bid()
        UpsBid.objects.filter(pk=approved).update(status="approved")
        UpsBid.objects.filter(pk=pending).update(status="analyzed")
        UpsBid.objects.filter(pk=unsubmitted).update(status="complete", bid_no="GEM/UPS/456")
        UpsBid.objects.filter(pk__in=[approved, pending, unsubmitted]).update(analyser_username=self.analyser.username)
        admin = self.client_for(self.admin)
        for filters, expected_total, expected_pending in (
            ({}, 1, 1), ({"user": self.owner.username}, 1, 1), ({"analyser": self.analyser.username}, 1, 1),
        ):
            with self.subTest(filters=filters):
                summary = admin.get("/api/admin/dashboard/bunch/", filters)
                self.assertEqual(summary.status_code, 200)
                stats = summary.json()["stats"]
                self.assertEqual((stats["total"], stats["approved"], stats["pending"]), (expected_total, 1, expected_pending))
                for status, count in (("all", expected_total), ("approved", 1), ("pending", expected_pending)):
                    listed = admin.get("/api/bunch-bids/", {**filters, "dashboard": "1", "status": status})
                    self.assertEqual(listed.status_code, 200)
                    self.assertEqual(listed.json()["count"], count)
                    self.assertTrue(all(item["can_review"] for group in listed.json()["results"] for item in group["items"]))

    @patch("accounts.views.BunchBids.PRODUCTS", ("desktop",))
    def test_bunch_product_links_are_saved_per_product_and_visible_after_submission(self):
        ups_id = self.create_bid()
        self.submit_bid(ups_id)
        desktop = DesktopBid.objects.create(bid_no=self.payload["bid_no"], date=timezone.localdate(),
                                             status="complete", review_status="pending")
        analyser = self.client_for(self.analyser)
        admin = self.client_for(self.admin)
        query = {"bid_no": self.payload["bid_no"], "product_links": "1"}
        expected = {"ups": "https://example.com/ups", "desktop": "https://example.com/desktop"}
        for product, bid_id in (("ups", ups_id), ("desktop", desktop.pk)):
            path = f"/api/bunch-bids/{product}/{bid_id}/product-link/"
            self.assertEqual(analyser.put(path, json.dumps({"url": "javascript:alert(1)"}),
                                          content_type="application/json").status_code, 400)
            response = analyser.put(path, json.dumps({"url": expected[product]}), content_type="application/json")
            self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(admin.get("/api/bunch-bids/", query).json()["results"], [])
        self.assertEqual(self.send_admin(ups_id).status_code, 200)
        DesktopBid.objects.filter(pk=desktop.pk).update(review_status="reviewed")
        items = admin.get("/api/bunch-bids/", query).json()["results"][0]["items"]
        self.assertEqual({item["product"]: item["product_link"] for item in items}, expected)
        self.assertEqual(analyser.put(f"/api/bunch-bids/ups/{ups_id}/product-link/",
                                      json.dumps({"url": ""}), content_type="application/json").status_code, 409)

    def test_admin_all_bids_includes_ups_and_counts_bunch_once(self):
        grouped_ups = self.create_bid()
        ups_only = self.create_bid()
        waiting = self.create_bid()
        UpsBid.objects.filter(pk=grouped_ups).update(status="approved")
        UpsBid.objects.filter(pk=ups_only).update(bid_no="GEM/UPS/456", status="analyzed")
        UpsBid.objects.filter(pk=waiting).update(bid_no="GEM/UPS/789", status="complete")
        DesktopBid.objects.create(bid_no=self.payload["bid_no"], date=timezone.localdate(),
                                  status="complete", review_status="approved")
        DesktopBid.objects.create(bid_no="GEM/DESKTOP/321", date=timezone.localdate(),
                                  status="complete", review_status="approved")
        admin = self.client_for(self.admin)
        url = "/api/admin/dashboard/bunch/"
        stats = admin.get(url, {"scope": "all"}).json()["stats"]
        self.assertEqual((stats["total"], stats["approved"], stats["pending"]), (3, 2, 1))
        rows = admin.get(url, {"scope": "all", "rows": "1", "status": "approved"}).json()["results"]
        self.assertEqual(len(rows), 2)
        self.assertEqual(next(row["products"] for row in rows if row["is_bunch"]), ["desktop", "ups"])
        activity = admin.get("/api/dashboard/daily-activity/", {"product": "all"}).json()
        self.assertEqual(sum(row["total"] for row in activity), 3)

    def test_document_endpoint_uses_templates_without_overwriting_them(self):
        bid_id = self.create_bid()
        with tempfile.TemporaryDirectory() as temporary, override_settings(MEDIA_ROOT=temporary):
            folder = Path(temporary) / "templates"
            folder.mkdir()
            with fitz.open() as template:
                for _ in range(4):
                    page = template.new_page()
                    page.insert_text((72, 110), "To,\nOLD BUYER\nOLD ORGANIZATION\nOLD ADDRESS\n\nTender No: GEM/OLD Dated: 01-01-2026")
                template.save(folder / "documents.pdf")
            original = (folder / "documents.pdf").read_bytes()
            client = self.client_for(self.owner)
            response = client.post(f"/api/ups-bids/{bid_id}/generate-docs/", json.dumps({"doc_type": "manufacturer_auth"}), content_type="application/json")
            self.assertEqual(response.status_code, 200, response.content)
            self.assertEqual(original, (folder / "documents.pdf").read_bytes())
            files = list((Path(temporary) / "generated" / "ups").glob("*.pdf"))
            self.assertEqual(len(files), 1)
            with fitz.open(files[0]) as document:
                self.assertEqual(len(document), 3)
                self.assertIn(self.payload["bid_no"], document[0].get_text())
            denied = self.client_for(self.other).post(f"/api/ups-bids/{bid_id}/generate-docs/", json.dumps({"doc_type": "manufacturer_auth"}), content_type="application/json")
            self.assertEqual(denied.status_code, 404)
