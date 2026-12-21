import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FaArrowLeft } from "react-icons/fa";
import { displayProductName, itemCategory } from "./bidOpportunityCategory";
import { DateCell } from "./BidTableCells";
import PostBidPagination from "../../components/Management/PostBidPagination";
import BidSearchBox, { filterByBidNo } from "../../components/common/BidSearchBox";
import { paginate } from "../../components/Management/paginateRows";

const API_BASE = import.meta.env.VITE_API_URL;
const STATUS_LABELS = { assigned: "Assigned", in_progress: "In Progress", expired: "Expired" };
// Same item groups as Bid To Be Participated; "other" holds items that are
// no longer ours (for example All in One PC (V2) bids assigned earlier).
const ITEM_FILTERS = [
  ["high_end_desktop", "Advanced Desktops"],
  ["entry_mid_desktop", "Entry and Mid Level Desktop Computer"],
  ["printer", "A4 and Legal Size MFP"],
  ["a3_mfp", "A3 Size Printer MFP"],
  ["scanner", "Scanners (V3)"],
  ["plotter", "Wide Format CAD/GIS Plotter Printer"],
  ["aio_personal_computers", "All In One Personal Computers"],
  ["workstation", "Fixed Computer Workstation"],
  ["toner", "Toner / Ink Cartridges"],
  ["bunch_bid", "Bunch Bid"],
  ["schedule_bid", "Schedule Bids"],
  ["other", "Other"],
];
const rowCategory = (row) => itemCategory({ product_name: row.item, schedule_wise: row.schedule_wise });

// Bids Missed: assigned bids whose GeM End Date passed without being
// participated or approved. Opened from the dashboard's Bids Missed card,
// with the dashboard's product and user filters.
export default function MissedBids() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const product = searchParams.get("product") || "all";
  const user = searchParams.get("user") || "";
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [itemFilter, setItemFilter] = useState("all");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ product });
    if (user) params.set("user", user);
    fetch(`${API_BASE}/admin/dashboard/missed-bids/?${params}`, {
      headers: { Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Missed bids could not be loaded.");
        setRows(data.results || []);
        setError("");
      })
      .catch((err) => { if (err.name !== "AbortError") setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [product, user]);

  const counts = rows.reduce((total, row) => {
    const category = rowCategory(row);
    total[category] = (total[category] || 0) + 1;
    return total;
  }, {});
  const filteredRows = itemFilter === "all" ? rows : rows.filter((row) => rowCategory(row) === itemFilter);
  const searchedRows = filterByBidNo(filteredRows, search);
  const { pageRows, pageCount, currentPage, offset } = paginate(searchedRows, page);

  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800">
            Bids Missed{user ? ` (${user})` : ""} <span className="text-slate-400">({filteredRows.length})</span>
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <BidSearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            Item:
            <select value={itemFilter} onChange={(event) => { setItemFilter(event.target.value); setPage(1); }}
              className="rounded-lg border border-blue-500 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-200">
              <option value="all">All ({rows.length})</option>
              {ITEM_FILTERS.filter(([key]) => counts[key]).map(([key, label]) => (
                <option key={key} value={key}>{label} ({counts[key]})</option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => navigate("/admin-dashboard")}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            <FaArrowLeft /> Dashboard
          </button>
        </div>
      </div>
      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}
      {/* Fixed column widths so the whole row fits without a scrollbar. */}
      <div className="rounded-xl border border-slate-200">
        <table className="w-full table-fixed divide-y divide-slate-200">
          <colgroup>
            <col className="w-[5%]" /><col className="w-[17%]" /><col className="w-[11%]" /><col className="w-[11%]" />
            <col className="w-[22%]" /><col className="w-[11%]" /><col className="w-[12%]" /><col className="w-[11%]" />
          </colgroup>
          <thead className="bg-slate-800 text-left text-xs font-bold uppercase tracking-wide text-white">
            <tr>
              <th className="px-2 py-3">S.No.</th>
              <th className="px-2 py-3">Bid No.</th>
              <th className="px-2 py-3">Start Date</th>
              <th className="px-2 py-3">End Date</th>
              <th className="px-2 py-3">Item</th>
              <th className="px-2 py-3">Assigned To</th>
              <th className="px-2 py-3">Assigned On</th>
              <th className="px-2 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-500">Loading...</td></tr>}
            {!loading && !searchedRows.length && !error && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-500">{filteredRows.length ? "No bids match this bid number." : "No missed bids."}</td></tr>
            )}
            {!loading && pageRows.map((row, index) => (
              <tr key={row.id} className="hover:bg-slate-50">
                <td className="px-2 py-3 text-sm text-slate-600">{offset + index + 1}</td>
                <td className="px-2 py-3 text-sm">
                  {row.pdf_url
                    ? <a href={row.pdf_url} target="_blank" rel="noreferrer" title="Open/download GeM bid PDF"
                      className="break-all font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">{row.bid_no}</a>
                    : <span className="break-all font-semibold text-slate-800">{row.bid_no}</span>}
                  {row.has_corrigendum && <div className="mt-1 text-xs font-semibold text-red-700">Corrigendum</div>}
                </td>
                <DateCell value={row.bid_date} className="px-2 py-3" />
                <DateCell value={row.end_date} className="px-2 py-3" />
                <td className="break-words px-2 py-3 text-sm font-medium text-slate-800">{displayProductName(row.item)}</td>
                <td className="break-words px-2 py-3 text-sm font-semibold text-slate-800">{row.assigned_to?.username}</td>
                <DateCell value={row.assigned_at} className="px-2 py-3" />
                <td className="px-2 py-3">
                  <span className="whitespace-nowrap rounded-full bg-orange-50 px-2 py-1 text-xs font-semibold text-orange-700 ring-1 ring-inset ring-orange-200">
                    {STATUS_LABELS[row.status] || row.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PostBidPagination page={currentPage} pageCount={pageCount} onPage={setPage} />
    </div>
  );
}
