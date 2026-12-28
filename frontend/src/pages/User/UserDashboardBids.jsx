import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import BidSearchBox, { filterByBidNo } from "../../components/common/BidSearchBox";

const API = import.meta.env.VITE_API_URL;
const PRODUCT_LABELS = {
  all: "All Bids", desktop: "Desktop", aio: "AIO", workstation: "Workstation", printer: "Printer",
  multifunction_printer: "Multifunction Printer", toner: "Toner", ups: "UPS", bunch: "Bunch Bid",
};
const CARD_LABELS = { all: "Total Bids", pending: "Pending Bids", approved: "Approved Bids", reAnalyze: "Re-Analyze", rejected: "Rejected Bids" };
const STATUS_STYLE = {
  pending: ["Pending", "bg-amber-50 text-amber-700 ring-amber-200"],
  approved: ["Approved", "bg-emerald-50 text-emerald-700 ring-emerald-200"],
  "re-analyze": ["Re-Analyze", "bg-rose-50 text-rose-700 ring-rose-200"],
  rejected: ["Rejected", "bg-red-50 text-red-800 ring-red-200"],
};
const dateText = (value) => value ? new Date(value).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

// The bids behind one User Dashboard card: the same rows the card counts
// (GET user/dashboard/?rows=1). A bunch bid lists each product with its status.
export default function UserDashboardBids() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const product = params.get("product") || "all";
  const status = params.get("status") || "all";
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const controller = new AbortController();
    const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
    const query = new URLSearchParams({ product, status, rows: "1" });
    fetch(`${API}/user/dashboard/?${query}`, { signal: controller.signal, headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Unable to load your bids.");
        if (!controller.signal.aborted) { setRows(data.bids || []); setError(""); setPage(1); }
      })
      .catch((err) => { if (!controller.signal.aborted && err.name !== "AbortError") setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [product, status]);

  const visible = filterByBidNo(rows, search);
  const pages = Math.max(1, Math.ceil(visible.length / 10));
  const current = Math.min(page, pages);

  return <section className="space-y-4">
    <button type="button" onClick={() => navigate("/user/dashboard")} className="rounded-lg border bg-white px-4 py-2 text-sm text-slate-700">← Back</button>
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <h2 className="text-lg font-bold text-slate-800">{PRODUCT_LABELS[product] || product} · {CARD_LABELS[status] || status}</h2>
        <div className="flex items-center gap-3">
          <BidSearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
          <span className="text-sm text-slate-500">{loading ? "Loading..." : `${visible.length} bids`}</span>
        </div>
      </div>
      {error && <p role="alert" className="px-5 pb-4 text-sm text-red-600">{error}</p>}
      <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
        <thead className="bg-slate-800 text-xs uppercase text-white"><tr>{["S.No.", "Bid No.", "Department", "Product / Status", "End Date", "Last Updated"].map((label) => <th key={label} className="px-4 py-4">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-slate-100">
          {visible.slice((current - 1) * 10, current * 10).map((bid, index) => <tr key={`${bid.bid_no}-${index}`} className="align-top hover:bg-slate-50">
            <td className="px-4 py-4">{(current - 1) * 10 + index + 1}</td>
            <td className="px-4 py-4 font-semibold text-blue-600 whitespace-nowrap">{bid.bid_no}{bid.is_bunch && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-blue-700">Bunch</span>}</td>
            <td className="px-4 py-4">{bid.dept_name || "—"}</td>
            <td className="px-4 py-4"><div className="flex flex-col gap-1">{bid.items.map((item, i) => {
              const [label, style] = STATUS_STYLE[item.status] || [item.status, "bg-slate-50 text-slate-600 ring-slate-200"];
              return <span key={i} className="flex items-center gap-2 whitespace-nowrap"><span className="font-medium text-slate-700">{PRODUCT_LABELS[item.product] || item.product}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${style}`}>{label}</span></span>;
            })}</div></td>
            <td className="px-4 py-4 whitespace-nowrap">{dateText(bid.end_date)}</td>
            <td className="px-4 py-4 whitespace-nowrap">{dateText(bid.updated_at)}</td>
          </tr>)}
          {!loading && !error && visible.length === 0 && <tr><td colSpan={6} className="p-10 text-center text-slate-400">{rows.length ? "No bids match this search." : "No bids for this card."}</td></tr>}
        </tbody>
      </table></div>
      {visible.length > 10 && <nav aria-label="Your bid pages" className="flex justify-center gap-3 border-t p-4"><button type="button" disabled={current === 1} onClick={() => setPage(current - 1)} className="rounded border px-3 py-2 disabled:opacity-40">Prev</button><span className="px-3 py-2">{current} / {pages}</span><button type="button" disabled={current === pages} onClick={() => setPage(current + 1)} className="rounded border px-3 py-2 disabled:opacity-40">Next</button></nav>}
    </div>
  </section>;
}
