import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useGemBidLinks } from "../../utils/gemBidLinks";
import { bunchAdminPath } from "../../utils/bunchNavigation";
import RepresentationBids from "./RepresentationBids";
import BidSearchBox from "../../components/common/BidSearchBox";

const API = import.meta.env.VITE_API_URL;
const PAGE_SIZE = 10;
const TABS = [
  { key: "pending", label: "Pending", icon: "⌛", color: "text-amber-600", badge: "bg-amber-100 text-amber-700" },
  { key: "re-analyze", label: "Re-Analyze", icon: "⚠", color: "text-rose-600", badge: "bg-rose-100 text-rose-700" },
  { key: "approved", label: "Approved", icon: "✓", color: "text-emerald-600", badge: "bg-emerald-100 text-emerald-700" },
  { key: "rejected", label: "Rejected", icon: "⛔", color: "text-red-800", badge: "bg-red-100 text-red-800" },
  // Bids users marked "For Representation" (not approval bids); own list.
  { key: "representation", label: "Representation Bid", icon: "📝", color: "text-indigo-600", badge: "bg-indigo-100 text-indigo-700" },
];
const PRODUCTS = [["desktop", "Desktop"], ["aio", "AIO"], ["workstation", "Workstation"], ["printer", "Printer"], ["toner", "Toner"]];
const PRODUCT_LABELS = { ...Object.fromEntries(PRODUCTS), ups: "UPS", multifunction_printer: "Multifunction Printer" };

export default function AllBidsApproval() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const activeTab = TABS.find(tab => tab.key === params.get("status")) || TABS[0];
  const productFilter = params.get("product") || "all";
  const userFilter = params.get("user") || "";
  const analyserFilter = params.get("analyser") || "";
  const [bids, setBids] = useState([]);
  const gemBidLinks = useGemBidLinks(bids);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [documentError, setDocumentError] = useState("");
  const [downloadingBid, setDownloadingBid] = useState(null);
  const [revivingBid, setRevivingBid] = useState(null);

  const downloadBidDocument = async (bid, url) => {
    setDocumentError("");
    if (!url) {
      setDocumentError(`Bid ${bid.bid_no}: no GeM PDF link or uploaded bid document is saved.`);
      return;
    }
    // GeM's bid PDF (another site) cannot be read by this page: the browser
    // blocks it, so it opens in a new tab, as the bid number does on the
    // other approval pages. A document saved on this server is downloaded.
    const target = new URL(url, window.location.href);
    const openInNewTab = () => {
      const opened = window.open(target.href, "_blank");
      if (opened) opened.opener = null;
      return Boolean(opened);
    };
    if (target.origin !== window.location.origin) {
      if (!openInNewTab()) setDocumentError(`Bid ${bid.bid_no}: allow pop-ups for this site to open the GeM bid PDF.`);
      return;
    }
    const key = `${bid.productKey}-${bid.id}`;
    setDownloadingBid(key);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Document unavailable");
      const blob = await response.blob();
      if (blob.type.includes("text/html") || blob.type.includes("application/json")) throw new Error("Invalid document response");
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      const extension = target.pathname.match(/\.[a-z0-9]{2,5}$/i)?.[0] || ".pdf";
      link.download = `${String(bid.bid_no || "bid-document").replace(/[\\/:*?"<>|]/g, "_")}${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      if (!openInNewTab()) setDocumentError("Unable to download the bid document. Please try again or check that the saved document is available.");
    } finally {
      setDownloadingBid(null);
    }
  };

  const reviveBid = async (bid) => {
    const key = `${bid.productKey}-${bid.id}`;
    setRevivingBid(key);
    setError("");
    try {
      const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
      const response = await fetch(`${API}/admin/dashboard/${bid.productKey}/bids/${bid.id}/revive/`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to revive this bid.");
      setBids(previous => previous.filter(item => `${item.productKey}-${item.id}` !== key));
    } catch (err) {
      setError(err.message);
    } finally {
      setRevivingBid(null);
    }
  };

  useEffect(() => {
    if ((sessionStorage.getItem("role") || localStorage.getItem("role")) !== "admin") {
      navigate("/", { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    if (activeTab.key === "representation") { setBids([]); setLoading(false); setError(""); return undefined; }
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError("");
      setBids([]);
      try {
        const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
        const filters = new URLSearchParams({ status: activeTab.key });
        if (userFilter) filters.set("user", userFilter);
        if (analyserFilter) filters.set("analyser", analyserFilter);
        const options = { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } };
        if (productFilter === "all") {
          filters.set("scope", "all");
          filters.set("rows", "1");
          const response = await fetch(`${API}/admin/dashboard/bunch/?${filters}`, options);
          if (!response.ok) throw new Error(`Unable to load ${activeTab.label} bids.`);
          const data = await response.json();
          if (controller.signal.aborted) return;
          setBids(data.results.map(group => {
            const item = group.items.find(item => item.status === activeTab.key) || group.items[0];
            const products = group.products.map(key => PRODUCT_LABELS[key] || key).join(", ");
            return {
              ...item, bid_no: group.bid_no, created_at: group.created_at,
              productKey: item.product, productLabel: group.is_bunch && group.bunch_size > 1 ? `Bunch Bid (${products})` : products,
              dashboard_status: item.status, isBunch: group.is_bunch,
            };
          }));
          return;
        }
        const lists = await Promise.all(PRODUCTS.filter(([key]) => productFilter === key).map(async ([key, label]) => {
          const filtered = userFilter || analyserFilter;
          const url = filtered ? `${API}/admin/dashboard/${key}/bids/?${filters}` : `${API}/${key}-bids/list/?status=${activeTab.key}&role=admin`;
          const response = await fetch(url, options);
          if (!response.ok) throw new Error(`Unable to load ${activeTab.label} ${label} bids.`);
          const data = await response.json();
          if (!Array.isArray(data)) throw new Error(`Invalid ${label} bid response.`);
          return data.map(bid => ({ ...bid, productKey: key, productLabel: label }));
        }));
        if (controller.signal.aborted) return;
        setBids(lists.flat().sort((a, b) => new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0)));
        setError("");
      } catch (err) {
        if (err.name !== "AbortError") setError(err.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    load();
    return () => controller.abort();
  }, [activeTab.key, productFilter, userFilter, analyserFilter]);

  const query = search.trim().toLowerCase();
  const rows = bids.filter(bid => [bid.bid_no, bid.dept_name, bid.productLabel, bid.model_number, bid.model, bid.analyser_username, bid.analyser_name, bid.analyser].some(value => String(value || "").toLowerCase().includes(query)));
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * PAGE_SIZE;
  const visibleRows = rows.slice(offset, offset + PAGE_SIZE);
  const firstPage = Math.min(Math.max(1, currentPage - 1), Math.max(1, pageCount - 3));
  const pageNumbers = Array.from({ length: Math.min(4, pageCount) }, (_, index) => firstPage + index);
  const dateLabel = value => {
    if (!value) return "—";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  };
  function openBid(bid) {
    const status = bid.dashboard_status === "reAnalyze" ? "re-analyze" : bid.dashboard_status || activeTab.key;
    if (bid.isBunch) {
      const returnTo = `/admin-dashboard/all-bids-approval?${params}`;
      navigate(bunchAdminPath(bid.productKey, bid.id, status), { state: {
        bunchReview: { bidNo: bid.bid_no, product: bid.productKey, id: bid.id, role: "admin", reviewStatus: activeTab.key, returnTo },
      } });
      return;
    }
    const query = new URLSearchParams({ status, bid: bid.id, from: "all-bids", returnFilters: params.toString() });
    navigate(`/admin-dashboard/${bid.productKey}-bid-approval?${query}`);
  }

  return <main className="min-h-screen w-full bg-slate-50 p-4 sm:p-6">
    <button type="button" onClick={() => navigate("/admin-dashboard")} className="mb-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-100">← Back</button>
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 p-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">All Bids Products Approval</h2>
        {(userFilter || analyserFilter || productFilter !== "all") && <p className="mt-2 text-sm font-semibold text-blue-600">{PRODUCTS.find(([key]) => key === productFilter)?.[1] || "All products"}{userFilter ? ` · User: ${userFilter}` : analyserFilter ? ` · Analyser: ${analyserFilter}` : ""}</p>}
      </div>
      <BidSearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} label="Search bids" placeholder="Search bid, model, product or analyser..." />
    </div>
    <div role="tablist" aria-label="Bid approval status" className="flex gap-2 overflow-x-auto bg-slate-50 px-5 pt-3">
      {TABS.map(tab => <button type="button" role="tab" aria-selected={activeTab.key === tab.key} key={tab.key} onClick={() => { const next = new URLSearchParams(params); next.set("status", tab.key); setParams(next); setPage(1); }} className={`whitespace-nowrap border-b-2 px-5 py-4 text-sm font-semibold ${activeTab.key === tab.key ? `rounded-t-xl border-current bg-white shadow-sm ${tab.color}` : "border-transparent text-slate-500 hover:bg-white"}`}><span aria-hidden="true" className="mr-2">{tab.icon}</span>{tab.label}</button>)}
    </div>
    {activeTab.key === "representation" ? <div className="p-5"><RepresentationBids embedded search={search} product={productFilter === "printer" ? "printer,a3_mfp" : productFilter} /></div> : <>
    {error && <div role="alert" className="m-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
    {documentError && <div role="alert" className="m-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">{documentError}</div>}
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] text-left text-sm">
        <thead className="bg-slate-800 text-xs uppercase text-white"><tr>{["S.No.", "Product", "Analyser", "Department", "Bid No.", "Model", "Submitted On", "Status", "Action"].map(label => <th key={label} className="px-4 py-4">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {loading ? <tr><td colSpan={9} className="p-12 text-center text-slate-400">Loading bids...</td></tr> : !error && rows.length === 0 ? <tr><td colSpan={9} className="p-12 text-center text-slate-400">No {activeTab.label.toLowerCase()} bids found.</td></tr> : !error && visibleRows.map((bid, index) => <tr key={`${bid.productKey}-${bid.id}`} className="hover:bg-slate-50">
            <td className="px-4 py-4">{offset + index + 1}</td>
            <td className="px-4 py-4"><span className="rounded-md bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700">{bid.productLabel}</span></td>
            <td className="px-4 py-4">{bid.analyser_username || bid.analyser_name || bid.analyser || bid.analyzed_by || "—"}</td>
            <td className="max-w-48 break-words px-4 py-4">{bid.dept_name || "—"}</td>
            <td className="max-w-60 break-words px-4 py-4 font-semibold text-blue-600">
              <button type="button" disabled={downloadingBid !== null} onClick={() => downloadBidDocument(bid, gemBidLinks[bid.bid_no] || bid.upload_document)} title="Download bid document" className="text-left underline decoration-blue-300 underline-offset-2 hover:text-blue-800 disabled:opacity-50">{downloadingBid === `${bid.productKey}-${bid.id}` ? "Downloading..." : bid.bid_no || "—"}</button>
            </td>
            <td className="max-w-48 break-words px-4 py-4">{bid.model_number || bid.model || bid.model_no || "—"}</td>
            <td className="whitespace-nowrap px-4 py-4">{dateLabel(bid.created_at)}</td>
            <td className="px-4 py-4"><span className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${(TABS.find(tab => tab.key === (bid.dashboard_status === "reAnalyze" ? "re-analyze" : bid.dashboard_status)) || activeTab).badge}`}>{(TABS.find(tab => tab.key === (bid.dashboard_status === "reAnalyze" ? "re-analyze" : bid.dashboard_status)) || activeTab).label}</span></td>
            <td className="flex items-center gap-2 px-4 py-4">{bid.can_review === false ? <span className="text-xs text-slate-500">Awaiting analysis</span> : <><button type="button" onClick={() => openBid(bid)} className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700">View</button>{activeTab.key === "rejected" && <button type="button" disabled={revivingBid !== null} onClick={() => reviveBid(bid)} className="rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">{revivingBid === `${bid.productKey}-${bid.id}` ? "Reviving..." : "Revive"}</button>}</>}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {!loading && !error && rows.length > 0 && <div className="flex flex-col items-center justify-center gap-3 border-t border-slate-200 px-5 py-4">
      <nav aria-label="Approved bids pagination" className="flex items-center gap-2">
        <button type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">Prev</button>
        {pageNumbers.map(number => <button type="button" key={number} aria-label={`Page ${number}`} aria-current={number === currentPage ? "page" : undefined} onClick={() => setPage(number)} className={`min-w-9 rounded-lg border px-3 py-2 text-sm font-semibold ${number === currentPage ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`}>{number}</button>)}
        <button type="button" disabled={currentPage === pageCount} onClick={() => setPage(currentPage + 1)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40">Next</button>
      </nav>
    </div>}
    </>}
  </section>
  </main>;
}
