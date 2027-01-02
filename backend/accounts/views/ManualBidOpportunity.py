import re
from datetime import datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

import fitz
from django.core.files.storage import default_storage
from django.http import JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from ..models import GemBidAssignment, GemBidOpportunity
from .Gem import _require_role
from .GemOpportunities import _data


MANUAL = "manual"
INDIA = ZoneInfo("Asia/Kolkata")
BID_NUMBER = re.compile(r"GEM\s*/\s*(\d{4})\s*/\s*B\s*/\s*(\d+)", re.I)


def manual_row_data(row):
    data = _data(row)
    try:
        assignment = row.assignment
    except GemBidAssignment.DoesNotExist:
        data.update(is_assigned=False, assigned_to_username="")
    else:
        data.update(is_assigned=True, assigned_to_username=assignment.assigned_to.username)
    return data


def parse_pdf_date(value):
    value = " ".join(value.replace(",", " ").split())
    for pattern, date_format in (
        (r"\d{1,2}[-/]\d{1,2}[-/]\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?", None),
        (r"\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?", None),
        (r"\d{1,2}\s+[A-Z]{3,9}\s+\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?", None),
    ):
        match = re.search(pattern, value, re.I)
        if not match:
            continue
        candidate = match.group().upper()
        formats = (
            "%d-%m-%Y", "%d/%m/%Y", "%d-%m-%Y %H:%M", "%d/%m/%Y %H:%M",
            "%d-%m-%Y %H:%M:%S", "%d/%m/%Y %H:%M:%S",
            "%d-%m-%Y %I:%M %p", "%d/%m/%Y %I:%M %p",
            "%d-%m-%Y %H:%M %p", "%d/%m/%Y %H:%M %p",
            "%d-%b-%Y", "%d %b %Y", "%d %B %Y",
            "%d-%b-%Y %H:%M", "%d %b %Y %H:%M", "%d %B %Y %H:%M",
            "%d-%b-%Y %I:%M %p", "%d %b %Y %I:%M %p", "%d %B %Y %I:%M %p",
            "%d-%b-%Y %H:%M %p", "%d %b %Y %H:%M %p", "%d %B %Y %H:%M %p",
            "%d-%b-%Y %H:%M:%S", "%d %b %Y %H:%M:%S", "%d %B %Y %H:%M:%S",
            "%Y-%m-%d", "%Y/%m/%d", "%Y-%m-%d %H:%M",
            "%Y/%m/%d %H:%M", "%Y-%m-%d %H:%M:%S", "%Y/%m/%d %H:%M:%S",
        )
        for fmt in formats:
            try:
                return datetime.strptime(candidate, fmt).isoformat(timespec="minutes")
            except ValueError:
                pass
    return ""


def pdf_fields(upload):
    with fitz.open(stream=upload.read(), filetype="pdf") as document:
        text = " ".join(" ".join(page.get_text(sort=True).split()) for page in document)
    upload.seek(0)
    number = BID_NUMBER.search(text)
    if not number:
        number = BID_NUMBER.search(getattr(upload, "name", ""))
    fields = {"bid_no": f"GEM/{number[1]}/B/{number[2]}"} if number else {}
    for key, labels in (
        ("bid_date", r"(?:Bid\s*/\s*RA\s+)?(?:Bid\s+)?Start\s+Date|Dated"),
        ("end_date", r"(?:Bid\s*/\s*RA\s+)?(?:Bid\s+)?End\s+Date(?:\s*/\s*Time)?"),
    ):
        label = re.search(labels, text, re.I)
        if label:
            date = re.search(
                r"\d{1,2}[-/]\d{1,2}[-/]\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?"
                r"|\d{4}[-/]\d{1,2}[-/]\d{1,2}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?"
                r"|\d{1,2}\s+[A-Z]{3,9}\s+\d{4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)?",
                text[label.end():label.end() + 120], re.I,
            )
            if date:
                fields[key] = parse_pdf_date(date[0])
    item = re.search(r"(?:Item Category|Items?)\s*:?\s*([^\n]+)", text, re.I)
    if item:
        name = re.split(r"\s+(?:GeMARPTS|Searched|Quantity|Department Name|MSE Relaxation)\b", item[1], maxsplit=1, flags=re.I)[0]
        fields["product_name"] = " ".join(name.split())[:500]
    return fields


@csrf_exempt
@require_http_methods(["GET", "POST"])
def manual_bid_opportunities(request):
    _, error = _require_role(request, {"admin", "management"})
    if error:
        return error
    if request.method == "GET":
        document_type = request.GET.get("type", "")
        if document_type not in ("", "boq", "bunch"):
            return JsonResponse({"error": "Unknown document type."}, status=400)
        rows = GemBidOpportunity.objects.filter(is_deleted=False, end_date__gt=timezone.now(), gem_cancelled_at__isnull=True)
        if document_type:
            rows = rows.filter(manual_document_type=document_type, assignment__isnull=True)
        else:
            rows = rows.filter(assignment__isnull=True, product_type=MANUAL)
        return JsonResponse({"results": [manual_row_data(row) for row in rows.select_related("assignment__assigned_to")]})

    upload = request.FILES.get("pdf")
    document_type = request.POST.get("document_type", "bunch")
    if document_type not in ("boq", "bunch"):
        return JsonResponse({"error": "Select BOQ or Bunch Bid."}, status=400)
    if not upload:
        return JsonResponse({"error": "Upload the bid PDF to continue."}, status=400)
    try:
        if upload.size > 10 * 1024 * 1024 or upload.read(5) != b"%PDF-":
            raise ValueError
        upload.seek(0)
        fields = pdf_fields(upload)
    except (ValueError, RuntimeError):
        return JsonResponse({"error": "Upload a readable PDF up to 10 MB."}, status=400)
    number = BID_NUMBER.fullmatch(fields.get("bid_no", ""))
    item = fields.get("product_name", "").strip()
    if not number:
        return JsonResponse({"error": "The uploaded PDF does not contain a readable GeM bid number."}, status=400)
    bid_no = f"GEM/{number[1]}/B/{number[2]}"
    if document_type == "boq":
        from ..bunch_membership import normalized_number
        row = next((item for item in GemBidOpportunity.objects.filter(
            is_deleted=False,
        ) if normalized_number(item.bid_no) == normalized_number(bid_no)), None)
        if row:
            path = default_storage.save(f"manual-bid-pdfs/{uuid4().hex}.pdf", upload)
            row.manual_document_type = document_type
            row.pdf_url = request.build_absolute_uri(default_storage.url(path))
            row.save(update_fields=["manual_document_type", "pdf_url"])
            return JsonResponse(manual_row_data(row), status=200)

    raw_end = fields.get("end_date")
    raw_start = fields.get("bid_date", "")
    end_date = parse_datetime(raw_end or "")
    start_date = parse_datetime(raw_start) if raw_start else None
    if not end_date or not start_date:
        return JsonResponse({"error": "Could not read the bid start and end dates from this PDF."}, status=400)
    if timezone.is_naive(end_date):
        end_date = timezone.make_aware(end_date, INDIA)
    if timezone.is_naive(start_date):
        start_date = timezone.make_aware(start_date, INDIA)
    if end_date <= timezone.now():
        expired_at = timezone.localtime(end_date, INDIA).strftime("%d %b %Y, %I:%M %p")
        return JsonResponse({"error": f"This bid expired on {expired_at}; expired bids cannot be added for participation."}, status=400)
    if start_date >= end_date:
        return JsonResponse({"error": "The bid start date must be before its end date."}, status=400)
    if len(number[2]) > 85 or not 1 <= len(item) <= 500:
        return JsonResponse({"error": "Bid PDF must contain a valid GeM bid number and item name."}, status=400)
    row, created = GemBidOpportunity.objects.get_or_create(
        bid_no=bid_no,
        defaults={"product_name": item, "product_type": MANUAL, "manual_document_type": document_type, "bid_date": start_date, "end_date": end_date},
    )
    if not created:
        return JsonResponse({"error": "This bid number is already recorded."}, status=409)
    if upload:
        path = f"manual-bid-pdfs/{uuid4().hex}.pdf"
        try:
            path = default_storage.save(path, upload)
            row.pdf_url = request.build_absolute_uri(default_storage.url(path))
            row.save(update_fields=["pdf_url"])
        except Exception:
            row.delete()
            default_storage.delete(path)
            raise
    return JsonResponse(manual_row_data(row), status=201)
