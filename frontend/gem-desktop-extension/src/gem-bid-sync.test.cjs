const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const sourcePath = path.join(__dirname, "gem-bid-sync.js");
const source = fs.readFileSync(sourcePath, "utf8");

function cardStartDate(cardText) {
  const start = source.indexOf("function dateFrom");
  const end = source.indexOf("function productType", start);
  assert.ok(start >= 0 && end > start, "date parser helpers must remain discoverable");
  const context = {
    cardText,
    text: (node) => String(node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim(),
  };
  vm.runInNewContext(
    `${source.slice(start, end)}; parsed = opportunityCardStartDate({ innerText: cardText });`,
    context,
  );
  return context.parsed;
}

function retentionResult(valueExpression, referenceExpression) {
  const start = source.indexOf("function isValidDisqualificationDate");
  const end = source.indexOf("function opportunityCardStartDate", start);
  assert.ok(start >= 0 && end > start, "retention helpers must remain discoverable");
  const context = {};
  vm.runInNewContext(
    `${source.slice(start, end)}; reference = ${referenceExpression}; result = isValidDisqualificationDate(${valueExpression}, reference);`,
    context,
  );
  return context;
}

function opportunityResult(itemCategory, quantityText = "", cardQuantity = 0, validityDays = 90, address = "Test Address 1") {
  const dateStart = source.indexOf("function dateFrom");
  const dateEnd = source.indexOf("function productType", dateStart);
  const parserStart = source.indexOf("const OPPORTUNITY_PRODUCTS");
  const parserEnd = source.indexOf("function bidDetailUrl", parserStart);
  assert.ok(dateStart >= 0 && dateEnd > dateStart && parserStart >= 0 && parserEnd > parserStart);
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 10, 17, 0, 0);
  const indian = (value) => [
    String(value.getDate()).padStart(2, "0"),
    String(value.getMonth() + 1).padStart(2, "0"),
    value.getFullYear(),
  ].join("-");
  const context = {
    bidNo: "GEM/2026/B/9999999",
    cardStartDate: start.toISOString(),
    cardQuantity,
    raw: `Bid End Date/Time ${indian(end)} 17:00:00 Bid Offer Validity (From End Date) ${validityDays} (Days) `
      + `Department Name Test Department Item Category ${itemCategory} MSE Relaxation No `
      + `${quantityText === "" ? "Total Quantity 30" : quantityText} `
      + `Consignees/Reporting Officer and Quantity ${address} Special terms`,
    ACXXEL_BLOCKED_DELIVERY_PINS: new Set(),
    ACXXEL_BLOCKED_DELIVERY_DISTRICTS: new Set(),
    ACXXEL_BLOCKED_DELIVERY_STATES: new Set(),
  };
  vm.runInNewContext(
    `${source.slice(dateStart, dateEnd)}; ${source.slice(parserStart, parserEnd)}; result = opportunityFromText(bidNo, raw, cardStartDate, cardQuantity);`,
    context,
  );
  return context.result;
}

test("All In One Personal Computers follows the same quantity and bunch rules as Desktop", () => {
  const name = "All In One Personal Computers (Q2)";
  assert.equal(opportunityResult(name, "Total Quantity 4").reject, "quantity");
  assert.equal(opportunityResult(name, "Total Quantity 5").product_type, "aio");
  assert.equal(opportunityResult(name + ", Laptop (Q2)", "Total Quantity 10").reject, "product");
  assert.equal(opportunityResult(name + ", High End Desktop Computer (Q2)", "Total Quantity 2").eligible, true);
});

test("Advanced Desktops (GeM's new name for High End Desktop) is a desktop", () => {
  assert.equal(opportunityResult("Advanced Desktops (Q2)", "Total Quantity 5").product_type, "desktop");
  assert.equal(opportunityResult("Advanced Desktops (Q2)", "Total Quantity 4").reject, "quantity");
});

function knownBidHelpers() {
  const start = source.indexOf("const OPPORTUNITY_KNOWN_BIDS_KEY");
  const end = source.indexOf("function opportunityCardStartDate", start);
  assert.ok(start >= 0 && end > start, "known-bid helpers must remain discoverable");
  const context = {};
  vm.runInNewContext(
    `${source.slice(start, end)}; helpers = { isKnownOpportunityPage, mergeKnownBids, fullScanDue, cardRejectsToReadAgain, OPPORTUNITY_KNOWN_BID_TTL_MS, OPPORTUNITY_FULL_SCAN_EVERY_MS };`,
    context,
  );
  return context.helpers;
}

test("reads the current bid Start Date and time from a seller-list card", () => {
  const parsed = cardStartDate(
    "BID NO: GEM/2026/B/7867238 Participation Status: Not participated "
      + "Start Date: 15-09-2026 10:18 AM End Date: 25-09-2026 11:00 AM",
  );
  const local = new Date(parsed);
  assert.deepEqual(
    [local.getFullYear(), local.getMonth() + 1, local.getDate(), local.getHours(), local.getMinutes()],
    [2026, 9, 15, 10, 18],
  );
});

test("supports GeM's Bid/RA Start Date label", () => {
  const parsed = cardStartDate("Bid/RA Start Date: 14/09/2026 9:02 PM End Date: 17/09/2026 9:00 PM");
  const local = new Date(parsed);
  assert.deepEqual(
    [local.getFullYear(), local.getMonth() + 1, local.getDate(), local.getHours(), local.getMinutes()],
    [2026, 9, 14, 21, 2],
  );
});

test("uses the card Start Date before the PDF Dated fallback", () => {
  assert.match(source, /const bidDate = cardStartDate\s*\|\|\s*dateFrom/);
  assert.match(source, /opportunityFromText\(bidNo, response\.detailText, cardStartDate, opportunityCardQuantity\(card\)\)/);
});

test("accepts exactly the six approved opportunity categories", () => {
  const categories = [
    ["Entry and Mid Level Desktop Computer (Q2)", "desktop"],
    ["High End Desktop Computer (Q2)", "desktop"],
    ["All In One Personal Computers (Q2)", "aio"],
    ["Fixed Computer Workstation (Q2)", "workstation"],
    ["Toner Cartridges / Ink Cartridges (Q2)", "toner"],
    ["Toner Cartridges / Ink Cartridges / Consumables for Printers (Q2)", "toner"],
    ["A4 and Legal Size Multifunction Printer (MFP) (Q2)", "printer"],
  ];
  for (const [category, productType] of categories) {
    const result = opportunityResult(category);
    assert.equal(result.eligible, true, category);
    assert.equal(result.product_type, productType, category);
  }
});

test("receives Printer bids at any quantity and validity, Workstation at any quantity", () => {
  const printer = "A4 and Legal Size Multifunction Printer (MFP) (Q2)";
  const workstation = "Fixed Computer Workstation (V2) (Q2)";
  const desktop = "High End Desktop Computer (Q2)";
  assert.equal(opportunityResult(printer, "Total Quantity 1").eligible, true);
  assert.equal(opportunityResult(printer, "Total Quantity 2", 0, 180).eligible, true);
  assert.equal(opportunityResult(workstation, "Total Quantity 2").eligible, true);
  assert.equal(opportunityResult(workstation, "Total Quantity 30", 0, 180).reject, "over120");
  assert.equal(opportunityResult(desktop, "Total Quantity 30", 0, 180).reject, "over120");
  assert.equal(opportunityResult(printer, "No units listed").reject, "quantity_unread");
});

test("removes a Printer bid only when its Printer Technology is just Inkjet", () => {
  const printer = "A4 and Legal Size Multifunction Printer (MFP) (Q2)";
  const desktop = "High End Desktop Computer (Q2)";
  assert.equal(opportunityResult(printer, "Total Quantity 3 Printer Technology Inkjet Print Speed 20").reject, "inkjet");
  assert.equal(opportunityResult(printer, "Total Quantity 3 Printer Technology Ink Jet").reject, "inkjet");
  assert.equal(opportunityResult(printer, "Total Quantity 3 Printer Technology Electrophotography/Xerography (Laser/LED)").eligible, true);
  assert.equal(opportunityResult(printer, "Total Quantity 3 Printer Technology Inkjet, Electrophotography/Xerography (Laser/LED)").eligible, true);
  assert.equal(opportunityResult(printer, "Total Quantity 3").eligible, true);
  assert.equal(opportunityResult(desktop, "Total Quantity 30 Printer Technology Inkjet").eligible, true);
});

test("removes a bid when any one printer in it is Inkjet only, bunch bids included", () => {
  const printer = "A4 and Legal Size Multifunction Printer (MFP) (Q2)";
  // GEM/2026/B/8218791: one Laser printer and one Inkjet printer.
  assert.equal(opportunityResult(printer, "Total Quantity 3 Printing Technology Electrophotography/Xerography (Laser/LED) "
    + "Type of Printing Monochrome (Black) Printing Technology Inkjet Type of Printing Colour Or higher").reject, "inkjet");
  // GEM/2026/B/8179256: Inkjet printers bunched with a UPS.
  assert.equal(opportunityResult(`${printer}, Line Interactive UPS with AVR (V2) (Q2)`,
    "Total Quantity 3 Printing Technology Inkjet Type of Printing Colour Or higher").reject, "inkjet");
  // A Laser row followed by a spec that mentions LED is still Laser only.
  assert.equal(opportunityResult(printer, "Total Quantity 3 Printing Technology Electrophotography/Xerography (Laser/LED) "
    + "Type of Printing Colour Printing Technology Electrophotography/Xerography (Laser/LED) Type of Printing Monochrome").eligible, true);
});

test("receives a bunch bid filed under its first category of ours, with no minimum quantity", () => {
  const result = opportunityResult(
    "All In One Personal Computers (Q2), Entry and Mid Level Desktop Computer (Q2), "
      + "A4 and Legal Size Multifunction Printer (MFP) (Q2)",
    "Total Quantity 3",
  );
  assert.equal(result.eligible, true);
  assert.equal(result.is_bunch, true);
  assert.equal(result.product_type, "aio");
});

test("a bunch follows every rule except quantity", () => {
  const printer = "A4 and Legal Size Multifunction Printer (MFP) (Q2)";
  const desktop = "Entry and Mid Level Desktop Computer (Q2)";
  const ups = "Line Interactive UPS with AVR (V2) (Q2)";
  assert.equal(opportunityResult(`${printer}, ${desktop}`, "No units listed").eligible, true);
  // Printer first does not free the Desktop in it from the 120-day limit.
  assert.equal(opportunityResult(`${printer}, ${desktop}`, "", 0, 180).reject, "over120");
  // Printers with UPS only are still free of it.
  assert.equal(opportunityResult(`${printer}, ${ups}`, "", 0, 180).eligible, true);
});

test("receives A3 MFP only alone, with no rule except delivery in Uttar Pradesh", () => {
  const a3 = "A3 Size Multifunction Printer (MFP) (Q2)";
  const lucknow = "1 Collectorate, Lucknow 226001 1 30";
  const result = opportunityResult(a3, "Total Quantity 1", 0, 90, lucknow);
  assert.equal(result.eligible, true);
  assert.equal(result.product_type, "a3_mfp");
  // No quantity, 120-day or PAC rule.
  assert.equal(opportunityResult(a3, "No units listed", 0, 180, lucknow).eligible, true);
  assert.equal(opportunityResult(`${a3} (PAC Only)`, "Total Quantity 1", 0, 90, lucknow).eligible, true);
  assert.equal(opportunityResult(a3, "Total Quantity 1", 0, 90, "Kalyan Bhawan, Uttar Pradesh").eligible, true);
  // Anywhere outside UP, Uttarakhand included, or an unreadable address.
  for (const address of ["New Delhi 110001", "Dehradun 248001", "Roorkee 247667", "Lucknow 226001 and Delhi 110001", "Test Address"]) {
    assert.equal(opportunityResult(a3, "Total Quantity 1", 0, 90, address).reject, "location", address);
  }
  // Other products keep their rules.
  assert.equal(opportunityResult("High End Desktop Computer (Q2)", "Total Quantity 2", 0, 90, lucknow).reject, "quantity");
});

test("receives Scanners (V3) and Wide Format CAD/GIS Plotter Printer only when delivered in Uttar Pradesh", () => {
  const lucknow = "1 Collectorate, Lucknow 226001 1 30";
  const desktop = "High End Desktop Computer (Q2)";
  for (const [item, product] of [
    ["Scanners (V3) (Q2)", "scanner"],
    ["Wide Format CAD/GIS Plotter Printer (Q2)", "plotter"],
  ]) {
    const result = opportunityResult(item, "Total Quantity 1", 0, 90, lucknow);
    assert.equal(result.eligible, true, item);
    assert.equal(result.product_type, product, item);
    // No quantity, 120-day or PAC rule.
    assert.equal(opportunityResult(item, "No units listed", 0, 180, lucknow).eligible, true, item);
    assert.equal(opportunityResult(`${item} (PAC Only)`, "Total Quantity 1", 0, 90, lucknow).eligible, true, item);
    for (const address of ["New Delhi 110001", "Dehradun 248001", "Test Address"]) {
      assert.equal(opportunityResult(item, "Total Quantity 1", 0, 90, address).reject, "location", `${item} ${address}`);
    }
    // In a bunch the whole bid must be delivered in UP.
    assert.equal(opportunityResult(`${desktop}, ${item}`, "", 0, 90, lucknow).eligible, true, item);
    assert.equal(opportunityResult(`${desktop}, ${item}`, "", 0, 90, "New Delhi 110001").reject, "location", item);
  }
  assert.equal(opportunityResult("Barcode Scanner (Q2)", "Total Quantity 1", 0, 90, lucknow).reject, "product");
});

test("a bunch with A3 MFP keeps its usual rules and must be delivered in Uttar Pradesh", () => {
  const a3 = "A3 Size Multifunction Printer (MFP) (Q2)";
  const desktop = "High End Desktop Computer (Q2)";
  const ups = "Line Interactive UPS with AVR (V2) (Q2)";
  const lucknow = "1 Collectorate, Lucknow 226001 1 30";
  for (const items of [`${a3}, ${ups}`, `${desktop}, ${a3}`, `${a3}, A4 and Legal Size Multifunction Printer (MFP) (Q2)`]) {
    assert.equal(opportunityResult(items, "No units listed", 0, 90, lucknow).eligible, true, items);
    assert.equal(opportunityResult(items, "No units listed", 0, 90, "New Delhi 110001").reject, "location", items);
  }
  // The Desktop in it still has the 120-day limit; PAC still applies.
  assert.equal(opportunityResult(`${desktop}, ${a3}`, "", 0, 180, lucknow).reject, "over120");
  assert.equal(opportunityResult(`${desktop}, ${a3} (PAC Only)`, "", 0, 90, lucknow).reject, "pac");
  // Any item that is not ours still rejects the bunch.
  assert.equal(opportunityResult(`${a3}, Laptop (Q2)`, "", 0, 90, lucknow).reject, "product");
  // Without A3 a bunch keeps the old location rule (Delhi allowed).
  assert.equal(opportunityResult(`${desktop}, ${ups}`, "", 0, 90, "New Delhi 110001").eligible, true);
});

test("receives a schedule-wise bunch (item wise evaluation) with other items when one of ours is in it", () => {
  const items = "Office Chair (Q2), All In One Personal Computers (Q2), Steel Almirah (Q2)";
  // GeM's "Evaluation Schedules" table: Schedule N, Estimated Value, Item/Category, Quantity.
  const table = (aioQuantity) => "Evaluation Schedules Estimated Value Item/Category Quantity "
    + `Schedule 1 5000 Office Chair 2 Schedule 2 300000 All In One Personal Computers ${aioQuantity} Schedule 3 9000 Steel Almirah 3 `
    + "Technical Specifications";
  const itemWise = `Total Quantity 3 Evaluation Method Item wise evaluation ${table(6)}`;
  const result = opportunityResult(items, itemWise);
  assert.equal(result.eligible, true);
  assert.equal(result.schedule_wise, true);
  assert.equal(result.product_type, "aio");
  assert.equal(result.quantity, 6);
  // The other way GeM writes it (A3, A4 and Computer Printer schedules).
  const printers = "A3 Size Multifunction Printer (MFP) (Q2), A4 And Legal Size Multifunction Printer (MFP) (Q2), Computer Printer (V2) (Q10)";
  const printerTable = "Evaluation Schedules Schedule 1 430000 A3 Size Multifunction Printer (mfp) 2 "
    + "Schedule 2 104000 A4 And Legal Size Multifunction Printer (mfp) 2 Schedule 3 196000 A4 And Legal Size Multifunction Printer (mfp) 2 "
    + "Schedule 4 146000 Computer Printer (v2) 10 Technical Specifications";
  const lucknow = "1 Collectorate, Lucknow 226001 1 30";
  const scheduled = opportunityResult(printers, `Total Quantity 16 / Evaluation Method ( Item Wise Evaluation Method ) ${printerTable}`, 0, 90, lucknow);
  assert.equal(scheduled.eligible, true);
  assert.equal(scheduled.schedule_wise, true);
  // Our printers count, not the Computer Printer: 2 + 2 + 2.
  assert.equal(scheduled.quantity, 6);
  // Group wise bids print "awarded schedulewise" too; that alone is not item wise.
  assert.equal(opportunityResult(printers, "Total Quantity 16 Evaluation Method ( Group Wise Evaluation Method ) "
    + `Contract will be awarded schedulewise and the determination of L1 ${printerTable}`, 0, 90, lucknow).reject, "product");
  // Total value wise or group wise evaluation: every item must still be ours.
  assert.equal(opportunityResult(items, "Total Quantity 3 Evaluation Method Total value wise evaluation").reject, "product");
  assert.equal(opportunityResult(items, "Total Quantity 3 Evaluation Method Group wise evaluation").reject, "product");
  // None of ours (UPS alone is not one), even item wise.
  assert.equal(opportunityResult("Office Chair (Q2), Line Interactive UPS with AVR (V2) (Q2)", itemWise).reject, "product");
  // Every other rule still applies: the Desktop in it keeps the 120-day limit.
  const desktopTable = "Item wise evaluation Evaluation Schedules Schedule 1 5000 Office Chair 2 Schedule 2 90000 High End Desktop Computer 8";
  assert.equal(opportunityResult("Office Chair (Q2), High End Desktop Computer (Q2)", `Evaluation Method ${desktopTable}`, 0, 180).reject, "over120");
  assert.equal(opportunityResult("Office Chair (Q2), High End Desktop Computer (Q2) (PAC Only)", `Evaluation Method ${desktopTable}`).reject, "pac");
  // A single item is never schedule-wise.
  assert.equal(opportunityResult("Office Chair (Q2)", itemWise).reject, "product");
});

test("a schedule-wise bid with one item of ours follows its quantity rule; with two or more, no quantity rule", () => {
  const items = "Office Chair (Q2), All In One Personal Computers (Q2)";
  const text = (rows) => `Evaluation Method Item wise evaluation Evaluation Schedules ${rows} Technical Specifications`;
  // One item of ours: below 5 units of AIO is rejected, however many chairs.
  assert.equal(opportunityResult(items, text("Schedule 1 5000 Office Chair 50 Schedule 2 90000 All In One Personal Computers 4")).reject, "quantity");
  assert.equal(opportunityResult(items, text("Schedule 1 5000 Office Chair 50 Schedule 2 90000 All In One Personal Computers 5")).eligible, true);
  // ...unless it is a product with no minimum, such as a printer.
  assert.equal(opportunityResult("Office Chair (Q2), A4 and Legal Size Multifunction Printer (MFP) (Q2)",
    text("Schedule 1 5000 Office Chair 50 Schedule 2 20000 A4 And Legal Size Multifunction Printer (mfp) 1")).eligible, true);
  // ...and its table unread, it is rejected like an unread quantity.
  assert.equal(opportunityResult(items, "Evaluation Method Item wise evaluation Total Quantity 30").reject, "quantity_unread");
  // A UPS is one of ours: AIO + UPS + chair is two items of ours, so no quantity rule.
  assert.equal(opportunityResult(`${items}, Line Interactive UPS with AVR (V2) (Q2)`,
    text("Schedule 1 5000 Office Chair 50 Schedule 2 90000 All In One Personal Computers 2 Schedule 3 9000 Line Interactive Ups With Avr (v2) 9")).eligible, true);
  // A UPS alone with other items is still not received.
  assert.equal(opportunityResult("Office Chair (Q2), Line Interactive UPS with AVR (V2) (Q2)",
    text("Schedule 1 5000 Office Chair 50 Schedule 2 9000 Line Interactive Ups With Avr (v2) 9")).reject, "product");
  // Two or more items of ours: quantity does not matter, table read or not.
  const desktops = "Entry and Mid Level Desktop Computer (Q2), High End Desktop Computer (Q2), Office Chair (Q2)";
  assert.equal(opportunityResult(desktops,
    text("Schedule 1 90000 Entry And Mid Level Desktop Computer 2 Schedule 2 300000 High End Desktop Computer 1 Schedule 3 5000 Office Chair 4")).eligible, true);
  assert.equal(opportunityResult(desktops, "Evaluation Method Item wise evaluation Total Quantity 3").eligible, true);
});

test("never receives a bid below five units or with an unreadable quantity", () => {
  const category = "High End Desktop Computer (Q2)";
  assert.equal(opportunityResult(category, "Total Quantity 4").reject, "quantity");
  assert.equal(opportunityResult(category, "Total Quantity 5").eligible, true);
  assert.equal(opportunityResult(category, "No units listed").reject, "quantity_unread");
  assert.equal(opportunityResult(category, "No units listed", 3).reject, "quantity");
  assert.equal(opportunityResult(category, "No units listed", 12).quantity, 12);
});

test("rejects PAC Only even when it follows the final Q marker", () => {
  const result = opportunityResult("A4 and Legal Size Multifunction Printer (MFP) (Q2) ( PAC Only )");
  assert.equal(result.reject, "pac");
});

test("receives a bunch only when every item is ours or one of the exact UPS names", () => {
  const kept = {
    "Line Interactive UPS with AVR (V2) (Q2), All In One Personal Computers (Q2)": "aio",
    "Online UPS (?10 KVA) With Battery Conforming To IS 16242 (Part 1) (Q2), All In One Personal Computers (Q2)": "aio",
    "Online UPS (≤10 KVA) Without Battery Conforming To IS 16242 (Part 1) (Q2), Fixed Computer Workstation (Q2)": "workstation",
  };
  for (const [category, productType] of Object.entries(kept)) {
    const result = opportunityResult(category, "Total Quantity 8");
    assert.equal(result.eligible, true, category);
    assert.equal(result.product_type, productType, category);
  }
  assert.equal(opportunityResult("Laptop (Q2), Tablet (Q2)").reject, "product");
  assert.equal(opportunityResult("Line Interactive UPS With AVR (V3) (Q2), All In One Personal Computers (Q2)").reject, "product");
  assert.equal(opportunityResult("Line Intractive UPS With AVR (Q2), All In One Personal Computers (Q2)").reject, "product");
  assert.equal(opportunityResult("Online UPS (V2) (Q2), All In One Personal Computers (Q2)").reject, "product");
  assert.equal(opportunityResult("Online UPS (≤20 KVA) With Battery Conforming To IS 16242 (Part 1) (Q2), All In One Personal Computers (Q2)").reject, "product");
  assert.equal(opportunityResult("Laptop (Q2), Line Interactive UPS With AVR (V2) (Q2)").reject, "product");
  assert.equal(opportunityResult("Interactive Panels with CPU (Q2) , Entry and Mid Level Desktop Computer (Q2)").reject, "product");
  assert.equal(opportunityResult("Line Interactive UPS With AVR (V2) (Q2), Online UPS (≤10 KVA) With Battery Conforming To IS 16242 (Part 1) (Q2)").reject, "product");
  assert.equal(opportunityResult("Line Interactive UPS With AVR (V2) (Q2)", "Total Quantity 8").reject, "product");
});

test("a page is old only when every bid on it was already read", () => {
  const { isKnownOpportunityPage } = knownBidHelpers();
  const known = { "GEM/2026/B/1": 1, "GEM/2026/B/2": 1 };
  assert.equal(isKnownOpportunityPage([{ bidNo: "GEM/2026/B/1" }, { bidNo: "GEM/2026/B/2" }], known), true);
  assert.equal(isKnownOpportunityPage([{ bidNo: "GEM/2026/B/1" }, { bidNo: "GEM/2026/B/3" }], known), false);
  assert.equal(isKnownOpportunityPage([], known), false);
});

test("completed runs add their bids to the known list and very old entries expire", () => {
  const { mergeKnownBids, OPPORTUNITY_KNOWN_BID_TTL_MS } = knownBidHelpers();
  const now = 10 * OPPORTUNITY_KNOWN_BID_TTL_MS;
  const merged = mergeKnownBids({ old: now - OPPORTUNITY_KNOWN_BID_TTL_MS - 1, kept: now - 1000 }, { fresh: now }, now);
  assert.deepEqual(Object.keys(merged).sort(), ["fresh", "kept"]);
});

test("a bid rejected for a reason that can change is read again by the next scan", () => {
  const { mergeKnownBids } = knownBidHelpers();
  const now = 1000;
  const log = {
    over120: { reason: "over120" }, unreadQty: { reason: "quantity_unread" }, apiDate: { reason: "invalid_date" },
    product: { reason: "product" }, pac: { reason: "pac" },
  };
  const run = { over120: now, unreadQty: now, apiDate: now, product: now, pac: now, saved: now };
  assert.deepEqual(Object.keys(mergeKnownBids({}, run, now, log)).sort(), ["pac", "product", "saved"]);
});

test("bids ruled out from a card with a cut-short item list are read again", () => {
  const { cardRejectsToReadAgain } = knownBidHelpers();
  const log = {
    "GEM/2026/B/8396655": { reason: "quantity", from: "card", items: "All in One Personal Computers,..." },
    "GEM/2026/B/2": { reason: "product", from: "card", items: "Entry and Mid Level Laptop - N…" },
    "GEM/2026/B/3": { reason: "quantity", from: "card", items: "All in One Personal Computers" },
    "GEM/2026/B/4": { reason: "quantity", from: "pdf", items: "All in One Personal Computers,..." },
  };
  assert.deepEqual([...cardRejectsToReadAgain(log)], ["GEM/2026/B/8396655", "GEM/2026/B/2"]);
  assert.equal(cardRejectsToReadAgain(undefined).length, 0);
});

test("each category set gets one full scan a day", () => {
  const { fullScanDue, OPPORTUNITY_FULL_SCAN_EVERY_MS } = knownBidHelpers();
  const now = 10 * OPPORTUNITY_FULL_SCAN_EVERY_MS;
  assert.equal(fullScanDue({}, "Desktop", now), true);
  assert.equal(fullScanDue({ Desktop: now - 1000 }, "Desktop", now), false);
  assert.equal(fullScanDue({ Desktop: now - OPPORTUNITY_FULL_SCAN_EVERY_MS }, "Desktop", now), true);
  assert.equal(fullScanDue({ Desktop: now - 1000 }, "Toner", now), true);
});

test("accepts ongoing bids that started more than three days ago", () => {
  const dateStart = source.indexOf("function dateFrom");
  const parserStart = source.indexOf("const OPPORTUNITY_PRODUCTS");
  const parser = source.slice(parserStart, source.indexOf("function bidDetailUrl", parserStart));
  assert.ok(dateStart >= 0 && parserStart >= 0);
  assert.doesNotMatch(parser, /getDate\(\) - 3/);
});

test("opportunity scan stops after two pages of already-read bids and skips read bids", () => {
  const start = source.indexOf("async function scanOpportunityPages");
  const end = source.indexOf("async function waitForBidCards", start);
  const scan = source.slice(start, end);
  assert.match(scan, /const latestFirst = await applyOpportunityFilters\(\)/);
  assert.match(scan, /latestFirst && !fullScan && isKnownOpportunityPage\(cards, knownBids\)[\s\S]*knownPages >= OPPORTUNITY_KNOWN_PAGES_TO_STOP[\s\S]*break/);
  assert.ok(scan.indexOf("isKnownOpportunityPage(cards, knownBids)") < scan.indexOf("opportunityFromBidDetail(bidNo, card)"));
  assert.match(scan, /if \(knownBids\[bidNo\] \|\| runBids\[bidNo\]\) continue;/);
  // Only a completed scan may mark its bids as known.
  assert.ok(scan.indexOf("mergeKnownBids(knownBids, runBids, Date.now(), rejectedLog)") < scan.indexOf('"complete"'));
  assert.ok(scan.indexOf("mergeKnownBids(knownBids, runBids, Date.now(), rejectedLog)") < scan.indexOf("catch (error)"));
});

test("saves each eligible opportunity immediately and preserves checked progress", () => {
  const start = source.indexOf("async function scanOpportunityPages");
  const end = source.indexOf("async function waitForBidCards", start);
  const scan = source.slice(start, end);
  assert.match(scan, /SAVE_GEM_BID_OPPORTUNITIES[\s\S]*results:\s*\[row\]/);
  assert.doesNotMatch(scan, /const eligible\s*=\s*\[\]/);
  assert.match(scan, /Opening \$\{bidNo\}[\s\S]*\{ page, saved, checked \}/);
  assert.match(scan, /Selected category page \$\{page\}[\s\S]*\{ page, saved, checked \}/);
  assert.match(scan, /"complete"[\s\S]*\{ page, saved, checked \}/);
  assert.match(scan, /"stopped"[\s\S]*\{ page, saved, checked \}/);
});

test("accepts current-year disqualifications without a monthly cutoff", () => {
  const reference = "new Date(2026, 8, 15, 13, 0, 0)";
  assert.equal(retentionResult("new Date(2026, 7, 15, 0, 0, 0).toISOString()", reference).result, true);
  assert.equal(retentionResult("new Date(2026, 7, 14, 23, 59, 59).toISOString()", reference).result, true);
  assert.equal(retentionResult("''", reference).result, false);
  assert.equal(retentionResult("new Date(2026, 8, 16, 0, 0, 0).toISOString()", reference).result, false);
});

test("excludes previous-year disqualifications", () => {
  assert.equal(retentionResult("new Date(2020, 0, 1).toISOString()", "new Date(2026, 8, 19)").result, false);
});

test("disqualified scan reports only dashboard-valid API saves", () => {
  const start = source.indexOf("async function scanAllPages");
  const end = source.indexOf("const OPPORTUNITY_PRODUCTS", start);
  const scan = source.slice(start, end);
  assert.match(scan, /if \(!isValidDisqualificationDate\(result\.disqualified_at\)\)/);
  assert.match(scan, /created \+= response\.created/);
  assert.match(scan, /updated \+= response\.updated/);
  assert.match(scan, /rejected \+= response\.rejected/);
  assert.doesNotMatch(scan, /saved.*disqualified bids from 2026/);
});

test("pagination uses the page route when Next is temporarily missing and recovery is bounded", () => {
  const start = source.indexOf("async function advancePage(signature, page)");
  const end = source.indexOf("async function scanAllPages", start);
  const pagination = source.slice(start, end);
  assert.ok(start >= 0 && end > start, "pagination helpers must remain discoverable");
  assert.doesNotMatch(pagination, /if \(!state\.found\) return/);
  assert.match(pagination, /if \(!state\.found\) \{[\s\S]*lastReason = "missing";[\s\S]*continue;/);
  assert.match(pagination, /const targetHash = `#page-\$\{page \+ 1\}`;[\s\S]*location\.hash = targetHash/);
  assert.match(pagination, /const MAX_PAGINATION_RECOVERY_ATTEMPTS = 4;/);
  assert.match(pagination, /while \(recoveryAttempt < MAX_PAGINATION_RECOVERY_ATTEMPTS\)/);
  assert.match(pagination, /scan is incomplete; already saved bids are retained/);
});

test("actual pagination uses robust and cross-root Next fallbacks", () => {
  const start = source.indexOf("function mainPaginationNextState");
  const end = source.indexOf("function paginationTotalPages", start);
  const pagination = source.slice(start, end);
  assert.match(pagination, /queryAllSearchableRoots/);
  assert.match(pagination, /paginationNextRobust\(\) \|\| paginationNext\(\) \|\| paginationNextLegacy\(\)/);
  const advanceStart = source.indexOf("async function advancePage(signature, page)");
  const advanceEnd = source.indexOf("const MAX_PAGINATION_RECOVERY_ATTEMPTS", advanceStart);
  assert.match(source.slice(advanceStart, advanceEnd), /renderDeadline[\s\S]*mainPaginationNextState\(\)/);
});

test("GeM generic server errors become recoverable page signals", () => {
  const start = source.indexOf("let lastGemRemoteActionAt");
  const end = source.indexOf("async function waitWhilePaused", start);
  assert.ok(start >= 0 && end > start, "GeM request guard helpers must remain discoverable");
  const context = {
    document: { body: { innerText: "Something went wrong, please try again after some time" } },
    searchableDocuments: () => [{ body: { innerText: "Something went wrong, please try again after some time" } }],
    stopRequested: false,
    Date,
  };
  vm.runInNewContext(
    `${source.slice(start, end)}; result = throwIfGemTransientError();`,
    context,
  );
  assert.match(context.result, /Something went wrong/i);
});

test("GeM generic error detection searches every accessible document root", () => {
  const start = source.indexOf("function gemTransientErrorMessage");
  const end = source.indexOf("function throwIfGemTransientError", start);
  assert.match(source.slice(start, end), /searchableDocuments\(\)/);
});

test("server-triggering GeM actions are rate limited before activation", () => {
  const historyStart = source.indexOf("async function historyFor");
  const historyEnd = source.indexOf("function bidResultControl", historyStart);
  const revealStart = source.indexOf("async function revealBidResult");
  const revealEnd = source.indexOf("async function extractPage", revealStart);
  const pageStart = source.indexOf("async function advancePage(signature, page)");
  const pageEnd = source.indexOf("const MAX_PAGINATION_RECOVERY_ATTEMPTS", pageStart);
  const historyCode = source.slice(historyStart, historyEnd);
  const revealCode = source.slice(revealStart, revealEnd);
  const pageCode = source.slice(pageStart, pageEnd);
  assert.ok(historyCode.indexOf("await waitForGemRemoteActionSlot()") < historyCode.indexOf("activateControl(control)"));
  assert.ok(revealCode.indexOf("await waitForGemRemoteActionSlot()") < revealCode.indexOf("activateControl(control)"));
  assert.ok(pageCode.indexOf("await waitForGemRemoteActionSlot(5000)") < pageCode.indexOf("activateControl(next)"));
  assert.match(pageCode, /replaceState[\s\S]*waitForGemRemoteActionSlot\(5000\)[\s\S]*location\.hash = targetHash/);
});

test("the shared GeM action gate backs off exponentially while GeM keeps rejecting and resets once it clears", () => {
  const start = source.indexOf("async function waitForGemRemoteActionSlot");
  const end = source.indexOf("async function waitWhilePaused", start);
  const fn = source.slice(start, end);
  assert.match(fn, /if \(gemTransientErrorMessage\(\)\) \{/);
  assert.match(fn, /gemBackoffMs \* 2/);
  assert.match(fn, /GEM_BACKOFF_MAX_MS/);
  assert.match(fn, /\} else \{\s*gemBackoffMs = 0;/);
});

test("control activation falls back to one native click when the MAIN-world bridge is absent", () => {
  const start = source.indexOf("function activateControl(control)");
  const end = source.indexOf("function describeControl", start);
  assert.ok(start >= 0 && end > start, "control activation helper must remain discoverable");
  const listeners = new Map();
  let nativeClicks = 0;
  const ownerDocument = {
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
    dispatchEvent: () => true,
  };
  const control = {
    ownerDocument,
    scrollIntoView: () => {},
    setAttribute: () => {},
    removeAttribute: () => {},
    click: () => { nativeClicks += 1; },
  };
  const context = { control, document: ownerDocument, CustomEvent: class { constructor(name, init) { this.type = name; this.detail = init.detail; } }, Date, Math };
  vm.runInNewContext(`${source.slice(start, end)}; activateControl(control);`, context);
  assert.equal(nativeClicks, 1);
});

test("acknowledged MAIN-world control activation never double-clicks natively", () => {
  const start = source.indexOf("function activateControl(control)");
  const end = source.indexOf("function describeControl", start);
  const listeners = new Map();
  let nativeClicks = 0;
  const ownerDocument = {
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
    dispatchEvent: (event) => {
      listeners.get("acxxel-gem-control-clicked")?.({ detail: { clickId: event.detail.clickId, clicked: true } });
      return true;
    },
  };
  const control = {
    ownerDocument,
    scrollIntoView: () => {},
    setAttribute: () => {},
    removeAttribute: () => {},
    click: () => { nativeClicks += 1; },
  };
  const context = { control, document: ownerDocument, CustomEvent: class { constructor(name, init) { this.type = name; this.detail = init.detail; } }, Date, Math };
  vm.runInNewContext(`${source.slice(start, end)}; activateControl(control);`, context);
  assert.equal(nativeClicks, 0);
});


test("closes GeM's multiplication-sign popup button without losing history", async () => {
  const start = source.indexOf("async function closeModal");
  const end = source.indexOf("async function historyFor", start);
  const button = { innerText: "\u00d7", getAttribute: () => null };
  let clicked = false;
  const modal = { querySelectorAll: () => [button] };
  const context = {
    modal, text: (node) => node.innerText, visible: () => true,
    activateControl: (node) => { assert.equal(node, button); clicked = true; },
    document: { contains: () => false }, sleep: async () => {},
  };
  vm.runInNewContext(`${source.slice(start, end)}; result = closeModal(modal);`, context);
  assert.equal(await context.result, true);
  assert.equal(clicked, true);
});

test("reads September 10 evaluation history with wrapped time and empty reason", () => {
  const dateStart = source.indexOf("function dateFrom");
  const dateEnd = source.indexOf("function isValidDisqualificationDate", dateStart);
  const start = source.indexOf("function historyRows");
  const end = source.indexOf("async function waitForHistoryRows", start);
  const cells = ["2026-09-10\n10:46:47", "Disqualified", "", "Documents not appropriate"]
    .map((innerText) => ({ innerText }));
  const modal = { querySelectorAll: () => [{ querySelectorAll: () => cells }] };
  const context = {
    modal, text: (node) => node.innerText.replace(/\s+/g, " ").trim(), visible: () => true,
  };
  vm.runInNewContext(`${source.slice(dateStart, dateEnd)}; ${source.slice(start, end)}; rows = historyRows(modal);`, context);
  assert.equal(context.rows.length, 1);
  assert.equal(context.rows[0].status, "Disqualified");
  assert.equal(context.rows[0].reason, "");
  assert.equal(context.rows[0].comment, "Documents not appropriate");
  const date = new Date(context.rows[0].date_time);
  assert.deepEqual([date.getFullYear(), date.getMonth()+1, date.getDate(), date.getHours(), date.getMinutes()], [2026,9,10,10,46]);
  assert.equal(retentionResult('new Date(2026,8,10,10,46,47)', 'new Date(2026,8,19,11)').result, true);
});


async function runDisqualifiedScenario({ unread = 0, saveFails = 0, pages = 1, continuePages = false } = {}) {
  const start = source.indexOf('async function scanAllPages(resume = null)');
  const end = source.indexOf('\n  const OPPORTUNITY_PRODUCTS', start);
  assert.ok(end > start);
  let reads = 0, saves = 0, advances = 0;
  let currentPage = 1;
  const events = [];
  const card = { bidNo: 'GEM/2026/B/7782662' };
  const nextCard = { bidNo: 'GEM/2026/B/9999999' };
  const context = {
    syncing: false, activeScanType: '', stopRequested: false, pauseRequested: false, disqualifiedScanMode: 'disqualified',
    progress: async (status, message, extra) => events.push({ status, message, ...extra }),
    applyCompleteBidListFilter: async () => {}, sleep: async () => {},
    sessionStorage: { setItem: () => {}, removeItem: () => {}, getItem: () => null },
    stopIfRequested: () => {}, waitWhilePaused: async () => {},
    waitForBidCards: async () => [currentPage === 1 ? card : nextCard], paginationTotalPages: () => pages,
    disqualifiedSaveSummary: () => 'summary', isValidDisqualificationDate: () => true,
    extractPage: async (callback, processed) => {
      const activeCard = currentPage === 1 ? card : nextCard;
      if (processed.has(activeCard.bidNo)) return;
      reads++;
      await callback({ bid_no: activeCard.bidNo, evaluation_read: currentPage > 1 || reads > unread,
        is_disqualified: true, disqualified_at: '2026-09-10T10:46:47Z' }, 1, 1);
    },
    runtimeMessage: async () => {
      saves++;
      return saves <= saveFails ? { saved: 0, rejections: [{ reason: 'temporary failure' }] }
        : { saved: 1, created: 0, updated: 1, frontendVisible: true };
    },
    advancePageWithRecovery: async () => {
      advances++;
      if (continuePages && currentPage < pages) { currentPage++; return { advanced: true }; }
      return { advanced: false, reason: 'end' };
    },
  };
  vm.runInNewContext(`${source.slice(start, end)}; task = scanAllPages();`, context);
  let error;
  try { await context.task; } catch (caught) { error = caught; }
  return { events, reads, saves, advances, error };
}

async function runCombinedScenario({ clarificationFails = 0, resume = null } = {}) {
  const start = source.indexOf('async function scanAllPages(resume = null)');
  const end = source.indexOf('\n  const OPPORTUNITY_PRODUCTS', start);
  assert.ok(start > 0 && end > start);
  const bidNo = 'GEM/2026/B/7782662';
  const events = [];
  const saves = [];
  let clarificationAttempts = 0;
  const context = {
    syncing: false, activeScanType: '', stopRequested: false, pauseRequested: false, disqualifiedScanMode: 'combined',
    listScanPartsDone: new Set(), resume,
    progress: async (status, message, extra) => events.push({ status, message, ...extra }),
    applyCompleteBidListFilter: async () => {}, sleep: async () => {},
    sessionStorage: { setItem: () => {}, removeItem: () => {}, getItem: () => null },
    stopIfRequested: () => {}, waitWhilePaused: async () => {},
    waitForBidCards: async () => [{ bidNo }], paginationTotalPages: () => 1,
    disqualifiedSaveSummary: () => 'summary', isValidDisqualificationDate: () => true,
    // Mirrors extractCombinedPage: a half already saved is not read again.
    extractCombinedPage: async (callback, processed) => {
      if (processed.has(bidNo)) return;
      const done = context.listScanPartsDone;
      await callback({
        bid_no: bidNo,
        disqualified: done.has(`d:${bidNo}`) ? null
          : { bid_no: bidNo, evaluation_read: true, is_disqualified: true, disqualified_at: '2026-09-10T10:46:47Z' },
        clarification: done.has(`c:${bidNo}`) ? null
          : { bid_no: bidNo, has_clarification: true, is_pending: true, clarification_status: 'Pending Clarification' },
      }, 1, 1);
    },
    runtimeMessage: async ({ type }) => {
      if (type === 'SAVE_GEM_CLARIFICATIONS' && ++clarificationAttempts <= clarificationFails) {
        return { saved: 0, rejections: [{ reason: 'temporary failure' }] };
      }
      saves.push(type);
      return { saved: 1, created: 1, updated: 0, frontendVisible: true };
    },
    advancePageWithRecovery: async () => ({ advanced: false, reason: 'end' }),
  };
  vm.runInNewContext(`${source.slice(start, end)}; task = scanAllPages(resume);`, context);
  let error;
  try { await context.task; } catch (caught) { error = caught; }
  return { events, saves, error, partsDone: context.listScanPartsDone, bidNo };
}

test('combined scan saves both the disqualification and the clarification of a bid in one pass', async () => {
  const run = await runCombinedScenario();
  assert.equal(run.error, undefined);
  assert.deepEqual([...run.saves].sort(), ['SAVE_GEM_BID_RESULTS', 'SAVE_GEM_CLARIFICATIONS']);
  assert.equal(run.events.at(-1).status, 'complete');
  assert.equal(run.events.at(-1).saved, 2);
  assert.equal(run.events.at(-1).checked, 1);
});

test('combined scan: a failed clarification keeps the bid pending; a retry saves only that half', async () => {
  const first = await runCombinedScenario({ clarificationFails: 3 });
  assert.ok(first.error, 'the scan must not report complete while a half is unsaved');
  assert.deepEqual(first.saves, ['SAVE_GEM_BID_RESULTS']);
  const last = first.events.at(-1);
  assert.equal(last.status, 'failed');
  assert.equal(last.pending.length, 1);
  assert.match(last.pending[0].reason, /^Clarification: /);
  assert.equal(first.partsDone.has(`d:${first.bidNo}`), true);
  assert.equal(first.partsDone.has(`c:${first.bidNo}`), false);

  const retry = await runCombinedScenario({ resume: { page: 1, partsDone: [...first.partsDone] } });
  assert.equal(retry.error, undefined);
  assert.deepEqual(retry.saves, ['SAVE_GEM_CLARIFICATIONS']);
  assert.equal(retry.events.at(-1).status, 'complete');
});

test('the popup has one button for the disqualified and clarification scans', () => {
  const popupHtml = fs.readFileSync(path.join(__dirname, 'bid_project_part B', 'popup.html'), 'utf8');
  const popupJs = fs.readFileSync(path.join(__dirname, 'popup.js'), 'utf8');
  assert.match(popupHtml, /id="sync-bids"[^>]*>Scan Disqualified \+ Clarification</);
  assert.doesNotMatch(popupHtml, /sync-clarifications/);
  assert.match(popupJs, /startListScan\("combined"\)/);
});

test('retains unread technical status for a later pass without hammering GeM', async () => {
  const run = await runDisqualifiedScenario({ unread: 1 });
  assert.ok(run.error);
  assert.equal(run.reads, 1);
  assert.equal(run.saves, 0);
  assert.equal(run.events.at(-1).checked, 1);
  assert.equal(run.events.at(-1).saved, 0);
  assert.equal(run.events.at(-1).status, 'failed');
  assert.equal(run.events.at(-1).pending.length, 1);
});

test('retries unconfirmed API saves and only counts the confirmed save', async () => {
  const run = await runDisqualifiedScenario({ saveFails: 2 });
  assert.equal(run.saves, 3);
  assert.equal(run.events.at(-1).saved, 1);
  assert.equal(run.events.at(-1).checked, 1);
});

test('persistent unread status stays pending while remaining pages are scanned', async () => {
  const run = await runDisqualifiedScenario({ unread: 99 });
  assert.equal(run.reads, 1);
  assert.equal(run.advances, 1);
  assert.ok(run.error);
  assert.equal(run.events.at(-1).status, 'failed');
  assert.equal(run.events.at(-1).pending[0].bidNo, 'GEM/2026/B/7782662');
  assert.equal(run.events.some((event) => event.status === 'complete'), false);
});

test('missing pagination reloads the same tab with resumable disqualified progress', () => {
  const start = source.indexOf('async function scanAllPages(resume = null)');
  const end = source.indexOf('\n  const OPPORTUNITY_PRODUCTS', start);
  const scan = source.slice(start, end);
  assert.match(scan, /acxxelDisqualifiedResume/);
  assert.match(scan, /page:\s*resumePage/);
  assert.match(scan, /pending:\s*\[\.\.\.pending\.values\(\)\]/);
  assert.match(scan, /reloadAndResumeDisqualifiedScan/);
  assert.match(source, /sessionStorage\.setItem\("acxxelDisqualifiedResume"[\s\S]*location\.reload\(\)/);
  assert.match(source, /scanAllPages\(disqualifiedResume\)/);
});

test('temporary GeM server banners retry the current page without ending the full scan', () => {
  const start = source.indexOf('async function scanAllPages(resume = null)');
  const end = source.indexOf('\n  const OPPORTUNITY_PRODUCTS', start);
  const scan = source.slice(start, end);
  assert.match(scan, /reason === "gem-server-error"/);
  assert.match(scan, /resumePage = retryCurrentPage \? page : page \+ 1/);
  assert.match(scan, /serverRecoveryAttempts < MAX_SERVER_RECOVERY_ATTEMPTS/);
  assert.match(scan, /seenBidNos: \[\.\.\.seen\]/);
});

test('disqualified recovery reapplies the three exact GeM filters from the supplied screenshot', () => {
  const start = source.indexOf('async function applyCompleteBidListFilter');
  const end = source.indexOf('async function autoStartAfterLogin', start);
  const filter = source.slice(start, end);
  assert.match(filter, /Bids\/RAs Already Submitted\/Participated/);
  assert.match(filter, /All Bid\/RAs/);
  assert.match(filter, /Technical Evaluated/);
  assert.match(filter, /Ongoing Bids Available For Participation[\s\S]*false/);
  assert.match(filter, /Financial Evaluated[\s\S]*false/);
  assert.match(filter, /Required GeM filter changed while loading results/);
});

test('a successful restored page resets the automatic GeM recovery budget', () => {
  const start = source.indexOf('async function scanAllPages(resume = null)');
  const end = source.indexOf('\n  const OPPORTUNITY_PRODUCTS', start);
  const scan = source.slice(start, end);
  assert.match(source, /const MAX_SERVER_RECOVERY_ATTEMPTS = 8/);
  assert.match(scan, /serverRecoveryAttempts = 0/);
  assert.match(scan, /did not render saved page[\s\S]*reloadAndResumeDisqualifiedScan/);
});

test('saved-page recovery fast-forwards with real pagination when GeM ignores the direct hash route', () => {
  const start = source.indexOf('async function restoreSavedPage(');
  const end = source.indexOf('async function reloadAndResumeDisqualifiedScan', start);
  const scan = source.slice(start, end);
  assert.match(source, /await restoreSavedPage\(page, firstPageSignature/);
  assert.match(scan, /const jump = await jumpToSavedPage\(page, firstPageSignature/);
  assert.match(scan, /restored = await waitForPageChange\(jumpSignature, 20000\)/);
  assert.match(scan, /let cursorPage = jumpPage;/);
  assert.match(scan, /while \(cursorPage < page\)/);
  assert.match(scan, /advancePageWithRecovery\(cursorSignature, cursorPage\)/);
  assert.match(scan, /without rescanning earlier pages/);
});

test('intentional reload recovery has a distinct progress state', () => {
  const start = source.indexOf('async function reloadAndResumeDisqualifiedScan');
  const end = source.indexOf('const MAX_PAGINATION_RECOVERY_ATTEMPTS', start);
  assert.match(source.slice(start, end), /progress\("recovering"/);
});

test('manual Retry Sync / Retry Scan passes its saved-page payload into the scanner', () => {
  assert.match(source, /runner\(message\.resume \|\| null\)/);
});

test('Bid To Be Participated scan recovers from GeM errors like the disqualified scan', () => {
  const start = source.indexOf('async function scanOpportunityPages(resume = null)');
  const end = source.indexOf('async function waitForBidCards', start);
  const scan = source.slice(start, end);
  assert.match(scan, /await restoreSavedPage\(page, firstPageSignature/);
  assert.match(scan, /reloadAndResumeOpportunityScan\(/);
  assert.match(scan, /serverRecoveryAttempts < MAX_SERVER_RECOVERY_ATTEMPTS/);
  assert.match(scan, /catch \(paginationError\)[\s\S]*reloadOrFail\(page \+ 1/);
  assert.match(scan, /opportunityRetryState = \(\) => resumeState\(\)/);
  // Several ticked categories ("5 selected") are all restored after a reload,
  // and an unreadable selection is never reloaded away.
  assert.match(scan, /categoryQueries: currentCategoryQueries\(\)/);
  assert.match(scan, /await selectOpportunityCategories\(categoryQueries\)/);
  assert.match(scan, /if \(!currentCategoryQueries\(\)\.length\) \{\s*throw/);
});

test('a transient GeM error while bid cards are still loading reloads and resumes instead of hard-failing', () => {
  const start = source.indexOf('async function scanAllPages(resume = null)');
  const end = source.indexOf('\n  const OPPORTUNITY_PRODUCTS', start);
  const scan = source.slice(start, end);
  // The empty-cards branch (both the initial page restore and the main scan
  // loop) must check gemTransientErrorMessage() and reload before falling
  // back to the unrecoverable "did not load" error.
  const emptyCardsBranches = [...scan.matchAll(/if \(!(?:firstPageSignature|cards\.length)\) \{[\s\S]*?\n( {8}| {10})\}/g)];
  assert.equal(emptyCardsBranches.length, 2);
  for (const [branch] of emptyCardsBranches) {
    assert.match(branch, /gemTransientErrorMessage\(\)/);
    assert.match(branch, /reloadAndResumeDisqualifiedScan/);
    assert.match(branch, /serverRecoveryAttempts \+ 1/);
  }
});

test('waitForBidCards gives up immediately on a transient GeM error instead of spinning to timeout', () => {
  const start = source.indexOf('async function waitForBidCards');
  const end = source.indexOf('\n  async function applyTechnicalEvaluatedFilter', start);
  const fn = source.slice(start, end);
  assert.match(fn, /if \(gemTransientErrorMessage\(\)\) return \[\];/);
});

test('a disabled Next button cannot complete a scan before known pages finish', async () => {
  const run = await runDisqualifiedScenario({ pages: 9 });
  assert.ok(run.error);
  assert.equal(run.events.at(-1).status, 'failed');
  assert.match(run.error.message, /at least 9 pages/);
});


test('recognizes explicit pending technical statuses without treating bid-level Evaluation as a result', () => {
  const start = source.indexOf('function visibleTechnicalStatus');
  const end = source.indexOf('async function revealBidResult', start);
  for (const [raw, expected] of [
    ['Technical Status: Not Evaluated', 'Not Evaluated'],
    ['Technical Status: Under Evaluation', 'Under Evaluation'],
    ['Technical Status: Pending', 'Pending'],
    ['Technical Status: Evaluated', 'Evaluated'],
    ['Status: Evaluation Bid/RA Status: Active', ''],
    ['Technical Status: Disqualified', 'Disqualified'],
  ]) {
    const context = { card: { querySelectorAll: () => [] }, text: () => raw, visible: () => true };
    vm.runInNewContext(`${source.slice(start, end)}; result = visibleTechnicalStatus(card);`, context);
    assert.equal(context.result, expected);
  }
});

test('treats an RA number as part of its original bid card instead of a separate bid', () => {
  const start = source.indexOf('const normalizeBidNo');
  const end = source.indexOf('const GEM_REMOTE_ACTION_INTERVAL_MS', start);
  assert.ok(start >= 0 && end > start, 'bid-number helpers must remain discoverable');
  const context = { BID_PATTERN: /GEM\s*\/\s*\d{4}\s*\/\s*[A-Z]+\s*\/\s*\d+/i };
  vm.runInNewContext(
    `${source.slice(start, end)}; result = originalBidNumbers(`
      + `'Bid No.: GEM/2026/B/7587381 RA NO: GEM/2026/R/742461');`,
    context,
  );
  assert.deepEqual([...context.result], ['GEM/2026/B/7587381']);
});

test('current card discovery ignores standalone RA numbers', () => {
  const start = source.indexOf('function currentCards');
  const end = source.indexOf('function bidPageDiagnostics', start);
  const currentCards = source.slice(start, end);
  assert.match(currentCards, /if \(!isOriginalBidNo\(bidNo\)\)/);
  assert.match(currentCards, /originalBidNumbers\(text\(element\)\)/);
});

test('disqualified tracking only trusts the technical status printed on each list card', () => {
  const start = source.indexOf('async function extractPage');
  const end = source.indexOf('function enabled', start);
  const extract = source.slice(start, end);
  assert.match(extract, /const listedStatus = visibleTechnicalStatus\(currentCard\)/);
  assert.doesNotMatch(extract, /await revealBidResult/);
  assert.match(extract, /const isDisqualified = evaluation\.read && \/disqualified\/i\.test\(evaluation\.status\)/);
});


test('unread first-page bid does not prevent later-page saves and remains in final pending list', async () => {
  const run = await runDisqualifiedScenario({ unread: 99, pages: 2, continuePages: true });
  assert.equal(run.saves, 1);
  assert.equal(run.events.at(-1).saved, 1);
  assert.equal(run.events.at(-1).checked, 2);
  assert.equal(run.events.at(-1).status, 'failed');
  assert.equal(run.events.at(-1).pending.length, 1);
  assert.equal(run.events.at(-1).pending[0].bidNo, 'GEM/2026/B/7782662');
  assert.equal(run.events.at(-1).pending[0].page, 1);
});

test("completed opportunity scans re-check saved bids for a later corrigendum", () => {
  const start = source.indexOf("async function recheckSavedCorrigenda");
  const end = source.indexOf("async function selectLatestBidSort", start);
  const recheck = source.slice(start, end);
  assert.match(recheck, /GET_CORRIGENDUM_PENDING/);
  assert.match(recheck, /filter\(\(bidNo\) => !skipBids\[bidNo\]\)/);
  assert.match(recheck, /if \(result\.has_corrigendum\) \{[\s\S]*MARK_GEM_CORRIGENDUM/);
  // The search box must be emptied even when the re-check stops midway.
  assert.match(recheck, /finally \{[\s\S]*submitBidSearch\(current, ""\)/);

  const scanStart = source.indexOf("async function scanOpportunityPages");
  const scan = source.slice(scanStart, source.indexOf("async function waitForBidCards", scanStart));
  assert.ok(scan.indexOf("mergeKnownBids(knownBids, runBids, Date.now(), rejectedLog)") < scan.indexOf("recheckSavedCorrigenda(runBids"));
  assert.ok(scan.indexOf("recheckSavedCorrigenda(runBids") < scan.indexOf('"complete"'));
});

test("an unreadable GeM bid PDF skips only that bid instead of failing the scan", () => {
  const start = source.indexOf("async function opportunityFromBidDetail");
  const detail = source.slice(start, source.indexOf("async function selectLatestBidSort", start));
  const skip = detail.match(/if \((\/.*\/i)\.test\(message\)\) \{\s*return \{ reject: "detail" \}/);
  assert.ok(skip, "detail skip rule must remain discoverable");
  const pattern = eval(skip[1]);
  for (const message of [
    "GeM bid document could not be read.",
    "GeM bid document is not a PDF.",
    "GeM bid document returned HTTP 502.",
    "GeM bid document is larger than 15 MB.",
  ]) assert.ok(pattern.test(message), message);
  // An expired session must still stop the scan with a clear message.
  assert.ok(detail.indexOf("HTTP\s+(?:401|403)") < detail.indexOf("could not be read"));
});


test('server banner exits local retries immediately so the caller can reload', async () => {
  const start = source.indexOf('async function advancePageWithRecovery');
  const end = source.indexOf('async function scanAllPages', start);
  let requests = 0, waits = 0, retries = 0;
  const context = {
    MAX_PAGINATION_RECOVERY_ATTEMPTS: 4, stopIfRequested() {},
    advancePage: async () => { requests++; return { advanced: false, reason: 'gem-server-error' }; },
    waitForPageChange: async () => { waits++; return false; },
    sleep: async () => {}, onRetry: async () => { retries++; },
  };
  vm.runInNewContext(`${source.slice(start, end)}; task = advancePageWithRecovery('old', 6, onRetry);`, context);
  await assert.rejects(context.task, (error) => error.reason === 'gem-server-error');
  assert.equal(requests, 1);
  assert.equal(waits, 0);
  assert.equal(retries, 0);
});

test('a late pagination response succeeds without clicking Next again', async () => {
  const start = source.indexOf('async function advancePageWithRecovery');
  const end = source.indexOf('async function scanAllPages', start);
  let requests = 0;
  const context = {
    MAX_PAGINATION_RECOVERY_ATTEMPTS: 4, stopIfRequested() {},
    advancePage: async () => { requests++; return { advanced: false, reason: 'stuck' }; },
    waitForPageChange: async () => true, sleep: async () => {},
  };
  vm.runInNewContext(`${source.slice(start, end)}; task = advancePageWithRecovery('old', 6);`, context);
  assert.equal((await context.task).advanced, true);
  assert.equal(requests, 1);
});

test('saved-page recovery jumps via numbered page links instead of Next-by-Next', async () => {
  const start = source.indexOf('async function jumpToSavedPage');
  const end = source.indexOf('async function waitForPageChange', start);
  assert.ok(start >= 0 && end > start);
  // Simulated GeM pager: 40 pages, shows current +/-2 plus the edge pages.
  let current = 1;
  const clicks = [];
  const context = {
    activePageNumber: () => current,
    requestBridgePageSelect: () => false,
    paginationPageLinks: () => {
      const pages = new Set([1, 2, 39, 40]);
      for (let p = current - 2; p <= current + 2; p += 1) if (p >= 1 && p <= 40) pages.add(p);
      pages.delete(current);
      return [...pages].map((page) => ({ page, node: { page } }));
    },
    waitForGemRemoteActionSlot: async () => {},
    activateControl: (node) => { clicks.push(node.page); current = node.page; },
    waitForPageChange: async () => true,
    waitForBidCards: async () => [{ bidNo: `p${current}` }],
    stopIfRequested: () => {},
    gemTransientErrorMessage: () => '',
  };
  vm.runInNewContext(`${source.slice(start, end)}; run = (page) => jumpToSavedPage(page, 'p1', null);`, context);
  const result = await context.run(6);
  assert.equal(result.restored, true);
  assert.equal(result.current, 6);
  assert.deepEqual(clicks, [3, 5, 6]);
  current = 1; clicks.length = 0;
  const far = await context.run(38);
  assert.equal(far.restored, true);
  assert.deepEqual(clicks, [39, 38]);
});

function cardReject(cardText) {
  const cardStart = source.indexOf("const OPPORTUNITY_CARD_ITEM_NAMES");
  const cardEnd = source.indexOf("function opportunityCardStartDate", cardStart);
  const productsStart = source.indexOf("const OPPORTUNITY_PRODUCTS");
  const productsEnd = source.indexOf("const OPPORTUNITY_CATEGORIES", productsStart);
  assert.ok(cardStart >= 0 && cardEnd > cardStart && productsStart >= 0 && productsEnd > productsStart);
  const context = {
    cardText,
    text: (node) => String(node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim(),
    NO_MINIMUM_QUANTITY_PRODUCTS: new Set(["printer", "workstation"]),
  };
  vm.runInNewContext(
    `${source.slice(productsStart, productsEnd)}; ${source.slice(cardStart, cardEnd)}; result = opportunityCardReject({ innerText: cardText });`,
    context,
  );
  return context.result;
}

test('the seller-list card rules out only bids it can prove ineligible', () => {
  const card = (items, quantity) => `BID NO: GEM/2026/B/8146949 Items: ${items} Quantity: ${quantity} Department Name And Address: Ministry of Defence`;
  // Eligible-looking or unclear cards are left to the detail read.
  assert.equal(cardReject(card("Entry and Mid Level Desktop Co...", 8)), "");
  assert.equal(cardReject(card("High End Desktop Computer", 25)), "");
  assert.equal(cardReject(card("Advanced Desktops", 25)), "");
  assert.equal(cardReject(card("Advanced Deskto...", 25)), "");
  assert.equal(cardReject(card("A4 and Legal Size Multifunction Printer (MFP)", 1)), "");
  assert.equal(cardReject(card("Fixed Computer Workstation (V2)", 2)), "");
  assert.equal(cardReject(card("All in...", 2)), "");
  assert.equal(cardReject("BID NO: GEM/2026/B/1 Department Name And Address: X"), "");
  // A list GeM cut short may hide more items (a bunch): never decided here
  // (GEM/2026/B/8396655 was a bunch rejected as quantity below 5).
  assert.equal(cardReject(card("All in One Personal Computers,...", 2)), "");
  assert.equal(cardReject(card("Entry and Mid Level Desktop Co...", 2)), "");
  assert.equal(cardReject(card("Entry and Mid Level Laptop - N...", 50)), "");
  assert.equal(cardReject(card("Line Interactive UPS With AVR (V2),Online UPS (≤10 KVA) With...", 2)), "");
  // Provable rejects.
  assert.equal(cardReject(card("Entry and Mid Level Desktop Computer", 2)), "quantity");
  assert.equal(cardReject(card("All in One Personal Computers", 3)), "quantity");
  assert.equal(cardReject(card("Laptop - Notebook", 50)), "product");
  assert.equal(cardReject(card("Laptop - Notebook,Tablet Computer", 50)), "product");
  assert.equal(cardReject(card("Line Interactive UPS With AVR (V2)", 50)), "product");
  assert.equal(cardReject(card("Laptop - Notebook,Line Interactive UPS With AVR (V2)", 2)), "product");
  // A bunch with one of our products and others may be schedule-wise, which
  // only the bid's PDF tells, so it is read from the detail.
  assert.equal(cardReject(card("Entry and Mid Level Desktop Computer,Laptop - Notebook", 50)), "");
  assert.equal(cardReject(card("Interactive Panels with CPU,Entry and Mid Level...", 2)), "");
  // A bunch of our products and UPS is read from the detail, at any quantity.
  assert.equal(cardReject(card("All In One Personal Computers,A4 and Lega...", 2)), "");
  assert.equal(cardReject(card("All In One Personal Computers,Line Intera...", 1)), "");
});

test('an unfinished Bid To Be Participated scan is continued by the next scan', () => {
  const start = source.indexOf('async function scanOpportunityPages(resume = null)');
  const end = source.indexOf('async function waitForBidCards', start);
  const scan = source.slice(start, end);
  assert.match(scan, /unfinishedScans\[categoryKey\]/);
  assert.match(scan, /await restoreSavedPage\(target, signature/);
  assert.match(scan, /page: Math\.max\(page \+ 1, jumpTarget\)/);
  assert.match(scan, /await saveUnfinished\(true\)/);
  assert.match(scan, /const cardReject = opportunityCardReject\(card\)/);
});

function clarificationSummaryFor(rows, cardStatus = '') {
  const dateStart = source.indexOf('function dateFrom');
  const dateEnd = source.indexOf('function isValidDisqualificationDate', dateStart);
  const start = source.indexOf('function clarificationSummary');
  const end = source.indexOf('async function extractClarificationPage', start);
  assert.ok(dateStart >= 0 && start > 0 && end > start, 'clarification helpers must remain discoverable');
  const context = { rows, cardStatus };
  vm.runInNewContext(
    `${source.slice(dateStart, dateEnd)}${source.slice(start, end)}; result = clarificationSummary(rows, cardStatus);`,
    context,
  );
  return context.result;
}

test('a clarification without a seller response is pending, dated by its latest row', () => {
  const result = clarificationSummaryFor([
    { 'Sought On': '2026-10-20 10:00', Query: 'Upload OEM authorisation', Response: 'Uploaded' },
    { 'Sought On': '2026-11-02 11:30', Query: 'Upload datasheet', Response: '' },
  ]);
  assert.equal(result.is_pending, true);
  assert.equal(result.clarification_status, 'Pending Clarification');
  assert.equal(new Date(result.clarification_at).getDate(), 2);
});

test('answered clarifications are not pending unless GeM still shows a pending status', () => {
  const answered = [{ 'Sought On': '2026-11-02 11:30', Query: 'Upload datasheet', Response: 'Uploaded' }];
  assert.equal(clarificationSummaryFor(answered).is_pending, false);
  assert.equal(clarificationSummaryFor(answered).clarification_status, 'Clarification Submitted');
  assert.equal(clarificationSummaryFor(answered, 'Pending Clarification').is_pending, true);
});

// Minimal element tree, enough for clarificationRows (tables, rows, cells).
function fakeElement(tagName, children = []) {
  const node = {
    tagName: tagName.toUpperCase(),
    children: [],
    parentElement: null,
    get textContent() {
      return typeof this.ownText === 'string' ? this.ownText : this.children.map((child) => child.textContent).join(' ');
    },
    get previousElementSibling() {
      const siblings = this.parentElement ? this.parentElement.children : [];
      return siblings[siblings.indexOf(this) - 1] || null;
    },
    descendants() {
      return this.children.flatMap((child) => [child, ...child.descendants()]);
    },
    querySelectorAll(selector) {
      if (selector === ':scope > th, :scope > td') return this.children.filter((child) => ['TH', 'TD'].includes(child.tagName));
      return this.descendants().filter((child) => child.tagName === selector.toUpperCase());
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
  };
  for (const child of children) {
    const element = typeof child === 'string' ? Object.assign(fakeElement('span'), { ownText: child }) : child;
    element.parentElement = node;
    node.children.push(element);
  }
  return node;
}

function clarificationRowsFor(modal) {
  const start = source.indexOf('function requestHeadingFor');
  const end = source.indexOf('async function clarificationPopupRows', start);
  assert.ok(start > 0 && end > start, 'clarification row parser must remain discoverable');
  const textHelper = source.match(/const text = \(node\) => .*\n/)[0];
  const context = { modal };
  vm.runInNewContext(
    `${textHelper}${source.slice(start, end)}; result = clarificationRows(modal);`,
    context,
  );
  return context.result;
}

test('history popup label/value tables become one clarification per request', () => {
  const pair = (label, value) => fakeElement('tr', [fakeElement('th', [label]), fakeElement('td', [value])]);
  const modal = fakeElement('div', [
    fakeElement('div', ['Request No: 1', 'Request Initiated At: 03-11-2026 18:42']),
    fakeElement('table', [
      pair('Type', 'General clarification'),
      pair('Clarification Description', 'Please comply against the letter issued.'),
      pair('Clarification File', 'View file'),
      pair('Status', 'Pending'),
    ]),
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(clarificationRowsFor(modal))), [{
    'Request No': '1',
    'Request Initiated At': '03-11-2026 18:42',
    Type: 'General clarification',
    'Clarification Description': 'Please comply against the letter issued.',
    'Clarification File': 'View file',
    Status: 'Pending',
  }]);
});

test('request details popup keeps its column headings, including the last response date', () => {
  const cells = (tag, values) => fakeElement('tr', values.map((value) => fakeElement(tag, [value])));
  const modal = fakeElement('div', [fakeElement('table', [
    cells('th', ['Clarification Type', 'Request Received On', 'Last date for seller response', 'Clarification Details']),
    cells('td', ['General Clarifications', '03-11-2026 18:42', '05-11-2026 18:42', 'Please comply against the letter issued.']),
  ])]);
  const [row] = JSON.parse(JSON.stringify(clarificationRowsFor(modal)));
  assert.equal(row['Last date for seller response'], '05-11-2026 18:42');
  assert.equal(row['Clarification Type'], 'General Clarifications');
});

function counterOfferHelpers(extra = {}) {
  const start = source.indexOf('const COUNTER_OFFER_LABEL');
  const end = source.indexOf('async function priceMatchFor', start);
  assert.ok(start > 0 && end > start, 'counter offer helpers must remain discoverable');
  const textHelper = source.match(/const text = \(node\) => .*\n/)[0];
  const context = { ...extra };
  vm.runInNewContext(
    `${textHelper}${source.slice(start, end)}; helpers = { counterOfferValue, COUNTER_OFFER_CLOSED, priceMatchRows, closePriceMatchModal, rupees };`,
    context,
  );
  return context.helpers;
}

test('counter offer status is read from the card and only an undecided one is pending', () => {
  const { counterOfferValue, COUNTER_OFFER_CLOSED } = counterOfferHelpers();
  const card = (value) => `BID NO: GEM/2026/B/7333927 Items: High End Desktop Computer Quantity: 7 Technical Status: Qualified Counter Offer Confirmation:${value} Department Name And Address: Ministry of Defence`;
  assert.equal(counterOfferValue('BID NO: GEM/2026/B/1 Items: Desktop Quantity: 7'), null);
  for (const closed of ['Accepted', 'Not Accepted', 'Expired', 'Rejected', 'Duration Ended']) {
    assert.match(counterOfferValue(card(closed)), COUNTER_OFFER_CLOSED, closed);
  }
  for (const open of ['Pending', 'Click here', 'Confirm', '']) {
    assert.doesNotMatch(counterOfferValue(card(open)), COUNTER_OFFER_CLOSED, open);
  }
});

test('Online Price Match rows give the product, our offer and the L1 price in rupees', () => {
  const { priceMatchRows } = counterOfferHelpers();
  const rows = priceMatchRows([
    { 'Product Name': 'Entry and Mid Level Desktop Computer (5)', 'Your offer': '₹ 61000.000', 'L1 price for the item': '₹ 59300' },
    { 'Column 1': 'Advisory : The Price match does not guarantee the award of the contract.' },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].product, 'Entry and Mid Level Desktop Computer (5)');
  assert.equal(rows[0].our_offer, 61000);
  assert.equal(rows[0].l1_price, 59300);
});

test('the price match popup is closed with x / Cancel and never with an accept button', async () => {
  const clicked = [];
  const button = (label, extra = {}) => ({
    textContent: label,
    matches: (selector) => selector === '.close' && extra.close === true,
    ...extra,
  });
  // GeM's order: footer buttons listed first, the header x last.
  const buttons = [
    button('L1 price not accepted', { close: true }),
    button('Accept L1 price', { close: true }),
    button('Cancel'),
    button('×', { close: true }),
  ];
  const modal = { querySelectorAll: () => buttons };
  const { closePriceMatchModal } = counterOfferHelpers({
    visible: () => true,
    activateControl: (node) => clicked.push(node.textContent),
    document: { contains: () => false },
    sleep: async () => {},
    Date,
  });
  assert.equal(await closePriceMatchModal(modal), true);
  assert.deepEqual(clicked, ['Cancel']);
  assert.ok(!clicked.some((label) => /accept/i.test(label)));
});

test("reads My Representations rows, keeping a spanned Bid Section and dropping Read more", () => {
  const start = source.indexOf("const representationCellText");
  const end = source.indexOf("// GeM cuts long representations off", start);
  assert.ok(start >= 0 && end > start, "representation table helpers must remain discoverable");
  const cell = (innerText, tagName = "TD") => ({ innerText, tagName });
  const row = (...cells) => ({ innerText: cells.map((item) => item.innerText).join(" "), querySelectorAll: () => cells });
  const second = cell("Ground 2: Restriction to top 3 IDC brands ...Read more");
  // As in GeM's popup: Bid Section spans both rows, so the second has two cells.
  const rows = [
    row(cell("Bid Section", "TH"), cell("Query/Representation", "TH"), cell("Submitted On", "TH")),
    row(cell("Bid Eligibility Criteria"), cell("Ground 1: Mandatory US/Europe-based certifications...Read more"), cell("17-11-2026 11:20 AM")),
    row(second, cell("17-11-2026 11:20 AM")),
  ];
  const context = {
    text: (node) => String(node?.innerText || node?.textContent || "").replace(/\s+/g, " ").trim(),
    table: { querySelectorAll: () => rows },
    fullText: new Map([[second, "Ground 2: Restriction to top 3 IDC brands, read in full."]]),
  };
  vm.runInNewContext(`${source.slice(start, end)}; result = representationRows(table, fullText);`, context);
  assert.deepEqual(JSON.parse(JSON.stringify(context.result)), [
    { bid_section: "Bid Eligibility Criteria", representation: "Ground 1: Mandatory US/Europe-based certifications", submitted_on: "17-11-2026 11:20 AM" },
    { bid_section: "Bid Eligibility Criteria", representation: "Ground 2: Restriction to top 3 IDC brands, read in full.", submitted_on: "17-11-2026 11:20 AM" },
  ]);
});

test("My Representation scan reads only marked bids and recovers at the same bid", () => {
  const start = source.indexOf("async function scanRepresentationPages");
  const end = source.indexOf("async function reloadAndResumeOpportunityScan", start);
  const scan = source.slice(start, end);
  assert.match(scan, /scanRepresentationPages\(resume = null\)/);
  assert.match(scan, /mode: "representation",\s+page: resumePage/);
  assert.match(scan, /opportunityRetryState = \(\) => resumeState\(\)/);
  assert.match(scan, /failedInARow >= 3[\s\S]*reloadOrFail\(page, failure, failure\)/);
  assert.match(scan, /GET_MARKED_REPRESENTATION_BIDS/);
  assert.match(scan, /findBidBySearch\(bidNo/);
  assert.match(scan, /clearOpportunityCategory\(\)/);
  assert.doesNotMatch(scan, /advancePageWithRecovery/);
  assert.match(source, /resume\.mode === "representation" \? scanRepresentationPages : scanOpportunityPages/);
});

test("All in One PC (V2) is no longer received, alone or in a bunch", () => {
  assert.equal(opportunityResult("All in One PC (V2) (Q2)", "Total Quantity 10").reject, "product");
  assert.equal(opportunityResult("All in One PC (V2) (Q2), Entry and Mid Level Desktop Computer (Q2)", "Total Quantity 10").reject, "product");
  assert.equal(opportunityResult("All In One Personal Computers (Q2)", "Total Quantity 10").product_type, "aio");
});

test("delivery PIN 744104 (Port Blair) is blocked", () => {
  const blocked = require("node:vm").runInNewContext(
    fs.readFileSync(path.join(__dirname, "blocked-pins.js"), "utf8") + "\nACXXEL_BLOCKED_DELIVERY_PINS",
  );
  assert.equal(blocked.has("744104"), true);
  assert.equal(blocked.has("744101"), false);
});
