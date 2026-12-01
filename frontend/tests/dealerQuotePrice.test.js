import assert from "node:assert/strict";
import test from "node:test";
import { dealerQuoteComponentTotal, quoteComponentPriceProps } from "../src/utils/dealerQuotePrice.js";

test("priced quote configurations sum active components without counting unselected options", () => {
  const form = {
    processor: "Intel", processor_price: "14,000",
    ram: "32 GB", ram_price: "52000.25",
    ssd: "None", ssd_price: "6800",
    freightInstallation: "Yes", freightInstallation_price: "1000",
    screen_size: "24 inch", screen_price: "1200.50",
  };
  for (const product of ["desktop", "aio", "workstation"]) {
    assert.equal(dealerQuoteComponentTotal(product, form), "67200.75");
    assert.equal(dealerQuoteComponentTotal(product, { ram: "8 GB", ram_price: 10 }), "10");
    assert.equal(dealerQuoteComponentTotal(product, { ram: "8 GB", ram_price: 10, processor: "Intel", processor_price: 20 }), "30");
    assert.equal(dealerQuoteComponentTotal(product, { ram: "8 GB", ram_price: 10, hddreturnable: "Yes", hddreturnable_price: "5.50" }), "15.5");
    assert.equal(dealerQuoteComponentTotal(product, { ram: "8 GB", ram_price: 10, hddreturnable: "None", hddreturnable_price: "5.50" }), "10");
  }
});

test("other quote products use manually entered prices", () => {
  for (const product of ["printer", "multifunction_printer", "toner", "ups"]) {
    assert.equal(dealerQuoteComponentTotal(product, {}), null);
  }
});

test("a manual price is added to the live quote total for a selected component", () => {
  const form = { processor: "Intel", processor_price: 20, ram: "8 GB", ram_price: 10, screen_size: "24 inch" };
  const input = quoteComponentPriceProps(true, form.screen_size, form.screen_price, value => { form.screen_price = value; }, "Screen Size");
  assert.equal(input.disabled, false);
  assert.equal(input.value, "");
  input.onChange({ target: { value: "40.50" } });
  assert.equal(dealerQuoteComponentTotal("aio", form), "70.5");
  assert.equal(quoteComponentPriceProps(true, "", 10, () => {}, "Screen Size").disabled, true);
  assert.deepEqual(quoteComponentPriceProps(false, "24 inch", 10, () => {}, "Screen Size"), {});
});
