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
  // Step 2 drafts saved earlier: Step 2 is never filled from the sheet, and a
  // draft from when it was would still show those values.
  if (product.key === "desktop") {
    Object.keys(localStorage).filter((key) => key.startsWith("desktop_config_draft_")).forEach((key) => localStorage.removeItem(key));
  }
  return `${product.path}?participate=${encodeURIComponent(bidNo)}`;
}

// Step 1 forms: when the page was opened by Participate, fills the form from
// the bid's row in the bid details Google Sheet (only the cells that have a
// value). Skipped once Step 1 was saved (returning to Step 1 keeps what the
// user saved). Only Step 1: the user fills Step 2 themselves, on every
// product. Returns the line to show above the form (ParticipateNotice).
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
        const extra = data.rows.length > 1 ? ` The sheet has ${data.rows.length} rows for this bid; the first row was used.` : "";
        setNotice({ tone: "ok", text: `Step 1 filled from the Google Sheet. Please check before continuing.${extra}` });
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
