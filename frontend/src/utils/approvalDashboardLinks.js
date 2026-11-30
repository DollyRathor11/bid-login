const API = import.meta.env.VITE_API_URL;

export function isBidSearchPreview() {
  return new URLSearchParams(window.location.search).get("from") === "bid-search";
}

export function bidSearchReturnPath() {
  const query = new URLSearchParams(window.location.search).get("q") || "";
  return `/admin-dashboard/bid-search?${new URLSearchParams({ q: query })}`;
}

export function setBidPreviewReadOnly(modal) {
  if (!modal) return;
  for (const input of modal.querySelectorAll("input, textarea")) {
    if (["checkbox", "radio", "file"].includes(input.type)) input.disabled = true;
    else input.readOnly = true;
  }
  for (const select of modal.querySelectorAll("select")) select.disabled = true;
}

export function fetchApprovalBids(product, status) {
  const params = new URLSearchParams(window.location.search);
  if (params.get("from") === "bid-search") {
    if (status !== params.get("status")) return Promise.resolve(Response.json([]));
    const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
    const id = encodeURIComponent(params.get("bid") || "");
    return fetch(`${API}/admin/dashboard/bid-search/${product}/${id}/?format=approval`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  }
  if (params.get("dashboard") !== "1") {
    return fetch(`${API}/${product}-bids/list/?status=${status}&role=admin`);
  }
  const filters = new URLSearchParams({ status, detail: "1" });
  if (params.get("user")) filters.set("user", params.get("user"));
  else if (params.get("analyser")) filters.set("analyser", params.get("analyser"));
  const token = sessionStorage.getItem("token") || localStorage.getItem("token") || "";
  return fetch(`${API}/admin/dashboard/${product}/bids/?${filters}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

