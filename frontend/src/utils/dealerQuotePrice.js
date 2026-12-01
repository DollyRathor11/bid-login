const AUTO_PRICE_PRODUCTS = new Set(["desktop", "aio", "workstation"]);
const NO_PRICE = new Set(["", "none", "no", "na", "n/a", "not applicable"]);
const BID_CHARGES = new Set(["freightInstallation_price", "freight_price", "epbg_price"]);

export function quoteComponentPriceProps(quote, selection, price, update, label) {
  if (!quote) return {};
  const active = !NO_PRICE.has(String(selection ?? "").trim().toLowerCase());
  return {
    type: "number",
    min: "0",
    step: "0.01",
    "aria-label": `${label} price`,
    disabled: !active,
    readOnly: !active,
    value: active ? String(price ?? "").replaceAll(",", "") : "",
    onChange: event => update(event.target.value),
  };
}

export function dealerQuoteComponentTotal(product, configuration) {
  if (!AUTO_PRICE_PRODUCTS.has(product)) return null;
  let paise = 0;
  for (const [key, value] of Object.entries(configuration)) {
    if (!key.endsWith("_price") || BID_CHARGES.has(key)) continue;
    const field = key === "screen_price" ? "screen_size" : key.slice(0, -"_price".length);
    const selection = String(configuration[field] ?? "").trim().toLowerCase();
    if (NO_PRICE.has(selection)) continue;
    const amount = Number(String(value ?? "").replaceAll(",", "").trim());
    if (Number.isFinite(amount) && amount > 0) paise += Math.round(amount * 100);
  }
  return paise ? String(paise / 100) : "";
}
