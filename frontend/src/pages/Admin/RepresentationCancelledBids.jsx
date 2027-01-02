import { useEffect, useState } from "react";
import { FaEye, FaUndo } from "react-icons/fa";
import { displayProductName } from "./bidOpportunityCategory";
import { DateCell } from "./BidTableCells";
import PostBidPagination from "../../components/Management/PostBidPagination";
import { paginate } from "../../components/Management/paginateRows";
import BidSearchBox from "../../components/common/BidSearchBox";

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
  // Revival: the bid being sent back to admin, and the result message.
  const [reviving, setReviving] = useState(null);
  const [notice, setNotice] = useState("");

  const revive = async (row) => {
    if (!window.confirm(`Revive bid ${row.bid_no}? It goes back to admin's Representation Bids, assigned to ${row.assigned_to}.`)) return;
    setReviving(row.id); setError(""); setNotice("");
    try {
      const response = await fetch(`${API_BASE}/gem/representation-cancelled-bids/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
        body: JSON.stringify({ action: "revive", id: row.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The bid could not be revived.");
      setRows((current) => current.filter((item) => item.id !== row.id));
      setNotice(`Bid ${row.bid_no} is back with admin in Representation Bids.`);
    } catch (err) { setError(err.message); }
    finally { setReviving(null); }
  };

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
        <BidSearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} label="Search cancelled bids" placeholder="Search bid, item, user or reason..." />
      </div>
      {error && <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700">{error}</p>}
      {notice && <p className="mb-4 rounded-lg bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">{notice}</p>}
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <table className="w-full table-fixed divide-y divide-slate-200">
          <colgroup>
            <col className="w-[6%]" /><col className="w-[18%]" /><col className="w-[12%]" /><col className="w-[22%]" />
            <col className="w-[11%]" /><col className="w-[13%]" /><col className="w-[7%]" /><col className="w-[11%]" />
          </colgroup>
          <thead className="bg-slate-800 text-xs font-bold uppercase tracking-wide text-white [&_th]:whitespace-nowrap">
            <tr>
              <th className="px-4 py-3 text-left">S.No.</th>
              <th className="px-4 py-3 text-left">Bid No.</th>
              <th className="px-4 py-3 text-left">End Date</th>
              <th className="px-4 py-3 text-left">Item</th>
              <th className="px-4 py-3 text-left">Assigned To</th>
              <th className="px-4 py-3 text-left">Cancelled On</th>
              <th className="px-4 py-3 text-center">View</th>
              <th className="px-4 py-3 text-center">Revival</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-500">Loading...</td></tr>}
            {!loading && !filteredRows.length && !error && (
              <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-500">No representation bid has been cancelled.</td></tr>
            )}
            {!loading && pageRows.map((row, index) => (
              <tr key={row.id} className="align-middle hover:bg-slate-50">
                <td className="px-4 py-3 text-left text-sm text-slate-600">{offset + index + 1}</td>
                <td className="px-4 py-3 text-left text-sm">
                  {row.pdf_url
                    ? <a href={row.pdf_url} target="_blank" rel="noreferrer" title="Open/download GeM bid PDF"
                      className="break-all font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">{row.bid_no}</a>
                    : <span className="break-all font-semibold text-slate-800">{row.bid_no}</span>}
                  {row.on_gem && <div className="mt-1 text-xs font-semibold text-red-700">Cancelled on GeM</div>}
                </td>
                <DateCell value={row.end_date} className="px-4 py-3 text-left" />
                <td className="break-words px-4 py-3 text-left text-sm font-medium text-slate-800">{displayProductName(row.item)}</td>
                <td className="break-words px-4 py-3 text-left text-sm font-semibold text-slate-800">{row.assigned_to || "—"}</td>
                <DateCell value={row.cancelled_at} className="px-4 py-3 text-left" />
                <td className="px-4 py-3 text-center">
                  {/* Blue when a cancel reason was written, red when none was, as on Representation Bids. */}
                  <button type="button" onClick={() => setShown({ title: "Cancel Reason", bidNo: row.bid_no, text: row.reason?.trim() || "No reason was given for this bid." })}
                    title={row.reason?.trim() ? "View the cancel reason" : "No reason given"} aria-label={`View cancel reason for ${row.bid_no}`}
                    className={`inline-flex rounded-lg p-2 ${row.reason?.trim() ? "text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800" : "text-red-600 hover:bg-red-50 hover:text-red-800"}`}><FaEye /></button>
                </td>
                <td className="px-2 py-3 text-center">
                  <button type="button" onClick={() => revive(row)} disabled={reviving === row.id}
                    title="Send this bid back to admin in Representation Bids" aria-label={`Revive ${row.bid_no}`}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">
                    <FaUndo aria-hidden="true" /> {reviving === row.id ? "..." : "Revive"}
                  </button>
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
