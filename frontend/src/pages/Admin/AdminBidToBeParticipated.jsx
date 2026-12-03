import { useEffect, useState } from "react";
import { FaTrash } from "react-icons/fa";
import { isSupportedOpportunity, itemCategory } from "./bidOpportunityCategory";
import { BidNoCell, CorrigendumCell, DateCell } from "./BidTableCells";
import PostBidPagination from "../../components/Management/PostBidPagination";
import { paginate } from "../../components/Management/paginateRows";
import ScheduleBidTag from "../../utils/ScheduleBidTag";

const API_BASE = import.meta.env.VITE_API_URL;
export default function AdminBidToBeParticipated() {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [deletingId, setDeletingId] = useState(null);
  const [itemFilter, setItemFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [employees, setEmployees] = useState([]);
  const [assignedTo, setAssignedTo] = useState("");
  const [employeeBids, setEmployeeBids] = useState([]);
  const [selectedEmployeeBidIds, setSelectedEmployeeBidIds] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [selectedDeleteIds, setSelectedDeleteIds] = useState([]);
  const [assigning, setAssigning] = useState(false);
  const [assigningBidId, setAssigningBidId] = useState(null);
  const itemLabels = {
    high_end_desktop: "High End Desktop Computer",
    entry_mid_desktop: "Entry and Mid Level Desktop Computer",
    printer: "A4 and Legal Size MFP", aio: "All in One PC (V2)", workstation: "Fixed Computer Workstation",
    aio_personal_computers: "All In One Personal Computers",
    toner: "Toner / Ink Cartridges", a3_mfp: "A3 Size Printer MFP", bunch_bid: "Bunch Bid",
    schedule_bid: "Schedule Bids",
  };
  const itemOrder = ["high_end_desktop", "entry_mid_desktop", "printer", "a3_mfp", "aio", "aio_personal_computers", "workstation", "toner", "bunch_bid", "schedule_bid"];
  const dynamicItemLabels = new Map();
  for (const row of rows) {
    const category = itemCategory(row);
    if (category.startsWith("gem:")) dynamicItemLabels.set(category, row.product_name);
  }
  const itemTypes = [...itemOrder, ...dynamicItemLabels.keys()];
  const filteredRows = itemFilter === "all"
    ? rows
    : rows.filter((row) => itemCategory(row) === itemFilter);
  const toggleBid = (id) => setSelectedIds((current) => {
    if (current.includes(id)) return current.filter((value) => value !== id);
    setError("");
    return [...current, id];
  });
  const assignBids = async () => {
    if (!assignedTo || !selectedIds.length) { setSuccess(""); setError("Select a user and at least one bid."); return; }
    setAssigning(true);
    try {
      const employeeName = employees.find((employee) => String(employee.id) === String(assignedTo))?.username || "user";
      const response = await fetch(`${API_BASE}/gem/bid-assignments/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
        body: JSON.stringify({ action: "assign", assigned_to: Number(assignedTo), opportunity_ids: selectedIds }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Bids could not be assigned.");
      setRows((current) => current.filter((row) => !selectedIds.includes(row.id)));
      setEmployees((current) => current.map((employee) => String(employee.id) === String(assignedTo)
        ? { ...employee, active_count: Number(employee.active_count || 0) + Number(data.assigned || selectedIds.length) }
        : employee));
      setSelectedIds([]);
      setError("");
      setSuccess(`${data.assigned || selectedIds.length} bids assigned to ${employeeName} successfully.`);
      window.setTimeout(() => setSuccess(""), 8000);
    } catch (err) { setSuccess(""); setError(err.message); }
    finally { setAssigning(false); }
  };
  const assignOneBid = async (row, employeeId) => {
    if (!employeeId) return;
    setAssigningBidId(row.id);
    setSuccess("");
    setError("");
    try {
      const employee = employees.find((item) => String(item.id) === String(employeeId));
      const response = await fetch(`${API_BASE}/gem/bid-assignments/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
        body: JSON.stringify({ action: "assign", assigned_to: Number(employeeId), opportunity_ids: [row.id] }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Bid could not be assigned.");
      setRows((current) => current.filter((item) => item.id !== row.id));
      setEmployees((current) => current.map((item) => String(item.id) === String(employeeId)
        ? { ...item, active_count: Number(item.active_count || 0) + 1 }
        : item));
      setSuccess(`Bid ${row.bid_no} assigned to ${employee?.username || "user"} successfully.`);
      window.setTimeout(() => setSuccess(""), 8000);
    } catch (err) {
      setError(err.message);
    } finally {
      setAssigningBidId(null);
    }
  };
  useEffect(() => {
    let active = true;
    setSelectedEmployeeBidIds([]);
    if (!assignedTo) { setEmployeeBids([]); return () => { active = false; }; }
    const loadEmployeeBids = async () => {
      try {
        const response = await fetch(`${API_BASE}/gem/bid-assignments/?employee=${assignedTo}`, {
          headers: { Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok && active) {
          setEmployeeBids((data.results || []).filter((row) => ["assigned", "in_progress", "participated"].includes(row.status)));
        }
      } catch { if (active) setEmployeeBids([]); }
    };
    loadEmployeeBids();
    const timer = window.setInterval(() => document.visibilityState === "visible" && loadEmployeeBids(), 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [assignedTo]);
  const hideAssignedBid = async (row) => {
    const warning = row.status === "participated"
      ? `Remove participated bid ${row.bid_no} from only admin dashboard?`
      : `This bid is not participated yet. Remove ${row.bid_no} from only admin dashboard?`;
    if (!window.confirm(warning)) return;
    try {
      const response = await fetch(`${API_BASE}/gem/bid-assignments/`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
        body: JSON.stringify({ action: "hide", assignment_id: row.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Bid could not be removed.");
      setEmployeeBids((current) => current.filter((item) => item.id !== row.id)); setError("");
    } catch (err) { setError(err.message); }
  };
  const hideSelectedAssignedBids = async () => {
    const selected = employeeBids.filter((row) => selectedEmployeeBidIds.includes(row.id));
    const pending = selected.filter((row) => row.status !== "participated").length;
    if (!window.confirm(`${selected.length} bids remove from only admin dashboard?${pending ? ` ${pending} bids are not participated yet.` : ""}`)) return;
    try {
      const response = await fetch(`${API_BASE}/gem/bid-assignments/`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` }, body: JSON.stringify({ action: "bulk_hide", assignment_ids: selectedEmployeeBidIds }) });
      const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || "Bids could not be removed.");
      setEmployeeBids((current) => current.filter((row) => !selectedEmployeeBidIds.includes(row.id))); setSelectedEmployeeBidIds([]); setError("");
    } catch (err) { setError(err.message); }
  };
  const deleteBid = async (row) => {
    if (!window.confirm(`Delete bid ${row.bid_no}?`)) return;
    setDeletingId(row.id);
    try {
      const response = await fetch(`${API_BASE}/gem/bid-opportunities/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}`,
        },
        body: JSON.stringify({ action: "delete", id: row.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Bid could not be deleted.");
      setRows((current) => current.filter((item) => item.id !== row.id));
      setSelectedIds((current) => current.filter((id) => id !== row.id));
      setSelectedDeleteIds((current) => current.filter((id) => id !== row.id));
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setDeletingId(null);
    }
  };
  const deleteSelectedBids = async () => {
    if (!selectedDeleteIds.length || !window.confirm(`Delete ${selectedDeleteIds.length} selected bids?`)) return;
    setDeletingId("bulk");
    try {
      const response = await fetch(`${API_BASE}/gem/bid-opportunities/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}`,
        },
        body: JSON.stringify({ action: "bulk_delete", ids: selectedDeleteIds }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Selected bids could not be deleted.");
      setRows((current) => current.filter((row) => !selectedDeleteIds.includes(row.id)));
      setSelectedIds((current) => current.filter((id) => !selectedDeleteIds.includes(id)));
      setSelectedDeleteIds([]);
      setError("");
      setSuccess(`${data.deleted || 0} selected bids deleted successfully.`);
      window.setTimeout(() => setSuccess(""), 8000);
    } catch (err) {
      setSuccess("");
      setError(err.message);
    } finally {
      setDeletingId(null);
    }
  };
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch(`${API_BASE}/gem/bid-opportunities/`, {
          headers: { Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Eligible bids could not be loaded.");
        if (active) { setRows((data.results || []).filter(isSupportedOpportunity)); setError(""); }
        const assignmentResponse = await fetch(`${API_BASE}/gem/bid-assignments/`, {
          headers: { Authorization: `Bearer ${sessionStorage.getItem("token") || localStorage.getItem("token") || ""}` },
        });
        const assignmentData = await assignmentResponse.json().catch(() => ({}));
        if (assignmentResponse.ok && active) setEmployees(assignmentData.employees || []);
      } catch (err) { if (active) setError(err.message); }
    };
    load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && load(), 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  const { pageRows, pageCount, currentPage, offset } = paginate(filteredRows, page);

  return (
    <div className="bg-white">
      <div className="border-b border-gray-200 px-5 py-4">
        <h2 className="text-lg font-bold text-slate-900">Bid To Be Participated</h2>
        <div className="mt-4 flex items-center gap-3">
          <label htmlFor="item-filter" className="text-sm font-semibold text-slate-700">Item:</label>
          <select id="item-filter" value={itemFilter} onChange={(event) => { setItemFilter(event.target.value); setPage(1); }}
            className="min-w-48 rounded border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-500">
            <option value="all">All Items ({rows.length})</option>
            {itemTypes.map((type) => <option key={type} value={type}>
              {itemLabels[type] || dynamicItemLabels.get(type)} ({rows.filter((row) => itemCategory(row) === type).length})
            </option>)}
          </select>
        </div>
      </div>
      {error && <div className="m-5 border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {success && <div className="m-5 border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-700">{success}</div>}
      {assignedTo && <div className="border-b border-blue-100 bg-blue-50/40 px-5 py-4">
        {selectedEmployeeBidIds.length > 0 && <button type="button" onClick={hideSelectedAssignedBids} className="mb-3 inline-flex min-h-9 items-center gap-2 rounded bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"><FaTrash aria-hidden="true" /> Delete Selected ({selectedEmployeeBidIds.length})</button>}
        <div className="overflow-x-auto rounded border border-blue-100 bg-white">
          <table className="min-w-[850px] w-full text-left text-sm">
            <thead className="bg-blue-100 text-xs uppercase text-blue-900"><tr>
              <th className="px-3 py-3">S.No.</th><th className="px-3 py-3">Bid No.</th><th className="px-3 py-3">Start Date</th><th className="px-3 py-3">End Date</th><th className="px-3 py-3">Item</th><th className="px-3 py-3">Corrigendum</th><th className="px-3 py-3">Status</th><th className="px-3 py-3 text-center">Action</th>
            </tr></thead>
            <tbody>{employeeBids.map((row, index) => <tr key={row.id} className="border-b border-gray-100 align-middle even:bg-slate-50/60 hover:bg-blue-50/40">
              <td className="px-3 py-3 font-semibold text-slate-500">{index + 1}</td>
              <BidNoCell row={row} className="px-3 py-3" />
              <DateCell value={row.bid_date} className="px-3 py-3" /><DateCell value={row.end_date} className="px-3 py-3" />
              <td className="max-w-xs px-3 py-3 font-medium text-slate-800">{row.item}<ScheduleBidTag row={row} /></td><CorrigendumCell row={row} className="px-3 py-3" /><td className="px-3 py-3 font-semibold capitalize">{row.status.replace("_", " ")}</td>
              <td className="px-3 py-3 text-center"><div className="inline-flex items-center gap-2"><input type="checkbox" checked={selectedEmployeeBidIds.includes(row.id)} onChange={() => setSelectedEmployeeBidIds((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id])} className="h-4 w-4 accent-red-600" aria-label={`Select ${row.bid_no}`} /><button type="button" onClick={() => hideAssignedBid(row)}
                className="rounded p-2 text-red-600 hover:bg-red-50 hover:text-red-700" title="Remove from admin dashboard" aria-label={`Remove ${row.bid_no}`}><FaTrash aria-hidden="true" /></button></div></td>
            </tr>)}</tbody>
          </table>
          {!employeeBids.length && <div className="py-8 text-center text-sm text-gray-500">No active bids are assigned to this user.</div>}
        </div>
      </div>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left">
          <thead className="sticky top-0 z-10 bg-slate-800 text-xs font-semibold uppercase tracking-wide text-white"><tr>
            <th className="w-14 px-4 py-3">S.No.</th><th className="px-4 py-3">Bid No.</th><th className="px-4 py-3">Start Date</th><th className="px-4 py-3">End Date</th><th className="px-4 py-3">Item</th><th className="px-4 py-3">Corrigendum</th><th className="px-4 py-3 text-center">Assign To User</th>
          </tr></thead>
          <tbody>{pageRows.map((row, index) => <tr key={row.id} className="border-b border-gray-100 align-middle even:bg-slate-50/60 hover:bg-blue-50/40">
            <td className="px-4 py-3 text-sm font-semibold text-slate-500">{offset + index + 1}</td>
            <BidNoCell row={row} className="px-4 py-3" />
            <DateCell value={row.bid_date} className="px-4 py-3" />
            <DateCell value={row.end_date} className="px-4 py-3" />
            <td className="max-w-xs px-4 py-3 text-sm font-medium text-slate-800">{row.product_name}<ScheduleBidTag row={row} /></td>
            <CorrigendumCell row={row} className="px-4 py-3" />
            <td className="px-4 py-3 text-center">
              <select defaultValue="" disabled={assigningBidId === row.id}
                onChange={(event) => assignOneBid(row, event.target.value)}
                className="w-56 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 shadow-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-wait disabled:bg-gray-100">
                <option value="">{assigningBidId === row.id ? "Assigning..." : "Select user..."}</option>
                {employees.map((employee) => <option key={employee.id} value={employee.id}>
                  {employee.username} - {employee.email} ({employee.active_count} active)
                </option>)}
              </select>
            </td>
          </tr>)}</tbody>
        </table>
        {!filteredRows.length && !error && <div className="py-16 text-center text-sm text-gray-500">No eligible bids found for this item.</div>}
      </div>
      <PostBidPagination page={currentPage} pageCount={pageCount} onPage={setPage} />
    </div>
  );
}

