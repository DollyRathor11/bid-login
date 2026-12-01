import json
import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from html import escape
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

import fitz
from django.conf import settings
from django.core.paginator import Paginator
from django.http import FileResponse, JsonResponse
from django.utils.text import slugify
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.utils import ImageReader
from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .Gem import _require_role


PRODUCTS = {
    "desktop": "Desktop", "aio": "AIO", "workstation": "Workstation", "printer": "Printer",
    "multifunction_printer": "Multifunction Printer", "toner": "Toner", "ups": "UPS",
}

SPECIFICATION_LABELS = {
    "hdd": "Hard Disk Drive (HDD)",
    "ssd": "Solid State Drive (SSD)",
    "ssd2": "Secondary Solid State Drive (SSD 2)",
    "os": "Operating System",
    "wifi": "Wi-Fi and Bluetooth",
    "keyboard": "Keyboard and Mouse",
    "hddreturnable": "HDD Return Option",
    "freightinstallation": "Freight and Installation",
    "epbg": "EPBG (%)",
}


def specification_label(key):
    label = key.replace("_", " ").title()
    return SPECIFICATION_LABELS.get(key.lower()) or re.sub(
        r"\b(?:ups|ram|hdd|ssd|os|dvd|usb|epbg|oem|kva)\b",
        lambda match: "kVA" if match[0].lower() == "kva" else match[0].upper(),
        label, flags=re.IGNORECASE,
    )


def quote_folder():
    return Path(settings.MEDIA_ROOT) / "dealer-quotes"


@require_GET
def list_dealer_quotes(request):
    _, error = _require_role(request, {"admin"})
    if error:
        return error
    files = []
    for path in quote_folder().glob("*.pdf"):
        if not re.fullmatch(r"[0-9a-f]{32}", path.stem) or path.is_symlink() or not path.is_file():
            continue
        try:
            files.append((path.stat().st_mtime, path))
        except FileNotFoundError:
            continue
    files.sort(reverse=True)
    page = Paginator(files, 20).get_page(request.GET.get("page", 1))
    quotes = []
    for modified, path in page.object_list:
        dealer, product = "", ""
        try:
            with fitz.open(path) as pdf:
                metadata = pdf.metadata or {}
                dealer = metadata.get("author", "")
                product = metadata.get("title", "").removesuffix(" Dealer Quote")
                if not dealer or dealer == "(anonymous)":
                    text = " ".join(pdf[0].get_text().split())
                    dealer = text.partition("Dealer Name: ")[2].partition(" Product: ")[0]
        except (RuntimeError, OSError, ValueError, IndexError):
            pass
        quotes.append({
            "id": str(UUID(path.stem)), "dealer": dealer or "Dealer name unavailable",
            "product": product, "saved_at": datetime.fromtimestamp(modified, tz=timezone.utc).isoformat(),
        })
    return JsonResponse({"results": quotes, "page": page.number, "pages": page.paginator.num_pages})


@require_GET
def view_dealer_quote(request, quote_id):
    _, error = _require_role(request, {"admin"})
    if error:
        return error
    path = quote_folder() / f"{quote_id.hex}.pdf"
    try:
        if path.is_symlink():
            raise FileNotFoundError
        response = FileResponse(path.open("rb"), filename=f"dealer-quote-{quote_id.hex[:8]}.pdf",
                                content_type="application/pdf")
    except FileNotFoundError:
        return JsonResponse({"error": "Saved quote not found."}, status=404)
    response["Cache-Control"] = "private, no-store"
    return response


def quote_value(value):
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, list):
        return ", ".join(quote_value(item) for item in value)
    if isinstance(value, dict):
        return ", ".join(f"{key.replace('_', ' ').title()}: {quote_value(item)}" for key, item in value.items())
    return "" if value is None else str(value)


def quote_letterhead():
    backend = Path(settings.BASE_DIR)
    template_path = backend / "media" / "templates" / "documents.pdf"
    with fitz.open(template_path) as template:
        page = template[5]
        header = page.get_pixmap(matrix=fitz.Matrix(6, 6),
                                 clip=fitz.Rect(0, 0, page.rect.width, 94))
    return ImageReader(BytesIO(header.tobytes("png")))


@csrf_exempt
@require_POST
def save_dealer_quote(request):
    _, error = _require_role(request, {"admin"})
    if error:
        return error
    try:
        if len(request.body) > 128_000:
            raise ValueError
        data = json.loads(request.body)
        product, dealer, validity, configuration = (
            data[key] for key in ("product", "dealer", "validity", "configuration")
        )
        if product not in PRODUCTS or not isinstance(dealer, str) or not isinstance(validity, str):
            raise ValueError
        dealer, validity = dealer.strip(), validity.strip()
        if not 1 <= len(dealer) <= 200 or not 1 <= len(validity) <= 100:
            raise ValueError
        final_price = None
        if "final_price" in data:
            final_price = Decimal(str(data["final_price"]))
            if not final_price.is_finite() or not Decimal("0.01") <= final_price <= Decimal("999999999999.99"):
                raise ValueError
            if final_price != final_price.quantize(Decimal("0.01")):
                raise ValueError
        if not isinstance(configuration, dict) or not 1 <= len(configuration) <= 150:
            raise ValueError
        fields = [(specification_label(key), quote_value(value))
                  for key, value in configuration.items()
                  if value not in (None, "", [], {}) and not key.lower().replace(" ", "_").endswith("_price")]
        if not fields or any(len(label) > 100 or len(value) > 5000 for label, value in fields):
            raise ValueError
    except (KeyError, TypeError, ValueError, RecursionError, InvalidOperation):
        return JsonResponse({"error": "Enter a dealer name, price validity, a valid final price and product configuration."}, status=400)

    styles = getSampleStyleSheet()
    ink = colors.HexColor("#172B43")
    line = colors.HexColor("#D8E1EB")
    body = styles["BodyText"]
    body.textColor = ink
    body.leading = 14
    caption = ParagraphStyle("QuoteCaption", parent=body, fontName="Helvetica-Bold",
                             fontSize=9, textColor=colors.HexColor("#475D75"))
    price = ParagraphStyle("QuotePrice", parent=body, fontName="Helvetica-Bold",
                           fontSize=10, leading=14)

    def paragraph(text, style=body):
        content = escape(text).replace("\n", "<br/>")
        return Paragraph(content, style)

    details = [
        [paragraph("Dealer Name", caption), paragraph(dealer)],
        [paragraph("Product", caption), paragraph(PRODUCTS[product])],
        [paragraph("Price Validity", caption), paragraph(validity)],
    ]
    summary_style = [
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F5F8FC")),
        ("BOX", (0, 0), (-1, -1), 0.5, line),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 14),
        ("RIGHTPADDING", (0, 0), (-1, -1), 14),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]
    if final_price is not None:
        details.append([paragraph(f"Final Price: INR {final_price:,.2f}", price), ""])
        summary_style.extend([
            ("SPAN", (0, -1), (-1, -1)),
            ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor("#E8EFF8")),
            ("LINEABOVE", (0, -1), (-1, -1), 0.5, line),
            ("TOPPADDING", (0, -1), (-1, -1), 6),
            ("BOTTOMPADDING", (0, -1), (-1, -1), 6),
        ])
    summary = Table(details, colWidths=(118, 401), style=TableStyle(summary_style))
    rows = [["Specification", "Quoted Configuration"]]
    rows.extend([paragraph(label, caption), paragraph(value)] for label, value in fields)
    table = LongTable(rows, colWidths=(205, 314), repeatRows=1, splitInRow=1)
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), ink),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("BACKGROUND", (0, 1), (0, -1), colors.HexColor("#F4F7FA")),
        ("LINEAFTER", (0, 1), (0, -1), 0.35, line),
        ("LINEBELOW", (0, 1), (-1, -1), 0.35, line),
        ("BOX", (0, 0), (-1, -1), 0.5, line),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
    ]))
    letterhead = quote_letterhead()
    source_width, source_height = letterhead.getSize()
    header_margin = 3
    header_width = A4[0] - 2 * header_margin
    header_height = header_width * source_height / source_width

    def draw_letterhead(canvas, document):
        canvas.drawImage(letterhead, header_margin, A4[1] - header_margin - header_height,
                         width=header_width, height=header_height)

    with BytesIO() as output:
        document = SimpleDocTemplate(output, pagesize=A4, leftMargin=32, rightMargin=32,
                                     topMargin=header_margin + header_height + 12,
                                     title=f"{PRODUCTS[product]} Dealer Quote", author=dealer)
        document.build([summary, Spacer(1, 19), table], onFirstPage=draw_letterhead)
        pdf = output.getvalue()
    folder = quote_folder()
    folder.mkdir(parents=True, exist_ok=True)
    reference = uuid4().hex
    path = folder / f"{reference}.pdf"
    temporary = path.with_suffix(".tmp")
    try:
        temporary.write_bytes(pdf)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)
    filename = f"{slugify(dealer)[:70] or 'dealer'}-{product}-quote-{reference[:8]}.pdf"
    return FileResponse(path.open("rb"), as_attachment=True, filename=filename, content_type="application/pdf")
