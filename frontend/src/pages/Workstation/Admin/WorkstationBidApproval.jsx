import { epbgPriceError } from "../../../utils/approvalComponentPrices";
import RepresentationBids from "../../Admin/RepresentationBids";
import useApprovalComponentPrices from "../../../hooks/useApprovalComponentPrices";
import { bidSearchReturnPath, fetchApprovalBids, isBidSearchPreview, setBidPreviewReadOnly } from "../../../utils/approvalDashboardLinks";
import useNavigate from "../../../hooks/useBunchNavigate";
import { useEffect, useRef, useState } from "react";
import { FaTrash } from "react-icons/fa";
import {
  INTEL_PROCESSORS, INTEL_XEON_PROCESSORS, AMD_THREADRIPPER_PROCESSORS,
  INTEL_MOTHERBOARDS, INTEL_XEON_MOTHERBOARDS, AMD_MOTHERBOARDS,
  SSD1_OPTIONS, HDDS, GRAPHICS_CARDS, CABINETS, KEYBOARDS, POWER_SUPPLIES,
  OS_OPTIONS, MONITORS, WARRANTIES, getPriceFromLocalData, getFilteredRams,
  getFilteredIntelMotherboards, getFilteredAmdMotherboards, optionLabel, loadLiveRates,
} from "../User/WorkstationConfig";
import { componentPriceValue, findUnpricedComponent, priceInputValue } from "../../../utils/price";
import { useGemBidLinks } from "../../../utils/gemBidLinks";
import { GemBidNo } from "../../../utils/GemBidNo";
import RejectBidDialog from "../../../components/Admin/RejectBidDialog";
import BidSearchBox, { filterByBidNo } from "../../../components/common/BidSearchBox";

const API_BASE = import.meta.env.VITE_API_URL;
const TABS = [
  { id: "pending", label: "Pending", icon: "⏳", color: "text-amber-600", border: "border-amber-600" },
  { id: "re-analyze", label: "Re-Analyze", icon: "⚠️", color: "text-rose-600", border: "border-rose-600" },
  { id: "approved", label: "Approved", icon: "✅", color: "text-emerald-600", border: "border-emerald-600" },
  { id: "rejected", label: "Rejected", icon: "⛔", color: "text-red-800", border: "border-red-800" },
  // Bids users marked "For Representation" in this product (not approval bids).
  { id: "representation", label: "Representation Bid", icon: "📝", color: "text-indigo-600", border: "border-indigo-600" },
];

const ROWS_PER_PAGE = 10;
const PAGE_WINDOW = 5;
const PRICE_FIELDS = [
  "processor_price", "pro_descp_price", "motherboard_price", "motherboard_descp_price",
  "ram_price", "ssd1_price", "ssd2_price", "hdd_price", "graphics_price", "cabinet_price",
  "keyboard_price", "power_supply_price", "monitor_price", "os_price", "warranty_price",
  "freightInstallation_price", "hddreturnable_price", "extra_requirements_price",
  "epbg_price", "optional_ports_price", "graphics_description_price", "additional_software_price",
];
const toPrice = (value) => Number(String(value ?? "").replace(/,/g, "").trim()) || 0;
const calculateTotalPrice = (values) => PRICE_FIELDS.reduce((sum, name) => sum + toPrice(values?.[name]), 0);
// Bid Approved Price = Total Value + the admin's margin (whole ₹), once a margin
// is entered; the admin can still overwrite the approved price by hand.
// Margin and approved price are whole rupees: no decimal point.
const wholeRupees = (value) => String(value ?? "").replace(/\D/g, "");

const applyMargin = (values) => {
  if (values?.margin === undefined || String(values.margin).trim() === "") return values;
  const total = toPrice(values.component_total_price ?? calculateTotalPrice(values));
  return { ...values, total_price: String(Math.round(total + toPrice(values.margin))) };
};

const PROCESSORS = [...INTEL_PROCESSORS, ...INTEL_XEON_PROCESSORS, ...AMD_THREADRIPPER_PROCESSORS];
const optionsFor = (name, form) => ({
  processor: PROCESSORS, ram: getFilteredRams(form?.processor), hdd: HDDS, ssd1: SSD1_OPTIONS, ssd2: SSD1_OPTIONS,
  graphics: GRAPHICS_CARDS,
  motherboard: [...getFilteredIntelMotherboards(form?.processor), ...getFilteredAmdMotherboards(form?.processor)],
  os: OS_OPTIONS, monitor: MONITORS, cabinet: CABINETS, keyboard: KEYBOARDS,
  power_supply: POWER_SUPPLIES, warranty: WARRANTIES,
}[name] || []);

// Dropdown components with a price box, in the order they are shown.
const COMPONENTS = [
  ["processor", "Processor"], ["ram", "RAM"], ["hdd", "Hard Disk Drive"], ["ssd1", "Solid State Drive 1"],
  ["ssd2", "Solid State Drive 2"], ["graphics", "Graphics Card"], ["motherboard", "Motherboard"], ["os", "OS"],
  ["monitor", "Monitor"], ["cabinet", "Cabinet"], ["keyboard", "Keyboard & Mouse"], ["power_supply", "Power Supply"],
  ["warranty", "Warranty"],
];
const COMPONENT_PRICE_PAIRS = COMPONENTS.map(([name]) => [name, `${name}_price`]);

const FIELDS = [
  ["bid_no", "Bid Number"], ["model_number", "Model Number"], ["dept_name", "Department"],
  ["organization", "Organization"], ["qty", "Quantity"], ["pincode", "Buyer Pincode"], ["start_date", "Bid Start Date", "date"], ["date", "Bid End Date", "date"],
  ["processor", "Processor"], ["processor_price", "Processor Price"], ["ram", "RAM"], ["ram_price", "RAM Price"],
  ["hdd", "HDD"], ["hdd_price", "HDD Price"], ["ssd1", "SSD 1"], ["ssd1_price", "SSD 1 Price"],
  ["ssd2", "SSD 2"], ["ssd2_price", "SSD 2 Price"], ["graphics", "Graphics Card"], ["graphics_price", "Graphics Price"],
  ["motherboard", "Motherboard"], ["motherboard_price", "Motherboard Price"], ["os", "OS"], ["os_price", "OS Price"],
  ["monitor", "Monitor"], ["monitor_price", "Monitor Price"], ["cabinet", "Cabinet"], ["cabinet_price", "Cabinet Price"],
  ["keyboard", "Keyboard & Mouse"], ["keyboard_price", "Keyboard Price"], ["power_supply", "Power Supply"],
  ["power_supply_price", "Power Supply Price"], ["warranty", "Warranty"], ["warranty_price", "Warranty Price"], ["epbg", "EPBG (%)"],
];

const TEXT_FIELDS = [
  ["address", "Address"], ["atc", "ATC"], ["pro_descp", "Processor Description"],
  ["motherboard_descp", "Motherboard Description"], ["gp", "Graphics Description"],
  ["software1", "Additional Software"], ["extra_requirements", "Extra Requirements"],
  ["optional_ports", "Optional Ports"],
];

const PriceField = ({ label, name, priceName, form, handleChange, options = [], isTextArea = false, optional = false }) => (
  <div className="col-span-1">
    <div className="flex items-center gap-2 mb-1">
      <label className="block text-sm font-medium text-gray-700">{label}</label>
      {optional && <span className="text-red-500 text-[11px]">*Optional</span>}
    </div>
    <div className="flex gap-3">
      {isTextArea ? (
        <textarea
          name={name}
          value={form?.[name] ?? ""}
          onChange={handleChange}
          rows={2}
          autoComplete="off"
          className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm resize-none outline-none focus:ring-2 focus:ring-blue-500"
        />
      ) : options.length ? (
        <select name={name} value={form?.[name] ?? ""} onChange={handleChange}
          className="flex-1 min-w-0 border border-gray-300 rounded-md px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 bg-white">
          <option value="">Select {label}</option>
          {form?.[name] && !options.some((option) => option.name === form[name]) && <option value={form[name]}>{form[name]}</option>}
          {options.map((option, i) => <option key={`${option.name}-${i}`} value={option.name}>{optionLabel(option)}</option>)}
        </select>
      ) : (
        <input
          type="text"
          name={name}
          value={form?.[name] ?? ""}
          onChange={handleChange}
          autoComplete="off"
          className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
        />
      )}
      {priceName && (
        <input
          type="text"
          name={priceName}
          value={componentPriceValue(form?.[name], form?.[priceName] || "")}
          onChange={handleChange}
          readOnly={form?.[name] === "None"}
          autoComplete="off"
          placeholder="Price"
          className="w-20 shrink-0 border border-blue-300 rounded-md px-2 py-2 text-sm text-center bg-white outline-none focus:ring-2 focus:ring-blue-500"
        />
      )}
    </div>
  </div>
);

const fullMediaUrl = (url) => !url ? "" : url.startsWith("http") ? url : `${API_BASE.replace("/api", "")}${url}`;

const USER_DOCS = [
  { id: "manufacturer_auth", label: "MANUFACTURER AUTHORIZATION CERTIFICATE" },
  { id: "bidder_financial", label: "BIDDER FINANCIAL STANDING" },
  { id: "non_obsolete", label: "NON OBSOLETE" },
  { id: "non_malicious", label: "NON MALICIOUS CODE" },
  { id: "non_return_hdd", label: "NON RETURN OF HARD DISK" },
  { id: "non_blacklisting", label: "NON BLACKLISTING" },
  { id: "service_support", label: "SERVICE SUPPORT" },
  { id: "ipv6", label: "IPV6" },
  { id: "preloaded_os", label: "PRELOADED OPERATING SYSTEM" },
];

function GeneralDocsView({ form }) {
  const [open, setOpen] = useState(false);
  const dropdownRef = useRef(null);
  const [generating, setGenerating] = useState({});
  const [downloading, setDownloading] = useState({});
  const bidId = form?.id || form?.bid_id;
  const selectedIds = Array.isArray(form?.selected_general_docs) ? form.selected_general_docs : [];
  const selectedLabels = Array.isArray(form?.selected_general_doc_labels) ? form.selected_general_doc_labels : [];
  const docs = selectedIds.length
    ? selectedIds.map((docId, index) => USER_DOCS.find((doc) => doc.id === docId) || { id: docId, label: selectedLabels[index] || docId })
    : selectedLabels.map((label, index) => ({ id: `label_${index}`, label, viewable: false }));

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

  const getGeneratedPdfUrl = async (doc) => {
    if (!bidId || doc.viewable === false) return "";
    const response = await fetch(`${API_BASE}/workstation-bids/${bidId}/generate-docs/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, doc_type: doc.id }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.pdf_url) throw new Error(data.error || "Unable to generate document.");
    return data.pdf_url;
  };

  const handleView = async (doc) => {
    setGenerating((prev) => ({ ...prev, [doc.id]: true }));
    try {
      const pdfUrl = await getGeneratedPdfUrl(doc);
      if (pdfUrl) {
        // Fetch fresh bytes (bypassing any HTTP/browser cache) and open as a
        // blob URL instead of window.open(pdfUrl) directly — otherwise a
        // previously-viewed doc_type at a stale URL can render cached
        // content in the new tab even though the server just generated
        // fresh output.
        const response = await fetch(pdfUrl, { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to open document.");
        const blob = await response.blob();
        const blobUrl = window.URL.createObjectURL(blob);
        window.open(blobUrl, "_blank", "noopener,noreferrer");
      }
    } catch (error) {
      alert(error.message || "Unable to open document.");
    } finally {
      setGenerating((prev) => ({ ...prev, [doc.id]: false }));
    }
  };

  const handleDownload = async (doc) => {
    setDownloading((prev) => ({ ...prev, [doc.id]: true }));
    try {
      const pdfUrl = await getGeneratedPdfUrl(doc);
      if (!pdfUrl) return;
      const response = await fetch(pdfUrl);
      if (!response.ok) throw new Error("Download failed.");
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeLabel = String(doc.label || doc.id).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      link.href = blobUrl;
      link.download = `${safeLabel || doc.id}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      alert(error.message || "Download failed.");
    } finally {
      setDownloading((prev) => ({ ...prev, [doc.id]: false }));
    }
  };

  return (
    <div ref={dropdownRef} className="relative w-full">
      <button type="button" onClick={() => setOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between p-4 rounded-lg border transition-all duration-200 ${
          open ? "bg-orange-50 border-orange-500 ring-1 ring-orange-500" : "bg-white border-gray-200 hover:border-orange-400 hover:shadow-md"
        }`}>
        <div className="text-left">
          <div className="text-sm font-bold text-gray-800">General Documents</div>
          <div className="text-xs text-gray-500">{docs.length > 0 ? "Click to view selected documents" : "No documents selected"}</div>
        </div>
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
          docs.length > 0 ? "bg-yellow-100 text-yellow-800" : "bg-gray-100 text-gray-500"
        }`}>
          {docs.length}/{USER_DOCS.length} Files
        </span>
      </button>

      {open && (
        <>
          <div className="absolute top-full left-0 right-0 mt-2 z-50 w-full bg-white border border-gray-200 rounded-xl shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 bg-orange-50 border-b border-orange-100">
              <span className="text-sm font-semibold text-orange-800">Selected General Documents</span>
              <span className="text-xs font-semibold px-2 py-[2px] rounded-full bg-green-100 text-green-700">{docs.length} Total</span>
            </div>
            <div className="divide-y divide-gray-100 max-h-[320px] overflow-y-auto">
              {docs.length ? docs.map((doc) => (
                <div key={doc.id} className="flex items-center gap-3 px-4 py-3 bg-white hover:bg-green-50">
                  <div className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 bg-green-500 text-white text-xs">✓</div>
                  <span className="flex-1 text-sm text-gray-800 font-medium">{doc.label}</span>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => handleView(doc)} disabled={doc.viewable === false || generating[doc.id] || downloading[doc.id]}
                      className="px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 disabled:opacity-50 disabled:cursor-not-allowed transition">
                      {generating[doc.id] ? "Generating..." : "View File"}
                    </button>
                    <button type="button" onClick={() => handleDownload(doc)} disabled={doc.viewable === false || generating[doc.id] || downloading[doc.id]}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-green-600 rounded hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm transition">
                      {downloading[doc.id] ? "Downloading..." : "Download"}
                    </button>
                  </div>
                </div>
              )) : <div className="p-8 text-center text-gray-500 text-sm">No documents selected.</div>}
            </div>
            <div className="px-4 py-2 border-t border-gray-100 bg-gray-50 flex justify-end">
              <button type="button" onClick={() => setOpen(false)} className="text-xs text-gray-500 hover:text-gray-700 font-medium px-3 py-1 rounded hover:bg-gray-200 transition">
                Close Panel
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function MakeInIndiaView({ form }) {
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const bidId = form?.id || form?.bid_id;

  const getGeneratedPdfUrl = async () => {
    if (!bidId) throw new Error("Bid ID not found.");
    const response = await fetch(`${API_BASE}/workstation-bids/${bidId}/generate-docs/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        doc_type: "make_in_india",
        local_content: form?.local_content || "",
        model_number: form?.model_number || "",
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.pdf_url) throw new Error(data.error || "Unable to generate Make in India.");
    return data.pdf_url;
  };

  const handleView = async () => {
    setGenerating(true);
    try {
      const pdfUrl = await getGeneratedPdfUrl();
      const response = await fetch(pdfUrl, { cache: "no-store" });
      if (!response.ok) throw new Error("Unable to open Make in India.");
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    } catch (error) {
      alert(error.message || "Unable to open Make in India.");
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const pdfUrl = await getGeneratedPdfUrl();
      const response = await fetch(pdfUrl);
      if (!response.ok) throw new Error("Download failed.");
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `make_in_india_${bidId}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      alert(error.message || "Download failed.");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="p-4 border rounded-lg bg-green-50 border-green-200 flex items-center justify-between gap-3">
      <div>
        <div className="text-sm font-bold text-green-900">Make in India</div>
        <div className="text-xs text-green-700">
          {form?.model_number ? `Model: ${form.model_number}` : "Generate certificate"}
          {form?.local_content && ` - Local: ${form.local_content}%`}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={handleView} disabled={generating || downloading}
          className="px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 rounded hover:bg-blue-50 disabled:opacity-50">
          {generating ? "Generating..." : "View File"}
        </button>
        <button type="button" onClick={handleDownload} disabled={generating || downloading}
          className="px-3 py-1.5 text-xs font-semibold text-white bg-green-600 rounded hover:bg-green-700 disabled:opacity-50">
          {downloading ? "Downloading..." : "Download"}
        </button>
      </div>
    </div>
  );
}

function SpecialDocView({ form }) {
  const url = form?.atc_special_document;
  if (!url) return <div className="text-sm text-gray-400">No file uploaded.</div>;
  const fullUrl = fullMediaUrl(url);
  const filename = url.split("/").pop() || "special_document";

  const handleDownload = async () => {
    try {
      const response = await fetch(fullUrl);
      if (!response.ok) throw new Error("Download failed.");
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch {
      alert("Download failed.");
    }
  };

  return (
    <div className="w-full p-4 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 hover:border-purple-300 transition-all duration-200 flex items-center justify-between group">
      <div>
        <div className="text-sm font-bold text-purple-900">Special Document</div>
        <div className="text-xs text-purple-700">ATC Specific Requirement</div>
      </div>
      <div className="flex items-center gap-2">
        <a href={fullUrl} target="_blank" rel="noreferrer" className="px-3 py-1.5 text-xs font-medium text-purple-700 bg-white border border-purple-200 rounded hover:bg-purple-50 transition">
          View File
        </a>
        <button type="button" onClick={handleDownload} className="px-3 py-1.5 text-xs font-medium text-white bg-purple-600 rounded hover:bg-purple-700 shadow-sm transition">
          Download
        </button>
      </div>
    </div>
  );
}

export default function WorkstationBidApproval() {
  const [activeTab, setActiveTab] = useState(() => {
    const status = new URLSearchParams(window.location.search).get("status");
    return ["pending", "approved", "re-analyze", "rejected", "representation"].includes(status) ? status : "pending";
  });
  const [bids, setBids] = useState([]);
  const gemBidLinks = useGemBidLinks(bids);
  const [reAnalyzeCount, setReAnalyzeCount] = useState(0);
  const [selected, setSelected] = useState(null);
  // An approved bid opened from the Approved tab can be edited and saved again;
  // the analyser's Approved section reads the same bid, so it shows the update.
  const fromBidSearch = isBidSearchPreview();
  const searchPreview = fromBidSearch && !selected?.can_admin_review;
  const isApprovedBid = selected?.status === "approved" || selected?.review_status === "approved";
  const [form, setForm] = useState({});
  useApprovalComponentPrices("workstation", searchPreview ? null : form.id || form.bid_id, COMPONENT_PRICE_PAIRS, setForm, calculateTotalPrice, applyMargin);
  const [adminNote, setAdminNote] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [msg, setMsg] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [bidSearch, setBidSearch] = useState("");
  const [selectedBidIds, setSelectedBidIds] = useState(new Set());
  const [deletingId, setDeletingId] = useState(null);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  const fetchBids = async () => {
    // The Representation Bid tab loads its own list.
    if (activeTab === "representation") { setBids([]); setLoading(false); return; }
    setLoading(true);
    try {
      const res = await fetchApprovalBids("workstation", activeTab);
      setBids(res.ok ? await res.json() : []);
    } catch {
      setBids([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchReAnalyzeCount = async () => {
    try {
      const res = await fetchApprovalBids("workstation", "re-analyze");
      if (!res.ok) throw new Error("Failed");
      const data = await res.json();
      setReAnalyzeCount(Array.isArray(data) ? data.length : 0);
    } catch {
      setReAnalyzeCount(0);
    }
  };

  useEffect(() => {
    loadLiveRates();
  }, []);

  useEffect(() => {
    fetchBids();
    fetchReAnalyzeCount();
    setCurrentPage(1);
    setSelectedBidIds(new Set());
  }, [activeTab]);

  const deleteBid = async (bid) => {
    if (!window.confirm(`Permanently delete bid ${bid.bid_no}?`)) return;
    setDeletingId(bid.id);
    try {
      const response = await fetch(`${API_BASE}/workstation-bids/${bid.id}/delete/`, { method: "DELETE" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Bid could not be deleted.");
      setBids((current) => current.filter((item) => item.id !== bid.id));
      setSelectedBidIds((current) => {
        const next = new Set(current);
        next.delete(bid.id);
        return next;
      });
    } catch (deleteError) {
      alert(deleteError.message || "Bid could not be deleted.");
    } finally {
      setDeletingId(null);
    }
  };

  const bulkDeleteBids = async () => {
    const ids = [...selectedBidIds];
    if (!ids.length || !window.confirm(`Permanently delete ${ids.length} selected workstation bid(s)?`)) return;
    setBulkDeleting(true);
    try {
      const response = await fetch(`${API_BASE}/workstation-bids/bulk-delete/`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Selected bids could not be deleted.");
      const deletedIds = new Set(data.deleted_ids || ids);
      setBids((current) => current.filter((bid) => !deletedIds.has(bid.id)));
      setSelectedBidIds(new Set());
    } catch (deleteError) {
      alert(deleteError.message || "Selected bids could not be deleted.");
    } finally {
      setBulkDeleting(false);
    }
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
    setSelected(bid);
    const next = { ...bid, freightInstallation: bid.freightInstallation || "Yes", hddreturnable: !bid.hddreturnable || bid.hddreturnable === "No" ? "None" : bid.hddreturnable };
    next.freightInstallation_price = next.freightInstallation === "No" ? 0 : next.freightInstallation_price || 1000;
    if (next.hddreturnable === "None") next.hddreturnable_price = 0;
    next.component_total_price = calculateTotalPrice(next);
    next.total_price = bid.review_status === "approved" ? bid.total_price : "";
    setForm(next);
    setAdminNote(bid.admin_note || "");
    setMsg("");
  };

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
    setSelected(null);
    setForm({});
    setAdminNote("");
    setMsg("");
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => {
      if (name === "margin") {
        const margin = wholeRupees(value);
        // Clearing the margin clears the price it filled; the admin may type the
        // approved price by hand (it is only filled automatically from a margin).
        if (!margin) return { ...prev, margin: "", total_price: "" };
        return applyMargin({ ...prev, margin });
      }
      if (name === "total_price") return { ...prev, total_price: wholeRupees(value) };
      const next = { ...prev, [name]: value };
      const options = optionsFor(name, next);
      if (options.length) next[`${name}_price`] = value === "None" ? 0 : getPriceFromLocalData(options, value);
      if (name === "processor") {
        const compatibleRams = getFilteredRams(value);
        const compatibleBoards = [...getFilteredIntelMotherboards(value), ...getFilteredAmdMotherboards(value)];
        if (prev.ram && !compatibleRams.some((item) => item.name === prev.ram)) { next.ram = ""; next.ram_price = ""; }
        if (prev.motherboard && !compatibleBoards.some((item) => item.name === prev.motherboard)) { next.motherboard = ""; next.motherboard_price = ""; }
      }
      if (name === "freightInstallation" && value === "No") next.freightInstallation_price = 0;
      if (name === "hddreturnable" && (value === "No" || value === "None")) next.hddreturnable_price = 0;
      if (PRICE_FIELDS.includes(name) || options.length) next.component_total_price = calculateTotalPrice(next);
      if (name === "freightInstallation" || name === "hddreturnable") next.component_total_price = calculateTotalPrice(next);
      return applyMargin(next);
    });
  };

  const focusInvalidField = (fieldName) => {
    const field = document.querySelector(`[name="${fieldName}"]`);
    if (!field) return;
    field.scrollIntoView({ behavior: "smooth", block: "center" });
    field.focus({ preventScroll: true });
    field.classList.add("ring-2", "ring-red-500", "border-red-500", "bg-red-50");
    const previousBackground = field.style.backgroundColor;
    field.style.backgroundColor = "#fef2f2";
    const clearHighlight = () => {
      field.classList.remove("ring-2", "ring-red-500", "border-red-500", "bg-red-50");
      field.style.backgroundColor = previousBackground;
      field.removeEventListener("input", clearHighlight);
      field.removeEventListener("change", clearHighlight);
    };
    field.addEventListener("input", clearHighlight, { once: true });
    field.addEventListener("change", clearHighlight, { once: true });
  };

  // note: the admin note to save; Reject Bid passes the popup's reason.
  const handleAction = async (status, note = adminNote) => {
    if (searchPreview) return;
    setMsg("");
    if (status === "approved" || status === "re-analyze") {
      const epbgError = epbgPriceError(form);
      if (epbgError) {
        setMsg(epbgError.message);
        focusInvalidField(epbgError.field);
        return;
      }
    }
    if (status === "re-analyze") {
      const pairs = [...COMPONENT_PRICE_PAIRS, ...(form.hddreturnable === "Yes" ? [["hddreturnable", "hddreturnable_price"]] : [])];
      const missingPrice = findUnpricedComponent(form, pairs);
      if (missingPrice) {
        setMsg("Please fill the missing component price before sending to Re-Analyze.");
        focusInvalidField(missingPrice[1]);
        return;
      }
    }
    if (status === "approved") {
      const localContent = String(form.local_content ?? "").trim().replace(/%$/, "").trim();
      if (!localContent || !Number.isFinite(Number(localContent)) || Number(localContent) < 0 || Number(localContent) > 100) {
        setMsg("Please enter Local Content between 0 and 100%.");
        focusInvalidField("local_content");
        return;
      }
      if (form.hddreturnable === "Yes" && toPrice(form.hddreturnable_price) <= 0) {
        setMsg("Please enter a valid HDD Return Option price greater than 0.");
        focusInvalidField("hddreturnable_price");
        return;
      }
    }
    // A chosen component (anything but "None") must be priced before approval.
    const unpriced = status === "approved" && findUnpricedComponent(form, COMPONENT_PRICE_PAIRS);
    if (unpriced) {
      setMsg("Please enter a valid price for the selected component.");
      focusInvalidField(unpriced[1]);
      return;
    }
    if (status === "approved" && (!String(form.total_price ?? "").trim() || toPrice(form.total_price) <= 0)) {
      setMsg("Please enter a valid Bid Approved Price.");
      focusInvalidField("total_price");
      return;
    }
    setSubmitting(true);
    setMsg("");
    try {
      const payload = {
        ...form,
        status,
        admin_note: note,
        admin_username: localStorage.getItem("admin_username") || localStorage.getItem("username") || "",
      };
      const res = await fetch(`${API_BASE}/workstation-bids/${selected.id}/admin-review/`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.field) focusInvalidField(data.field);
        throw new Error(data.error || "Admin review failed.");
      }
      setMsg(status === "approved" ? (isApprovedBid ? "Approved bid updated." : "Bid approved successfully.") : status === "bid_rejected" ? "Bid rejected." : "Bid sent to re-analyze.");
      await fetchBids();
      await fetchReAnalyzeCount();
      setTimeout(closeModal, 700);
    } catch (err) {
      setMsg(err.message || "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  };

  const StatusBadge = ({ status }) => {
    if (status === "approved") {
      return <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">✅ Approved</span>;
    }
    if (status === "pending") {
      return <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700">⏳ Pending</span>;
    }
    if (status === "bid_rejected") {
      return <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-red-100 text-red-800">⛔ Rejected</span>;
    }
    return <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 text-rose-700">⚠️ Re-Analyze</span>;
  };

  const formatSubmittedDate = (bid) => {
    const raw = bid.created_at || bid.date;
    if (!raw) return "-";
    const d = new Date(raw);
    if (isNaN(d)) return raw;
    return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };

  const TABLE_HEADS = [
    { label: "S.No", width: "w-16" },
    { label: "Analyser", width: "w-36" },
    { label: "Department", width: "w-40" },
    { label: "Bid No", width: "w-36" },
    { label: "Model", width: "w-40" },
    { label: "Submitted On", width: "w-32" },
    { label: "Status", width: "w-32" },
    { label: "Action", width: "w-32" },
  ];

  const filteredBids = filterByBidNo(bids, bidSearch);
  const totalPages = Math.max(1, Math.ceil(filteredBids.length / ROWS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * ROWS_PER_PAGE;
  const pageBids = filteredBids.slice(startIdx, startIdx + ROWS_PER_PAGE);
  let pageStart = Math.max(1, safePage - Math.floor(PAGE_WINDOW / 2));
  let pageEnd = Math.min(totalPages, pageStart + PAGE_WINDOW - 1);
  pageStart = Math.max(1, pageEnd - PAGE_WINDOW + 1);
  const pageNums = Array.from({ length: pageEnd - pageStart + 1 }, (_, i) => pageStart + i);

  return (
    <div className="w-full bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
      <button type="button" onClick={() => window.history.back()}
        className="flex items-center gap-2 px-4 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 text-sm font-medium hover:bg-slate-800 hover:text-white hover:border-slate-800 transition-all duration-200 shadow-sm m-4">
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" />
        </svg>
        Back
      </button>

      <div className="flex items-center gap-3 px-6 pt-3 bg-gray-50 border-b border-gray-200 overflow-visible">
        {TABS.map((tab) => (
          <button key={tab.id} onClick={() => setActiveTab(tab.id)}
            className={`min-h-[52px] px-4 py-3 text-sm font-semibold transition-all flex items-center gap-2 rounded-t-lg border-b-2 ${
              activeTab === tab.id
                ? `${tab.color} ${tab.border} bg-white shadow-sm`
                : "text-gray-500 border-transparent hover:text-gray-700 hover:bg-white"
            }`}>
            <span>{tab.icon}</span>
            <span>{tab.label}</span>
            {tab.id === "re-analyze" && reAnalyzeCount > 0 && (
              <span className="ml-1 min-w-[22px] h-[22px] px-1.5 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center leading-none shadow-sm">
                {reAnalyzeCount > 99 ? "99+" : reAnalyzeCount}
              </span>
            )}
          </button>
        ))}
        {activeTab !== "representation" && (
          <BidSearchBox value={bidSearch} onChange={(value) => { setBidSearch(value); setCurrentPage(1); }} className="mb-3 ml-auto basis-96" />
        )}
        {activeTab === "approved" && selectedBidIds.size > 0 && (
          <button type="button" onClick={bulkDeleteBids} disabled={bulkDeleting}
            className="mb-3 inline-flex min-h-9 items-center gap-2 rounded bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">
            <FaTrash aria-hidden="true" />
            {bulkDeleting ? "Deleting..." : `Delete Selected (${selectedBidIds.size})`}
          </button>
        )}
      </div>

      {activeTab === "representation" ? (
        <div className="p-4"><RepresentationBids product="workstation" embedded /></div>
      ) : loading ? (
        <div className="p-20 text-center text-gray-400">Loading...</div>
      ) : bids.length === 0 ? (
        <div className="p-20 text-center text-gray-400">No records found</div>
      ) : filteredBids.length === 0 ? (
        <div className="p-20 text-center text-gray-400">No bids match this bid number.</div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full table-fixed">
              <thead>
                <tr className="bg-slate-800">
                  {TABLE_HEADS.map((head) => (
                    <th key={head.label} className={`${head.width} px-4 py-4 text-[11px] font-bold text-white uppercase tracking-wide text-center`}>
                      {head.label === "Action" && activeTab === "approved" ? (
                        <div className="flex items-center justify-center gap-3">
                          <input type="checkbox" aria-label="Select all bids on this page"
                            checked={pageBids.length > 0 && pageBids.every((bid) => selectedBidIds.has(bid.id))}
                            onChange={(event) => setSelectedBidIds((current) => {
                              const next = new Set(current);
                              pageBids.forEach((bid) => event.target.checked ? next.add(bid.id) : next.delete(bid.id));
                              return next;
                            })}
                            className="h-4 w-4 accent-red-600" />
                          <span>Action</span>
                        </div>
                      ) : head.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageBids.map((bid, index) => (
                  <tr key={bid.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-4 text-sm text-gray-700 text-center">{startIdx + index + 1}</td>
                    <td className="px-4 py-4 text-sm text-gray-700 text-center truncate">{bid.analyser_display_name || "-"}</td>
                    <td className="px-4 py-4 text-sm text-gray-700 text-center truncate">{bid.dept_name || "-"}</td>
                    <td className="px-4 py-4 text-sm text-blue-600 font-semibold text-center break-all"><GemBidNo bidNo={bid.bid_no} links={gemBidLinks} /></td>
                    <td className="px-4 py-4 text-sm text-gray-700 text-center truncate">{bid.model_number || "-"}</td>
                    <td className="px-4 py-4 text-sm text-gray-700 text-center truncate">{formatSubmittedDate(bid)}</td>
                    <td className="px-4 py-4 text-center">
                      <div className="flex justify-center"><StatusBadge status={bid.status || activeTab} /></div>
                    </td>
                    <td className="px-4 py-4 text-center">
                      <div className="flex justify-center items-center gap-2">
                        {activeTab === "approved" && (
                          <input type="checkbox" aria-label={`Select bid ${bid.bid_no}`}
                            checked={selectedBidIds.has(bid.id)}
                            onChange={(event) => setSelectedBidIds((current) => {
                              const next = new Set(current);
                              if (event.target.checked) next.add(bid.id); else next.delete(bid.id);
                              return next;
                            })}
                            className="h-4 w-4 accent-red-600" />
                        )}
                        <button type="button" onClick={() => openModal(bid)}
                          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-md text-xs font-semibold transition-colors">
                          View
                        </button>
                        {activeTab === "approved" && (
                          <button type="button" onClick={() => deleteBid(bid)} disabled={deletingId === bid.id}
                            title="Delete bid"
                            className="w-8 h-8 flex items-center justify-center rounded-md bg-red-50 text-red-600 hover:bg-red-100 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                            {deletingId === bid.id ? (
                              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                              </svg>
                            ) : (
                              <FaTrash aria-hidden="true" />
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

          {totalPages > 1 && (
            <div className="flex items-center justify-center px-6 py-4 border-t border-gray-100 bg-gray-50 gap-4">
              <p className="text-xs text-gray-500">
                Showing <span className="font-semibold text-gray-700">{startIdx + 1}–{Math.min(startIdx + ROWS_PER_PAGE, filteredBids.length)}</span>{" "}
                of <span className="font-semibold text-gray-700">{filteredBids.length}</span>
              </p>
              <div className="flex items-center gap-1">
                <button type="button" disabled={safePage === 1} onClick={() => setCurrentPage((p) => p - 1)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border transition-all disabled:opacity-40 disabled:cursor-not-allowed bg-white border-gray-300 text-gray-600 hover:bg-slate-800 hover:text-white hover:border-slate-800">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" />
                  </svg>
                  Prev
                </button>
                {pageStart > 1 && (
                  <>
                    <button type="button" onClick={() => setCurrentPage(1)}
                      className="w-8 h-8 rounded-md text-xs font-semibold border bg-white border-gray-300 text-gray-600 hover:bg-slate-800 hover:text-white hover:border-slate-800 transition-all">
                      1
                    </button>
                    {pageStart > 2 && <span className="w-8 h-8 flex items-center justify-center text-gray-400 text-xs">…</span>}
                  </>
                )}
                {pageNums.map((p) => (
                  <button key={p} type="button" onClick={() => setCurrentPage(p)}
                    className={`w-8 h-8 rounded-md text-xs font-semibold border transition-all ${
                      p === safePage
                        ? "bg-slate-800 text-white border-slate-800 shadow-sm"
                        : "bg-white border-gray-300 text-gray-600 hover:bg-slate-800 hover:text-white hover:border-slate-800"
                    }`}>
                    {p}
                  </button>
                ))}
                {pageEnd < totalPages && (
                  <>
                    {pageEnd < totalPages - 1 && <span className="w-8 h-8 flex items-center justify-center text-gray-400 text-xs">…</span>}
                    <button type="button" onClick={() => setCurrentPage(totalPages)}
                      className="w-8 h-8 rounded-md text-xs font-semibold border bg-white border-gray-300 text-gray-600 hover:bg-slate-800 hover:text-white hover:border-slate-800 transition-all">
                      {totalPages}
                    </button>
                  </>
                )}
                <button type="button" disabled={safePage === totalPages} onClick={() => setCurrentPage((p) => p + 1)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border transition-all disabled:opacity-40 disabled:cursor-not-allowed bg-white border-gray-300 text-gray-600 hover:bg-slate-800 hover:text-white hover:border-slate-800">
                  Next
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7" />
                  </svg>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {selected && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4 overflow-hidden">
          <div ref={searchPreview ? setBidPreviewReadOnly : undefined} className="bunch-product-review-modal bg-white rounded-xl shadow-2xl w-full max-w-7xl max-h-[calc(100vh-2rem)] overflow-y-auto">
            <div className="flex justify-between items-center px-6 py-4 border-b bg-gray-50 rounded-t-xl">
              <div className="flex items-center gap-4">
                <button type="button" onClick={closeModal}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-600 text-sm font-medium hover:bg-slate-800 hover:text-white hover:border-slate-800 transition-all duration-200 shadow-sm">
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7" />
                  </svg>
                  Back
                </button>
                <div>
                  <h2 className="text-lg font-bold text-gray-800">Review & Update Workstation</h2>
                  <p className="text-sm text-gray-500 mt-0.5">Bid No: <span className="text-blue-600 font-semibold ml-1"><GemBidNo bidNo={selected.bid_no} links={gemBidLinks} /></span></p>
                </div>
              </div>
              <button type="button" onClick={closeModal} className="text-2xl text-gray-400 hover:text-gray-700 leading-none">×</button>
            </div>

            {msg && (
              <div className="mx-6 mt-4">
                <div className={`px-4 py-3 rounded-md text-sm font-medium ${msg.toLowerCase().includes("approved") ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
                  {msg}
                </div>
              </div>
            )}

            <div className="p-6">
              {selected?.is_new_product && (
                <div className="mb-5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                  <span className="font-bold">New Product:</span>{" "}
                  This is a new product approved for adding Gem portal.
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 [&_label]:font-semibold [&_label]:text-slate-800 [&_input]:border-slate-500 [&_input]:bg-slate-50 [&_input]:text-slate-950 [&_select]:border-slate-500 [&_select]:bg-slate-50 [&_select]:text-slate-950 [&_textarea]:border-slate-500 [&_textarea]:bg-slate-50 [&_textarea]:text-slate-950 [&_input::placeholder]:text-slate-600 [&_textarea::placeholder]:text-slate-600">
              {[
                ["bid_no", "Bid Number"],
                ["model_number", "Model Number"],
                ["dept_name", "Department"],
                ["organization", "Organization"],
                ["qty", "Quantity"],
                ["pincode", "Buyer Pincode"],
              ].map(([name, label]) => (
                <div key={name}>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
                  <input
                    type="text"
                    name={name}
                    value={form[name] || ""}
                    onChange={handleChange}
                    className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              ))}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Bid Start Date</label>
                <input
                  type="date"
                  name="start_date"
                  value={form.start_date || ""}
                  onChange={handleChange}
                  className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Bid End Date</label>
                <input
                  type="date"
                  name="date"
                  value={form.date || ""}
                  onChange={handleChange}
                  className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Address</label>
                <input
                  type="text"
                  name="address"
                  value={form.address || ""}
                  onChange={handleChange}
                  className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Local Content (%)</label>
                <input
                  type="text"
                  inputMode="decimal"
                  name="local_content"
                  value={form.local_content ?? ""}
                  required
                  onChange={handleChange}
                  placeholder="Enter Local Content"
                  className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="md:col-span-2 lg:col-span-3">
                <label className="block text-sm font-medium text-gray-700 mb-1">ATC</label>
                <textarea
                  name="atc"
                  value={form.atc || ""}
                  onChange={handleChange}
                  rows={4}
                  className="w-full border border-gray-300 rounded-md px-3 py-2 text-sm resize-none outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="md:col-span-2 lg:col-span-3">
                <label className="block text-sm font-medium text-gray-700 mb-2">Compliance Documents</label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <SpecialDocView form={form} />
                  <GeneralDocsView form={form} />
                  <MakeInIndiaView form={form} />
                </div>
              </div>

              {COMPONENTS.map(([name, label]) => (
                <PriceField key={name} label={label} name={name} priceName={`${name}_price`} options={optionsFor(name, form)} form={form} handleChange={handleChange} />
              ))}

              <PriceField label="EPBG (%)" name="epbg" priceName="epbg_price" form={form} handleChange={handleChange} />

              <PriceField label="Processor Description" name="pro_descp" priceName="pro_descp_price" isTextArea optional form={form} handleChange={handleChange} />
              <PriceField label="Motherboard Description" name="motherboard_descp" priceName="motherboard_descp_price" isTextArea optional form={form} handleChange={handleChange} />
              <PriceField label="Graphics Description" name="gp" priceName="graphics_description_price" isTextArea optional form={form} handleChange={handleChange} />
              <PriceField label="Additional Software" name="software1" priceName="additional_software_price" isTextArea optional form={form} handleChange={handleChange} />
              <PriceField label="Extra Requirements" name="extra_requirements" priceName="extra_requirements_price" isTextArea optional form={form} handleChange={handleChange} />

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Freight & Installation</label>
                <div className="flex gap-2">
                  <input type="text" value={form.freightInstallation || "Yes"} readOnly className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm bg-gray-50" />
                  <input type="text" name="freightInstallation_price" value={priceInputValue(form.freightInstallation_price || "")} onChange={handleChange} disabled={(form.freightInstallation || "Yes") === "No"} placeholder="Price" className="w-28 border border-blue-300 rounded-md px-2 py-2 text-sm text-center outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-400" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">HDD Return Option {form.hddreturnable === "Yes" && <span className="text-red-600">*</span>}</label>
                <div className="flex gap-2">
                  <select name="hddreturnable" value={form.hddreturnable || "No"} onChange={handleChange} className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm">
                    <option value="Yes">Yes</option><option value="None">None</option>
                  </select>
                  <input type="number" min="0" step="0.01" required={form.hddreturnable === "Yes"} name="hddreturnable_price" value={componentPriceValue(form.hddreturnable, form.hddreturnable_price ?? "")} onChange={handleChange} readOnly={form.hddreturnable === "None"} placeholder="Price" className="w-28 border border-blue-300 rounded-md px-2 py-2 text-sm text-center outline-none focus:ring-2 focus:ring-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                </div>
              </div>

              <div className="md:col-span-2 lg:col-span-3 grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-lg border border-slate-300 bg-slate-50 p-4 shadow-sm">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <label className="block text-sm font-semibold text-slate-800">Total Value</label>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-700">₹</span>
                      <input type="number" readOnly value={Math.round(toPrice(form.component_total_price ?? calculateTotalPrice(form)))} className="w-48 rounded-md border border-slate-300 bg-slate-100 px-3 py-2 text-right text-lg font-semibold text-slate-700 outline-none" />
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 shadow-sm">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <label className="block text-sm font-semibold text-amber-900">Margin</label>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-amber-800">₹</span>
                      <input type="number" min="0" step="1" name="margin" value={form?.margin ?? ""} onChange={handleChange} placeholder="Margin"
                        className="w-40 rounded-md border border-amber-300 bg-white px-3 py-2 text-right text-lg font-semibold text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-700 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                    </div>
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 shadow-sm">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <label className="block text-sm font-semibold text-emerald-900">Bid Approved Price <span className="text-red-600">*</span></label>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-emerald-800">₹</span>
                      <input type="number" min="0" step="1" required name="total_price" value={priceInputValue(form.total_price ?? "")} onChange={handleChange} readOnly={Boolean(form?.margin)} placeholder="Enter approved price" className="w-48 rounded-md border border-emerald-300 bg-white px-3 py-2 text-right text-lg font-semibold text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 read-only:cursor-not-allowed read-only:bg-slate-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-700 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none" />
                    </div>
                  </div>
                </div>
              </div>

              <div className="md:col-span-2 lg:col-span-3 grid grid-cols-1 md:grid-cols-2 gap-4">
                {TEXT_FIELDS.filter(([name]) => name === "optional_ports").map(([name, label]) => (
                  <div key={name}>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
                    <div className="flex gap-3">
                      <textarea
                        name={name}
                        value={form[name] || ""}
                        onChange={handleChange}
                        rows={2}
                        className="flex-1 border border-gray-300 rounded-md px-3 py-2 text-sm resize-none outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <input type="text" name="optional_ports_price" value={priceInputValue(form.optional_ports_price ?? "")} onChange={handleChange} placeholder="Price"
                        className="w-28 border border-blue-300 rounded-md px-2 py-2 text-sm text-center outline-none focus:ring-2 focus:ring-blue-500" />
                    </div>
                  </div>
                ))}
              </div>

              {selected.review_status !== "approved" && (
                <div className="md:col-span-2 lg:col-span-3 bg-amber-50 border border-amber-200 rounded-lg p-4">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <label className="block text-sm font-bold text-amber-800">Admin Review Note</label>
                    <p className="text-xs font-medium text-amber-700">If any bid detail is incorrect or requires revision, add a clear review note and send the bid for re-analysis.</p>
                  </div>
                  <textarea value={adminNote} onChange={(e) => setAdminNote(e.target.value)} rows={3}
                    className="w-full border border-amber-200 rounded-md px-3 py-2 text-sm resize-none outline-none" />
                </div>
              )}
              </div>

              <div className="mt-8 flex gap-3 flex-wrap">
                {!searchPreview && selected.review_status !== "approved" && selected.review_status !== "bid_rejected" && (
                  <>
                    <button type="button" disabled={submitting} onClick={() => handleAction("approved")}
                      className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-semibold px-8 py-2.5 rounded-md text-sm transition">
                      {submitting ? "Processing..." : "✅ Approve Bid"}
                    </button>
                    <button type="button" disabled={submitting} onClick={() => handleAction("re-analyze")}
                      className="bg-rose-600 hover:bg-rose-700 disabled:bg-rose-400 text-white font-semibold px-8 py-2.5 rounded-md text-sm transition">
                      {submitting ? "Processing..." : "⚠️ Send to Re-Analyze"}
                    </button>
                    {selected.review_status === "reviewed" && (
                      <button type="button" disabled={submitting} onClick={() => setRejectOpen(true)}
                        className="bg-red-900 hover:bg-red-950 disabled:bg-red-700 text-white font-semibold px-8 py-2.5 rounded-md text-sm transition">
                        {submitting ? "Processing..." : "⛔ Reject Bid"}
                      </button>
                    )}
                  </>
                )}
                {!searchPreview && isApprovedBid && (
                  <button type="button" disabled={submitting} onClick={() => handleAction("approved")}
                    className="bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-semibold px-8 py-2.5 rounded-md text-sm transition">
                    {submitting ? "Updating..." : "Update Approved Bid"}
                  </button>
                )}
                <button type="button" onClick={closeModal}
                  className="bg-gray-200 hover:bg-gray-300 text-gray-700 font-semibold px-8 py-2.5 rounded-md text-sm transition">
                  Cancel
                </button>
              </div>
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
