import { bidSearchReturnPath, fetchApprovalBids, isBidSearchPreview, setBidPreviewReadOnly } from "../../../utils/approvalDashboardLinks";
import RepresentationBids from "../../Admin/RepresentationBids";
import useNavigate from "../../../hooks/useBunchNavigate";
import { useEffect, useMemo, useRef, useState } from "react";
import { priceInputValue } from "../../../utils/price";
import { useGemBidLinks } from "../../../utils/gemBidLinks";
import { GemBidNo } from "../../../utils/GemBidNo";
import RejectBidDialog from "../../../components/Admin/RejectBidDialog";
import BidSearchBox, { filterByBidNo } from "../../../components/common/BidSearchBox";
import ReviveBidButton from "../../../components/Admin/ReviveBidButton";

const API_BASE = import.meta.env.VITE_API_URL || "";
const TABS = [
  { id: "pending", label: "Pending", icon: "⏳", color: "text-amber-600", border: "border-amber-600" },
  { id: "re-analyze", label: "Re-Analyze", icon: "⚠️", color: "text-rose-600", border: "border-rose-600" },
  { id: "approved", label: "Approved", icon: "✅", color: "text-emerald-600", border: "border-emerald-600" },
  { id: "rejected", label: "Rejected", icon: "⛔", color: "text-red-800", border: "border-red-800" },
  // Bids users marked "For Representation" in this product (not approval bids).
  { id: "representation", label: "Representation Bid", icon: "📝", color: "text-indigo-600", border: "border-indigo-600" },
];

const GENERAL_DOCS = [
  ["manufacturer_auth", "MANUFACTURER AUTHORIZATION CERTIFICATE"], ["warranty", "WARRANTY"],
  ["bidder_financial", "BIDDER FINANCIAL STANDING"], ["non_obsolete", "NON OBSOLETE"],
  ["data_sheet", "DATA SHEET"], ["non_malicious", "NON MALICIOUS CODE"],
  ["non_return_hdd", "NON RETURN OF HARD DISK"], ["technical_compliance", "TECHNICAL COMPLIANCE"],
  ["non_blacklisting", "NON BLACKLISTING"], ["service_support", "SERVICE SUPPORT CONSIGNEE LOCATION"],
  ["ipv6", "IPV6"], ["preloaded_os", "PRELOADED OPERATING SYSTEM"],
];

const BID_FIELDS = [
  ["bid_no", "Bid Number"], ["model_number", "Model Number"], ["dept_name", "Department"],
  ["organization", "Organization"], ["qty", "Quantity", "number"], ["pincode", "Buyer Pincode"],
  ["start_date", "Bid Start Date", "date"], ["date", "Bid End Date", "date"], ["address", "Address"], ["local_content", "Local Content (%)"],
];

const PRINTER_FIELDS = [
    ["printing_technology", "Printing Technology"],
    ["cartridge_technology", "Cartridge Technology"], ["type_of_printing", "Type of Printing"],
    ["printer_type", "Printer Type"], ["fax_availability", "Availability of Fax"],
    ["operating_system_compatibility", "Operating System Compatibility"],
    ["auto_duplexing", "Auto Duplexing Printing/Copying (2-sided Feature)"],
    ["reduction_enlarge_features", "Reduction and Enlarge Features"],
    ["mono_print_speed_ppm", "Minimum Print Speed A4 Monochrome (Black) (PPM) - Laser/LED MFPs"],
    ["colour_print_speed_ppm", "Minimum Print Speed A4 Colour (PPM) - Laser/LED MFPs"],
    ["max_scan_area", "Maximum Scan Area (Platen/ADF)"], ["a4_scan_speed_colour", "A4 Scan Speed Colour (Image Per Minute) @ 200 x 200 DPI"],
    ["scan_to_functions", "Scan To Functions"],
    ["document_feeder_type", "Original Document Feeder Type (For Scanning and Copying)"], ["feeder_capacity", "Feeder Capacity (Number of Sheets)"],
    ["main_paper_tray_count", "Number of Main Paper Tray"], ["total_paper_tray_capacity", "Total Main Paper Tray Combined Capacity (75 GSM)"],
    ["bypass_tray_facility", "Bypass Tray Facility"], ["bypass_tray_capacity", "Bypass Tray Capacity (75 GSM)"],
    ["connectivity", "Connectivity"], ["duty_cycle", "Duty Cycle (Prints/Month)"],
    ["onsite_warranty", "On Site Warranty (In Year)"], ["extended_warranty", "Extended Warranty (in Years) over and above standard warranty"],
    ["epbg", "EPBG (%)"], ["freightInstallation", "Freight and Installation"],
    ["final_amount", "Bid Approved Price *", "number"], ["extra_requirements", "Extra Requirements", "textarea"],
];

const MULTIFUNCTION_ONLY_FIELDS = new Set([
  "fax_availability",
  "reduction_enlarge_features",
  "max_scan_area",
  "a4_scan_speed_colour",
  "scan_to_functions",
  "document_feeder_type",
  "feeder_capacity",
]);

const getPrinterTypeLabel = (value) =>
  String(value || "").toLowerCase().includes("multifunction")
    ? "Multifunction Printer"
    : "Printer";

const Field = ({ item, form, onChange, compact = false }) => {
  const [name, label, type = "text"] = item;
  const isFinalPrice = name === "final_amount";
  const isLocalContent = name === "local_content";
  const classes = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100";
  return (
    <div className={`${type === "textarea" && !compact ? "md:col-span-2 lg:col-span-3" : ""} ${isFinalPrice ? "rounded-md border-2 border-emerald-300 bg-emerald-50 p-4 shadow-sm" : ""}`}>
      <label className={`mb-1 block text-sm ${isFinalPrice ? "font-bold text-emerald-800" : "font-medium text-gray-700"}`}>{label}{isLocalContent && <span className="ml-1 text-red-600">*</span>}</label>
      {type === "textarea" ? (
        <textarea name={name} value={form[name] ?? ""} onChange={onChange} rows={2} className={`${classes} resize-none`} />
      ) : isFinalPrice ? (
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm font-bold text-emerald-700">Rs.</span>
          <input
            name={name}
            type={type}
            min="0"
            step="1"
            value={priceInputValue(form[name] ?? "")}
            // Whole rupees only, same as every product's approved price.
            onChange={(e) => onChange({ target: { name, value: e.target.value.replace(/\D/g, "") } })}
            className="w-full rounded-md border-2 border-emerald-500 bg-white py-2.5 pl-11 pr-3 text-base font-bold text-emerald-900 outline-none focus:border-emerald-700 focus:ring-2 focus:ring-emerald-200"
          />
        </div>
      ) : (
        <input name={name} type={isLocalContent ? "text" : type} inputMode={isLocalContent ? "decimal" : undefined} required={isLocalContent} placeholder={isLocalContent ? "Enter Local Content" : undefined} value={form[name] ?? ""} onChange={onChange} className={classes} />
      )}
    </div>
  );
};

const MakeInIndiaView = ({ form }) => {
  const [working, setWorking] = useState("");
  const bidId = form?.id || form?.bid_id;

  const generatePdf = async () => {
    if (!bidId) throw new Error("Bid ID not found.");
    const response = await fetch(`${API_BASE}/printer-bids/${bidId}/generate-docs/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        doc_type: "make_in_india",
        model_number: form?.model_number || form?.model || "",
        local_content: form?.local_content || "",
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.pdf_url) throw new Error(data.error || "Unable to generate document.");
    return data.pdf_url;
  };

  const handleDocument = async (download = false) => {
    setWorking(download ? "download" : "view");
    try {
      const pdfUrl = await generatePdf();
      if (!download) window.open(pdfUrl, "_blank", "noopener,noreferrer");
      else {
        const response = await fetch(pdfUrl);
        if (!response.ok) throw new Error("Unable to download document.");
        const blobUrl = URL.createObjectURL(await response.blob());
        const link = document.createElement("a");
        link.href = blobUrl;
        link.download = `make_in_india_${bidId}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(blobUrl);
      }
    } catch (error) { alert(error.message); } finally { setWorking(""); }
  };

  return <div className="flex w-full items-center justify-between rounded-lg border border-gray-200 bg-gray-50 p-4 transition hover:border-gray-300 hover:bg-gray-100">
    <div className="flex items-center gap-3">
      <div className="rounded-full bg-green-100 p-2 text-green-600">📄</div>
      <div><p className="text-sm font-bold text-gray-800">Make in India</p><p className="text-xs text-gray-500">{form?.model_number ? `Model: ${form.model_number}` : "No model"}{form?.local_content ? ` • Local: ${form.local_content}%` : ""}</p></div>
    </div>
    <div className="flex gap-2">
      <button type="button" onClick={() => handleDocument(false)} disabled={!!working} className="rounded border border-blue-200 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 disabled:opacity-50">{working === "view" ? "Generating..." : "View File"}</button>
      <button type="button" onClick={() => handleDocument(true)} disabled={!!working} className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">{working === "download" ? "Downloading..." : "Download"}</button>
    </div>
  </div>;
};

const PrinterDocumentsView = ({ form, documentUrl }) => {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef(null);
  const [working, setWorking] = useState("");
  const [uploading, setUploading] = useState(false);
  const bidId = form?.id || form?.bid_id;
  const selected = Array.isArray(form?.selected_general_docs) ? form.selected_general_docs : [];
  const labels = Array.isArray(form?.selected_general_doc_labels) ? form.selected_general_doc_labels : [];
  const docs = GENERAL_DOCS.filter(([id]) => selected.includes(id)).map(([id, label]) => ({ id, label }));
  const displayDocs = docs.length ? docs : labels.map((label, index) => ({ id: selected[index] || `label-${index}`, label }));

  useEffect(() => {
    if (!open) return undefined;
    const handleOutsideClick = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handleOutsideClick);
    return () => document.removeEventListener("pointerdown", handleOutsideClick);
  }, [open]);

  const generate = async (doc, download = false) => {
    if (!bidId || doc.id.startsWith("label-")) return;
    setWorking(`${doc.id}-${download ? "download" : "view"}`);
    try {
      const response = await fetch(`${API_BASE}/printer-bids/${bidId}/generate-docs/`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ doc_type: doc.id }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.pdf_url) throw new Error(data.error || "Unable to generate document.");
      if (!download) window.open(data.pdf_url, "_blank", "noopener,noreferrer");
      else {
        const fileResponse = await fetch(data.pdf_url); const blob = await fileResponse.blob(); const url = URL.createObjectURL(blob);
        const link = document.createElement("a"); link.href = url; link.download = `${doc.id}.pdf`; link.click(); URL.revokeObjectURL(url);
      }
    } catch (error) { alert(error.message); } finally { setWorking(""); }
  };

  const uploadDocument = async (event) => {
    const file = event.target.files?.[0];
    if (!file || !bidId) return;
    setUploading(true);
    try {
      const payload = new FormData();
      payload.append("atc_special_document", file);
      payload.append("selected_general_docs", JSON.stringify(selected));
      payload.append("selected_general_doc_labels", JSON.stringify(labels));
      if (form?.model_number) payload.append("model_number", form.model_number);
      const response = await fetch(`${API_BASE}/printer-bids/${bidId}/update-docs/`, { method: "POST", body: payload });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Document upload failed.");
      alert("Document uploaded successfully.");
    } catch (error) { alert(error.message); } finally { setUploading(false); event.target.value = ""; }
  };

  return <div className="md:col-span-2 lg:col-span-3">
    <label className="mb-2 block text-sm font-medium text-gray-700">Compliance Documents</label>
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {documentUrl ? (
        <div className="flex w-full items-center justify-between rounded-lg border border-purple-200 bg-purple-50 p-4 transition-all duration-200 hover:border-purple-300 hover:bg-purple-100">
          <div className="flex items-center gap-3"><div className="rounded-full bg-purple-200 p-2 text-purple-700">✓</div><div><p className="text-sm font-bold text-purple-900">Special Document</p><p className="text-xs text-purple-700">ATC Specific Requirement</p></div></div>
          <a href={documentUrl} target="_blank" rel="noreferrer" className="rounded border border-purple-200 bg-white px-3 py-1.5 text-xs font-medium text-purple-700 hover:bg-purple-50">View File</a>
        </div>
      ) : (
        <div className="flex items-center justify-center rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4 text-sm text-gray-400">No Special Document</div>
      )}
      <div ref={dropdownRef} className="relative w-full">
        <button type="button" onClick={() => setOpen((value) => !value)} className={`group flex w-full items-center justify-between rounded-lg border p-4 text-left transition-all duration-200 ${open ? "border-orange-500 bg-orange-50 ring-1 ring-orange-500" : "border-gray-200 bg-white hover:border-orange-400 hover:shadow-md"}`}>
          <div className="flex items-center gap-3"><div className={`rounded-full p-2 ${open ? "bg-orange-200 text-orange-700" : "bg-orange-100 text-orange-600 group-hover:bg-orange-200"}`}>📁</div><div><p className="text-sm font-bold text-gray-800">Bid Documents</p><p className="text-xs text-gray-500">{displayDocs.length ? "Separate certificates and indexed ATC bundle" : "No documents selected"}</p></div></div>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${displayDocs.length ? "bg-green-100 text-green-800" : "bg-yellow-100 text-yellow-800"}`}>{displayDocs.length} Items</span>
        </button>
        {open && <div className="absolute left-0 right-0 top-full z-50 mt-2 w-full overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-orange-100 bg-orange-50 px-4 py-3"><span className="text-sm font-semibold text-orange-800">Approved Bid Documents</span><span className="rounded-full bg-green-100 px-2 py-[2px] text-xs font-semibold text-green-700">{displayDocs.length} Total</span></div>
          <div className="max-h-80 divide-y divide-gray-100 overflow-y-auto">{displayDocs.length ? displayDocs.map((doc) => <div key={doc.id} className="flex items-center gap-3 bg-white px-4 py-3 transition-colors hover:bg-green-50"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-green-500 text-xs text-white">✓</span><span className="flex-1 text-sm font-medium text-gray-800">{doc.label}</span><button type="button" onClick={() => generate(doc)} disabled={!!working} className="rounded border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50">{working === `${doc.id}-view` ? "Generating..." : "View File"}</button><button type="button" onClick={() => generate(doc, true)} disabled={!!working} className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50">{working === `${doc.id}-download` ? "Downloading..." : "Download"}</button></div>) : <p className="p-8 text-center text-sm text-gray-500">No documents selected.</p>}</div>
          <div className="flex justify-end border-t border-gray-100 bg-gray-50 px-4 py-2"><button type="button" onClick={() => setOpen(false)} className="rounded px-3 py-1 text-xs font-medium text-gray-500 hover:bg-gray-200 hover:text-gray-700">Close Panel</button></div>
        </div>}
      </div>
      <MakeInIndiaView form={form} />
    </div>
  </div>;
};

export default function PrinterBidApproval() {
  const [activeTab, setActiveTab] = useState(() => {
    const status = new URLSearchParams(window.location.search).get("status");
    return ["pending", "approved", "re-analyze", "rejected", "representation"].includes(status) ? status : "pending";
  });
  const [bids, setBids] = useState([]);
  const gemBidLinks = useGemBidLinks(bids);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  // An approved bid opened from the Approved tab can be edited and saved again;
  // the analyser's Approved section reads the same bid, so it shows the update.
  const fromBidSearch = isBidSearchPreview();
  const searchPreview = fromBidSearch && !selected?.can_admin_review;
  const isApprovedBid = selected?.status === "approved" || selected?.review_status === "approved";
  const [form, setForm] = useState({});
  const [adminNote, setAdminNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [message, setMessage] = useState("");
  const [reAnalyzeCount, setReAnalyzeCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [bidSearch, setBidSearch] = useState("");
  const ROWS_PER_PAGE = 10;
  const MAX_PAGE_BTNS = 5;

  const fetchBids = async () => {
    // The Representation Bid tab loads its own list.
    if (activeTab === "representation") { setBids([]); setLoading(false); return; }
    setLoading(true);
    setError("");
    try {
      const response = await fetchApprovalBids("printer", activeTab);
      const data = await response.json().catch(() => []);
      if (!response.ok) throw new Error(data.error || "Printer bids could not be loaded.");
      setBids(Array.isArray(data) ? data : []);
    } catch (err) {
      setBids([]);
      setError(err.message || "Printer bids could not be loaded.");
    } finally {
      setLoading(false);
    }
  };

  const fetchReAnalyzeCount = async () => {
    try {
      const response = await fetchApprovalBids("printer", "re-analyze");
      const data = await response.json().catch(() => []);
      setReAnalyzeCount(response.ok && Array.isArray(data) ? data.length : 0);
    } catch { setReAnalyzeCount(0); }
  };

  useEffect(() => {
    fetchBids();
    fetchReAnalyzeCount();
    setCurrentPage(1);
  }, [activeTab]);

  const sortedBids = useMemo(() => [...bids].sort((a, b) =>
    new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0)
  ), [bids]);

  const closeModal = () => {
    if (fromBidSearch) {
      returnToCombinedList(bidSearchReturnPath(), { replace: true });
      return;
    }
    const sourceParams = new URLSearchParams(window.location.search);
    if (sourceParams.get("from") === "all-bids") {
      const status = sourceParams.get("status") || "pending";
      const returnFilters = sourceParams.get("returnFilters") || `status=${encodeURIComponent(status)}`;
      returnToCombinedList(`/admin-dashboard/all-bids-approval?${returnFilters}`, { replace: true });
      return;
    }
    setSelected(null); setForm({}); setAdminNote(""); setMessage("");
  };

  const returnToCombinedList = useNavigate();
  const linkedBidOpened = useRef(false);
  useEffect(() => {
    const linkedId = new URLSearchParams(window.location.search).get("bid");
    if (!linkedId || linkedBidOpened.current) return;
    const linkedBid = bids.find(bid => String(bid.id) === linkedId);
    if (linkedBid) {
      linkedBidOpened.current = true;
      openModal(linkedBid);
    }
  }, [bids]);
  const openModal = (bid) => {
    setSelected(bid); setForm({ ...bid }); setAdminNote(bid.admin_note || ""); setMessage("");
  };

  // note: the admin note to save; Reject Bid passes the popup's reason.
  const handleAction = async (status, note = adminNote) => {
    if (searchPreview) return;
    const localContent = String(form.local_content ?? "").trim();
    if (status === "approved" && (localContent === "" || Number(localContent) < 0 || Number(localContent) > 100)) {
      const validationMessage = "Please enter a valid Local Content percentage between 0 and 100 before approving the bid.";
      setMessage(validationMessage);
      window.alert(validationMessage);
      return;
    }
    if (status === "approved" && (!String(form.final_amount ?? "").trim() || Number(form.final_amount) <= 0)) {
      const validationMessage = "Please enter a valid Final Price before approving the bid.";
      setMessage(validationMessage);
      window.alert(validationMessage);
      return;
    }
    setSubmitting(true); setMessage("");
    try {
      const response = await fetch(`${API_BASE}/printer-bids/${selected.id}/admin-review/`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form, status, admin_note: note,
          admin_username: localStorage.getItem("admin_username") || localStorage.getItem("username") || "",
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Admin review failed.");
      setMessage(status === "approved" ? (isApprovedBid ? "Approved bid updated." : "Bid approved successfully.") : status === "bid_rejected" ? "Bid rejected." : "Bid sent for re-analysis.");
      await fetchBids();
      window.setTimeout(closeModal, 700);
    } catch (err) {
      setMessage(err.message || "Something went wrong.");
    } finally { setSubmitting(false); }
  };

  const handleDelete = async (bid) => {
    if (!window.confirm("Are you sure you want to delete this printer bid?")) return;
    setDeletingId(bid.id);
    try {
      const response = await fetch(`${API_BASE}/printer-bids/${bid.id}/delete/`, {
        method: "DELETE",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Delete failed");
      setBids((current) => current.filter((item) => item.id !== bid.id));
    } catch (err) {
      window.alert(err.message || "Unable to delete printer bid.");
    } finally {
      setDeletingId(null);
    }
  };

  const formatDate = (value) => value ? new Date(value).toLocaleDateString("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
  }) : "-";

  const documentUrl = form.atc_special_document && (form.atc_special_document.startsWith("http")
    ? form.atc_special_document : `${API_BASE}${form.atc_special_document}`);

  const StatusBadge = ({ status }) => {
    if (status === "approved") return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-700">✅ Approved</span>;
    if (status === "pending") return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-700">⏳ Pending</span>;
    if (status === "rejected" || status === "bid_rejected") return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-800">⛔ Rejected</span>;
    return <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-700">⚠️ Re-Analyze</span>;
  };

  const filteredBids = filterByBidNo(sortedBids, bidSearch);
  const totalPages = Math.ceil(filteredBids.length / ROWS_PER_PAGE);
  const startIdx = (currentPage - 1) * ROWS_PER_PAGE;
  const pageBids = filteredBids.slice(startIdx, startIdx + ROWS_PER_PAGE);
  const half = Math.floor(MAX_PAGE_BTNS / 2);
  let pageStart = Math.max(1, currentPage - half);
  let pageEnd = Math.min(totalPages, pageStart + MAX_PAGE_BTNS - 1);
  if (pageEnd - pageStart < MAX_PAGE_BTNS - 1) pageStart = Math.max(1, pageEnd - MAX_PAGE_BTNS + 1);
  const pageNums = [];
  for (let page = pageStart; page <= pageEnd; page += 1) pageNums.push(page);

  return (
    <div className="w-full overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
      <button type="button" onClick={() => window.history.back()}
        className="m-4 flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-sm transition-all duration-200 hover:border-slate-800 hover:bg-slate-800 hover:text-white">
        <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg>
        Back
      </button>

      <div className="flex gap-3 overflow-visible border-b border-gray-200 bg-gray-50 px-6 pt-3">
        {TABS.map((tab) => (
          <button key={tab.id} type="button" onClick={() => setActiveTab(tab.id)}
            className={`flex min-h-[52px] items-center gap-2 rounded-t-lg border-b-2 px-4 py-3 text-sm font-semibold transition-all ${activeTab === tab.id ? `${tab.color} ${tab.border} bg-white shadow-sm` : "border-transparent text-gray-500 hover:bg-white hover:text-gray-700"}`}>
            <span>{tab.icon}</span><span>{tab.label}</span>
            {tab.id === "re-analyze" && reAnalyzeCount > 0 && <span className="ml-1 flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-none text-white shadow-sm">{reAnalyzeCount > 99 ? "99+" : reAnalyzeCount}</span>}
          </button>
        ))}
        {activeTab !== "representation" && (
          <BidSearchBox value={bidSearch} onChange={(value) => { setBidSearch(value); setCurrentPage(1); }} className="ml-auto basis-96 self-center" />
        )}
      </div>

      {activeTab === "representation" ? <div className="p-4"><RepresentationBids product="printer,a3_mfp" embedded /></div> : <>
      {error && <div className="m-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <div className="overflow-x-auto">
        <table className="w-full table-fixed">
          <thead>
            <tr className="bg-slate-800">{["S.No.", "Analyser", "Department", "Printer Type", "Bid No", "Model", "Submitted On", "Status", "Action"].map((h) => <th key={h} className={`${h === "S.No." ? "w-16" : h === "Bid No" ? "w-52" : ""} px-4 py-4 text-center text-[11px] font-bold uppercase tracking-wide text-white`}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan="9" className="py-14 text-center text-gray-400">Loading printer bids...</td></tr>}
            {!loading && !sortedBids.length && <tr><td colSpan="9" className="py-14 text-center text-gray-400">No printer bids found.</td></tr>}
            {!loading && sortedBids.length > 0 && !filteredBids.length && <tr><td colSpan="9" className="py-14 text-center text-gray-400">No bids match this bid number.</td></tr>}
            {!loading && pageBids.map((bid, index) => (
              <tr key={bid.id} className="border-b border-gray-100 transition-colors hover:bg-gray-50">
                <td className="px-4 py-4 text-center text-sm text-gray-700">{startIdx + index + 1}</td>
                <td className="truncate px-4 py-4 text-center text-sm text-gray-700">{bid.analyser_display_name || bid.analyser_username || "-"}</td>
                <td className="truncate px-4 py-4 text-center text-sm text-gray-700">{bid.dept_name || "-"}</td>
                <td className="px-4 py-4 text-center text-sm font-medium text-gray-700">{getPrinterTypeLabel(bid.printer_type)}</td>
                <td className="whitespace-nowrap px-4 py-4 text-center text-sm font-semibold text-blue-600"><GemBidNo bidNo={bid.bid_no} links={gemBidLinks} fallback="-" /></td>
                <td className="truncate px-4 py-4 text-center text-sm text-gray-700">{bid.model_number || "-"}</td>
                <td className="whitespace-nowrap px-4 py-4 text-center text-sm text-gray-700">{formatDate(bid.updated_at || bid.created_at)}</td>
                <td className="px-4 py-4 text-center"><div className="flex justify-center"><StatusBadge status={activeTab} /></div></td>
                <td className="px-4 py-4 text-center">
                  <div className="flex items-center justify-center gap-2">
                    <button type="button" onClick={() => openModal(bid)} className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700">View</button>
                    {activeTab === "rejected" && <ReviveBidButton product="printer" bidId={bid.id} onRevived={() => setBids((current) => current.filter((item) => item.id !== bid.id))} />}
                    {activeTab === "approved" && (
                      <button
                        type="button"
                        onClick={() => handleDelete(bid)}
                        disabled={deletingId === bid.id}
                        title="Delete bid"
                        className="flex h-8 w-8 items-center justify-center rounded-md bg-red-50 text-red-600 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {deletingId === bid.id ? (
                          <span className="h-4 w-4 animate-spin rounded-full border-2 border-red-200 border-t-red-600" />
                        ) : (
                          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        )}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && <div className="flex items-center justify-center gap-4 border-t border-gray-100 bg-gray-50 px-6 py-4">
        <p className="text-xs text-gray-500">Showing <span className="font-semibold text-gray-700">{startIdx + 1}–{Math.min(startIdx + ROWS_PER_PAGE, filteredBids.length)}</span> of <span className="font-semibold text-gray-700">{filteredBids.length}</span></p>
        <div className="flex items-center gap-1">
          <button type="button" disabled={currentPage === 1} onClick={() => setCurrentPage((page) => page - 1)} className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 transition-all hover:border-slate-800 hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40">Prev</button>
          {pageNums.map((page) => <button key={page} type="button" onClick={() => setCurrentPage(page)} className={`h-8 w-8 rounded-md border text-xs font-semibold transition-all ${page === currentPage ? "border-slate-800 bg-slate-800 text-white" : "border-gray-300 bg-white text-gray-600 hover:border-slate-800 hover:bg-slate-800 hover:text-white"}`}>{page}</button>)}
          <button type="button" disabled={currentPage === totalPages} onClick={() => setCurrentPage((page) => page + 1)} className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-600 transition-all hover:border-slate-800 hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40">Next</button>
        </div>
      </div>}
      </>}

      {selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-black/60 p-4">
          <div ref={searchPreview ? setBidPreviewReadOnly : undefined} className="bunch-product-review-modal max-h-[calc(100vh-2rem)] w-full max-w-7xl overflow-y-auto rounded-xl bg-white shadow-2xl">
            <div className="flex items-center justify-between rounded-t-xl border-b bg-gray-50 px-6 py-4">
              <div className="flex items-center gap-4">
                <button type="button" onClick={closeModal} className="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-600 shadow-sm transition-all hover:border-slate-800 hover:bg-slate-800 hover:text-white">
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" /></svg>Back
                </button>
                <div>
                  <h2 className="text-lg font-bold text-gray-800">Review & Update Printer</h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <p className="text-sm text-gray-500">Bid No: <span className="ml-1 font-semibold text-blue-600"><GemBidNo bidNo={selected.bid_no} links={gemBidLinks} /></span></p>
                    <span className="inline-flex items-center whitespace-nowrap rounded-full bg-blue-100 px-2.5 py-1 text-xs font-bold text-blue-700">
                      {getPrinterTypeLabel(form.printer_type)}
                    </span>
                  </div>
                </div>
              </div>
              <button type="button" onClick={closeModal} className="text-2xl text-gray-500 hover:text-gray-900" aria-label="Close">×</button>
            </div>
            {message && <div className="mx-6 mt-4 rounded border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700">{message}</div>}
            <div className="p-6">
              <div className="grid grid-cols-1 gap-x-6 gap-y-4 md:grid-cols-2 lg:grid-cols-3 [&_label]:font-semibold [&_label]:text-slate-800 [&_input]:border-slate-500 [&_input]:bg-slate-50 [&_input]:text-slate-950 [&_select]:border-slate-500 [&_select]:bg-slate-50 [&_select]:text-slate-950 [&_textarea]:border-slate-500 [&_textarea]:bg-slate-50 [&_textarea]:text-slate-950 [&_input::placeholder]:text-slate-600 [&_textarea::placeholder]:text-slate-600">
                {BID_FIELDS.map((item) => <Field key={item[0]} item={item} form={form} onChange={(e) => setForm((old) => ({ ...old, [e.target.name]: e.target.value }))} />)}

                <div className="md:col-span-2 lg:col-span-3">
                  <label className="mb-1 block text-sm font-medium text-gray-700">ATC</label>
                  <textarea name="atc" value={form.atc ?? ""} onChange={(e) => setForm((old) => ({ ...old, atc: e.target.value }))} rows={4} className="w-full resize-none rounded-md border border-gray-300 px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100" />
                </div>

                <PrinterDocumentsView form={form} documentUrl={documentUrl} />

                {PRINTER_FIELDS
                  .filter(([name]) => name !== "final_amount" && name !== "extra_requirements")
                  .filter(([name]) => getPrinterTypeLabel(form.printer_type) === "Multifunction Printer" || !MULTIFUNCTION_ONLY_FIELDS.has(name))
                  .map((item) => <Field key={item[0]} item={item} form={form} onChange={(e) => setForm((old) => ({ ...old, [e.target.name]: e.target.value }))} />)}

                <div className="grid grid-cols-1 gap-6 md:col-span-2 md:grid-cols-2 lg:col-span-3">
                  <Field compact item={PRINTER_FIELDS.find(([name]) => name === "extra_requirements")} form={form} onChange={(e) => setForm((old) => ({ ...old, [e.target.name]: e.target.value }))} />
                  <Field compact item={PRINTER_FIELDS.find(([name]) => name === "final_amount")} form={form} onChange={(e) => setForm((old) => ({ ...old, [e.target.name]: e.target.value }))} />
                </div>

                {selected.status !== "approved" && <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 md:col-span-2 lg:col-span-3">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <label className="block text-sm font-bold text-amber-800">Admin Review Note</label>
                    <p className="text-xs font-medium text-amber-700">If any bid detail is incorrect or requires revision, add a clear review note and send the bid for re-analysis.</p>
                  </div>
                  <textarea value={adminNote} onChange={(e) => setAdminNote(e.target.value)} rows={3} className="w-full resize-none rounded-md border border-amber-200 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-amber-100" />
                </div>}
              </div>
            </div>
            <div className="flex flex-wrap gap-3 border-t px-6 py-5">
              {!searchPreview && selected.status !== "approved" && selected.status !== "bid_rejected" && <><button type="button" disabled={submitting} onClick={() => handleAction("approved")} className="rounded bg-emerald-600 px-8 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">{submitting ? "Saving..." : "Approve Bid"}</button><button type="button" disabled={submitting} onClick={() => handleAction("re-analyze")} className="rounded bg-rose-600 px-8 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">Send to Re-Analyze</button>{selected.review_status === "reviewed" && <button type="button" disabled={submitting} onClick={() => setRejectOpen(true)} className="rounded bg-red-900 px-8 py-2.5 text-sm font-semibold text-white hover:bg-red-950 disabled:opacity-60">Reject Bid</button>}</>}
              {!searchPreview && isApprovedBid && <button type="button" disabled={submitting} onClick={() => handleAction("approved")} className="rounded bg-blue-600 px-8 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{submitting ? "Updating..." : "Update Approved Bid"}</button>}
              <button type="button" onClick={closeModal} className="rounded bg-gray-200 px-8 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-300">Cancel</button>
            </div>
          </div>
        </div>
      )}
      <RejectBidDialog
        open={rejectOpen}
        submitting={submitting}
        onCancel={() => setRejectOpen(false)}
        onConfirm={(reason) => { setRejectOpen(false); handleAction("bid_rejected", reason); }}
      />
    </div>
  );
}
