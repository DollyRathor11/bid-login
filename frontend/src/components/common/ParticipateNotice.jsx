// The line above a Step 1 form opened by Participate (useParticipatePrefill).
export default function ParticipateNotice({ notice }) {
  if (!notice) return null;
  const tones = {
    info: "border-sky-200 bg-sky-50 text-sky-800",
    ok: "border-emerald-200 bg-emerald-50 text-emerald-800",
    warn: "border-amber-200 bg-amber-50 text-amber-800",
  };
  return <div className={`mb-4 rounded-lg border p-3 text-sm ${tones[notice.tone]}`}>{notice.text}</div>;
}
