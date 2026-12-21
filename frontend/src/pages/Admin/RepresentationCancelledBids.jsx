import { useEffect, useState } from "react";
import { FaEye } from "react-icons/fa";
import { displayProductName } from "./bidOpportunityCategory";
import { DateCell } from "./BidTableCells";
import PostBidPagination from "../../components/Management/PostBidPagination";
import { paginate } from "../../components/Management/paginateRows";

const API_BASE = import.meta.env.VITE_API_URL;

// Bids admin cancelled from Representation Bids (Cancel Bid), each with the
// reason written when cancelling. Admin navbar: Representation Cancel Bid.
export default function RepresentationCancelledBids() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  // The text open in the popup: the cancel reason or the user's representation reason.
  const [shown, setShown] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_BASE}/gem/representation-cancelled-bids/`, {
      headers: { Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
      signal: controller.signal,
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Cancelled bids could not be loaded.");
        setRows(data.results || []);
        setError("");
      })
      .catch((err) => { if (err.name !== "AbortError") setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  const term = search.trim().toLowerCase();
  const filteredRows = term
    ? rows.filter((row) => [row.bid_no, row.item, row.assigned_to, row.cancelled_by, row.reason, row.department]
      .some((value) => String(value || "").toLowerCase().includes(term)))
    : rows;
  const { pageRows, pageCount, currentPage, offset } = paginate(filteredRows, page);

  return (
    <div className="rounded-2xl bg-white p-6 shadow-sm">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-bold text-slate-800">
          Representation Cancel Bid <span className="text-slate-400">({filteredRows.length})</span>
        </h2>
        <input aria-label="Search cancelled bids" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }}
          placeholder="Search bid, item, user or reason..."
          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100 sm:max-w-xs" />
      </div>
      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}
      <div className="rounded-xl border border-slate-200">
        <table className="w-full table-fixed divide-y divide-slate-200">
          <colgroup>
            <col className="w-[4%]" /><col className="w-[13%]" /><col className="w-[8%]" /><col className="w-[15%]" />
            <col className="w-[8%]" /><col className="w-[6%]" /><col className="w-[22%]" /><col className="w-[9%]" /><col className="w-[9%]" /><col className="w-[6%]" />
          </colgroup>
          <thead className="bg-slate-800 text-left text-xs font-bold uppercase tracking-wide text-white">
            <tr>
              <th className="px-2 py-3">S.No.</th>
              <th className="px-2 py-3">Bid No.</th>
              <th className="px-2 py-3">End Date</th>
              <th className="px-2 py-3">Item</th>
              <th className="px-2 py-3">Assigned To</th>
              <th className="px-2 py-3 text-center">User Reason</th>
              <th className="px-2 py-3">Cancel Reason</th>
              <th className="px-2 py-3">Cancelled On</th>
              <th className="px-2 py-3">Cancelled By</th>
              <th className="px-2 py-3 text-center">View</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-500">Loading...</td></tr>}
            {!loading && !filteredRows.length && !error && (
              <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-500">No representation bid has been cancelled.</td></tr>
            )}
            {!loading && pageRows.map((row, index) => (
              <tr key={row.id} className="align-top hover:bg-slate-50">
                <td className="px-2 py-3 text-sm text-slate-600">{offset + index + 1}</td>
                <td className="px-2 py-3 text-sm">
                  {row.pdf_url
                    ? <a href={row.pdf_url} target="_blank" rel="noreferrer" title="Open/download GeM bid PDF"
                      className="break-all font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">{row.bid_no}</a>
                    : <span className="break-all font-semibold text-slate-800">{row.bid_no}</span>}
                </td>
                <DateCell value={row.end_date} className="px-2 py-3" />
                <td className="break-words px-2 py-3 text-sm font-medium text-slate-800">{displayProductName(row.item)}</td>
                <td className="break-words px-2 py-3 text-sm font-semibold text-slate-800">{row.assigned_to || "—"}</td>
                <td className="px-2 py-3 text-center">
                  <button type="button" onClick={() => setShown({ title: "Representation Reason", bidNo: row.bid_no, text: row.representation_reason || "No reason was given for this bid." })}
                    title="View the user's representation reason" aria-label={`View representation reason for ${row.bid_no}`}
                    className="inline-flex rounded-lg p-2 text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800"><FaEye /></button>
                </td>
                <td className="px-2 py-3 text-sm text-slate-800"><p className="line-clamp-3 whitespace-pre-wrap break-words">{row.reason}</p></td>
                <DateCell value={row.cancelled_at} className="px-2 py-3" />
                <td className="break-words px-2 py-3 text-sm text-slate-700">{row.cancelled_by || "—"}</td>
                <td className="px-2 py-3 text-center">
                  <button type="button" onClick={() => setShown({ title: "Cancel Reason", bidNo: row.bid_no, text: row.reason })}
                    title="View the full cancel reason" aria-label={`View cancel reason for ${row.bid_no}`}
                    className="inline-flex rounded-lg p-2 text-red-600 hover:bg-red-50 hover:text-red-800"><FaEye /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <PostBidPagination page={currentPage} pageCount={pageCount} onPage={setPage} />
      {shown && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setShown(null)}>
        <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">{shown.title}</h3>
              <p className="mt-1 break-all text-xs text-slate-500">Bid {shown.bidNo}</p>
            </div>
            <button type="button" onClick={() => setShown(null)} className="font-bold text-slate-400 hover:text-slate-700" aria-label="Close">✕</button>
          </div>
          <p className="mt-4 max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{shown.text}</p>
        </div>
      </div>}
    </div>
  );
}
