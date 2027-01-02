import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { FaEye } from "react-icons/fa";
import { sheetTitle } from "../../utils/representationSheet";
import { displayProductName } from "./bidOpportunityCategory";
import { DateCell, EndDateCell } from "./BidTableCells";
import PostBidPagination from "../../components/Management/PostBidPagination";
import BidSearchBox, { filterByBidNo } from "../../components/common/BidSearchBox";
import { paginate } from "../../components/Management/paginateRows";

const API_BASE = import.meta.env.VITE_API_URL;
const chip = "inline-flex max-w-full items-center rounded-full px-2.5 py-1 text-xs font-semibold leading-tight ring-1 ring-inset";
const FILTERS = [
  ["all", "All"],
  ["filed", "Filed, waiting for reply"],
  ["not_filed", "Not filed yet"],
];
const matches = (row, filter) => filter === "all" || Boolean(row.representation?.filed) === (filter === "filed");

// Bids users marked "For Representation" that have no reply yet (a replied
// bid goes back to its bidder only), opened from
// the admin dashboard's card with the dashboard's product and user filters.
// Admin sends a bid back to the bidder's Bid To Be Participated or rejects it.
// Also the "Representation Bid" tab of each product's approval page
// (product given, embedded: no card frame).
// search: given by a page that already has its own search box above this list.
export default function RepresentationBids({ product: productProp = "", embedded = false, search: outerSearch }) {
  const [searchParams] = useSearchParams();
  const product = productProp || searchParams.get("product") || "all";
  const user = searchParams.get("user") || "";
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [acting, setActing] = useState(null);
  // The bid whose reason is open in the popup.
  const [reasonRow, setReasonRow] = useState(null);
  // Cancel Bid: the bid whose cancel box is open, and why it is cancelled.
  const [cancelRow, setCancelRow] = useState(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState("");

  const decide = async (row, action, reason = "") => {
    if (acting) return;
    setActing(row.id);
    try {
      const response = await fetch(`${API_BASE}/gem/bid-assignments/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}`,
        },
        body: JSON.stringify({ action, assignment_id: row.id, ...(reason ? { reason } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The bid could not be updated.");
      setRows((current) => current.filter((item) => item.id !== row.id));
      setError("");
      setCancelRow(null);
    } catch (err) {
      if (action === "representation_reject") setCancelError(err.message);
      else setError(err.message);
    }
    finally { setActing(null); }
  };

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ product });
    if (user) params.set("user", user);
    fetch(`${API_BASE}/gem/representation-bids/?${params}`, {
      headers: { Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Representation bids could not be loaded.");
        setRows(data.results || []);
        setError("");
      })
      .catch((err) => { if (err.name !== "AbortError") setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [product, user]);

  const filteredRows = rows.filter((row) => matches(row, filter));
  const searchedRows = filterByBidNo(filteredRows, outerSearch ?? search);
  const { pageRows, pageCount, currentPage, offset } = paginate(searchedRows, page);

  return (
    <div className={embedded ? "bg-white" : "rounded-2xl bg-white p-6 shadow-sm"}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          {!embedded && <h2 className="text-xl font-bold text-slate-800">
            Marked for Representation{user ? ` (${user})` : ""} <span className="text-slate-400">({filteredRows.length})</span>
          </h2>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {outerSearch === undefined && <BidSearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} />}
          <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
            Status:
            <select value={filter} onChange={(event) => { setFilter(event.target.value); setPage(1); }}
              className="rounded-lg border border-blue-500 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-200">
              {FILTERS.map(([key, label]) => (
                <option key={key} value={key}>{label} ({rows.filter((row) => matches(row, key)).length})</option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}
      <div className="rounded-xl border border-slate-200">
        <table className="w-full table-fixed divide-y divide-slate-200">
          <colgroup>
            <col className="w-[4%]" /><col className="w-[13%]" /><col className="w-[9%]" /><col className="w-[9%]" />
            <col className="w-[16%]" /><col className="w-[8%]" /><col className="w-[9%]" /><col className="w-[12%]" /><col className="w-[6%]" /><col className="w-[14%]" />
          </colgroup>
          <thead className="bg-slate-800 text-left text-xs font-bold uppercase tracking-wide text-white">
            <tr>
              <th className="px-2 py-3">S.No.</th>
              <th className="px-2 py-3">Bid No.</th>
              <th className="px-2 py-3">Start Date</th>
              <th className="px-2 py-3">End Date</th>
              <th className="px-2 py-3">Item</th>
              <th className="px-2 py-3">Assigned To</th>
              <th className="px-2 py-3">Marked On</th>
              <th className="px-2 py-3">Status</th>
              <th className="px-2 py-3 text-center">Reason</th>
              <th className="px-2 py-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-500">Loading...</td></tr>}
            {!loading && !searchedRows.length && !error && (
              <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-500">{filteredRows.length ? "No bids match this bid number." : "No bids marked for representation."}</td></tr>
            )}
            {!loading && pageRows.map((row, index) => (
              <tr key={row.id} className="hover:bg-slate-50">
                <td className="px-2 py-3 text-sm text-slate-600">{offset + index + 1}</td>
                <td className="px-2 py-3 text-sm">
                  {row.pdf_url
                    ? <a href={row.pdf_url} target="_blank" rel="noreferrer" title="Open/download GeM bid PDF"
                      className="break-all font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">{row.bid_no}</a>
                    : <span className="break-all font-semibold text-slate-800">{row.bid_no}</span>}
                </td>
                <DateCell value={row.bid_date} className="px-2 py-3" />
                <EndDateCell row={row} className="px-2 py-3" />
                <td className="break-words px-2 py-3 text-sm font-medium text-slate-800">{displayProductName(row.item)}</td>
                <td className="break-words px-2 py-3 text-sm font-semibold text-slate-800">{row.assigned_to?.username}</td>
                <DateCell value={row.representation_marked_at} className="px-2 py-3" />
                <td className="px-2 py-3">
                  {row.representation?.filed
                    ? <span className={`${chip} bg-sky-50 text-sky-700 ring-sky-200`} title={sheetTitle(row.representation)}>Filed, waiting for reply</span>
                    : <span className={`${chip} bg-amber-50 text-amber-700 ring-amber-200`} title={sheetTitle(row.representation)}>Not filed yet</span>}
                </td>
                <td className="px-2 py-3 text-center">
                  <button type="button" onClick={() => setReasonRow(row)} title={row.representation_reason ? "View reason" : "No reason given"} aria-label={`View reason for ${row.bid_no}`}
                    className={`inline-flex rounded-lg p-2 ${row.representation_reason ? "text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800" : "text-red-600 hover:bg-red-50 hover:text-red-800"}`}><FaEye /></button>
                </td>
                <td className="px-2 py-3">
                  {/* One row: Send to Bidder, Cancel Bid. */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button type="button" disabled={acting === row.id} onClick={() => decide(row, "representation_send")}
                      title="Send back to the bidder's Bid To Be Participated"
                      className="whitespace-nowrap rounded-lg bg-emerald-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40">Send to Bidder</button>
                    <button type="button" disabled={acting === row.id} onClick={() => { setCancelRow(row); setCancelReason(""); setCancelError(""); }}
                      className="whitespace-nowrap rounded-lg border border-red-300 bg-white px-2 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">Cancel Bid</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PostBidPagination page={currentPage} pageCount={pageCount} onPage={setPage} />
      {cancelRow && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => acting !== cancelRow.id && setCancelRow(null)}>
        <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
          <h3 className="text-base font-bold text-slate-900">Cancel Bid</h3>
          <p className="mt-1 break-all text-xs text-slate-500">Bid {cancelRow.bid_no} · {cancelRow.assigned_to?.username}</p>
          <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">The bid is removed from the user and saved with this reason in Representation Cancel Bid.</p>
          <label className="mt-4 block text-sm font-semibold text-slate-700" htmlFor="cancel-reason">Why is this bid being cancelled?</label>
          <textarea id="cancel-reason" autoFocus rows={5} maxLength={2000} value={cancelReason}
            onChange={(event) => { setCancelReason(event.target.value); setCancelError(""); }}
            placeholder="Write the reason..."
            className="mt-2 w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-800 focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100" />
          {cancelError && <p className="mt-2 text-sm text-red-700">{cancelError}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setCancelRow(null)} disabled={acting === cancelRow.id}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">Back</button>
            <button type="button" onClick={() => decide(cancelRow, "representation_reject", cancelReason.trim())}
              disabled={acting === cancelRow.id || !cancelReason.trim()}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50">
              {acting === cancelRow.id ? "Cancelling..." : "Cancel Bid"}
            </button>
          </div>
        </div>
      </div>}
      {reasonRow && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setReasonRow(null)}>
        <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">Representation Reason</h3>
              <p className="mt-1 break-all text-xs text-slate-500">Bid {reasonRow.bid_no} · {reasonRow.assigned_to?.username}</p>
            </div>
            <button type="button" onClick={() => setReasonRow(null)} className="font-bold text-slate-400 hover:text-slate-700" aria-label="Close">✕</button>
          </div>
          <p className="mt-4 max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
            {reasonRow.representation_reason || "No reason was given for this bid."}
          </p>
        </div>
      </div>}
    </div>
  );
}
