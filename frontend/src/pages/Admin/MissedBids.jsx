import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FaArrowLeft } from "react-icons/fa";
import { displayProductName } from "./bidOpportunityCategory";
import { BidNoCell, CorrigendumCell, DateCell } from "./BidTableCells";
import PostBidPagination from "../../components/Management/PostBidPagination";
import { paginate } from "../../components/Management/paginateRows";

const API_BASE = import.meta.env.VITE_API_URL;
const STATUS_LABELS = { assigned: "Assigned", in_progress: "In Progress", expired: "Expired" };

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

  const { pageRows, pageCount, currentPage, offset } = paginate(rows, page);

  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-800">
            Bids Missed{user ? ` (${user})` : ""} <span className="text-slate-400">({rows.length})</span>
          </h2>
          <p className="text-sm text-slate-500">Assigned bids whose End Date passed without being participated or approved.</p>
        </div>
        <button type="button" onClick={() => navigate("/admin-dashboard")}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          <FaArrowLeft /> Dashboard
        </button>
      </div>
      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full divide-y divide-slate-200">
          <thead className="bg-slate-800 text-left text-xs font-bold uppercase tracking-wide text-white">
            <tr>
              <th className="px-4 py-3">S.No.</th>
              <th className="px-4 py-3">Bid No.</th>
              <th className="px-4 py-3">Start Date</th>
              <th className="px-4 py-3">End Date</th>
              <th className="px-4 py-3">Item</th>
              <th className="px-4 py-3">Corrigendum</th>
              <th className="px-4 py-3">Assigned To</th>
              <th className="px-4 py-3">Assigned On</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">Loading...</td></tr>}
            {!loading && !rows.length && !error && (
              <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">No missed bids.</td></tr>
            )}
            {!loading && pageRows.map((row, index) => (
              <tr key={row.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 text-sm text-slate-600">{offset + index + 1}</td>
                <BidNoCell row={row} className="px-4 py-3" />
                <DateCell value={row.bid_date} className="px-4 py-3" />
                <DateCell value={row.end_date} className="px-4 py-3" />
                <td className="max-w-xs px-4 py-3 text-sm font-medium text-slate-800">{displayProductName(row.item)}</td>
                <CorrigendumCell row={row} className="px-4 py-3" />
                <td className="px-4 py-3 text-sm font-semibold text-slate-800">{row.assigned_to?.username}</td>
                <DateCell value={row.assigned_at} className="px-4 py-3" />
                <td className="px-4 py-3">
                  <span className="whitespace-nowrap rounded-full bg-orange-50 px-2.5 py-1 text-xs font-semibold text-orange-700 ring-1 ring-inset ring-orange-200">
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
