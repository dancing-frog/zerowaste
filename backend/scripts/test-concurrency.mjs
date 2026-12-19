import crypto from "node:crypto";
import {
  API_BASE_URL,
  requireEnv,
  sleep,
  requestRaw,
  requestJson,
  postJson,
  getDemoTokens,
  createTestRunner,
} from "./test-helpers.mjs";

const PACE_MS = 180;
const BURST_REFILL_MS = 1600;
const POST_RACE_COOLDOWN_MS = 1200;
const DOUBLE_CANCEL_COOLDOWN_MS = 500;
const VALID_COORDS = { lat: 28.613939, lng: 77.209021 };

async function pacedRaw(method, path, options) {
  const res = await requestRaw(method, path, options);
  await sleep(PACE_MS);
  return res;
}

async function pacedJson(method, path, payload, opts) {
  const res = await requestJson(method, path, payload, opts);
  await sleep(PACE_MS);
  return res;
}

async function verifyHealthCorsAndJwtGuards(runner, tokens) {
  const healthRes = await pacedJson("GET", "/health");
  runner.record(
    "1a. Public GET /health without token returns 200 OK",
    healthRes.status === 200 && healthRes.body?.status === "ok" && healthRes.body?.region === "ap-southeast-2",
    `HTTP ${healthRes.status}`
  );

  const preflight = await pacedRaw("OPTIONS", "/batches", {
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });
  const allowHeaders = (preflight.headers.get("access-control-allow-headers") || "").toLowerCase();
  runner.record(
    "1b. Unauthenticated CORS preflight OPTIONS /batches succeeds with authorization + content-type",
    (preflight.status === 204 || preflight.status === 200) && allowHeaders.includes("authorization") && allowHeaders.includes("content-type"),
    `HTTP ${preflight.status}, headers="${allowHeaders}"`
  );

  const noAuthList = await pacedJson("GET", "/batches");
  const noAuthCreate = await pacedJson("POST", "/batches", { venueName: "Hall", items: [{ name: "Dal", traysTotal: 2 }], ...VALID_COORDS });
  const noAuthClaim = await pacedJson("POST", `/batches/${crypto.randomUUID()}/claim`, { items: [{ itemId: "item_1", qty: 1 }] });
  runner.record(
    "1c. Unauthenticated GET /batches, POST /batches, and POST /claim all return 401 Unauthorized",
    noAuthList.status === 401 && noAuthCreate.status === 401 && noAuthClaim.status === 401,
    `list:${noAuthList.status}, create:${noAuthCreate.status}, claim:${noAuthClaim.status}`
  );

  const volCreate = await pacedJson(
    "POST",
    "/batches",
    { venueName: "Unauthorized Vol Post", items: [{ name: "Dal", traysTotal: 2 }], ...VALID_COORDS },
    { token: tokens["vol-priya"] }
  );
  runner.record(
    "1d. Volunteer (vol-priya) calling POST /batches is rejected (403 Forbidden)",
    volCreate.status === 403,
    `HTTP ${volCreate.status}, error="${volCreate.body?.error}"`
  );

  const volHostFields = await pacedJson("GET", "/batches?includeHostFields=true", undefined, { token: tokens["vol-priya"] });
  runner.record(
    "1e. Volunteer (vol-priya) calling GET /batches?includeHostFields=true is rejected (403 Forbidden)",
    volHostFields.status === 403,
    `HTTP ${volHostFields.status}, error="${volHostFields.body?.error}"`
  );

  const hostClaim = await pacedJson(
    "POST",
    `/batches/${crypto.randomUUID()}/claim`,
    { items: [{ itemId: "item_1", qty: 1 }] },
    { token: tokens["demo-host"] }
  );
  runner.record(
    "1f. Host (demo-host) calling POST /batches/{id}/claim is rejected (403 Forbidden)",
    hostClaim.status === 403,
    `HTTP ${hostClaim.status}, error="${hostClaim.body?.error}"`
  );
}

async function verifyCreateValidationAndBatchCreation(runner, hostToken) {
  const malformedBodies = [
    ["malformed json", "{not-json"],
    ["json array", "[1,2]"],
    ["json null", "null"],
  ];
  const badBodyStatuses = [];
  for (const [label, body] of malformedBodies) {
    const res = await pacedRaw("POST", "/batches", {
      headers: { "Content-Type": "application/json" },
      body,
      token: hostToken,
    });
    badBodyStatuses.push(`${label}:${res.status}`);
  }
  runner.record(
    "2a. POST /batches rejects malformed and non-object JSON bodies (400)",
    badBodyStatuses.every((s) => s.endsWith(":400")),
    badBodyStatuses.join(", ")
  );

  const tooManyItems = Array.from({ length: 16 }, (_, idx) => ({ name: `Dish ${idx + 1}`, traysTotal: 1 }));
  const badCreatePayloads = [
    ["empty items", { venueName: "Hall", items: [], ...VALID_COORDS }],
    ["missing items", { venueName: "Hall", ...VALID_COORDS }],
    ["duplicate dish names", { venueName: "Hall", items: [{ name: "Shahi Paneer", traysTotal: 5 }, { name: "shahi paneer", traysTotal: 3 }], ...VALID_COORDS }],
    ["qty 0", { venueName: "Hall", items: [{ name: "Dal", traysTotal: 0 }], ...VALID_COORDS }],
    ["qty float", { venueName: "Hall", items: [{ name: "Dal", traysTotal: 1.5 }], ...VALID_COORDS }],
    [">15 dishes", { venueName: "Hall", items: tooManyItems, ...VALID_COORDS }],
    [">500 total trays", { venueName: "Hall", items: [{ name: "Biriyani", traysTotal: 501 }], ...VALID_COORDS }],
    ["null island coords", { venueName: "Hall", items: [{ name: "Dal", traysTotal: 4 }], lat: 0, lng: 0 }],
    ["out-of-range lat", { venueName: "Hall", items: [{ name: "Dal", traysTotal: 4 }], lat: 91, lng: 77 }],
  ];

  const badCreateStatuses = [];
  for (const [label, payload] of badCreatePayloads) {
    const res = await pacedJson("POST", "/batches", payload, { token: hostToken });
    badCreateStatuses.push(`${label}:${res.status}`);
  }
  runner.record(
    "2b. POST /batches rejects invalid items and coordinates (400)",
    badCreateStatuses.every((entry) => entry.endsWith(":400")),
    badCreateStatuses.join(", ")
  );

  const expectedLat = 28.613939;
  const expectedLng = 77.209022;
  const createRes = await pacedJson(
    "POST",
    "/batches",
    {
      venueName: "Multi-Item Split Banquet",
      location: "South Extension, New Delhi",
      lat: 28.6139391234,
      lng: 77.2090219876,
      items: [{ name: "Shahi Paneer", traysTotal: 12 }, { name: "Dal Makhani", traysTotal: 4 }],
      safetyMinutes: 90,
      demoMode: false,
    },
    { token: hostToken }
  );

  const batch1 = createRes.body?.batch;
  const batch1Id = batch1?.batchId;
  const pickupCode = batch1?.pickupCode;
  const createOk =
    createRes.status === 201 &&
    typeof batch1Id === "string" &&
    typeof pickupCode === "string" &&
    /^\d{4}$/.test(pickupCode) &&
    batch1?.createdBy === "demo-host" &&
    batch1?.status === "OPEN" &&
    batch1?.traysTotal === 16 &&
    batch1?.traysAvailable === 16 &&
    batch1?.expired === false &&
    batch1?.lat === expectedLat &&
    batch1?.lng === expectedLng &&
    batch1?.itemsList?.length === 2 &&
    batch1?.foodSummary === "12x Shahi Paneer, 4x Dal Makhani" &&
    typeof createRes.body?.expiryExecutionArn === "string";

  runner.record(
    "2c. Host (demo-host) POST /batches creates 12x Shahi Paneer + 4x Dal Makhani batch with createdBy (201)",
    createOk,
    `HTTP ${createRes.status}, batchId=${batch1Id || "none"}, createdBy=${batch1?.createdBy}, pin=${pickupCode || "missing"}`
  );
  if (!createOk) throw new Error(`Batch 1 creation failed: ${JSON.stringify(createRes.body)}`);

  return { batch1Id, pickupCode, expectedLat, expectedLng };
}

async function verifyFeedPrivacyAndLimits(runner, tokens, { batch1Id, pickupCode, expectedLat, expectedLng }) {
  const publicFeed = await pacedJson("GET", "/batches?limit=50", undefined, { token: tokens["vol-priya"] });
  const publicBatches = publicFeed.body?.batches || [];
  const publicB1 = publicBatches.find((batch) => batch.batchId === batch1Id);
  runner.record(
    "3a. Authenticated Volunteer GET /batches omits pickupCode everywhere and handles legacy rows cleanly",
    publicFeed.status === 200 &&
      Boolean(publicB1) &&
      publicBatches.every((batch) => !("pickupCode" in batch)) &&
      publicB1?.itemsList?.length === 2 &&
      publicB1?.lat === expectedLat &&
      publicB1?.lng === expectedLng,
    `HTTP ${publicFeed.status}, totalRows=${publicBatches.length}, legacyRows=${publicBatches.filter((b) => b.isLegacy).length}`
  );

  const hostFeed = await pacedJson("GET", "/batches?includeHostFields=true&limit=50", undefined, { token: tokens["demo-host"] });
  const hostB1 = (hostFeed.body?.batches || []).find((batch) => batch.batchId === batch1Id);
  runner.record(
    "3b. Host GET /batches?includeHostFields=true includes pickupCode",
    hostFeed.status === 200 && hostB1?.pickupCode === pickupCode,
    `HTTP ${hostFeed.status}, pinMatches=${hostB1?.pickupCode === pickupCode}`
  );

  const lim1 = await pacedJson("GET", "/batches?limit=1", undefined, { token: tokens["vol-priya"] });
  const lim0 = await pacedJson("GET", "/batches?limit=0", undefined, { token: tokens["vol-priya"] });
  const limBad = await pacedJson("GET", "/batches?limit=abc", undefined, { token: tokens["vol-priya"] });
  runner.record(
    "3c. GET /batches enforces ?limit pagination and rejects invalid limits (400)",
    lim1.status === 200 && (lim1.body?.batches?.length ?? 99) <= 1 && lim0.status === 400 && limBad.status === 400,
    `limit=1:${lim1.status}(${lim1.body?.batches?.length}), limit=0:${lim0.status}, limit=abc:${limBad.status}`
  );
}

async function verifyMultiVolunteerSplitAndAntiSpoof(runner, tokens, batch1Id) {
  const unknownItemClaim = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/claim`, { items: [{ itemId: "item_99", qty: 1 }] }, { token: tokens["vol-priya"] });
  const dupItemClaim = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/claim`, { items: [{ itemId: "item_1", qty: 1 }, { itemId: "item_1", qty: 1 }] }, { token: tokens["vol-priya"] });
  const missingBatchClaim = await pacedJson("POST", `/batches/${crypto.randomUUID()}/claim`, { items: [{ itemId: "item_1", qty: 1 }] }, { token: tokens["vol-priya"] });
  runner.record(
    "4a. Invalid claim inputs (400 unknown/dup itemId) and missing batch (404)",
    unknownItemClaim.status === 400 && dupItemClaim.status === 400 && missingBatchClaim.status === 404,
    `unknown:${unknownItemClaim.status}, dup:${dupItemClaim.status}, missing:${missingBatchClaim.status}`
  );

  // Anti-spoofing proof: vol-priya tries to pass volunteerId: "vol-rohan" in JSON body; JWT MUST override it!
  const claimARes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    { volunteerId: "vol-rohan", items: [{ itemId: "item_1", qty: 8 }, { itemId: "item_2", qty: 3 }] },
    { token: tokens["vol-priya"] }
  );
  const claimAId = claimARes.body?.claim?.claimId;
  runner.record(
    "4b. Anti-spoof + partial claim: vol-priya passing body volunteerId='vol-rohan' records claim as 'vol-priya' (4+1 left, no PIN leak)",
    claimARes.status === 200 &&
      typeof claimAId === "string" &&
      claimARes.body?.claim?.volunteerId === "vol-priya" &&
      claimARes.body?.batch?.status === "PARTIALLY_CLAIMED" &&
      claimARes.body?.batch?.traysAvailable === 5 &&
      claimARes.body?.batch?.items?.item_1?.traysAvailable === 4 &&
      claimARes.body?.batch?.items?.item_2?.traysAvailable === 1 &&
      !("pickupCode" in claimARes.body.batch) &&
      typeof claimARes.body?.noShowExecutionArn === "string",
    `HTTP ${claimARes.status}, recordedVol=${claimARes.body?.claim?.volunteerId}, claimId=${claimAId}, avail=${claimARes.body?.batch?.traysAvailable}`
  );

  const claimBRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    { items: [{ itemId: "item_1", qty: 4 }, { itemId: "item_2", qty: 1 }] },
    { token: tokens["vol-rohan"] }
  );
  const claimBId = claimBRes.body?.claim?.claimId;
  runner.record(
    "4c. Vol B (vol-rohan) claims remaining 4 Paneer + 1 Dal -> CLAIMED (0 left)",
    claimBRes.status === 200 &&
      typeof claimBId === "string" &&
      claimBRes.body?.claim?.volunteerId === "vol-rohan" &&
      claimBRes.body?.batch?.status === "CLAIMED" &&
      claimBRes.body?.batch?.traysAvailable === 0 &&
      claimBRes.body?.batch?.items?.item_1?.traysAvailable === 0 &&
      claimBRes.body?.batch?.items?.item_2?.traysAvailable === 0 &&
      !("pickupCode" in claimBRes.body.batch),
    `HTTP ${claimBRes.status}, claimId=${claimBId}, status=${claimBRes.body?.batch?.status}`
  );

  const claimCRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    { items: [{ itemId: "item_1", qty: 2 }] },
    { token: tokens["vol-aarav"] }
  );
  const shortages = claimCRes.body?.details?.shortages;
  runner.record(
    "4d. Vol C (vol-aarav) trying to claim 2 Paneer gets 409 Conflict with shortage details",
    claimCRes.status === 409 && Array.isArray(shortages) && shortages[0]?.itemId === "item_1" && shortages[0]?.available === 0,
    `HTTP ${claimCRes.status}, error="${claimCRes.body?.error}"`
  );

  return { claimAId, claimBId };
}

async function verifyDoubleCancelAndLifecycles(runner, tokens, { batch1Id, pickupCode, claimAId, claimBId }) {
  const missingClaimCancel = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/cancel`, {}, { token: tokens["vol-rohan"] });
  const unknownClaimCancel = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/cancel`, { claimId: "clm_nonexistent" }, { token: tokens["vol-rohan"] });
  const badPinCheckin = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/checkin`, { claimId: claimBId, pickupCode: "12a4" }, { token: tokens["vol-rohan"] });
  const unknownClaimDeliver = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/deliver`, { claimId: "clm_nonexistent" }, { token: tokens["vol-rohan"] });
  runner.record(
    "5a. Missing claimId / malformed PIN rejected (400) and unknown claimId returns (404)",
    missingClaimCancel.status === 400 && badPinCheckin.status === 400 && unknownClaimCancel.status === 404 && unknownClaimDeliver.status === 404,
    `missingClaim:${missingClaimCancel.status}, badPin:${badPinCheckin.status}, unknownCancel:${unknownClaimCancel.status}, unknownDeliver:${unknownClaimDeliver.status}`
  );

  const wrongCancel = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/cancel`, { claimId: claimAId }, { token: tokens["vol-rohan"] });
  runner.record("5b. Wrong volunteer /cancel on Vol A claim rejected (403)", wrongCancel.status === 403, `HTTP ${wrongCancel.status}`);

  const [cancel1, cancel2] = await Promise.all([
    postJson(`/batches/${encodeURIComponent(batch1Id)}/cancel`, { claimId: claimAId }, { token: tokens["vol-priya"] }),
    postJson(`/batches/${encodeURIComponent(batch1Id)}/cancel`, { claimId: claimAId }, { token: tokens["vol-priya"] }),
  ]);
  await sleep(DOUBLE_CANCEL_COOLDOWN_MS);

  const cancelStatuses = [cancel1.status, cancel2.status].sort((a, b) => a - b);
  const cancelWinBatch = (cancel1.status === 200 ? cancel1 : cancel2).body?.batch;
  runner.record(
    "5c. Double-cancel race produces 1x 200 + 1x 409, refunds ONCE, keeps Vol B intact",
    cancelStatuses[0] === 200 &&
      cancelStatuses[1] === 409 &&
      cancelWinBatch?.status === "PARTIALLY_CLAIMED" &&
      cancelWinBatch?.traysAvailable === 11 &&
      cancelWinBatch?.items?.item_1?.traysAvailable === 8 &&
      cancelWinBatch?.items?.item_2?.traysAvailable === 3 &&
      cancelWinBatch?.claims?.[claimBId]?.status === "CLAIMED" &&
      !("pickupCode" in cancelWinBatch),
    `statuses=[${cancelStatuses.join(",")}], avail=${cancelWinBatch?.traysAvailable} (8+3), volB=${cancelWinBatch?.claims?.[claimBId]?.status}`
  );

  const reclaimCRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    { items: [{ itemId: "item_1", qty: 8 }, { itemId: "item_2", qty: 3 }] },
    { token: tokens["vol-aarav"] }
  );
  const claimCId = reclaimCRes.body?.claim?.claimId;
  runner.record(
    "5d. Vol C (vol-aarav) re-claims released 8 Paneer + 3 Dal -> CLAIMED",
    reclaimCRes.status === 200 && typeof claimCId === "string" && reclaimCRes.body?.batch?.status === "CLAIMED",
    `HTTP ${reclaimCRes.status}, claimId=${claimCId}`
  );

  const wrongVolCheckin = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/checkin`, { claimId: claimBId, pickupCode }, { token: tokens["vol-aarav"] });
  const wrongPin = pickupCode === "0000" ? "9999" : "0000";
  const wrongPinCheckin = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/checkin`, { claimId: claimBId, pickupCode: wrongPin }, { token: tokens["vol-rohan"] });
  const skipDeliver = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/deliver`, { claimId: claimBId }, { token: tokens["vol-rohan"] });
  runner.record(
    "5e. Per-claim guards: wrong vol checkin (403), wrong PIN (403), skip deliver (409)",
    wrongVolCheckin.status === 403 && wrongPinCheckin.status === 403 && skipDeliver.status === 409,
    `wrongVol:${wrongVolCheckin.status}, wrongPin:${wrongPinCheckin.status}, skipDeliver:${skipDeliver.status}`
  );

  const checkinBRes = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/checkin`, { claimId: claimBId, pickupCode }, { token: tokens["vol-rohan"] });
  const dupCheckinB = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/checkin`, { claimId: claimBId, pickupCode }, { token: tokens["vol-rohan"] });
  const cancelAfterCheckin = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/cancel`, { claimId: claimBId }, { token: tokens["vol-rohan"] });
  runner.record(
    "5f. Vol B checks in with PIN; duplicate /checkin (409) and post-checkin /cancel (409) blocked",
    checkinBRes.status === 200 &&
      checkinBRes.body?.claim?.status === "CHECKED_IN" &&
      checkinBRes.body?.claim?.claimExpiresAt === null &&
      checkinBRes.body?.batch?.claims?.[claimCId]?.status === "CLAIMED" &&
      !("pickupCode" in checkinBRes.body.batch) &&
      dupCheckinB.status === 409 &&
      cancelAfterCheckin.status === 409,
    `checkin:${checkinBRes.status}, dupCheckin:${dupCheckinB.status}, postCheckinCancel:${cancelAfterCheckin.status}`
  );

  const wrongDeliver = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/deliver`, { claimId: claimBId }, { token: tokens["vol-aarav"] });
  const deliverBRes = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/deliver`, { claimId: claimBId }, { token: tokens["vol-rohan"] });
  const dupDeliverB = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/deliver`, { claimId: claimBId }, { token: tokens["vol-rohan"] });
  runner.record(
    "5g. Vol B deliver flow: wrong vol (403), deliver (200), duplicate (409)",
    wrongDeliver.status === 403 &&
      deliverBRes.status === 200 &&
      deliverBRes.body?.batch?.traysDelivered === 5 &&
      dupDeliverB.status === 409 &&
      !("pickupCode" in deliverBRes.body.batch),
    `wrongVol:${wrongDeliver.status}, deliver:${deliverBRes.status}, dup:${dupDeliverB.status}`
  );

  const checkinCRes = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/checkin`, { claimId: claimCId, pickupCode }, { token: tokens["vol-aarav"] });
  const deliverCRes = await pacedJson("POST", `/batches/${encodeURIComponent(batch1Id)}/deliver`, { claimId: claimCId }, { token: tokens["vol-aarav"] });
  const finalEvents = (deliverCRes.body?.batch?.history || []).map((entry) => entry.event);
  runner.record(
    "5h. Vol C completes delivery -> batch status DELIVERED (16/16) with full history",
    checkinCRes.status === 200 &&
      deliverCRes.status === 200 &&
      deliverCRes.body?.batch?.status === "DELIVERED" &&
      deliverCRes.body?.batch?.traysDelivered === 16 &&
      finalEvents.includes("CREATED") &&
      finalEvents.includes("CANCELLED") &&
      finalEvents.includes("CHECKED_IN") &&
      finalEvents.includes("DELIVERED"),
    `status=${deliverCRes.body?.batch?.status}, traysDelivered=${deliverCRes.body?.batch?.traysDelivered}/16, events=${finalEvents.length}`
  );
}

async function verifyTenWayPartialRace(runner, tokens) {
  const raceCreate = await pacedJson(
    "POST",
    "/batches",
    {
      venueName: "10-Way Partial Race Hall",
      location: "Connaught Place, New Delhi",
      lat: 28.631451,
      lng: 77.219684,
      items: [{ name: "Shahi Paneer", traysTotal: 12 }, { name: "Dal Makhani", traysTotal: 4 }],
      safetyMinutes: 90,
      demoMode: false,
    },
    { token: tokens["demo-host"] }
  );
  const raceBatchId = raceCreate.body?.batch?.batchId;
  if (raceCreate.status !== 201 || !raceBatchId) throw new Error(`Race batch creation failed: ${JSON.stringify(raceCreate.body)}`);

  await sleep(BURST_REFILL_MS);

  const volNames = ["vol-priya", "vol-rohan", "vol-aarav", "vol-meera"];
  const raceRequests = Array.from({ length: 10 }, (_, idx) => ({
    volunteerId: volNames[idx % volNames.length],
    paneer: idx < 5 ? 8 : 4,
    dal: idx < 5 ? 3 : 1,
  }));

  const raceResponses = await Promise.all(
    raceRequests.map(async (req) => {
      const res = await postJson(
        `/batches/${encodeURIComponent(raceBatchId)}/claim`,
        { items: [{ itemId: "item_1", qty: req.paneer }, { itemId: "item_2", qty: req.dal }] },
        { token: tokens[req.volunteerId] }
      );
      return { ...req, ...res };
    })
  );
  await sleep(POST_RACE_COOLDOWN_MS);

  const raceWinners = raceResponses.filter((res) => res.status === 200);
  const raceConflicts = raceResponses.filter((res) => res.status === 409);
  const raceOthers = raceResponses.filter((res) => res.status !== 200 && res.status !== 409);
  const claimedPaneer = raceWinners.reduce((sum, win) => sum + win.paneer, 0);
  const claimedDal = raceWinners.reduce((sum, win) => sum + win.dal, 0);

  const postRaceFeed = await pacedJson("GET", "/batches?limit=50", undefined, { token: tokens["vol-priya"] });
  const raceBatchFinal = (postRaceFeed.body?.batches || []).find((batch) => batch.batchId === raceBatchId);

  runner.record(
    "6. 10-way concurrent JWT partial claim race: zero over-allocation, exact inventory",
    raceOthers.length === 0 &&
      raceWinners.length >= 1 &&
      raceWinners.length + raceConflicts.length === 10 &&
      claimedPaneer <= 12 &&
      claimedDal <= 4 &&
      raceBatchFinal?.items?.item_1?.traysAvailable === 12 - claimedPaneer &&
      raceBatchFinal?.items?.item_2?.traysAvailable === 4 - claimedDal &&
      raceBatchFinal?.traysAvailable === 16 - (claimedPaneer + claimedDal) &&
      raceBatchFinal.items.item_1.traysAvailable >= 0 &&
      raceBatchFinal.items.item_2.traysAvailable >= 0,
    `200=${raceWinners.length}, 409=${raceConflicts.length}, other=${raceOthers.length}, claimed=${claimedPaneer}P+${claimedDal}D, remaining=${raceBatchFinal?.items?.item_1?.traysAvailable}P+${raceBatchFinal?.items?.item_2?.traysAvailable}D`
  );
}

async function verifyAlertSubscription(runner, volToken) {
  const emptySub = await pacedJson("POST", "/alerts/subscribe", { email: "" }, { token: volToken });
  const badSub = await pacedJson("POST", "/alerts/subscribe", { email: "not-an-email" }, { token: volToken });
  requireEnv("TEST_EMAIL");
  const goodSub = await pacedJson("POST", "/alerts/subscribe", { email: process.env.TEST_EMAIL }, { token: volToken });
  runner.record(
    "7. Authenticated POST /alerts/subscribe rejects blank/invalid (400) and accepts TEST_EMAIL (200)",
    emptySub.status === 400 && badSub.status === 400 && goodSub.status === 200 && goodSub.body?.status === "pending_confirmation",
    `empty:${emptySub.status}, invalid:${badSub.status}, valid:${goodSub.status}`
  );
}

async function main() {
  console.log(`Target API: ${API_BASE_URL}`);
  console.log("Authenticating Cognito demo accounts (demo-host, vol-priya, vol-rohan, vol-aarav, vol-meera)...");
  const tokens = await getDemoTokens();
  console.log("------------------------------------------------------------");

  const runner = createTestRunner();
  await verifyHealthCorsAndJwtGuards(runner, tokens);
  const created = await verifyCreateValidationAndBatchCreation(runner, tokens["demo-host"]);
  await verifyFeedPrivacyAndLimits(runner, tokens, created);
  const { claimAId, claimBId } = await verifyMultiVolunteerSplitAndAntiSpoof(runner, tokens, created.batch1Id);
  await verifyDoubleCancelAndLifecycles(runner, tokens, { ...created, claimAId, claimBId });
  await verifyTenWayPartialRace(runner, tokens);
  await verifyAlertSubscription(runner, tokens["vol-priya"]);
  runner.summarize();
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
