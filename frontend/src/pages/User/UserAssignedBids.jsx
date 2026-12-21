import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { FaEye } from "react-icons/fa";
import { sheetTitle } from "../../utils/representationSheet";
import { BidNoCell, CorrigendumCell, DateCell } from "../Admin/BidTableCells";
import ScheduleBidTag from "../../utils/ScheduleBidTag";

const API_BASE = import.meta.env.VITE_API_URL;

// mode "representation": the user's Representation page, the bids they sent
// "For Representation" from Bid To Be Participated (same table, no button).
// A bid comes back to Bid To Be Participated, marked, once GeM publishes a
// reply on it or admin sends it back.
// Where the bid's pricing stands; the bid leaves this page once admin approves it.
const STAGE_STYLES = {
  not_started: "bg-slate-50 text-slate-600 ring-slate-200",
  draft: "bg-amber-50 text-amber-700 ring-amber-200",
  analyser: "bg-sky-50 text-sky-700 ring-sky-200",
  admin: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  re_analyze: "bg-orange-50 text-orange-700 ring-orange-200",
  rejected: "bg-red-50 text-red-700 ring-red-200",
  approved: "bg-emerald-50 text-emerald-700 ring-emerald-200",
};
const STAGE_HINTS = {
  not_started: "No pricing has been made for this bid yet.",
  draft: "Pricing started but not yet submitted to the Analyser.",
  analyser: "Pricing submitted; the Analyser is checking it.",
  admin: "The Analyser has sent the pricing to Admin for approval.",
  re_analyze: "Admin sent the pricing back to the Analyser.",
  rejected: "Admin rejected this bid.",
  approved: "Admin approved the pricing.",
};
function PricingStage({ stage }) {
  const key = stage?.key || "not_started";
  return <span title={STAGE_HINTS[key]}
    className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${STAGE_STYLES[key] || STAGE_STYLES.not_started}`}>
    {stage?.label || "Pricing Not Started"}
  </span>;
}

export default function UserAssignedBids({ mode = "participate" }) {
  const representationPage = mode === "representation";
  const [rows, setRows] = useState([]);
  const [params] = useSearchParams();
  const bunchOnly = params.get("product") === "bunch";
  const visibleRows = bunchOnly ? rows.filter(row => row.product_type === "bunch_bid") : rows;
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [sending, setSending] = useState(null);
  // The bid whose "For Representation" box is open, and the reason typed in it.
  const [reasonRow, setReasonRow] = useState(null);
  const [reason, setReason] = useState("");
  // Representation page: the bid whose reason is open in the popup.
  const [viewReasonRow, setViewReasonRow] = useState(null);
  // Bid To Be Participated: the bid whose GeM replies are open in the popup.
  const [repliesRow, setRepliesRow] = useState(null);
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
  const columns = 8;
  return <div className="bg-white shadow-sm">
    <div className="border-b border-gray-200 p-5">
      <h2 className="text-lg font-bold text-slate-900">{representationPage ? "Representation" : "Bid To Be Participated"}</h2>
      <p className="mt-1 text-xs text-slate-500">{representationPage ? "Bids you sent for representation from Bid To Be Participated." : "Bids assigned to you by the analyser."}</p>
    </div>
    {error && <div className="m-5 border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
    {notice && <div className="m-5 flex items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
      <span>{notice} <Link to="/user/representation" className="font-bold underline">Open Representation</Link></span>
      <button type="button" onClick={() => setNotice("")} className="font-bold opacity-60 hover:opacity-100" aria-label="Close">✕</button>
    </div>}
    <div className="overflow-x-auto"><table className="min-w-[800px] w-full text-left text-sm">
      <thead className="bg-slate-800 text-xs uppercase text-white"><tr>
        <th className="px-4 py-4">S.No.</th><th className="px-4 py-4">Bid No.</th><th className="px-4 py-4">Start Date</th><th className="px-4 py-4">End Date</th><th className="px-4 py-4">Item</th><th className="px-4 py-4">Corrigendum</th>
        {representationPage && <th className="px-4 py-4 text-center">Reason</th>}
        {!representationPage && <th className="px-4 py-4">Status</th>}
        <th className="px-4 py-4">{representationPage ? "Status" : "Representation"}</th>
      </tr></thead><tbody>
        {visibleRows.map((row, index) => <tr key={row.id} className="border-b border-gray-100 align-top hover:bg-gray-50">
          <td className="px-4 py-4 font-bold">{index + 1}</td>
          <BidNoCell row={row} className="px-4 py-4" />
          <DateCell value={row.bid_date} className="px-4 py-4" /><DateCell value={row.end_date} className="px-4 py-4" />
          <td className="max-w-md px-4 py-4 font-medium">{row.item}<ScheduleBidTag row={row} /></td>
          <CorrigendumCell row={row} className="px-4 py-4" />
          {representationPage && <td className="px-4 py-4 text-center">
            <button type="button" onClick={() => setViewReasonRow(row)} title="View reason" aria-label={`View reason for ${row.bid_no}`}
              className="inline-flex rounded-lg p-2 text-indigo-600 hover:bg-indigo-50 hover:text-indigo-800"><FaEye /></button>
          </td>}
          {representationPage && <td className="px-4 py-4">
            {/* Checked against the representation Google Sheet. */}
            {row.representation?.filed
              ? <span className="inline-flex whitespace-nowrap rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 ring-1 ring-inset ring-sky-200"
                title={sheetTitle(row.representation)}>Filed, Waiting for Reply</span>
              : <span className="inline-flex whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700 ring-1 ring-inset ring-amber-200"
                title={sheetTitle(row.representation)}>Representation Not Filed</span>}
          </td>}
          {!representationPage && <td className="px-4 py-4"><PricingStage stage={row.pricing_stage} /></td>}
          {!representationPage && row.representation_returned && <td className="px-4 py-4">
            {row.representation_replies?.length
              ? <button type="button" onClick={() => setRepliesRow(row)} title="View the reply"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200 hover:bg-emerald-100">
                <FaEye /> Representation Reply Received
              </button>
              : <span className="inline-flex whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-200">
                Sent back by Admin
              </span>}
          </td>}
          {!representationPage && !row.representation_returned && <td className="px-4 py-4">
            <button type="button" onClick={() => { setReasonRow(row); setReason(""); setError(""); }} disabled={sending === row.id}
              className="whitespace-nowrap rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
              {sending === row.id ? "Sending..." : "For Representation"}
            </button>
          </td>}
        </tr>)}
        {!visibleRows.length && <tr><td colSpan={columns} className="py-16 text-center text-gray-500">
          {representationPage
            ? "No bids sent for representation yet."
            : bunchOnly ? "No bunch bids have been assigned to you." : "No bids have been assigned to you yet."}
        </td></tr>}
      </tbody>
    </table></div>
    {repliesRow && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setRepliesRow(null)}>
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col rounded-xl bg-white p-5 shadow-xl" onClick={(event) => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Representation Reply</h3>
            <p className="mt-1 break-all text-xs text-slate-500">
              Bid {repliesRow.bid_no} · {repliesRow.representation_replies.length} {repliesRow.representation_replies.length === 1 ? "reply" : "replies"}
            </p>
          </div>
          <button type="button" onClick={() => setRepliesRow(null)} className="font-bold text-slate-400 hover:text-slate-700" aria-label="Close">✕</button>
        </div>
        <div className="mt-4 overflow-y-auto">
          <table className="w-full table-fixed border-collapse text-left text-sm">
            <thead className="sticky top-0 bg-slate-100 text-xs font-semibold uppercase text-slate-600"><tr>
              <th className="w-12 px-3 py-2">#</th><th className="px-3 py-2">Reply</th><th className="w-40 px-3 py-2">Published on GeM</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {repliesRow.representation_replies.map((item, index) => <tr key={index} className="align-top">
                <td className="px-3 py-2 text-slate-500">{index + 1}</td>
                <td className="whitespace-pre-wrap break-words px-3 py-2 font-medium text-slate-900">{item.reply}</td>
                <td className="px-3 py-2 text-xs text-slate-500">{item.published_on || "—"}</td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </div>
    </div>}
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
