import { extractPrincipalFromToken, getValidIdToken } from "./auth.js";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/+$/, "");
const traceListeners = new Set(), recentTraces = [];
let traceSeq = 0;

export const getApiBaseUrl = () => API_BASE_URL;
export const getRecentApiTraces = () => [...recentTraces];
export function subscribeApiTrace(listener) {
  if (typeof listener !== "function") return () => {};
  traceListeners.add(listener);
  return () => traceListeners.delete(listener);
}

function extractTraceMeta(path, data, extra, principal) {
  const meta = { ...extra };
  if (principal) {
    meta.principal = principal.username;
    meta.role = principal.role;
  }
  if (data && typeof data === "object") {
    if (data.batch?.batchId) meta.batchId = data.batch.batchId;
    if (data.claim?.claimId) meta.claimId = data.claim.claimId;
    for (const k of ["expiryExecutionArn", "noShowExecutionArn", "error"]) if (data[k]) meta[k] = data[k];
    if (Array.isArray(data.batches)) meta.count = data.batches.length;
    if (typeof data.serverTime === "number") meta.serverTime = data.serverTime;
  }
  if (path.includes("includeHostFields=true")) meta.includeHostFields = true;
  return meta;
}

async function request({ method, path, payload, meta = {}, tokenOverride, skipAuth = false }) {
  if (!API_BASE_URL) return { ok: false, status: 0, data: null, error: "VITE_API_BASE_URL is not configured." };
  const started = performance.now();
  const headers = {};
  if (payload !== undefined) headers["Content-Type"] = "application/json";

  let token = null;
  if (!skipAuth) {
    token = tokenOverride !== undefined ? tokenOverride : await getValidIdToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const principal = token ? extractPrincipalFromToken(token) : null;

  const init = { method, ...(Object.keys(headers).length ? { headers } : {}), ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}) };
  let status = 0, data = null, error = null, ok = false;
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, init);
    status = res.status; ok = res.ok;
    const text = await res.text();
    if (text) { try { data = JSON.parse(text); } catch { data = { raw: text }; } }
    if (!ok) error = typeof data?.error === "string" ? (Array.isArray(data.details) && data.details.length ? `${data.error}: ${data.details.join("; ")}` : data.error) : `Request failed with HTTP ${status}`;
  } catch (err) { error = err?.message || "Network error while contacting ZeroWaste API"; }

  const entry = {
    id: `trace-${++traceSeq}-${Date.now()}`,
    method,
    path,
    status,
    ok,
    durationMs: Math.max(1, Math.round(performance.now() - started)),
    at: Date.now(),
    meta: extractTraceMeta(path, data, meta, principal),
  };
  recentTraces.unshift(entry);
  if (recentTraces.length > 20) recentTraces.length = 20;
  for (const fn of traceListeners) { try { fn(entry); } catch { /* isolate observer */ } }
  return { ok, status, data, error };
}

const batchPost = (batchId, action, payload, meta, tokenOverride) =>
  request({ method: "POST", path: `/batches/${encodeURIComponent(batchId)}/${action}`, payload, meta, tokenOverride });

export function fetchBatches({ includeHostFields = false, limit = 50, tokenOverride } = {}) {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (includeHostFields === true) qs.set("includeHostFields", "true");
  return request({ method: "GET", path: `/batches?${qs}`, tokenOverride });
}
export const createBatch = (payload, { tokenOverride } = {}) => request({ method: "POST", path: "/batches", payload, tokenOverride });
export const claimBatch = ({ batchId, items, tokenOverride }) => batchPost(batchId, "claim", { items }, { batchId }, tokenOverride);
export const cancelClaim = ({ batchId, claimId, tokenOverride }) => batchPost(batchId, "cancel", { claimId }, { batchId, claimId }, tokenOverride);
export const checkinBatch = ({ batchId, claimId, pickupCode, tokenOverride }) => batchPost(batchId, "checkin", { claimId, pickupCode }, { batchId, claimId }, tokenOverride);
export const deliverBatch = ({ batchId, claimId, tokenOverride }) => batchPost(batchId, "deliver", { claimId }, { batchId, claimId }, tokenOverride);
export const subscribeAlerts = (email, { tokenOverride } = {}) => request({ method: "POST", path: "/alerts/subscribe", payload: email ? { email } : {}, tokenOverride });
