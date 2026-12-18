const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  "https://spbaf82a9l.execute-api.ap-southeast-2.amazonaws.com"
).replace(/\/+$/, "");

const traceListeners = new Set();
const recentTraces = [];
const MAX_RECENT_TRACES = 20;
let traceSequence = 0;

export function getApiBaseUrl() {
  return API_BASE_URL;
}

export function getRecentApiTraces() {
  return [...recentTraces];
}

export function subscribeApiTrace(listener) {
  if (typeof listener !== "function") {
    return () => {};
  }
  traceListeners.add(listener);
  return () => {
    traceListeners.delete(listener);
  };
}

function emitTrace(entry) {
  recentTraces.unshift(entry);
  if (recentTraces.length > MAX_RECENT_TRACES) {
    recentTraces.length = MAX_RECENT_TRACES;
  }
  for (const listener of traceListeners) {
    try {
      listener(entry);
    } catch {
      // Never allow an observer to disrupt API calls.
    }
  }
}

function extractTraceMeta(path, data, extraMeta) {
  const meta = { ...extraMeta };
  if (data && typeof data === "object") {
    if (data.batch?.batchId) {
      meta.batchId = data.batch.batchId;
    }
    if (data.claim?.claimId) {
      meta.claimId = data.claim.claimId;
    }
    if (data.expiryExecutionArn) {
      meta.expiryExecutionArn = data.expiryExecutionArn;
    }
    if (data.noShowExecutionArn) {
      meta.noShowExecutionArn = data.noShowExecutionArn;
    }
    if (Array.isArray(data.batches)) {
      meta.count = data.batches.length;
    }
    if (typeof data.serverTime === "number") {
      meta.serverTime = data.serverTime;
    }
    if (data.error) {
      meta.error = data.error;
    }
  }
  if (path.includes("includeHostFields=true")) {
    meta.includeHostFields = true;
  }
  return meta;
}

async function request(method, path, payload, extraMeta = {}) {
  const startedAt = performance.now();
  const headers = {};
  const init = { method, headers };

  if (payload !== undefined) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(payload);
  }

  let status = 0;
  let data = null;
  let error = null;
  let ok = false;

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, init);
    status = response.status;
    ok = response.ok;

    const text = await response.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }

    if (!ok) {
      if (data && typeof data.error === "string") {
        error =
          Array.isArray(data.details) && data.details.length > 0
            ? `${data.error}: ${data.details.join("; ")}`
            : data.error;
      } else {
        error = `Request failed with HTTP ${status}`;
      }
    }
  } catch (err) {
    status = 0;
    ok = false;
    error = err?.message || "Network error while contacting ZeroWaste API";
  }

  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
  traceSequence += 1;
  emitTrace({
    id: `trace-${traceSequence}-${Date.now()}`,
    method,
    path,
    status,
    ok,
    durationMs,
    at: Date.now(),
    meta: extractTraceMeta(path, data, extraMeta),
  });

  return { ok, status, data, error };
}

export function fetchBatches({ includeHostFields = false, limit = 50 } = {}) {
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  if (includeHostFields === true) {
    params.set("includeHostFields", "true");
  }
  return request("GET", `/batches?${params.toString()}`);
}

export function createBatch(payload) {
  return request("POST", "/batches", payload);
}

export function claimBatch(batchId, volunteerId, items) {
  return request(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/claim`,
    { volunteerId, items },
    { batchId, volunteerId }
  );
}

export function cancelClaim(batchId, volunteerId, claimId) {
  return request(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/cancel`,
    { volunteerId, claimId },
    { batchId, volunteerId, claimId }
  );
}

export function checkinBatch(batchId, volunteerId, claimId, pickupCode) {
  return request(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId, claimId, pickupCode },
    { batchId, volunteerId, claimId }
  );
}

export function deliverBatch(batchId, volunteerId, claimId) {
  return request(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId, claimId },
    { batchId, volunteerId, claimId }
  );
}

export function subscribeAlerts(email) {
  return request("POST", "/alerts/subscribe", { email });
}
