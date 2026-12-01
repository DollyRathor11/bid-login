import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import DesktopConfig from "../Desktop/User/DesktopConfig";
import AioConfig from "../Aio/User/AioConfig";
import WorkstationConfig from "../Workstation/User/WorkstationConfig";
import PrinterConfig from "../Printer/User/PrinterConfig";
import TonerConfig from "../Toner/User/TonerConfig";
import UpsConfig from "../Ups/UpsConfig";
import { getUpsFields, UPS_API, upsRequest } from "../Ups/upsApi";
import { dealerQuoteComponentTotal } from "../../utils/dealerQuotePrice";
import "./DealerQuote.css";

const PRODUCTS = {
  desktop: ["Desktop", DesktopConfig], aio: ["AIO", AioConfig],
  workstation: ["Workstation", WorkstationConfig], printer: ["Printer", PrinterConfig],
  multifunction_printer: ["Multifunction Printer", PrinterConfig],
  toner: ["Toner", TonerConfig], ups: ["UPS", UpsQuoteConfig],
};
const buttonClass = "rounded-md bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50";
const MODEL_NUMBER_PRODUCTS = new Set(["desktop", "aio", "workstation", "printer", "multifunction_printer"]);

function UpsQuoteConfig({ quote }) {
  const [schema, setSchema] = useState(null);
  const [type, setType] = useState("line_interactive");
  const [configs, setConfigs] = useState({});
  const [modelNumber, setModelNumber] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    upsRequest("ups-bids/schema/", { signal: controller.signal })
      .then(setSchema)
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, []);
  const specs = configs[type] || {};
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const selected = getUpsFields(schema, type, specs).map(field => [field.label, specs[field.key]]);
      await quote.save({ "Model Number": modelNumber, "UPS Type": schema.types[type].label,
        "Capacity Range": specs.capacity_range === "above_10" ? "Above 10 KVA" : specs.capacity_range ? "Up to 10 KVA" : "",
        ...Object.fromEntries(selected) });
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }
  if (!schema) return <p role={error ? "alert" : undefined}>{error || "Loading UPS configuration..."}</p>;
  const change = next => setConfigs(previous => ({ ...previous, [type]: next }));
  return <form onSubmit={submit} className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
    {quote.fields}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <div role="tablist" aria-label="UPS type" className="flex flex-wrap gap-2">
      {Object.entries(schema.types).map(([key, value]) => <button key={key} type="button" role="tab"
        aria-selected={type === key} disabled={saving} onClick={() => setType(key)}
        className={`rounded-lg px-4 py-2 text-sm font-semibold ${type === key ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`}>
        {value.label}
      </button>)}
    </div>
    <UpsConfig schema={schema} type={type} specs={specs} onChange={change} disabled={saving}
      modelNumber={modelNumber} onModelChange={setModelNumber}>
      {schema.types[type].large_fields && <label className="text-sm font-medium text-slate-700">Capacity Range
        <select value={specs.capacity_range || "up_to_10"} disabled={saving} onChange={event => change({ capacity_range: event.target.value })}
          className="mt-1 block w-full rounded border border-slate-300 px-3 py-2">
          <option value="up_to_10">Up to 10 KVA</option><option value="above_10">Above 10 KVA</option>
        </select>
      </label>}
    </UpsConfig>
    {quote.finalPrice(specs)}
    <button type="submit" disabled={saving} className={buttonClass}>{saving ? "Saving..." : "Save to PDF"}</button>
  </form>;
}

export default function DealerQuote() {
  const navigate = useNavigate();
  const { product } = useParams();
  const selected = Object.hasOwn(PRODUCTS, product) ? PRODUCTS[product] : null;
  const [dealer, setDealer] = useState("");
  const [validity, setValidity] = useState("");
  const [saved, setSaved] = useState("");
  const [quotedPrice, setQuotedPrice] = useState("");
  const [modelNumbers, setModelNumbers] = useState({});
  const showModelNumber = MODEL_NUMBER_PRODUCTS.has(product);
  const modelNumber = modelNumbers[product] || "";

  function finalPrice(configuration) {
    const componentTotal = dealerQuoteComponentTotal(product, configuration);
    return <div className="mt-6 flex flex-wrap items-start gap-4">
      {componentTotal !== null && <div className="w-full max-w-sm rounded-lg border border-slate-300 bg-slate-50 p-4">
        <label htmlFor="dealer-total-value" className="block">Total Value (₹)</label>
        <input id="dealer-total-value" type="text" readOnly value={componentTotal || "0"}
          className="mt-1 block w-full px-3 py-2 text-right" />
      </div>}
      <div className="w-full max-w-sm rounded-lg border border-emerald-300 bg-emerald-50 p-4">
        <label htmlFor="dealer-final-price" className="block">Final Price (₹)</label>
        <input id="dealer-final-price" type="number" min="0.01" step="0.01" required
          value={quotedPrice} placeholder="Enter final price"
          onChange={event => setQuotedPrice(event.target.value)}
          className="mt-1 block w-full px-3 py-2 text-right" />
      </div>
    </div>;
  }

  async function save(configuration) {
    setSaved("");
    const quoteConfiguration = showModelNumber
      ? { model_number: modelNumber.trim(), ...configuration }
      : configuration;
    const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
    const response = await fetch(`${UPS_API}/admin/dealer-quotes/`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ product, dealer, validity, final_price: quotedPrice, configuration: quoteConfiguration }),
    });
    if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || "The dealer quote could not be saved.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = `${product}-dealer-quote.pdf`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    setSaved("Quote saved and download started.");
  }

  const fields = <div className="mb-5 grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
    <label className="text-sm font-semibold text-slate-800">Dealer Name
      <input required maxLength={200} value={dealer} onChange={event => setDealer(event.target.value)}
        className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2" />
    </label>
    <label className="text-sm font-semibold text-slate-800">Price Validity
      <input required maxLength={100} value={validity} placeholder="e.g. 30 days" onChange={event => setValidity(event.target.value)}
        className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2" />
    </label>
    {saved && <p role="status" className="text-sm text-green-700 sm:col-span-2">{saved}</p>}
  </div>;

  const modelNumberField = showModelNumber && <label className="block text-sm font-medium text-slate-800">
    <span className="block text-[11px] uppercase text-gray-500">Model Number</span>
      <input type="text" maxLength={150} value={modelNumber} placeholder="Enter model number"
        onChange={event => {
          const value = event.target.value;
          setModelNumbers(previous => ({ ...previous, [product]: value }));
        }}
        className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2" />
  </label>;

  if ((sessionStorage.getItem("role") || localStorage.getItem("role")) !== "admin") return <Navigate to="/" replace />;
  if (product && !selected) return <Navigate to="/admin-dashboard/dealer-quotes" replace />;
  if (selected) {
    const [label, Config] = selected;
    return <main className="min-h-screen bg-slate-50">
      <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <header className="flex flex-wrap items-center gap-4">
          <Link to="/admin-dashboard/dealer-quotes" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">← Back</Link>
          <h1 className="text-xl font-bold text-slate-900">Quote to Dealer · {label}</h1>
        </header>
        <div className="dealer-quote-form">
          <Config key={product} quote={{ fields, modelNumberField, save, finalPrice }} onBack={() => navigate("/admin-dashboard/dealer-quotes")}
            productMode={product === "multifunction_printer" ? "multifunction" : "printer"} />
        </div>
      </div>
    </main>;
  }
  return <section className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
    <h1 className="text-xl font-bold text-slate-900">Quote to Dealer</h1>
    <nav aria-label="Quote products and saved PDFs" className="flex flex-wrap items-center gap-2">
      {Object.entries(PRODUCTS).map(([key, [label]]) => <Link key={key} to={`/admin-dashboard/dealer-quotes/${key}`}
        className="rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:border-blue-400">
        {label}
      </Link>)}
      <Link to="/admin-dashboard/dealer-quotes/saved" className={`ml-auto inline-block ${buttonClass}`}>All Saved PDFs</Link>
    </nav>
  </section>;
}
