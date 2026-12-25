import { useEffect, useState } from "react";
import { FaSearch } from "react-icons/fa";

// Bid numbers compared without case, spaces or slashes, so "8291220",
// "gem/2026/b/8291220" and "GEM/2026/B/8291220" all find the same bid.
export const bidSearchKey = (value) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

// The rows whose bid number contains the search; all rows when it is empty.
// getBidNo reads the bid number when a row keeps it under another name.
export function filterByBidNo(rows, search, getBidNo = (row) => row?.bid_no ?? row?.bidNo ?? row?.bid_number) {
  const key = bidSearchKey(search);
  if (!key) return rows;
  return rows.filter((row) => bidSearchKey(getBidNo(row)).includes(key));
}

// The model numbers a row carries: its own (product lists) or the ones
// priced for its bid (Post Bid lists get "model_numbers" from the server).
const rowModels = (row) => [row?.model_number, row?.model, ...(Array.isArray(row?.model_numbers) ? row.model_numbers : [])];

// Like filterByBidNo, but a row also matches when one of its model numbers
// contains the search ("ultra 7-265" finds "ULTRA7-265").
export function filterByBidOrModel(rows, search, getBidNo = (row) => row?.bid_no ?? row?.bidNo ?? row?.bid_number) {
  const key = bidSearchKey(search);
  if (!key) return rows;
  return rows.filter((row) => bidSearchKey(getBidNo(row)).includes(key)
    || rowModels(row).some((model) => bidSearchKey(model).includes(key)));
}

export const BID_OR_MODEL_PLACEHOLDER = "Search bid no. or model no.";

// The "Search bid no." box with a Search button, used on every bid list.
// The list filters when Search (or Enter) is pressed; clearing the box shows
// every bid again at once.
export default function BidSearchBox({ value, onChange, className = "", placeholder = "Search bid no. (GEM/2026/B/8291220 or 8291220)", label = "Search by bid number" }) {
  const [draft, setDraft] = useState(value || "");
  useEffect(() => { setDraft(value || ""); }, [value]);
  return (
    <form role="search" className={`flex w-full max-w-md items-center gap-2 ${className}`}
      onSubmit={(event) => { event.preventDefault(); onChange(draft.trim()); }}>
      <label className="relative block min-w-0 flex-1">
        <span className="sr-only">{label}</span>
        <FaSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400" aria-hidden="true" />
        <input
          type="search"
          value={draft}
          onChange={(event) => { setDraft(event.target.value); if (!event.target.value.trim() && value) onChange(""); }}
          placeholder={placeholder}
          className="w-full rounded border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-800 outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
        />
      </label>
      <button type="submit"
        className="inline-flex shrink-0 items-center gap-2 rounded bg-sky-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-700">
        <FaSearch aria-hidden="true" /> Search
      </button>
    </form>
  );
}
