const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// The frontend package is ESM, so this classic content script is loaded by hand.
const sandbox = { module: { exports: {} } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "gem-representation-replies.js"), "utf8"), sandbox);
const { parseReplyRows, publishedOn, cardEndDate } = sandbox.module.exports;

const plain = (value) => JSON.parse(JSON.stringify(value));

test("reads section, query and reply, carrying a spanned section", () => {
  assert.deepEqual(plain(parseReplyRows([
    ["section", "Query", "Reply"],
    ["Product/Service specification", "Change the speakers", "Disagree"],
    ["Is the bid generic?", "It is generic"],
    ["", "Third query", "Agreed"],
    ["Terms and Conditions", "Warranty query", ""],
  ])), [
    { section: "Product/Service specification", query: "Change the speakers", reply: "Disagree" },
    { section: "Product/Service specification", query: "Is the bid generic?", reply: "It is generic" },
    { section: "Product/Service specification", query: "Third query", reply: "Agreed" },
  ]);
});

test("ignores a table without Query and Reply columns", () => {
  assert.deepEqual(plain(parseReplyRows([["Bid Section", "Submitted On"], ["a", "b"]])), []);
});

test("reads the End Date on the bid's card in IST", () => {
  assert.equal(cardEndDate("Bid No: GEM/2026/B/1 Start Date: 20-12-2026 9:00 AM End Date: 05-01-2027 2:00 PM"), "2027-01-05T14:00:00+05:30");
  assert.equal(cardEndDate("End Date: 05-01-2027 12:30 AM"), "2027-01-05T00:30:00+05:30");
  assert.equal(cardEndDate("End Date: 05-01-2027 12:30 PM"), "2027-01-05T12:30:00+05:30");
  assert.equal(cardEndDate("Start Date: 20-12-2026 9:00 AMEnd Date: 05-01-2027 2:00 PM"), "2027-01-05T14:00:00+05:30");
  assert.equal(cardEndDate("End Date:"), "");
  assert.equal(cardEndDate("End Date: 45-13-2027 2:00 PM"), "");
});

test("reads the response publication date", () => {
  assert.equal(publishedOn("Bid No: GEM/2025/B/5894420 Response Publication Date: 10-11-2026 04:15 PM section"), "10-11-2026 04:15 PM");
  assert.equal(publishedOn("nothing here"), "");
});

test("a reply is kept even when its query cell is empty", () => {
  const rows = parseReplyRows([
    ["section", "Query", "Reply"],
    ["Terms and Conditions", "", "EMD can be exempt as per rules."],
    ["", "Screen Size", "Already mentioned in ATC"],
  ]);
  assert.deepEqual(plain(rows.map((row) => row.reply)), ["EMD can be exempt as per rules.", "Already mentioned in ATC"]);
});
