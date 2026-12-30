import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";

const API_BASE = import.meta.env.VITE_API_URL;

// Create Bid pages for every product, keyed by the bid's category
// (GemAssignments._category). The keys are each page's saved-progress
// storage, cleared when Participate starts a bid afresh at Step 1.
export const PARTICIPATE_PRODUCTS = [
  { key: "desktop", label: "Desktop", path: "/user/desktop", storage: ["desktop_bid_step", "desktop_bid_data"] },
  { key: "aio", label: "All in One", path: "/user/aio", storage: ["aio_bid_step", "aio_bid_data"] },
  { key: "workstation", label: "Workstation", path: "/user/workstation", storage: ["workstation_bid_step", "workstation_bid_data"] },
  { key: "printer", label: "Printer", path: "/user/printer", storage: ["printer_bid_step", "printer_bid_data"] },
  { key: "multifunction", label: "Multifunction Printer", path: "/user/multifunction-printer", storage: ["multifunction_printer_bid_step", "multifunction_printer_bid_data"] },
  { key: "toner", label: "Toner", path: "/user/toner", storage: ["toner_bid_step", "toner_bid_data"] },
];

// The product a bid's Participate button opens; null when the bid is a
// bunch or its item names no product (the user then picks one).
export function participateProduct(row) {
  const item = String(row?.item || "").toLowerCase();
  const key = {
    entry_mid_desktop: "desktop",
    high_end_desktop: "desktop",
    aio: "aio",
    workstation: "workstation",
    toner: "toner",
    printer: /multifunction|\bmfp\b/.test(item) ? "multifunction" : "printer",
  }[row?.category];
  return PARTICIPATE_PRODUCTS.find((product) => product.key === key) || null;
}

// The Create Bid URL for a bid: Step 1 opens empty (any earlier unfinished
// bid of that product is cleared) and fills itself from the Google Sheet.
export function startParticipate(product, bidNo) {
  product.storage.forEach((key) => localStorage.removeItem(key));
  return `${product.path}?participate=${encodeURIComponent(bidNo)}`;
}

const sheetKey = (bidNo) => `participate_sheet_${String(bidNo || "").trim().toUpperCase()}`;

// The bid's Google Sheet rows saved when Participate filled Step 1, or null.
export function readParticipateSheet(bidNo) {
  try {
    const rows = JSON.parse(sessionStorage.getItem(sheetKey(bidNo)) || "null");
    return Array.isArray(rows) && rows.length ? rows : null;
  } catch {
    return null;
  }
}

// Step 1 forms: when the page was opened by Participate, fills the form from
// the bid's row in the bid details Google Sheet (only the cells that have a
// value). Skipped once Step 1 was saved (returning to Step 1 keeps what the
// user saved). Returns the line to show above the form (ParticipateNotice).
export function useParticipatePrefill(setForm, skip = false) {
  const [params] = useSearchParams();
  const bidNo = params.get("participate");
  const [notice, setNotice] = useState(() => (bidNo && !skip ? { tone: "info", text: "Filling from the Google Sheet..." } : null));
  useEffect(() => {
    if (!bidNo || skip) return undefined;
    let cancelled = false;
    const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
    fetch(`${API_BASE}/gem/bid-sheet-details/?bid_no=${encodeURIComponent(bidNo)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "The Google Sheet could not be read.");
        return data;
      })
      .then((data) => {
        if (cancelled) return;
        if (!data.found) {
          setForm((prev) => ({ ...prev, bid_no: bidNo }));
          setNotice({ tone: "warn", text: `Bid ${bidNo} is not in the Google Sheet yet. Please fill the details yourself.` });
          return;
        }
        const filled = Object.fromEntries(Object.entries(data.step1 || {}).filter(([, value]) => String(value ?? "").trim()));
        setForm((prev) => ({ ...prev, bid_no: bidNo, ...filled }));
        // Step 2 fills itself from the same rows (readParticipateSheet).
        sessionStorage.setItem(sheetKey(bidNo), JSON.stringify(data.rows));
        const extra = data.rows.length > 1 ? ` The sheet has ${data.rows.length} rows for this bid; the first row was used.` : "";
        setNotice({ tone: "ok", text: `Filled from the Google Sheet. Please check before continuing.${extra}` });
      })
      .catch((err) => {
        if (cancelled) return;
        setForm((prev) => ({ ...prev, bid_no: bidNo }));
        setNotice({ tone: "warn", text: `${err.message} Please fill the details yourself.` });
      });
    return () => { cancelled = true; };
  }, [bidNo, skip]);
  return notice;
}
