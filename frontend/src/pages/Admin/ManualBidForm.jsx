import { useState } from "react";

const API = `${import.meta.env.VITE_API_URL}/gem/bid-opportunities/manual/`;

export function fetchManualBids(headers, type = "") {
  return fetch(`${API}?type=${type}`, { headers }).then(response => {
    if (!response.ok) throw new Error("Manual bids could not be loaded.");
    return response.json();
  });
}

export default function ManualBidForm({ documentType, onDocumentTypeChange, onAdded }) {
  const [pdf, setPdf] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    if (!pdf) {
      setError("Choose the bid PDF first.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.set("pdf", pdf);
      body.set("document_type", documentType);
      const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
      const response = await fetch(API, {
        method: "POST",
        body,
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Bid PDF could not be submitted.");
      onAdded(data);
      setPdf(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <form onSubmit={submit} className="ml-auto mt-0 w-full max-w-md rounded-lg border border-slate-200 bg-slate-50 p-2">
    <fieldset disabled={busy} className="flex flex-wrap items-end gap-2">
      <label className="w-32 text-sm font-semibold text-slate-700">Document
        <select value={documentType} onChange={event => onDocumentTypeChange(event.target.value)}
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-sm">
          <option value="bunch">Bunch Bid</option>
          <option value="boq">BOQ</option>
        </select>
      </label>
      <label className="min-w-36 flex-1 text-sm font-semibold text-slate-700">{documentType === "boq" ? "BOQ PDF" : "Bunch Bid PDF"}
        <input required type="file" accept=".pdf,application/pdf" onChange={event => setPdf(event.target.files?.[0] || null)}
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" />
      </label>
      <button type="submit" disabled={busy || !pdf}
        className="rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
        {busy ? "Submitting..." : "Submit"}
      </button>
    </fieldset>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </form>;
}
