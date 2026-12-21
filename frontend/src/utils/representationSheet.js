// Hover text for a bid's representation status: what the representation
// Google Sheet says about it, and on which tab.
export function sheetTitle(representation) {
  if (!representation) return "Not in the representation sheet";
  if (representation.sheet_read === false && !representation.in_sheet) {
    return "The representation sheet could not be read just now";
  }
  if (!representation.in_sheet) return "Not in the representation sheet";
  const status = representation.sheet_status || "No status in the sheet";
  return representation.sheet_tab ? `${status} (tab: ${representation.sheet_tab})` : status;
}
