const CATEGORY_PATTERNS = [
  ["entry_mid_desktop", /^entry\s+and\s+mid\s+level\s+deskto(?:p(?:\s+com(?:p(?:uter)?)?)?)?$/i],
  ["high_end_desktop", /^high\s+end\s+deskto(?:p(?:\s+com(?:p(?:uter)?)?)?)?$/i],
  ["high_end_desktop", /^advanced\s+deskto(?:ps?)?$/i],
<<<<<<< HEAD
  ["aio", /^all\s+in\s+one\s+pc(?:\s*\(v2\))?$/i],
=======
>>>>>>> 5e8a55131953f43ef1e33a051e6b3e119623d0ed
  ["aio_personal_computers", /^all\s+in\s+one\s+personal\s+computers$/i],
  ["workstation", /^fixed\s+computer\s+workstation(?:\s*\(v\d+\))?$/i],
  ["toner", /^toner\s+cartridges?\s*(?:\/|and)\s*ink\s+cartridges?$/i],
  ["printer", /^a4\b(?=[\s\S]*(?:multifunction|\bmfp\b))(?=[\s\S]*(?:printer|\bp\b))[\s\S]*$/i],
];

// UP-only products (A3 MFP, Scanners (V3), Wide Format CAD/GIS Plotter
// Printer): alone, or inside a bunch (which must then be delivered in UP).
const A3_PATTERNS = [
  ["a3_mfp", /^a3\b(?=[\s\S]*(?:multifunction|\bmfp\b))(?=[\s\S]*(?:printer|\bp\b))[\s\S]*$/i],
  ["scanner", /^scanners?(?:\s*\(?\s*v3\s*\)?)?$/i],
  ["plotter", /^wide\s+format\s+cad\s*(?:\/|and)?\s*gis\s+plotter(?:\s+p[a-z]*)?(?:\s*\(\s*v\d+\s*\))?$/i],
];

// UPS is allowed only inside a bunch, and only under these exact GeM names.
const BUNCH_ONLY_PATTERNS = [
  /^line\s+interactive\s+ups\s+with\s+avr\s*\(v2\)$/i,
  /^online\s+ups\s*\(\s*(?:≤|<=|&le;|<|\?|�)\s*10\s*kva\s*\)\s+with(?:out)?\s+battery\s+conforming\s+to\s+is\s+16242\s*\(\s*part\s+1\s*\)$/i,
];

const cleanItem = (value) => String(value || "")
  .replace(/[\u0900-\u097f][\s\S]*$/, "")
  .replace(/\s*\(Q\d+\)\s*/gi, "")
  .replace(/\s*,\s*/g, ", ")
  .trim()
  .replace(/^,|,$/g, "")
  .trim();

export const itemCategory = (row) => {
  const raw = String(row.product_name || "");
  const categories = cleanItem(raw).split(/\s*,\s*/).map((value) => value.trim()).filter(Boolean);
  // A3 MFP alone has no rule but location, PAC Only included.
  const singleA3 = categories.length === 1 && A3_PATTERNS.some(([, pattern]) => pattern.test(categories[0]));
  if (!singleA3 && /(?:\(\s*PAC\s*Only\s*\)|\bPAC\s*Only\b)/i.test(raw)) return "other";
  const matched = categories.map((category) => [...CATEGORY_PATTERNS, ...A3_PATTERNS].find(([, pattern]) => pattern.test(category))?.[0]);
  // A schedule-wise bunch (GeM item wise evaluation, read by the extension)
  // needs only one of our items; its other items are not mandatory.
  if (categories.length > 1 && row.schedule_wise) return matched.some(Boolean) ? "schedule_bid" : "other";
  // A bunch bid (several item categories) is shown as Bunch Bid when every
  // category is ours or a UPS and at least one is ours.
  if (categories.length > 1) {
    const allowed = categories.every((category, index) => (
      matched[index] || BUNCH_ONLY_PATTERNS.some((pattern) => pattern.test(category))
    ));
    return allowed && matched.some(Boolean) ? "bunch_bid" : "other";
  }
  return matched[0] || "other";
};

// GeM renamed "High End Desktop Computer" to "Advanced Desktops"; bids saved
// under the old name are shown with the new one.
export const displayProductName = (name) => String(name || "")
  .replace(/\bhigh\s+end\s+desktop\s+computer\b/gi, "Advanced Desktops");

export const isSupportedOpportunity = (row) => itemCategory(row) !== "other";

