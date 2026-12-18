const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "https://spbaf82a9l.execute-api.ap-southeast-2.amazonaws.com"
).replace(/\/+$/, "");

const traceListeners = new Set();
const recentTraces = [];
let traceSeq = 0;

export const getApiBaseUrl = () => API_BASE_URL;
export const getRecentApiTraces = () => [...recentTraces];

export function subscribeApiTrace(listener) {
  if (typeof listener !== "function") return () => {};
  traceListeners.add(listener);
  return () => traceListeners.delete(listener);
}

function emitTrace(entry) {
  recentTraces.unshift(entry);
  if (recentTraces.length > 20) recentTraces.length = 20;
  for (const fn of traceListeners) {
    try { fn(entry); } catch { /* isolate observer errors */ }
  }
}

function extractTraceMeta(path, data, extra) {
  const meta = { ...extra };
  if (data && typeof data === "object") {
    if (data.batch?.batchId) meta.batchId = data.batch.batchId;
    if (data.claim?.claimId) meta.claimId = data.claim.claimId;
    if (data.expiryExecutionArn) meta.expiryExecutionArn = data.expiryExecutionArn;
    if (data.noShowExecutionArn) meta.noShowExecutionArn = data.noShowExecutionArn;
    if (Array.isArray(data.batches)) meta.count = data.batches.length;
    if (typeof data.serverTime === "number") meta.serverTime = data.serverTime;
    if (data.error) meta.error = data.error;
  }
  if (path.includes("includeHostFields=true")) meta.includeHostFields = true;
  return meta;
}

async function request({ method, path, payload, meta = {} }) {
  const started = performance.now();
  const init = payload !== undefined
    ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }
    : { method };

  let status = 0;
  let data = null;
  let error = null;
  let ok = false;

  try {
    const res = await fetch(`${API_BASE_URL}${path}`, init);
    status = res.status;
    ok = res.ok;
    const text = await res.text();
    if (text) {
      try { data = JSON.parse(text); } catch { data = { raw: text }; }
    }
    if (!ok) {
      error = typeof data?.error === "string"
        ? Array.isArray(data.details) && data.details.length ? `${data.error}: ${data.details.join("; ")}` : data.error
        : `Request failed with HTTP ${status}`;
    }
  } catch (err) {
    error = err?.message || "Network error while contacting ZeroWaste API";
  }

  emitTrace({
    id: `trace-${++traceSeq}-${Date.now()}`,
    method,
    path,
    status,
    ok,
    durationMs: Math.max(1, Math.round(performance.now() - started)),
    at: Date.now(),
    meta: extractTraceMeta(path, data, meta),
  });
  return { ok, status, data, error };
}

export function fetchBatches({ includeHostFields = false, limit = 50 } = {}) {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (includeHostFields === true) qs.set("includeHostFields", "true");
  return request({ method: "GET", path: `/batches?${qs}` });
}

export const createBatch = (payload) => request({ method: "POST", path: "/batches", payload });

export const claimBatch = ({ batchId, volunteerId, items }) =>
  request({ method: "POST", path: `/batches/${encodeURIComponent(batchId)}/claim`, payload: { volunteerId, items }, meta: { batchId, volunteerId } });

export const cancelClaim = ({ batchId, volunteerId, claimId }) =>
  request({ method: "POST", path: `/batches/${encodeURIComponent(batchId)}/cancel`, payload: { volunteerId, claimId }, meta: { batchId, volunteerId, claimId } });

export const checkinBatch = ({ batchId, volunteerId, claimId, pickupCode }) =>
  request({ method: "POST", path: `/batches/${encodeURIComponent(batchId)}/checkin`, payload: { volunteerId, claimId, pickupCode }, meta: { batchId, volunteerId, claimId } });

export const deliverBatch = ({ batchId, volunteerId, claimId }) =>
  request({ method: "POST", path: `/batches/${encodeURIComponent(batchId)}/deliver`, payload: { volunteerId, claimId }, meta: { batchId, volunteerId, claimId } });

export const subscribeAlerts = (email) => request({ method: "POST", path: "/alerts/subscribe", payload: { email } });
