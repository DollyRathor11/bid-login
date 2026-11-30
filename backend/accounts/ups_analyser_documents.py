"""Generate analyser PDFs from the saved UPS review, not desktop specs."""
import textwrap
from html import escape
from pathlib import Path

import fitz
from django.conf import settings

from .ups_specs import ANALYSER_DOCS, SCHEMAS, specs_fields


def fill_technical_cover_model(page, model_number):
    spans = [span for block in page.get_text("dict")["blocks"] if block["type"] == 0
             for line in block["lines"] for span in line["spans"] if span["text"].strip() == "UT1200E"]
    for span in spans:
        page.add_redact_annot(fitz.Rect(span["bbox"]), fill=False)
    if not spans:
        return
    page.apply_redactions(images=0, graphics=0)
    for span in spans:
        bounds = fitz.Rect(span["bbox"])
        right_aligned = bounds.x0 > page.rect.width * 0.7
        max_width = 180 if right_aligned else 120
        width = fitz.get_text_length(model_number, fontname="helv", fontsize=span["size"])
        size = span["size"] * min(1, max_width / width) if width else span["size"]
        width = fitz.get_text_length(model_number, fontname="helv", fontsize=size)
        x = bounds.x1 - width if right_aligned else (bounds.x0 + bounds.x1 - width) / 2
        color = tuple(((span["color"] >> shift) & 255) / 255 for shift in (16, 8, 0))
        page.insert_text((x, span["origin"][1]), model_number, fontsize=size, color=color)


def technical_compliance_document(bid):
    template = Path(settings.BASE_DIR) / "data" / "tecnical.pdf"
    if not template.is_file():
        raise FileNotFoundError(template)
    document = fitz.open(template)
    try:
        page_number = next((page.number for page in document if page.search_for("TECHNICAL SPECIFICATIONS")), None)
        if page_number is None:
            raise ValueError("The Technical Compliance template has no specifications table.")
        if page_number > 0:
            fill_technical_cover_model(document[0], bid.model_number or "-")
        page = document[page_number]
        page.add_redact_annot(fitz.Rect(28, 90, page.rect.width - 24, 598), fill=(1, 1, 1))
        for rect in page.search_for("UT1200E", clip=fitz.Rect(0, 0, page.rect.width, 70)):
            page.add_redact_annot(rect, fill=(1, 1, 1))
        page.apply_redactions(images=2, graphics=2)

        rows = [
            ("Model Name", bid.model_number or "-"),
            ("UPS Topology", SCHEMAS[bid.ups_type]["label"]),
        ]
        for field in specs_fields(bid.ups_type, bid.specs):
            value = bid.specs.get(field["key"])
            if value:
                rows.append((field["label"], ", ".join(value) if isinstance(value, list) else str(value)))

        with fitz.open() as continuation:
            continuation.insert_pdf(document, from_page=page_number, to_page=page_number)
            top = 91
            y = top
            for label, value in rows:
                lines = [line for paragraph in value.splitlines() for line in textwrap.wrap(paragraph, width=64)] or ["-"]
                for start in range(0, len(lines), 40):
                    label_text = label if start == 0 else f"{label} (continued)"
                    value_lines = lines[start:start + 40]
                    height = max(18, 8 + 11 * max(len(value_lines), len(textwrap.wrap(label_text, width=36))))
                    if y + height > 770:
                        page_number += 1
                        document.insert_pdf(continuation, start_at=page_number)
                        page = document[page_number]
                        y = top
                    left = fitz.Rect(29, y, 223, y + height)
                    right = fitz.Rect(223, y, page.rect.width - 25, y + height)
                    page.draw_rect(left, color=(0.25, 0.25, 0.25), fill=(0.88, 0.88, 0.88), width=0.5)
                    page.draw_rect(right, color=(0.25, 0.25, 0.25), fill=(1, 1, 1), width=0.5)
                    css = "body { font-family: sans-serif; font-size: 8pt; margin: 0; }"
                    page.insert_htmlbox(left + (4, 3, -4, -2), f"<b>{escape(label_text)}</b>", css=css)
                    page.insert_htmlbox(right + (4, 3, -4, -2), "<br>".join(map(escape, value_lines)), css=css)
                    y += height
        return document
    except Exception:
        document.close()
        raise


def analyser_document(bid, doc_type):
    if doc_type == "technical_compliance":
        return technical_compliance_document(bid)

    document = fitz.open()
    label = "Make in India - Local Content" if doc_type == "make_in_india" else dict(ANALYSER_DOCS)[doc_type]
    page = None
    y = 0

    def new_page():
        nonlocal page, y
        page = document.new_page()
        page.insert_text((48, 45), "Laps N Tabs Technology Pvt. Ltd.", fontsize=15, fontname="hebo", color=(0.1, 0.15, 0.25))
        page.insert_text((48, 72), f"UPS - {label}", fontsize=12, fontname="hebo", color=(0.1, 0.3, 0.7))
        page.draw_line((48, 85), (547, 85), color=(0.8, 0.85, 0.9))
        y = 108

    def write(text, bold=False):
        nonlocal y
        normalized = str(text).translate(str.maketrans({"≥": ">=", "≤": "<=", "—": "-", "–": "-", "’": "'"}))
        for paragraph in normalized.splitlines() or [""]:
            for line in textwrap.wrap(paragraph, width=82, break_long_words=True, break_on_hyphens=False) or [""]:
                if y > 780:
                    new_page()
                page.insert_text((48, y), line, fontsize=10, fontname="hebo" if bold else "helv")
                y += 15
        y += 5

    new_page()
    for title, value in (("Bid Number", bid.bid_no), ("Department", bid.dept_name), ("Organization", bid.organization),
                         ("Address", f"{bid.address}, {bid.pincode}"), ("UPS Type", SCHEMAS[bid.ups_type]["label"]),
                         ("Quantity", bid.qty), ("Bid Start Date", bid.start_date or "-"), ("Bid End Date", bid.end_date or "-")):
        write(f"{title}: {value}")
    if doc_type == "make_in_india":
        write(f"Model Number: {bid.model_number or '-'}")
        write(f"Local Content: {bid.local_content}%", bold=True)
        write("Local content details entered by the admin for this UPS bid.")
        return document
    write(f"Model Number: {bid.model_number or '-'}")
    section_titles = {
        "warranty": "Warranty Details",
        "data_sheet": "UPS Product Specifications",
    }
    write(section_titles[doc_type], bold=True)
    for field in specs_fields(bid.ups_type, bid.specs):
        value = bid.specs.get(field["key"])
        if not value or (doc_type == "warranty" and field["key"] not in ("warranty", "battery_warranty", "rating", "battery_type")):
            continue
        write(f"{field['label']}: {', '.join(value) if isinstance(value, list) else value}")
    for index, current in enumerate(document, 1):
        current.insert_text((48, 815), f"Bid: {bid.bid_no} | Page {index} of {len(document)}", fontsize=8, color=(0.4, 0.4, 0.4))
    return document
