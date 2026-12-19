import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const apiPath = fileURLToPath(new URL("../src/api.js", import.meta.url));
const authPath = fileURLToPath(new URL("../src/auth.js", import.meta.url));
registerHooks({
  load(url, context, nextLoad) {
    const file = fileURLToPath(url);
    if (file === apiPath) {
      const src = fs.readFileSync(apiPath, "utf8").replaceAll("import.meta.env", "({ VITE_API_BASE_URL: 'https://api.example.test/' })");
      return { format: "module", source: src, shortCircuit: true };
    }
    if (file === authPath) {
      const src = fs.readFileSync(authPath, "utf8").replaceAll(
        "import.meta.env",
        "({ VITE_COGNITO_REGION: 'ap-southeast-2', VITE_COGNITO_CLIENT_ID: 'client-test-123' })"
      );
      return { format: "module", source: src, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { saveSession, clearSession } = await import("../src/auth.js");
const {
  cancelClaim,
  checkinBatch,
  claimBatch,
  createBatch,
  deliverBatch,
  fetchBatches,
  getApiBaseUrl,
  getRecentApiTraces,
  subscribeAlerts,
  subscribeApiTrace,
} = await import("../src/api.js");

function makeJwt(username, groups) {
  const b64 = (obj) => Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  return `${b64({ alg: "RS256" })}.${b64({ "cognito:username": username, "cognito:groups": groups, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;
}

let origFetch;
let hadWindow;
let storageMap;
let lastReq;
let mockFetchImpl;
const VOL_TOKEN = makeJwt("vol-priya", ["Volunteers"]);
const HOST_TOKEN = makeJwt("demo-host", ["Hosts"]);

beforeEach(() => {
  origFetch = globalThis.fetch;
  hadWindow = "window" in globalThis;
  storageMap = new Map();
  globalThis.window = {
    sessionStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
    },
  };
  saveSession({ username: "vol-priya", role: "Volunteers", groups: ["Volunteers"], idToken: VOL_TOKEN, expiresAt: Date.now() + 3600_000 });
  lastReq = null;
  mockFetchImpl = async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ ok: true }) });
  globalThis.fetch = async (url, init) => {
    lastReq = { url, init };
    return mockFetchImpl(url, init);
  };
});

afterEach(() => {
  clearSession();
  globalThis.fetch = origFetch;
  if (!hadWindow) delete globalThis.window;
});

describe("frontend API client & JWT request tracing", () => {
  it("normalizes trailing slash from API base URL", () => {
    assert.equal(getApiBaseUrl(), "https://api.example.test");
  });

  it("attaches Authorization Bearer JWT from session or tokenOverride and protects includeHostFields", async () => {
    mockFetchImpl = async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ serverTime: 1234, batches: [] }) });

    await fetchBatches();
    assert.equal(lastReq.url, "https://api.example.test/batches?limit=50");
    assert.equal(lastReq.init.headers.Authorization, `Bearer ${VOL_TOKEN}`);

    await fetchBatches({ includeHostFields: "true", limit: 100 });
    assert.equal(lastReq.url, "https://api.example.test/batches?limit=100");

    await fetchBatches({ includeHostFields: true, limit: 25, tokenOverride: HOST_TOKEN });
    assert.equal(lastReq.url, "https://api.example.test/batches?limit=25&includeHostFields=true");
    assert.equal(lastReq.init.headers.Authorization, `Bearer ${HOST_TOKEN}`);
  });

  it("sends URL-encoded POST payloads without volunteerId in body (derived from JWT server-side)", async () => {
    await createBatch({ venueName: "Hall" }, { tokenOverride: HOST_TOKEN });
    assert.equal(lastReq.url, "https://api.example.test/batches");
    assert.equal(lastReq.init.headers["Content-Type"], "application/json");
    assert.equal(lastReq.init.headers.Authorization, `Bearer ${HOST_TOKEN}`);

    await claimBatch({ batchId: "b/1 2", items: [{ itemId: "item_1", qty: 2 }] });
    assert.equal(lastReq.url, "https://api.example.test/batches/b%2F1%202/claim");
    assert.deepEqual(JSON.parse(lastReq.init.body), { items: [{ itemId: "item_1", qty: 2 }] });
    assert.equal("volunteerId" in JSON.parse(lastReq.init.body), false);

    await cancelClaim({ batchId: "b-1", claimId: "clm_1" });
    assert.equal(lastReq.url, "https://api.example.test/batches/b-1/cancel");
    assert.deepEqual(JSON.parse(lastReq.init.body), { claimId: "clm_1" });

    await checkinBatch({ batchId: "b-1", claimId: "clm_1", pickupCode: "4829" });
    assert.equal(lastReq.url, "https://api.example.test/batches/b-1/checkin");
    assert.deepEqual(JSON.parse(lastReq.init.body), { claimId: "clm_1", pickupCode: "4829" });

    await deliverBatch({ batchId: "b-1", claimId: "clm_1" });
    assert.equal(lastReq.url, "https://api.example.test/batches/b-1/deliver");
    assert.deepEqual(JSON.parse(lastReq.init.body), { claimId: "clm_1" });

    await subscribeAlerts("volunteer@organization.org");
    assert.equal(lastReq.url, "https://api.example.test/alerts/subscribe");
    assert.deepEqual(JSON.parse(lastReq.init.body), { email: "volunteer@organization.org" });

    await subscribeAlerts();
    assert.equal(lastReq.url, "https://api.example.test/alerts/subscribe");
    assert.deepEqual(JSON.parse(lastReq.init.body), {});
  });

  it("formats JSON errors with details, handles non-JSON responses, and catches network failures", async () => {
    mockFetchImpl = async () => ({ status: 400, ok: false, text: async () => JSON.stringify({ error: "Invalid", details: ["lat missing", "items empty"] }) });
    const bad = await createBatch({});
    assert.equal(bad.ok, false);
    assert.equal(bad.status, 400);
    assert.equal(bad.error, "Invalid: lat missing; items empty");

    mockFetchImpl = async () => ({ status: 502, ok: false, text: async () => "Bad Gateway" });
    const gw = await fetchBatches();
    assert.equal(gw.ok, false);
    assert.equal(gw.data.raw, "Bad Gateway");
    assert.equal(gw.error, "Request failed with HTTP 502");

    mockFetchImpl = async () => { throw new Error("ECONNREFUSED"); };
    const net = await fetchBatches();
    assert.equal(net.ok, false);
    assert.equal(net.status, 0);
    assert.equal(net.error, "ECONNREFUSED");
  });

  it("emits JWT principal + AWS metadata in traces, caps ring buffer at 20, isolates failing listeners, and unsubscribes", async () => {
    const seen = [];
    const unsubGood = subscribeApiTrace((e) => seen.push(e));
    const unsubBad = subscribeApiTrace(() => { throw new Error("observer boom"); });
    assert.equal(typeof subscribeApiTrace("not-a-fn"), "function");

    mockFetchImpl = async () => ({
      status: 200,
      ok: true,
      text: async () => JSON.stringify({
        batch: { batchId: "b-trace" },
        claim: { claimId: "clm_trace" },
        noShowExecutionArn: "arn:aws:states:ap-southeast-2:000:execution:NoShow:abc",
      }),
    });
    await claimBatch({ batchId: "b-trace", items: [{ itemId: "item_1", qty: 1 }] });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].meta.principal, "vol-priya");
    assert.equal(seen[0].meta.role, "Volunteers");
    assert.equal(seen[0].meta.batchId, "b-trace");
    assert.equal(seen[0].meta.claimId, "clm_trace");
    assert.match(seen[0].meta.noShowExecutionArn, /NoShow:abc$/);

    unsubGood();
    unsubBad();
    for (let i = 0; i < 25; i++) await fetchBatches();
    assert.equal(seen.length, 1);
    assert.equal(getRecentApiTraces().length, 20);
  });
});
