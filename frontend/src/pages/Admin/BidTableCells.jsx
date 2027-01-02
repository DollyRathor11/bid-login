const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });

export function BidNoCell({ row, className = "" }) {
  return <td className={`${className} whitespace-nowrap`}>
    {row.pdf_url
      ? <a href={row.pdf_url} target="_blank" rel="noreferrer" title="Open/download GeM bid PDF"
        className="font-semibold text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-900">{row.bid_no}</a>
      : <span className="font-semibold text-slate-800">{row.bid_no}</span>}
  </td>;
}

export function DateCell({ value, className = "" }) {
  if (!value) return <td className={`${className} text-slate-400`}>-</td>;
  const date = new Date(value);
  return <td className={`${className} whitespace-nowrap`}>
    <div className="text-sm font-semibold text-slate-800">{dateFormat.format(date)}</div>
    <div className="text-xs text-slate-500">{timeFormat.format(date)}</div>
  </td>;
}

// A bid's End Date; "Date Extended" when GeM moved it later and "Ended" once
// it has passed (Representation pages keep ended bids).
export function EndDateCell({ row, className = "" }) {
  if (!row.end_date) return <td className={`${className} text-slate-400`}>-</td>;
  const date = new Date(row.end_date);
  const before = row.previous_end_date ? new Date(row.previous_end_date) : null;
  const tag = "mt-1 inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset";
  return <td className={className}>
    <div className="whitespace-nowrap text-sm font-semibold text-slate-800">{dateFormat.format(date)}</div>
    <div className="whitespace-nowrap text-xs text-slate-500">{timeFormat.format(date)}</div>
    {date <= new Date()
      ? <span className={`${tag} bg-slate-100 text-slate-600 ring-slate-300`}>Ended</span>
      : row.end_date_extended && <span className={`${tag} bg-emerald-50 text-emerald-700 ring-emerald-200`}
        title={before ? `Earlier End Date: ${dateFormat.format(before)}, ${timeFormat.format(before)}` : "GeM extended this bid"}>Date Extended</span>}
  </td>;
}

export function CorrigendumCell({ row, className = "" }) {
  return <td className={className}>
    {row.has_corrigendum && <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 ring-1 ring-inset ring-red-200">
      <span className="h-1.5 w-1.5 rounded-full bg-red-500" aria-hidden="true" />Corrigendum
    </span>}
  </td>;
}
