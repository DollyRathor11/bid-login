import test from "node:test";
import assert from "node:assert/strict";

import { displayProductName, itemCategory } from "./bidOpportunityCategory.js";

test("shows a bunch of only our categories and UPS as Bunch Bid", () => {
  assert.equal(itemCategory({
    product_type: "aio",
    product_name: "All In One Personal Computers, A4 and Legal Size Multifunction Printer (MFP), Line Interactive UPS with AVR (V2)",
  }), "bunch_bid");
  assert.equal(itemCategory({ product_name: "Laptop, Line Interactive UPS with AVR (V2)" }), "other");
  assert.equal(itemCategory({ product_name: "Interactive Panels with CPU, Entry and Mid Level Desktop Computer" }), "other");
  assert.equal(itemCategory({ product_name: "Line Interactive UPS with AVR (V3), All In One Personal Computers" }), "other");
  assert.equal(itemCategory({
    product_name: "Online UPS (≤10 KVA) Without Battery Conforming To IS 16242 (Part 1), Fixed Computer Workstation",
  }), "bunch_bid");
  assert.equal(itemCategory({ product_name: "Line Interactive UPS with AVR (V2)" }), "other");
});

test("does not treat a legacy false bunch flag on a single printer as Bunch Bid", () => {
  assert.equal(itemCategory({
    product_type: "bunch_bid",
    product_name: "A4 and Legal Size Multifunction Printer (MFP)",
  }), "printer");
});

test("keeps ordinary desktop categories unchanged", () => {
  assert.equal(itemCategory({ product_name: "High End Desktop Computer" }), "high_end_desktop");
  assert.equal(itemCategory({ product_name: "Advanced Desktops" }), "high_end_desktop");
  assert.equal(itemCategory({ product_name: "Entry and Mid Level Desktop Computer" }), "entry_mid_desktop");
  assert.equal(itemCategory({ product_name: "Desktop Computer" }), "other");
});

test("shows an all-approved bunch as Bunch Bid, A3 alone as A3 MFP, A3 in a bunch as Bunch Bid, and rejects PAC Only", () => {
  assert.equal(itemCategory({
    product_name: "All In One Personal Computers, Entry and Mid Level Desktop Computer, A4 and Legal Size Multifunction Printer (MFP)",
  }), "bunch_bid");
  assert.equal(itemCategory({ product_name: "A3 Size Multifunction Printer (MFP)" }), "a3_mfp");
  assert.equal(itemCategory({ product_name: "Scanners (V3)" }), "scanner");
  assert.equal(itemCategory({ product_name: "Wide Format CAD/GIS Plotter Printer" }), "plotter");
  assert.equal(itemCategory({ product_name: "Scanners (V3), High End Desktop Computer" }), "bunch_bid");
  assert.equal(itemCategory({
    product_name: "A3 Size Multifunction Printer (MFP), A4 and Legal Size Multifunction Printer (MFP)",
  }), "bunch_bid");
  assert.equal(itemCategory({
    product_name: "A3 Size Multifunction Printer (MFP), Laptop",
  }), "other");
  assert.equal(itemCategory({
    product_name: "A4 and Legal Size Multifunction Printer (MFP) (Q2) (PAC Only)",
  }), "other");
});


test("shows a schedule-wise bunch with one of our items as Schedule Bids", () => {
  const name = "A3 Size Multifunction Printer (MFP), A4 And Legal Size Multifunction Printer (MFP), Computer Printer (V2)";
  assert.equal(itemCategory({ product_name: name, schedule_wise: true }), "schedule_bid");
  assert.equal(itemCategory({ product_name: name }), "other");
  assert.equal(itemCategory({ product_name: "All In One Personal Computers, Line Interactive UPS with AVR (V2)", schedule_wise: true }), "schedule_bid");
  assert.equal(itemCategory({ product_name: "Laptop, Line Interactive UPS with AVR (V2)", schedule_wise: true }), "other");
  assert.equal(itemCategory({ product_name: "All In One Personal Computers", schedule_wise: true }), "aio_personal_computers");
});

test("shows High End Desktop Computer under GeM's new name", () => {
  assert.equal(displayProductName("High End Desktop Computer (Q2), Office Chair"), "Advanced Desktops (Q2), Office Chair");
  assert.equal(displayProductName("Entry and Mid Level Desktop Computer"), "Entry and Mid Level Desktop Computer");
});

test("All in One PC (V2) is no longer one of ours", () => {
  assert.equal(itemCategory({ product_name: "All in One PC (V2)" }), "other");
  assert.equal(itemCategory({ product_name: "All in One PC (V2), Line Interactive UPS with AVR (V2)" }), "other");
});

test("shows High End Desktop Computer under GeM's new name", () => {
  assert.equal(displayProductName("High End Desktop Computer (Q2), Office Chair"), "Advanced Desktops (Q2), Office Chair");
  assert.equal(displayProductName("Entry and Mid Level Desktop Computer"), "Entry and Mid Level Desktop Computer");
});
