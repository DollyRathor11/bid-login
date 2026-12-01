import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { UPS_API, upsRequest } from "../Ups/upsApi";

const dateFormat = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata",
});

export default function SavedDealerQuotes() {
  const [params] = useSearchParams();
  const page = params.get("page") || "1";
  const [result, setResult] = useState(null);
  const [opening, setOpening] = useState("");
  const [openError, setOpenError] = useState("");
  const data = result?.requestedPage === page ? result.data : null;
  const error = openError || (result?.requestedPage === page ? result.error : "");

  useEffect(() => {
    const controller = new AbortController();
    upsRequest(`admin/dealer-quotes/saved/?${new URLSearchParams({ page })}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setResult({ requestedPage: page, data }); })
      .catch(err => { if (!controller.signal.aborted) setResult({ requestedPage: page, error: err.message }); });
    return () => controller.abort();
  }, [page]);

  async function view(quote) {
    setOpenError("");
    const tab = window.open("about:blank", "_blank");
    if (!tab) { setOpenError("Allow pop-ups to view the saved PDF."); return; }
    tab.opener = null;
    tab.document.body.textContent = "Opening saved PDF...";
    setOpening(quote.id);
    try {
      const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
      const response = await fetch(`${UPS_API}/admin/dealer-quotes/saved/${quote.id}/`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "The saved PDF could not be opened.");
      }
      const pdf = await response.blob();
      if (tab.closed) return;
      const url = URL.createObjectURL(pdf);
      tab.location.replace(url);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) { tab.close(); setOpenError(err.message); }
    finally { setOpening(""); }
  }

  return <section className="mx-auto max-w-5xl space-y-5 p-4 sm:p-6">
    <header className="flex flex-wrap items-center gap-4">
      <Link to="/admin-dashboard/dealer-quotes" className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700">← Back</Link>
      <h1 className="text-xl font-bold text-slate-900">All Saved PDFs</h1>
    </header>
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!data && !error && <p className="text-sm text-slate-600">Loading saved PDFs...</p>}
    {data?.results.length === 0 && <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600">No dealer quote PDFs saved yet.</p>}
    {data?.results.length > 0 && <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-slate-800 text-white"><tr>
          <th scope="col" className="px-4 py-3">Dealer Name</th>
          <th scope="col" className="px-4 py-3">Product</th>
          <th scope="col" className="px-4 py-3">Saved On</th>
        </tr></thead>
        <tbody className="divide-y divide-slate-100">{data.results.map(quote => <tr key={quote.id}>
          <td className="px-4 py-3"><button type="button" onClick={() => view(quote)} disabled={!!opening}
            className="text-left font-semibold text-blue-700 underline underline-offset-2 disabled:opacity-50">
            {opening === quote.id ? "Opening..." : quote.dealer}
          </button></td>
          <td className="px-4 py-3 text-slate-700">{quote.product || "—"}</td>
          <td className="whitespace-nowrap px-4 py-3 text-slate-600">{dateFormat.format(new Date(quote.saved_at))}</td>
        </tr>)}</tbody>
      </table>
    </div>}
    {data?.pages > 1 && <nav aria-label="Saved PDF pages" className="flex items-center justify-center gap-4 text-sm">
      {data.page > 1 && <Link to={`?page=${data.page - 1}`} className="text-blue-700">Previous</Link>}
      <span>Page {data.page} of {data.pages}</span>
      {data.page < data.pages && <Link to={`?page=${data.page + 1}`} className="text-blue-700">Next</Link>}
    </nav>}
  </section>;
}
