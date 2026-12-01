import json
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import UUID, uuid4

import fitz
from django.http import JsonResponse
from django.test import RequestFactory, SimpleTestCase, override_settings

from .views.DealerQuote import PRODUCTS, list_dealer_quotes, save_dealer_quote, view_dealer_quote


class DealerQuoteTests(SimpleTestCase):
    def request(self, product="desktop"):
        return RequestFactory().post("/api/admin/dealer-quotes/", json.dumps({
            "product": product, "dealer": "Test Dealer", "validity": "30 days",
            "final_price": "12875.50",
            "configuration": {"model_number": "MODEL-123", "warranty": "3 years", "hddreturnable_price": "472.35"},
        }), content_type="application/json")

    @patch("accounts.views.DealerQuote._require_role", return_value=(SimpleNamespace(role="admin"), None))
    def test_each_product_saves_and_downloads_the_same_pdf(self, role):
        with tempfile.TemporaryDirectory() as temporary, override_settings(MEDIA_ROOT=temporary):
            for product, label in PRODUCTS.items():
                with self.subTest(product=product):
                    response = save_dealer_quote(self.request(product))
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response["Content-Type"], "application/pdf")
                    downloaded = b"".join(response.streaming_content)
                    response.close()
                    with fitz.open(stream=downloaded, filetype="pdf") as pdf:
                        text = pdf[0].get_text()
                        header, = pdf[0].get_image_info()
                        self.assertGreater(header["width"], 3000)
                        bounds = fitz.Rect(header["bbox"])
                        self.assertTrue(pdf[0].rect.contains(bounds))
                        self.assertLess(bounds.y0, 5)
                        self.assertGreater(bounds.width, pdf[0].rect.width * 0.98)
                        self.assertAlmostEqual(bounds.width / bounds.height,
                                               header["width"] / header["height"], places=3)
                        self.assertNotIn("Quote to Dealer", text)
                        for value in ("Test Dealer", "30 days", "Final Price: INR 12,875.50", "MODEL-123", label):
                            self.assertIn(value, text)
                        self.assertNotIn("472.35", text)
                    self.assertTrue(any(file.read_bytes() == downloaded
                                        for file in (Path(temporary) / "dealer-quotes").glob("*.pdf")))

    @patch("accounts.views.DealerQuote._require_role", return_value=(None, JsonResponse({}, status=403)))
    def test_non_admin_cannot_save_a_quote(self, role):
        self.assertEqual(save_dealer_quote(self.request()).status_code, 403)
        role.assert_called_once()
        self.assertEqual(role.call_args.args[1], {"admin"})

    @patch("accounts.views.DealerQuote._require_role", return_value=(SimpleNamespace(role="admin"), None))
    def test_saved_list_includes_legacy_pdf_and_reopens_original(self, role):
        with tempfile.TemporaryDirectory() as temporary, override_settings(MEDIA_ROOT=temporary):
            folder = Path(temporary) / "dealer-quotes"
            folder.mkdir()
            legacy_id = uuid4()
            with fitz.open() as pdf:
                pdf.new_page().insert_text((48, 60), "Dealer Name: Earlier Dealer\nProduct: Desktop\nPrice Validity: 30 days")
                pdf.set_metadata({"title": "Desktop Dealer Quote", "author": "(anonymous)"})
                original = pdf.tobytes()
            (folder / f"{legacy_id.hex}.pdf").write_bytes(original)
            saved = save_dealer_quote(self.request("ups"))
            saved.close()
            query = RequestFactory().get("/api/admin/dealer-quotes/saved/")
            results = json.loads(list_dealer_quotes(query).content)["results"]
            self.assertEqual([(quote["dealer"], quote["product"]) for quote in results],
                             [("Test Dealer", "UPS"), ("Earlier Dealer", "Desktop")])
            response = view_dealer_quote(query, UUID(results[1]["id"]))
            self.assertEqual(b"".join(response.streaming_content), original)
            self.assertIn("inline", response["Content-Disposition"])
            response.close()
