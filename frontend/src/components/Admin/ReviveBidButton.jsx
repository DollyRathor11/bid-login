import { useState } from "react";

const API = import.meta.env.VITE_API_URL || "";

export default function ReviveBidButton({ product, bidId, onRevived }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const revive = async () => {
    setLoading(true);
    setError("");
    try {
      const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
      const response = await fetch(`${API}/admin/dashboard/${product}/bids/${bidId}/revive/`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Unable to revive this bid.");
      onRevived?.();
    } catch (err) {
      setError(err.message || "Unable to revive this bid.");
    } finally {
      setLoading(false);
    }
  };

  return <button type="button" onClick={revive} disabled={loading} title={error || "Return this bid to pending review"}
    className="rounded-md bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">
    {loading ? "Reviving..." : "Revive"}
  </button>;
}
