import { useEffect, useState } from "react";
import { FaEye, FaTrash } from "react-icons/fa";
import PostBidPagination from "../../../components/Management/PostBidPagination";
import { paginate } from "../../../components/Management/paginateRows";
import BidSearchBox, { BID_OR_MODEL_PLACEHOLDER, filterByBidOrModel } from "../../../components/common/BidSearchBox";

const API_BASE = import.meta.env.VITE_API_URL;
const authHeader = () => ({ Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` });
const formatDateTime = (value) => (value ? new Date(value).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-");
const formatRupees = (value) => (value === null || value === undefined ? "-" : `₹ ${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`);

function PriceMatchModal({ bid, onClose }) {
  useEffect(() => {
    const onKeyDown = (event) => event.key === "Escape" && onClose();
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  const items = bid.items || [];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4" onMouseDown={onClose}>
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden bg-white shadow-2xl" onMouseDown={(event) => event.stopPropagation()}>
        <div className="flex shrink-0 items-center justify-between border-b border-gray-200 px-6 py-5">
          <h2 className="text-base font-bold text-sky-800">Online Price Match</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-2xl font-bold text-gray-400 hover:text-gray-700">&times;</button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto p-6">
          <p className="mb-4 text-sm"><span className="font-bold text-slate-800">L1 Price For :</span> {bid.bid_no}{bid.ra_no ? ` (RA ${bid.ra_no})` : ""}</p>
          <div className="overflow-x-auto border border-slate-200">
            <table className="w-full text-left text-sm">
              <thead className="bg-gray-300 text-gray-900">
                <tr>
                  <th className="px-3 py-3 font-semibold">Product Name</th>
                  <th className="px-3 py-3 font-semibold">Your offer</th>
                  <th className="px-3 py-3 font-semibold">L1 price for the item</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, index) => (
                  <tr key={index} className="border-b border-gray-100">
                    <td className="px-3 py-3 text-gray-700">{item.product || "-"}</td>
                    <td className="px-3 py-3 text-gray-700">{formatRupees(item.our_offer)}</td>
                    <td className="px-3 py-3 font-semibold text-gray-900">{formatRupees(item.l1_price)}</td>
                  </tr>
                ))}
                {!items.length && (
                  <tr><td colSpan="3" className="py-10 text-center text-gray-500">Price match rows have not been synced from GeM yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs text-slate-500">Accept or decline the L1 price on GeM itself; the scan only reads it.</p>
        </div>
      </div>
    </div>
  );
}

export default function MatchPricePanel() {
  const [rows, setRows] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [deleting, setDeleting] = useState(false);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");

  const deleteIds = async (ids, confirmText) => {
    if (!ids.length || !window.confirm(confirmText)) return;
    setDeleting(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE}/gem/counter-offers/`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ ids }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Selected bids could not be deleted.");
      const deletedIds = new Set(payload.deleted_ids || ids);
      setRows((current) => current.filter((item) => !deletedIds.has(item.id)));
      setSelectedIds((current) => new Set([...current].filter((id) => !deletedIds.has(id))));
      if (selected && deletedIds.has(selected.id)) setSelected(null);
    } catch (err) {
      setError(err.message || "Selected bids could not be deleted.");
    } finally {
      setDeleting(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const response = await fetch(`${API_BASE}/gem/counter-offers/`, { headers: authHeader() });
        const contentType = response.headers.get("content-type") || "";
        const payload = contentType.includes("application/json") ? await response.json() : {};
        if (!response.ok) {
          throw new Error(payload.error || `Match price bids could not be loaded (HTTP ${response.status}).`);
        }
        if (active) setRows(payload.results || []);
      } catch (err) {
        if (active) setError(err.message);
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    const timer = window.setInterval(load, 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  if (loading) return <div className="py-16 text-center text-sm font-medium text-gray-500">Loading match price bids...</div>;
  if (error) return <div className="m-6 border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>;
  const searchedRows = filterByBidOrModel(rows, search);
  const { pageRows, pageCount, currentPage, offset } = paginate(searchedRows, page);

  return (
    <div className="bg-white">
      <div className="flex min-h-[76px] flex-wrap items-center justify-between gap-4 border-b border-gray-200 px-5 py-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Match Price ({rows.length})</h2>
          <p className="text-xs text-slate-500">Pending GeM counter offers: the L1 price GeM asks us to match.</p>
        </div>
        <BidSearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder={BID_OR_MODEL_PLACEHOLDER} />
        {selectedIds.size > 0 && (
          <button
            type="button"
            onClick={() => deleteIds([...selectedIds], `Permanently delete ${selectedIds.size} selected bid(s) from the database?`)}
            disabled={deleting}
            className="inline-flex min-h-9 items-center gap-2 rounded bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FaTrash aria-hidden="true" />
            {deleting ? "Deleting..." : `Delete Selected (${selectedIds.size})`}
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
      <table className="min-w-[1100px] w-full text-left">
        <thead className="bg-slate-800 text-[11px] uppercase tracking-wider text-white">
          <tr>
            <th className="w-12 px-4 py-4">S.No.</th>
            <th className="w-48 px-4 py-4">Bid No.</th>
            <th className="px-4 py-4">Department Name And Address</th>
            <th className="w-56 px-4 py-4">Items</th>
            <th className="w-40 px-4 py-4">End Date</th>
            <th className="w-32 px-4 py-4">Your Offer</th>
            <th className="w-32 px-4 py-4">L1 Price</th>
            <th className="w-36 px-4 py-4">Difference</th>
            <th className="w-28 px-4 py-4 text-center">
              <div className="flex items-center justify-center gap-3">
                <input
                  type="checkbox"
                  aria-label="Select all match price bids"
                  checked={pageRows.length > 0 && pageRows.every((row) => selectedIds.has(row.id))}
                  onChange={(event) => setSelectedIds((current) => {
                    const next = new Set(current);
                    pageRows.forEach((row) => (event.target.checked ? next.add(row.id) : next.delete(row.id)));
                    return next;
                  })}
                  className="h-4 w-4 accent-red-600"
                />
                <span>Action</span>
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          {pageRows.map((row, index) => {
            const percent = row.difference !== null && row.l1_price ? (row.difference / row.l1_price) * 100 : null;
            return (
              <tr key={row.id} className="border-b border-gray-100 align-top hover:bg-gray-50">
                <td className="px-4 py-4 text-sm font-bold text-gray-700">{offset + index + 1}</td>
                <td className="px-4 py-4 text-sm font-bold text-blue-700">
                  {row.bid_no}
                  {row.ra_no && <div className="mt-1 text-xs font-semibold text-slate-500">RA {row.ra_no}</div>}
                </td>
                <td className="px-4 py-4 text-sm text-gray-700">{row.department || "-"}</td>
                <td className="px-4 py-4 text-sm font-medium text-gray-800">
                  {row.item_name || "-"}
                  {row.quantity ? <div className="mt-1 text-xs text-slate-500">Qty {row.quantity}</div> : null}
                </td>
                <td className="px-4 py-4 text-sm text-gray-700">{formatDateTime(row.end_date)}</td>
                <td className="px-4 py-4 text-sm text-gray-700">{formatRupees(row.our_offer)}</td>
                <td className="px-4 py-4 text-sm font-bold text-gray-900">{formatRupees(row.l1_price)}</td>
                <td className="px-4 py-4 text-sm">
                  <button
                    type="button"
                    onClick={() => setSelected(row)}
                    className="inline-flex items-center gap-1.5 text-left font-bold text-amber-600 hover:text-amber-800"
                  >
                    <span>
                      {formatRupees(row.difference)}
                      {percent !== null && <span className="ml-1 text-xs font-semibold">({percent.toFixed(1)}%)</span>}
                    </span>
                    <FaEye className="shrink-0 text-lg text-blue-600" aria-hidden="true" />
                  </button>
                </td>
                <td className="px-4 py-4 text-center">
                  <div className="flex items-center justify-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Select bid ${row.bid_no}`}
                      checked={selectedIds.has(row.id)}
                      onChange={(event) => setSelectedIds((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(row.id);
                        else next.delete(row.id);
                        return next;
                      })}
                      className="h-4 w-4 accent-red-600"
                    />
                    <button
                      type="button"
                      onClick={() => deleteIds([row.id], `Permanently delete bid ${row.bid_no} from the database?`)}
                      className="inline-flex items-center justify-center rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600"
                      title="Permanently delete from database"
                      aria-label={`Permanently delete bid ${row.bid_no}`}
                    >
                      <FaTrash className="text-sm" aria-hidden="true" />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
          {searchedRows.length === 0 && (
            <tr><td colSpan="9" className="py-16 text-center text-sm text-gray-500">{rows.length ? "No bids match this bid number." : "No pending counter offers have been synced from GeM yet."}</td></tr>
          )}
        </tbody>
      </table>
      </div>
      <PostBidPagination page={currentPage} pageCount={pageCount} onPage={setPage} />
      {selected && <PriceMatchModal bid={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
