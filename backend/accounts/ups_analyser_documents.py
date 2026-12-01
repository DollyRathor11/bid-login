"""Generate analyser PDFs from the saved UPS review, not desktop specs."""
import textwrap
from html import escape
from pathlib import Path

import fitz
from django.conf import settings

from .ups_specs import ANALYSER_DOCS, SCHEMAS, specs_fields


def ups_data_sheet(bid):
    backend = Path(settings.BASE_DIR)
    logo = backend.parent / "frontend" / "src" / "assets" / "documents" / "letterhead.png"
    if logo.is_file():
        letterhead = logo.read_bytes()
    else:
        with fitz.open(Path(settings.MEDIA_ROOT) / "templates" / "documents.pdf") as source:
            template = source[5] if len(source) > 5 else source[0]
            letterhead = template.get_pixmap(matrix=fitz.Matrix(2, 2),
                                             clip=fitz.Rect(0, 0, template.rect.width, 112)).tobytes("png")

    sections = {"POWER & PERFORMANCE": [], "BATTERY & BACKUP": [], "PHYSICAL & ENVIRONMENTAL": [],
                "WARRANTY & COMPLIANCE": [], "ADDITIONAL SPECIFICATIONS": []}
    power = {"rating", "input_voltage", "output_voltage", "inverter", "efficiency", "overload",
             "isolation_transformer", "avr_variation", "thd", "protections"}
    battery = {"backup", "battery_location", "battery_type", "battery_capacity", "battery_count", "vah"}
    physical = {"mounting", "enclosure", "ingress", "temperature_lower", "temperature_upper", "humidity"}
    compliance = {"warranty", "battery_warranty", "compliance", "environmental_reports", "test_report", "furnish_reports", "bis"}
    for field in specs_fields(bid.ups_type, bid.specs):
        key = field["key"]
        value = bid.specs.get(key)
        if not value:
            continue
        section = ("POWER & PERFORMANCE" if key in power else "BATTERY & BACKUP" if key in battery else
                   "PHYSICAL & ENVIRONMENTAL" if key in physical else "WARRANTY & COMPLIANCE" if key in compliance else
                   "ADDITIONAL SPECIFICATIONS")
        sections[section].append((field["label"], ", ".join(value) if isinstance(value, list) else str(value)))

    details = [
        ("Bid Number", bid.bid_no), ("Model Number", bid.model_number or "Not Specified"),
        ("UPS Type", SCHEMAS[bid.ups_type]["label"]), ("Quantity", str(bid.qty)),
    ]
    document = fitz.open()
    border = (0.55, 0.55, 0.55)
    css = "body { font-family: sans-serif; font-size: 8pt; margin: 0; }"

    def new_page():
        page = document.new_page(width=595, height=842)
        page.insert_image(fitz.Rect(22, 7, 573, 107), stream=letterhead)
        page.insert_textbox(fitz.Rect(52, 119, 543, 145), "UPS Product Data Sheet",
                            fontsize=14, fontname="hebo", align=1)
        return page

    try:
        page, y = new_page(), 160
        for heading, rows in [("PRODUCT DETAILS", details), *sections.items()]:
            needs_heading = True
            for label, value in rows:
                lines = [line for paragraph in value.splitlines() for line in textwrap.wrap(paragraph, width=62)] or ["-"]
                for start in range(0, len(lines), 36):
                    chunk = lines[start:start + 36]
                    label_text = f"{label} (continued)" if start else label
                    height = max(22, 10 + 11 * max(len(chunk), len(textwrap.wrap(label_text, width=38))))
                    if y + height + (24 if needs_heading else 0) > 800:
                        page, y = new_page(), 160
                        needs_heading = True
                    if needs_heading:
                        rect = fitz.Rect(52, y, 543, y + 24)
                        page.draw_rect(rect, color=border, fill=(0.9, 0.9, 0.9), width=0.7)
                        page.insert_text((59, y + 15), heading, fontsize=8.5, fontname="hebo")
                        y += 24
                        needs_heading = False
                    left, right = fitz.Rect(52, y, 255, y + height), fitz.Rect(255, y, 543, y + height)
                    page.draw_rect(left, color=border, fill=(0.97, 0.97, 0.97), width=0.55)
                    page.draw_rect(right, color=border, width=0.55)
                    page.insert_htmlbox(left + (7, 3, -5, -2), f"<b>{escape(label_text)}</b>", css=css)
                    page.insert_htmlbox(right + (7, 3, -5, -2), "<br>".join(map(escape, chunk)), css=css)
                    y += height
            if rows:
                y += 3
        for number, page in enumerate(document, 1):
            page.insert_text((528, 825), str(number), fontsize=8, fontname="hebo")
        return document
    except Exception:
        document.close()
        raise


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
    if doc_type == "data_sheet":
        return ups_data_sheet(bid)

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
    write("Warranty Details", bold=True)
    for field in specs_fields(bid.ups_type, bid.specs):
        value = bid.specs.get(field["key"])
        if not value or field["key"] not in ("warranty", "battery_warranty", "rating", "battery_type"):
            continue
        write(f"{field['label']}: {', '.join(value) if isinstance(value, list) else value}")
    for index, current in enumerate(document, 1):
        current.insert_text((48, 815), f"Bid: {bid.bid_no} | Page {index} of {len(document)}", fontsize=8, color=(0.4, 0.4, 0.4))
    return document
