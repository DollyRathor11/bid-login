import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { FaEye } from "react-icons/fa";
import { sheetTitle } from "../../utils/representationSheet";
import { BidNoCell, CorrigendumCell, DateCell, EndDateCell } from "../Admin/BidTableCells";
import ScheduleBidTag from "../../utils/ScheduleBidTag";
import PostBidPagination from "../../components/Management/PostBidPagination";
import { paginate } from "../../components/Management/paginateRows";
import BidSearchBox, { filterByBidNo } from "../../components/common/BidSearchBox";
import { PARTICIPATE_PRODUCTS, participateProduct, startParticipate } from "../../utils/participatePrefill";

const API_BASE = import.meta.env.VITE_API_URL;

// mode "representation": the user's Representation page, the bids they sent
// "For Representation" from Bid To Be Participated (same table, no button).
// A bid comes back to Bid To Be Participated, marked, once GeM publishes a
// reply on it or admin sends it back.
// Shows only when the Analyser has sent the bid's pricing to Admin; the bid
// leaves this page once admin approves it.
function PricingStage({ stage }) {
  if (stage?.key !== "admin") return <span className="text-slate-400">—</span>;
  return <span title="The pricing has reached Admin for approval."
    className="inline-flex rounded-full bg-indigo-50 leading-snug px-2.5 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-200">
    Awaiting Admin Approval
  </span>;
}

export default function UserAssignedBids({ mode = "participate" }) {
  const representationPage = mode === "representation";
  const [rows, setRows] = useState([]);
  const [params] = useSearchParams();
  const bunchOnly = params.get("product") === "bunch";
  const [search, setSearch] = useState("");
  const listRows = bunchOnly ? rows.filter(row => row.category === "bunch_bid") : rows;
  // Filter by the Status column: Filed / Not Filed on the Representation
  // page; Bid For Participate and the representation states on Bid To Be
  // Participated (bids sent to the analyser leave this list, so there is no
  // Awaiting Admin Approval filter).
  const [statusFilter, setStatusFilter] = useState("all");
  // Bid To Be Participated also filters by the Representation column.
  const STATUS_OPTIONS = representationPage ? [
    ["filed", "Filed, Waiting for Reply", (row) => row.representation?.filed && !row.representation_reply_count],
    ["not_filed", "Representation Not Filed", (row) => !row.representation?.filed && !row.representation_reply_count],
    ["replied", "Representation Reply Received", (row) => row.representation_reply_count > 0],
  ] : [
    ["not_admin", "Bid For Participate", (row) => row.pricing_stage?.key !== "admin"],
    ["reply", "Representation Reply Received", (row) => row.representation_returned && row.representation_reply_count > 0],
    ["sent_back", "Sent back by Admin", (row) => row.representation_returned && !row.representation_reply_count],
  ];
  const matchesStatus = (row, value) => Boolean(STATUS_OPTIONS.find(([key]) => key === value)?.[2](row));
  const searchedRows = filterByBidNo(listRows, search);
  const visibleRows = statusFilter !== "all" ? searchedRows.filter((row) => matchesStatus(row, statusFilter)) : searchedRows;
  const [page, setPage] = useState(1);
  const { pageRows, pageCount, currentPage, offset } = paginate(visibleRows, page);
  useEffect(() => { setPage(1); }, [bunchOnly]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(null);
  // The bid whose "For Representation" box is open, and the reason typed in it.
  const [reasonRow, setReasonRow] = useState(null);
  const [reason, setReason] = useState("");
  // Representation page: the bid whose reason is open in the popup.
  const [viewReasonRow, setViewReasonRow] = useState(null);
  // Participate opens Step 1 of the bid's product, filled from the Google
  // Sheet; a bunch bid (or one naming no product) asks which product first.
  const navigate = useNavigate();
  const [pickProductRow, setPickProductRow] = useState(null);
  const participate = (row, product = participateProduct(row)) => {
    if (!product) { setPickProductRow(row); return; }
    setPickProductRow(null);
    navigate(startParticipate(product, row.bid_no));
  };
  const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
  const load = async () => {
    try {
      const response = await fetch(`${API_BASE}/gem/bid-assignments/${representationPage ? "?representation=1" : ""}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Assigned bids could not be loaded.");
      setRows(data.results || []); setError("");
    } catch (err) { setError(err.message); }
  };
  // "For Representation": the bid moves from here to the Representation page.
  const sendForRepresentation = async (row) => {
    if (sending || !reason.trim()) return;
    setSending(row.id);
    try {
      const response = await fetch(`${API_BASE}/gem/bid-assignments/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: "representation", assignment_id: row.id, marked: true, reason: reason.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The bid could not be sent for representation.");
      setRows((current) => current.filter((item) => item.id !== row.id));
      setNotice(`Bid ${row.bid_no} moved to Representation.`);
      setError("");
      setReasonRow(null); setReason("");
    } catch (err) { setError(err.message); }
    finally { setSending(null); }
  };
  useEffect(() => { load(); const timer = setInterval(() => document.visibilityState === "visible" && load(), 30000); return () => clearInterval(timer); }, []);
  const columns = representationPage ? 8 : 9;
  return <div className="bg-white shadow-sm">
    <div className="border-b border-gray-200 p-5">
      <h2 className="text-lg font-bold text-slate-900">{representationPage ? "Representation" : "Bid To Be Participated"}</h2>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <BidSearchBox value={search} onChange={(value) => { setSearch(value); setPage(1); }} />
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          Status:
          <select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }}
            className="rounded border border-gray-300 bg-white px-3 py-2 text-sm text-gray-800 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100">
            <option value="all">All ({searchedRows.length})</option>
            {STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>
              {label} ({searchedRows.filter((row) => matchesStatus(row, value)).length})
            </option>)}
          </select>
        </label>
      </div>
    </div>
    {error && <div className="m-5 border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {notice && <div className="m-5 flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
      <span>{notice} <Link to="/user/representation" className="font-bold underline">Open Representation</Link></span>
      <button type="button" onClick={() => setNotice("")} className="font-bold opacity-60 hover:opacity-100" aria-label="Close">✕</button>
    </div>}
    <div><table className="w-full text-left text-sm">
      <thead className="bg-slate-800 text-xs uppercase text-white"><tr>
        <th className="px-3 py-3">S.No.</th><th className="px-3 py-3">Bid No.</th><th className="px-3 py-3">Start Date</th><th className="px-3 py-3">End Date</th><th className="px-3 py-3">Item</th><th className="px-3 py-3">Corrigendum</th>
        {representationPage && <th className="px-3 py-3 text-center">Reason</th>}
        {!representationPage && <th className="px-3 py-3">Status</th>}
        {!representationPage && <th className="px-3 py-3">Participate</th>}
        <th className="px-3 py-3">{representationPage ? "Status" : "Representation"}</th>
      </tr></thead><tbody>
        {pageRows.map((row, index) => <tr key={row.id} className="border-b border-gray-100 align-top hover:bg-gray-50">
          <td className="px-3 py-3 font-bold">{offset + index + 1}</td>
          <BidNoCell row={row} className="px-3 py-3" />
          <DateCell value={row.bid_date} className="px-3 py-3" /><EndDateCell row={row} className="px-3 py-3" />
          <td className="min-w-48 px-3 py-3 font-medium">{row.item}<ScheduleBidTag row={row} /></td>
          <CorrigendumCell row={row} className="px-3 py-3" />
          {representationPage && <td className="px-3 py-3 text-center">
            {/* Blue when a reason was given, red when none was, as on admin's Representation Bids. */}
            <button type="button" onClick={() => setViewReasonRow(row)} title={row.representation_reason ? "View reason" : "No reason given"} aria-label={`View reason for ${row.bid_no}`}
              className={`inline-flex rounded-lg p-2 ${row.representation_reason ? "text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800" : "text-red-600 hover:bg-red-50 hover:text-red-800"}`}><FaEye /></button>
          </td>}
          {representationPage && <td className="px-3 py-3">
            {/* Checked against the representation Google Sheet. */}
            {row.representation_reply_count > 0
              // A reply that came after the End Date: the ended bid stays on this page.
              ? <span className="inline-flex rounded-full bg-emerald-50 leading-snug px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">Representation Reply Received</span>
              : row.representation?.filed
              ? <span className="inline-flex rounded-full bg-sky-50 leading-snug px-2.5 py-1 text-xs font-semibold text-sky-700 ring-1 ring-inset ring-sky-200"
                title={sheetTitle(row.representation)}>Filed, Waiting for Reply</span>
              : <span className="inline-flex rounded-full bg-amber-50 leading-snug px-2.5 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-200"
                title={sheetTitle(row.representation)}>Representation Not Filed</span>}
          </td>}
          {!representationPage && <td className="px-3 py-3"><PricingStage stage={row.pricing_stage} /></td>}
          {!representationPage && <td className="px-3 py-3">
            <button type="button" onClick={() => participate(row)} title="Open Step 1 of this bid, filled from the Google Sheet"
              className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700">
              Participate
            </button>
            {/* Whether the bid details Google Sheet has this bid yet (checked on every refresh). */}
            {row.in_sheet === true && <div className="mt-1 text-[11px] font-semibold text-emerald-700">Sheet data ready</div>}
            {row.in_sheet === false && <div className="mt-1 text-[11px] text-slate-400">Not in sheet yet</div>}
          </td>}
          {!representationPage && row.representation_returned && <td className="px-3 py-3">
            {/* The reply itself is shown only in Post Bid (My Representation). */}
            {row.representation_reply_count
              ? <span className="inline-flex rounded-full bg-emerald-50 leading-snug px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                Representation Reply Received
              </span>
              : <span className="inline-flex rounded-full bg-emerald-50 leading-snug px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                Sent back by Admin
              </span>}
          </td>}
          {!representationPage && !row.representation_returned && <td className="px-3 py-3">
            <button type="button" onClick={() => { setReasonRow(row); setReason(""); setError(""); }} disabled={sending === row.id}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
              {sending === row.id ? "Sending..." : "For Representation"}
            </button>
          </td>}
        </tr>)}
        {!visibleRows.length && <tr><td colSpan={columns} className="py-16 text-center text-gray-500">
          {listRows.length && (search.trim() || statusFilter !== "all") ? "No bids match these filters." : representationPage
            ? "No bids sent for representation yet."
            : bunchOnly ? "No bunch bids have been assigned to you." : "No bids have been assigned to you yet."}
        </td></tr>}
      </tbody>
    </table></div>
    <PostBidPagination page={currentPage} pageCount={pageCount} onPage={setPage} />
    {viewReasonRow && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setViewReasonRow(null)}>
      <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Representation Reason</h3>
            <p className="mt-1 break-all text-xs text-slate-500">Bid {viewReasonRow.bid_no}</p>
          </div>
          <button type="button" onClick={() => setViewReasonRow(null)} className="font-bold text-slate-400 hover:text-slate-700" aria-label="Close">✕</button>
        </div>
        <p className="mt-4 max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
          {viewReasonRow.representation_reason || "No reason was given for this bid."}
        </p>
      </div>
    </div>}
    {pickProductRow && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setPickProductRow(null)}>
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Participate: choose the product</h3>
            <p className="mt-1 break-all text-xs text-slate-500">Bid {pickProductRow.bid_no}</p>
          </div>
          <button type="button" onClick={() => setPickProductRow(null)} className="font-bold text-slate-400 hover:text-slate-700" aria-label="Close">✕</button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {PARTICIPATE_PRODUCTS.map((product) => <button key={product.key} type="button" onClick={() => participate(pickProductRow, product)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-800">
            {product.label}
          </button>)}
        </div>
      </div>
    </div>}
    {reasonRow && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !sending && setReasonRow(null)}>
      <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <h3 className="text-base font-bold text-slate-900">For Representation</h3>
        <p className="mt-1 break-all text-xs text-slate-500">Bid {reasonRow.bid_no}</p>
        <label className="mt-4 block text-sm font-semibold text-slate-700" htmlFor="representation-reason">Why does this bid need a representation?</label>
        <textarea id="representation-reason" autoFocus rows={5} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)}
          placeholder="Write the reason..."
          className="mt-2 w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200" />
        {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={() => setReasonRow(null)} disabled={Boolean(sending)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={() => sendForRepresentation(reasonRow)} disabled={Boolean(sending) || !reason.trim()}
            className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
            {sending ? "Sending..." : "Send for Representation"}</button>
        </div>
      </div>
    </div>}
  </div>;
}
