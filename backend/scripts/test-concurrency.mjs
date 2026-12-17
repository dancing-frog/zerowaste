import crypto from "node:crypto";
import {
  API_BASE_URL,
  requireEnv,
  sleep,
  requestRaw,
  requestJson,
  postJson,
  createTestRunner,
} from "./test-helpers.mjs";

const PACE_MS = 180;

async function pacedRaw(method, path, options) {
  const res = await requestRaw(method, path, options);
  await sleep(PACE_MS);
  return res;
}

async function pacedJson(method, path, payload) {
  const res = await requestJson(method, path, payload);
  await sleep(PACE_MS);
  return res;
}

async function main() {
  console.log(`Target API: ${API_BASE_URL}`);
  console.log("------------------------------------------------------------");

  const runner = createTestRunner();

  // =========================================================================
  // 1. Health & CORS Readiness
  // =========================================================================
  const healthRes = await pacedJson("GET", "/health");
  const healthOk =
    healthRes.status === 200 &&
    healthRes.body?.status === "ok" &&
    healthRes.body?.service === "ZeroWaste API" &&
    healthRes.body?.region === "ap-southeast-2" &&
    healthRes.body?.table === "FoodBatches";
  runner.record(
    "1. GET /health returns expected metadata",
    healthOk,
    `HTTP ${healthRes.status}, body=${JSON.stringify(healthRes.body)}`
  );

  for (const [idx, corsPath] of [
    ["1a", "/batches"],
    ["1b", "/batches/test-id/claim"],
  ]) {
    const preflight = await pacedRaw("OPTIONS", corsPath, {
      headers: {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Content-Type",
      },
    });
    const allowOrigin =
      preflight.headers.get("access-control-allow-origin") || "";
    const allowMethods = (
      preflight.headers.get("access-control-allow-methods") || ""
    ).toUpperCase();
    const allowHeaders = (
      preflight.headers.get("access-control-allow-headers") || ""
    ).toLowerCase();
    const corsOk =
      (preflight.status === 204 || preflight.status === 200) &&
      (allowOrigin === "*" || allowOrigin === "http://localhost:5173") &&
      allowMethods.includes("GET") &&
      allowMethods.includes("POST") &&
      allowMethods.includes("OPTIONS") &&
      allowHeaders.includes("content-type");
    runner.record(
      `${idx}. CORS preflight OPTIONS ${corsPath}`,
      corsOk,
      `HTTP ${preflight.status}, origin=${allowOrigin}, methods=${allowMethods}, headers=${allowHeaders}`
    );
  }

  // =========================================================================
  // 2. POST /batches Input Validation & Creation
  // =========================================================================
  const badBatchRawBodies = [
    ["malformed JSON", "{not-json"],
    ["empty body", ""],
    ["JSON null", "null"],
    ["JSON array", "[]"],
  ];
  const badRawResults = [];
  for (const [label, raw] of badBatchRawBodies) {
    const res = await pacedRaw("POST", "/batches", {
      headers: { "Content-Type": "application/json" },
      body: raw,
    });
    badRawResults.push(`${label}:${res.status}`);
  }
  runner.record(
    "2a. POST /batches rejects malformed/empty/null/array bodies (400)",
    badRawResults.every((entry) => entry.endsWith(":400")),
    badRawResults.join(", ")
  );

  const validCoords = { lat: 28.613939, lng: 77.209021 };
  const badBatchPayloads = [
    ["missing venueName", { foodSummary: "Rice", traysTotal: 5, ...validCoords }],
    ["blank venueName", { venueName: "   ", foodSummary: "Rice", traysTotal: 5, ...validCoords }],
    ["missing foodSummary", { venueName: "Hall", traysTotal: 5, ...validCoords }],
    ["blank foodSummary", { venueName: "Hall", foodSummary: "  ", traysTotal: 5, ...validCoords }],
    ["traysTotal=0", { venueName: "Hall", foodSummary: "Rice", traysTotal: 0, ...validCoords }],
    ["traysTotal=-1", { venueName: "Hall", foodSummary: "Rice", traysTotal: -1, ...validCoords }],
    ["traysTotal=1.5", { venueName: "Hall", foodSummary: "Rice", traysTotal: 1.5, ...validCoords }],
    ["traysTotal='5'", { venueName: "Hall", foodSummary: "Rice", traysTotal: "5", ...validCoords }],
    ["traysTotal missing", { venueName: "Hall", foodSummary: "Rice", ...validCoords }],
    [
      "safetyMinutes=0",
      { venueName: "Hall", foodSummary: "Rice", traysTotal: 5, safetyMinutes: 0, ...validCoords },
    ],
    [
      "safetyMinutes=-5",
      { venueName: "Hall", foodSummary: "Rice", traysTotal: 5, safetyMinutes: -5, ...validCoords },
    ],
    [
      "safetyMinutes='abc'",
      { venueName: "Hall", foodSummary: "Rice", traysTotal: 5, safetyMinutes: "abc", ...validCoords },
    ],
  ];
  const badPayloadResults = [];
  for (const [label, payload] of badBatchPayloads) {
    const res = await pacedJson("POST", "/batches", payload);
    badPayloadResults.push(`${label}:${res.status}`);
  }
  runner.record(
    "2b. POST /batches rejects invalid fields (400)",
    badPayloadResults.every((entry) => entry.endsWith(":400")),
    `${badPayloadResults.length} cases: all 400 = ${badPayloadResults.every((e) => e.endsWith(":400"))}`
  );

  const baseValid = { venueName: "Hall", foodSummary: "Rice", traysTotal: 5 };
  const badCoordPayloads = [
    ["missing both", { ...baseValid }],
    ["only lat", { ...baseValid, lat: 28.613939 }],
    ["only lng", { ...baseValid, lng: 77.209021 }],
    ["string lat", { ...baseValid, lat: "28.6139", lng: 77.209021 }],
    ["string lng", { ...baseValid, lat: 28.613939, lng: "77.2090" }],
    ["null lat", { ...baseValid, lat: null, lng: 77.209021 }],
    ["boolean lng", { ...baseValid, lat: 28.613939, lng: true }],
    ["lat=91", { ...baseValid, lat: 91, lng: 77.209021 }],
    ["lat=-90.1", { ...baseValid, lat: -90.1, lng: 77.209021 }],
    ["lng=181", { ...baseValid, lat: 28.613939, lng: 181 }],
    ["lng=-180.1", { ...baseValid, lat: 28.613939, lng: -180.1 }],
    ["null island (0,0)", { ...baseValid, lat: 0, lng: 0 }],
  ];
  const badCoordResults = [];
  let nullIslandMessageOk = false;
  for (const [label, payload] of badCoordPayloads) {
    const res = await pacedJson("POST", "/batches", payload);
    badCoordResults.push(`${label}:${res.status}`);
    if (label === "null island (0,0)") {
      nullIslandMessageOk =
        Array.isArray(res.body?.details) &&
        res.body.details.includes("Coordinates (0, 0) are not allowed");
    }
  }
  runner.record(
    "2b2. POST /batches rejects invalid/missing/out-of-range/null-island coordinates (400)",
    badCoordResults.every((entry) => entry.endsWith(":400")) &&
      nullIslandMessageOk,
    `${badCoordResults.length} cases: all 400 = ${badCoordResults.every((e) => e.endsWith(":400"))}, nullIslandMsg=${nullIslandMessageOk}`
  );

  const traysTotal = 15;
  const expectedLat = 28.613939;
  const expectedLng = 77.209022;
  const createRes = await pacedJson("POST", "/batches", {
    venueName: "Audit Concurrency Banquet Hall",
    foodSummary: "15 trays veg pulao and paneer tikka",
    location: "Malviya Nagar, Jaipur",
    lat: 28.6139391234,
    lng: 77.2090219876,
    traysTotal,
    safetyMinutes: 90,
    demoMode: false,
  });

  const createdBatch = createRes.body?.batch;
  const batchId = createdBatch?.batchId;
  const pickupCode = createdBatch?.pickupCode;
  const expectedTtl = Math.floor(createdBatch?.createdAt / 1000) + 7 * 86400;
  const standardCreateOk =
    createRes.status === 201 &&
    typeof batchId === "string" &&
    createdBatch?.status === "OPEN" &&
    createdBatch?.entityType === "BATCH" &&
    createdBatch?.lat === expectedLat &&
    createdBatch?.lng === expectedLng &&
    typeof pickupCode === "string" &&
    /^\d{4}$/.test(pickupCode) &&
    createdBatch?.claimExpiresAt === null &&
    createdBatch?.traysAvailable === traysTotal &&
    Math.abs((createdBatch?.ttl ?? 0) - expectedTtl) <= 2 &&
    Array.isArray(createdBatch?.history) &&
    createdBatch.history.length === 1 &&
    createdBatch.history[0]?.event === "CREATED" &&
    typeof createRes.body?.expiryExecutionArn === "string";

  runner.record(
    "2c. POST /batches creates standard batch with rounded lat/lng, PIN, TTL, history, SFN",
    standardCreateOk,
    `HTTP ${createRes.status}, batchId=${batchId || "none"}, coords=(${createdBatch?.lat},${createdBatch?.lng}), pin=${pickupCode || "missing"}`
  );

  if (!standardCreateOk) {
    throw new Error(
      `Cannot continue without created batch. Response: ${JSON.stringify(createRes.body)}`
    );
  }

  const demoCreateRes = await pacedJson("POST", "/batches", {
    venueName: "Audit Demo Timing Lawn",
    foodSummary: "6 trays gulab jamun",
    location: "Bani Park, Jaipur",
    lat: 26.912434,
    lng: 75.78727,
    traysTotal: 6,
    demoMode: true,
  });
  const demoBatch = demoCreateRes.body?.batch;
  const demoCreateOk =
    demoCreateRes.status === 201 &&
    demoBatch?.demoMode === true &&
    demoBatch?.lat === 26.912434 &&
    demoBatch?.lng === 75.78727 &&
    demoBatch?.expiresAt - demoBatch?.createdAt === 90000;
  runner.record(
    "2d. POST /batches demoMode sets 90000ms safety window and stores coordinates",
    demoCreateOk,
    `HTTP ${demoCreateRes.status}, deltaMs=${demoBatch ? demoBatch.expiresAt - demoBatch.createdAt : "n/a"}, coords=(${demoBatch?.lat},${demoBatch?.lng})`
  );

  // =========================================================================
  // 3. GET /batches Query, Pagination & Privacy
  // =========================================================================
  const publicFeedRes = await pacedJson("GET", "/batches");
  const publicBatches = publicFeedRes.body?.batches || [];
  let strictlyDescending = true;
  for (let i = 0; i < publicBatches.length - 1; i++) {
    if ((publicBatches[i].createdAt ?? 0) < (publicBatches[i + 1].createdAt ?? 0)) {
      strictlyDescending = false;
      break;
    }
  }
  const zeroPublicPins = publicBatches.every((b) => !("pickupCode" in b));
  const publicCreated = publicBatches.find((b) => b.batchId === batchId);
  const publicCoordsOk =
    publicCreated?.lat === expectedLat && publicCreated?.lng === expectedLng;
  runner.record(
    "3a. GET /batches default is sorted desc, preserves lat/lng, omits pickupCode",
    publicFeedRes.status === 200 &&
      strictlyDescending &&
      zeroPublicPins &&
      publicCoordsOk,
    `HTTP ${publicFeedRes.status}, count=${publicBatches.length}, sortedDesc=${strictlyDescending}, zeroPins=${zeroPublicPins}, coords=(${publicCreated?.lat},${publicCreated?.lng})`
  );

  const falseHostRes = await pacedJson("GET", "/batches?includeHostFields=false");
  const oneHostRes = await pacedJson("GET", "/batches?includeHostFields=1");
  const nonTrueOmitsPin =
    falseHostRes.status === 200 &&
    oneHostRes.status === 200 &&
    (falseHostRes.body?.batches || []).every((b) => !("pickupCode" in b)) &&
    (oneHostRes.body?.batches || []).every((b) => !("pickupCode" in b));
  runner.record(
    "3b. GET /batches?includeHostFields=false and =1 still omit pickupCode",
    nonTrueOmitsPin,
    `false=${falseHostRes.status}, one=${oneHostRes.status}, omitsPin=${nonTrueOmitsPin}`
  );

  const hostFeedRes = await pacedJson("GET", "/batches?includeHostFields=true");
  const hostBatch = (hostFeedRes.body?.batches || []).find(
    (b) => b.batchId === batchId
  );
  runner.record(
    "3c. GET /batches?includeHostFields=true includes pickupCode",
    hostFeedRes.status === 200 && hostBatch?.pickupCode === pickupCode,
    `HTTP ${hostFeedRes.status}, found=${Boolean(hostBatch)}, pinMatches=${hostBatch?.pickupCode === pickupCode}`
  );

  const limitOneRes = await pacedJson("GET", "/batches?limit=1");
  runner.record(
    "3d. GET /batches?limit=1 returns at most 1 item",
    limitOneRes.status === 200 &&
      Array.isArray(limitOneRes.body?.batches) &&
      limitOneRes.body.batches.length <= 1,
    `HTTP ${limitOneRes.status}, count=${limitOneRes.body?.batches?.length}`
  );

  const limit0 = await pacedJson("GET", "/batches?limit=0");
  const limitNeg = await pacedJson("GET", "/batches?limit=-5");
  const limitAbc = await pacedJson("GET", "/batches?limit=abc");
  const limit500 = await pacedJson("GET", "/batches?limit=500");
  const edgeLimitsOk =
    limit0.status === 400 &&
    limitNeg.status === 400 &&
    limitAbc.status === 400 &&
    limit500.status === 200 &&
    Array.isArray(limit500.body?.batches) &&
    limit500.body.batches.length <= 100;
  runner.record(
    "3e. GET /batches edge limits handled cleanly without 500s",
    edgeLimitsOk,
    `0:${limit0.status}, -5:${limitNeg.status}, abc:${limitAbc.status}, 500:${limit500.status} (n=${limit500.body?.batches?.length})`
  );

  // =========================================================================
  // 4. State Transition & Security Matrix
  // =========================================================================
  const actionPaths = [
    `/batches/${encodeURIComponent(batchId)}/claim`,
    `/batches/${encodeURIComponent(batchId)}/cancel`,
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    `/batches/${encodeURIComponent(batchId)}/deliver`,
  ];

  const badActionStatuses = [];
  for (const path of actionPaths) {
    const rBadJson = await pacedRaw("POST", path, {
      headers: { "Content-Type": "application/json" },
      body: "{bad",
    });
    const rBlankVol = await pacedJson("POST", path, {
      volunteerId: "   ",
      pickupCode: "1234",
    });
    badActionStatuses.push(rBadJson.status, rBlankVol.status);
  }
  runner.record(
    "4a. Bad JSON and blank volunteerId rejected (400) across all 4 action routes",
    badActionStatuses.every((s) => s === 400),
    `statuses=[${badActionStatuses.join(",")}]`
  );

  const badPins = [
    { volunteerId: "vol-1" },
    { volunteerId: "vol-1", pickupCode: "" },
    { volunteerId: "vol-1", pickupCode: "123" },
    { volunteerId: "vol-1", pickupCode: "12345" },
    { volunteerId: "vol-1", pickupCode: "abcd" },
    { volunteerId: "vol-1", pickupCode: 1234 },
  ];
  const badPinStatuses = [];
  for (const payload of badPins) {
    const r = await pacedJson(
      "POST",
      `/batches/${encodeURIComponent(batchId)}/checkin`,
      payload
    );
    badPinStatuses.push(r.status);
  }
  runner.record(
    "4b. Invalid pickupCode formats rejected (400) on /checkin",
    badPinStatuses.every((s) => s === 400),
    `statuses=[${badPinStatuses.join(",")}]`
  );

  const missingId = crypto.randomUUID();
  const notFoundStatuses = [];
  for (const suffix of ["claim", "cancel", "checkin", "deliver"]) {
    const r = await pacedJson(
      "POST",
      `/batches/${missingId}/${suffix}`,
      suffix === "checkin"
        ? { volunteerId: "vol-1", pickupCode: "1234" }
        : { volunteerId: "vol-1" }
    );
    notFoundStatuses.push(`${suffix}:${r.status}`);
  }
  runner.record(
    "4c. Missing batchId returns 404 across all 4 action routes",
    notFoundStatuses.every((e) => e.endsWith(":404")),
    notFoundStatuses.join(", ")
  );

  // Illegal skips on OPEN batch
  const openCancel = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/cancel`,
    { volunteerId: "vol-1" }
  );
  const openCheckin = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: "vol-1", pickupCode }
  );
  const openDeliver = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: "vol-1" }
  );
  runner.record(
    "4d. Illegal state skips on OPEN batch rejected (409)",
    openCancel.status === 409 &&
      openCheckin.status === 409 &&
      openDeliver.status === 409,
    `cancel:${openCancel.status}, checkin:${openCheckin.status}, deliver:${openDeliver.status}`
  );

  // Let API Gateway burst bucket refill cleanly before the 10-way concurrent claim
  await sleep(1500);

  const volunteers = Array.from({ length: 10 }, (_, idx) => `vol-${idx + 1}`);
  const claimResponses = await Promise.all(
    volunteers.map(async (volunteerId) => {
      const res = await postJson(
        `/batches/${encodeURIComponent(batchId)}/claim`,
        { volunteerId }
      );
      return { volunteerId, ...res };
    })
  );
  await sleep(1000);

  const winners = claimResponses.filter((r) => r.status === 200);
  const conflicts = claimResponses.filter((r) => r.status === 409);
  const others = claimResponses.filter(
    (r) => r.status !== 200 && r.status !== 409
  );
  const winner = winners[0];
  const winnerBatch = winner?.body?.batch;
  const atomicClaimOk =
    winners.length === 1 &&
    conflicts.length === 9 &&
    others.length === 0 &&
    winnerBatch?.status === "CLAIMED" &&
    winnerBatch?.claimedBy === winner.volunteerId &&
    winnerBatch?.traysAvailable === 0 &&
    winnerBatch?.lat === expectedLat &&
    winnerBatch?.lng === expectedLng &&
    typeof winnerBatch?.claimedAt === "number" &&
    !("pickupCode" in winnerBatch);

  runner.record(
    "4e. 10-way concurrent /claim (1x 200, 9x 409, keeps lat/lng, no PIN leak)",
    atomicClaimOk,
    `200=${winners.length}, 409=${conflicts.length}, other=${others.length}, winner=${winner?.volunteerId || "none"}`
  );

  if (!winner) {
    throw new Error(
      `No claim winner found. Statuses: ${claimResponses
        .map((r) => `${r.volunteerId}:${r.status}`)
        .join(", ")}`
    );
  }

  const firstWinnerId = winner.volunteerId;
  const nonWinnerId = volunteers.find((id) => id !== firstWinnerId);

  // Attempt to skip check-in by calling /deliver on CLAIMED
  const skipDeliverRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: firstWinnerId }
  );
  runner.record(
    "4f. /deliver on CLAIMED batch (skipping check-in) rejected (409)",
    skipDeliverRes.status === 409,
    `HTTP ${skipDeliverRes.status}, error=${skipDeliverRes.body?.error || "none"}`
  );

  // Wrong volunteer /cancel -> 403, then claiming volunteer /cancel -> 200
  const wrongCancelRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/cancel`,
    { volunteerId: nonWinnerId }
  );
  runner.record(
    "4g. Wrong volunteer /cancel on CLAIMED rejected (403)",
    wrongCancelRes.status === 403,
    `HTTP ${wrongCancelRes.status}, error=${wrongCancelRes.body?.error || "none"}`
  );

  const validCancelRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/cancel`,
    { volunteerId: firstWinnerId }
  );
  const cancelledBatch = validCancelRes.body?.batch;
  const cancelOk =
    validCancelRes.status === 200 &&
    cancelledBatch?.status === "OPEN" &&
    cancelledBatch?.claimedBy === null &&
    cancelledBatch?.claimedAt === null &&
    cancelledBatch?.claimExpiresAt === null &&
    cancelledBatch?.traysAvailable === traysTotal &&
    cancelledBatch?.lat === expectedLat &&
    cancelledBatch?.lng === expectedLng &&
    !("pickupCode" in cancelledBatch);
  runner.record(
    "4h. Claiming volunteer /cancel restores OPEN state, keeps lat/lng, omits PIN (200)",
    cancelOk,
    `HTTP ${validCancelRes.status}, status=${cancelledBatch?.status}, trays=${cancelledBatch?.traysAvailable}/${traysTotal}`
  );

  // Re-claim as nonWinnerId
  const reclaimVolunteerId = nonWinnerId;
  const otherVolunteerId = firstWinnerId;
  const reclaimRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/claim`,
    { volunteerId: reclaimVolunteerId }
  );
  runner.record(
    "4i. Re-claim released batch succeeds and omits PIN (200)",
    reclaimRes.status === 200 &&
      reclaimRes.body?.batch?.status === "CLAIMED" &&
      !("pickupCode" in reclaimRes.body.batch),
    `HTTP ${reclaimRes.status}, claimedBy=${reclaimRes.body?.batch?.claimedBy}`
  );

  // Auth & PIN guards on /checkin
  const wrongVolCheckinRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: otherVolunteerId, pickupCode }
  );
  runner.record(
    "4j. Wrong volunteer /checkin with valid PIN rejected (403)",
    wrongVolCheckinRes.status === 403,
    `HTTP ${wrongVolCheckinRes.status}, error=${wrongVolCheckinRes.body?.error || "none"}`
  );

  const wrongPin = pickupCode === "0000" ? "9999" : "0000";
  const wrongPinCheckinRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: reclaimVolunteerId, pickupCode: wrongPin }
  );
  runner.record(
    "4k. Right volunteer /checkin with wrong PIN rejected (403)",
    wrongPinCheckinRes.status === 403,
    `HTTP ${wrongPinCheckinRes.status}, error=${wrongPinCheckinRes.body?.error || "none"}`
  );

  const validCheckinRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: reclaimVolunteerId, pickupCode }
  );
  const checkedInBatch = validCheckinRes.body?.batch;
  runner.record(
    "4l. Right volunteer /checkin with valid PIN succeeds, keeps lat/lng (200, CHECKED_IN)",
    validCheckinRes.status === 200 &&
      checkedInBatch?.status === "CHECKED_IN" &&
      checkedInBatch?.claimExpiresAt === null &&
      checkedInBatch?.lat === expectedLat &&
      checkedInBatch?.lng === expectedLng &&
      typeof checkedInBatch?.checkedInAt === "number" &&
      !("pickupCode" in checkedInBatch),
    `HTTP ${validCheckinRes.status}, status=${checkedInBatch?.status}`
  );

  // Duplicate /checkin and /cancel on CHECKED_IN -> 409; wrong volunteer /deliver -> 403
  const dupCheckinRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: reclaimVolunteerId, pickupCode }
  );
  const cancelCheckedInRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/cancel`,
    { volunteerId: reclaimVolunteerId }
  );
  const wrongVolDeliverRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: otherVolunteerId }
  );
  runner.record(
    "4m. Post-checkin guards: duplicate /checkin (409), /cancel (409), wrong vol /deliver (403)",
    dupCheckinRes.status === 409 &&
      cancelCheckedInRes.status === 409 &&
      wrongVolDeliverRes.status === 403,
    `dupCheckin:${dupCheckinRes.status}, cancel:${cancelCheckedInRes.status}, wrongDeliver:${wrongVolDeliverRes.status}`
  );

  // Valid /deliver, duplicate /deliver -> 409, /claim on DELIVERED -> 409
  const deliverRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: reclaimVolunteerId }
  );
  const deliveredBatch = deliverRes.body?.batch;
  runner.record(
    "4n. Claiming volunteer /deliver succeeds, keeps lat/lng, omits PIN (200, DELIVERED)",
    deliverRes.status === 200 &&
      deliveredBatch?.status === "DELIVERED" &&
      deliveredBatch?.lat === expectedLat &&
      deliveredBatch?.lng === expectedLng &&
      typeof deliveredBatch?.deliveredAt === "number" &&
      !("pickupCode" in deliveredBatch),
    `HTTP ${deliverRes.status}, status=${deliveredBatch?.status}`
  );

  const dupDeliverRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: reclaimVolunteerId }
  );
  const claimDeliveredRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batchId)}/claim`,
    { volunteerId: otherVolunteerId }
  );
  runner.record(
    "4o. Terminal DELIVERED guards: duplicate /deliver (409), /claim (409)",
    dupDeliverRes.status === 409 && claimDeliveredRes.status === 409,
    `dupDeliver:${dupDeliverRes.status}, claimDelivered:${claimDeliveredRes.status}`
  );

  // Full ordered history audit trail
  const expectedHistory = [
    "CREATED",
    "CLAIMED",
    "CANCELLED",
    "CLAIMED",
    "CHECKED_IN",
    "DELIVERED",
  ];
  const actualHistory = Array.isArray(deliveredBatch?.history)
    ? deliveredBatch.history.map((entry) => entry.event)
    : [];
  const historyStructureOk =
    Array.isArray(deliveredBatch?.history) &&
    deliveredBatch.history.every(
      (entry) =>
        typeof entry.event === "string" &&
        typeof entry.at === "number" &&
        typeof entry.actor === "string" &&
        typeof entry.note === "string"
    );
  const historyOk =
    historyStructureOk &&
    actualHistory.length === expectedHistory.length &&
    expectedHistory.every((evt, idx) => actualHistory[idx] === evt);
  runner.record(
    "4p. Audit trail history matches exact ordered lifecycle",
    historyOk,
    `events=[${actualHistory.join(" -> ")}]`
  );

  // =========================================================================
  // 6. POST /alerts/subscribe Edge Cases
  // =========================================================================
  const badSubscribeRaw = await pacedRaw("POST", "/alerts/subscribe", {
    headers: { "Content-Type": "application/json" },
    body: "{bad",
  });
  const badEmails = ["", "not-an-email", "user@domain", "user@.com"];
  const badSubStatuses = [badSubscribeRaw.status];
  for (const email of badEmails) {
    const r = await pacedJson("POST", "/alerts/subscribe", { email });
    badSubStatuses.push(r.status);
  }
  runner.record(
    "6a. POST /alerts/subscribe rejects malformed JSON and invalid emails (400)",
    badSubStatuses.every((s) => s === 400),
    `statuses=[${badSubStatuses.join(",")}]`
  );

  requireEnv("TEST_EMAIL");
  const validSubRes = await pacedJson("POST", "/alerts/subscribe", {
    email: process.env.TEST_EMAIL,
  });
  runner.record(
    "6b. POST /alerts/subscribe accepts valid email (200, pending_confirmation)",
    validSubRes.status === 200 &&
      validSubRes.body?.subscribed === true &&
      validSubRes.body?.status === "pending_confirmation",
    `HTTP ${validSubRes.status}, status=${validSubRes.body?.status}`
  );

  runner.summarize();
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
