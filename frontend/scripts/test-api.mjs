import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

// Shim Vite's import.meta.env for Node ESM loading without touching production api.js.
const apiPath = fileURLToPath(new URL("../src/api.js", import.meta.url));
registerHooks({
  load(url, context, nextLoad) {
    if (fileURLToPath(url) === apiPath) {
      const src = fs.readFileSync(apiPath, "utf8").replaceAll("import.meta.env", "({ VITE_API_BASE_URL: 'https://api.example.test/' })");
      return { format: "module", source: src, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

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

let origFetch;
let lastReq;
let mockFetchImpl;

beforeEach(() => {
  origFetch = globalThis.fetch;
  lastReq = null;
  mockFetchImpl = async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ ok: true }) });
  globalThis.fetch = async (url, init) => {
    lastReq = { url, init };
    return mockFetchImpl(url, init);
  };
});

afterEach(() => {
  globalThis.fetch = origFetch;
});

describe("frontend API client & request tracing", () => {
  it("normalizes trailing slash from API base URL", () => {
    assert.equal(getApiBaseUrl(), "https://api.example.test");
  });

  it("fetchBatches omits includeHostFields by default and only sends it when strictly true", async () => {
    mockFetchImpl = async () => ({ status: 200, ok: true, text: async () => JSON.stringify({ serverTime: 1234, batches: [] }) });

    await fetchBatches();
    assert.equal(lastReq.url, "https://api.example.test/batches?limit=50");
    assert.equal(lastReq.init.method, "GET");

    await fetchBatches({ includeHostFields: "true", limit: 100 });
    assert.equal(lastReq.url, "https://api.example.test/batches?limit=100");

    await fetchBatches({ includeHostFields: true, limit: 25 });
    assert.equal(lastReq.url, "https://api.example.test/batches?limit=25&includeHostFields=true");
  });

  it("sends properly URL-encoded POST payloads for create, claim, cancel, checkin, deliver, and subscribeAlerts", async () => {
    await createBatch({ venueName: "Hall" });
    assert.equal(lastReq.url, "https://api.example.test/batches");
    assert.equal(lastReq.init.headers["Content-Type"], "application/json");

    await claimBatch({ batchId: "b/1 2", volunteerId: "vol-1", items: [{ itemId: "item_1", qty: 2 }] });
    assert.equal(lastReq.url, "https://api.example.test/batches/b%2F1%202/claim");
    assert.deepEqual(JSON.parse(lastReq.init.body), { volunteerId: "vol-1", items: [{ itemId: "item_1", qty: 2 }] });

    await cancelClaim({ batchId: "b-1", volunteerId: "vol-1", claimId: "clm_1" });
    assert.equal(lastReq.url, "https://api.example.test/batches/b-1/cancel");

    await checkinBatch({ batchId: "b-1", volunteerId: "vol-1", claimId: "clm_1", pickupCode: "4829" });
    assert.equal(lastReq.url, "https://api.example.test/batches/b-1/checkin");
    assert.equal(JSON.parse(lastReq.init.body).pickupCode, "4829");

    await deliverBatch({ batchId: "b-1", volunteerId: "vol-1", claimId: "clm_1" });
    assert.equal(lastReq.url, "https://api.example.test/batches/b-1/deliver");

    await subscribeAlerts("volunteer@organization.org");
    assert.equal(lastReq.url, "https://api.example.test/alerts/subscribe");
    assert.deepEqual(JSON.parse(lastReq.init.body), { email: "volunteer@organization.org" });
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

  it("emits rich trace metadata, caps ring buffer at 20, isolates failing listeners, and unsubscribes", async () => {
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
    await claimBatch({ batchId: "b-trace", volunteerId: "vol-1", items: [{ itemId: "item_1", qty: 1 }] });
    assert.equal(seen.length, 1);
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
