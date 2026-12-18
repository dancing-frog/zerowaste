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
  runner.record(
    "1. GET /health returns expected metadata",
    healthRes.status === 200 &&
      healthRes.body?.status === "ok" &&
      healthRes.body?.region === "ap-southeast-2",
    `HTTP ${healthRes.status}`
  );

  const preflight = await pacedRaw("OPTIONS", "/batches", {
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "Content-Type",
    },
  });
  runner.record(
    "1a. CORS preflight OPTIONS /batches succeeds",
    preflight.status === 204 || preflight.status === 200,
    `HTTP ${preflight.status}, origin=${preflight.headers.get("access-control-allow-origin")}`
  );

  // =========================================================================
  // 2. POST /batches Multi-Item & Coordinate Validation
  // =========================================================================
  const validCoords = { lat: 28.613939, lng: 77.209021 };
  const tooManyItems = Array.from({ length: 16 }, (_, idx) => ({
    name: `Dish ${idx + 1}`,
    traysTotal: 1,
  }));
  const badCreatePayloads = [
    ["empty items", { venueName: "Hall", items: [], ...validCoords }],
    ["missing items", { venueName: "Hall", ...validCoords }],
    [
      "duplicate dish names",
      {
        venueName: "Hall",
        items: [
          { name: "Shahi Paneer", traysTotal: 5 },
          { name: "shahi paneer", traysTotal: 3 },
        ],
        ...validCoords,
      },
    ],
    [
      "qty 0",
      { venueName: "Hall", items: [{ name: "Dal", traysTotal: 0 }], ...validCoords },
    ],
    [
      "qty float",
      { venueName: "Hall", items: [{ name: "Dal", traysTotal: 1.5 }], ...validCoords },
    ],
    [">15 dishes", { venueName: "Hall", items: tooManyItems, ...validCoords }],
    [
      ">500 total trays",
      { venueName: "Hall", items: [{ name: "Biriyani", traysTotal: 501 }], ...validCoords },
    ],
    [
      "null island coords",
      {
        venueName: "Hall",
        items: [{ name: "Dal", traysTotal: 4 }],
        lat: 0,
        lng: 0,
      },
    ],
  ];

  const badCreateStatuses = [];
  for (const [label, payload] of badCreatePayloads) {
    const r = await pacedJson("POST", "/batches", payload);
    badCreateStatuses.push(`${label}:${r.status}`);
  }
  runner.record(
    "2a. POST /batches rejects invalid items and coordinates (400)",
    badCreateStatuses.every((s) => s.endsWith(":400")),
    badCreateStatuses.join(", ")
  );

  // Create Batch 1: 12x Shahi Paneer + 4x Dal Makhani (16 trays total)
  const expectedLat = 28.613939;
  const expectedLng = 77.209022;
  const createRes = await pacedJson("POST", "/batches", {
    venueName: "Multi-Item Split Banquet",
    location: "South Extension, New Delhi",
    lat: 28.6139391234,
    lng: 77.2090219876,
    items: [
      { name: "Shahi Paneer", traysTotal: 12 },
      { name: "Dal Makhani", traysTotal: 4 },
    ],
    safetyMinutes: 90,
    demoMode: false,
  });

  const batch1 = createRes.body?.batch;
  const batch1Id = batch1?.batchId;
  const pickupCode = batch1?.pickupCode;
  const createOk =
    createRes.status === 201 &&
    typeof batch1Id === "string" &&
    typeof pickupCode === "string" &&
    /^\d{4}$/.test(pickupCode) &&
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
    "2b. POST /batches creates 12x Shahi Paneer + 4x Dal Makhani batch (201)",
    createOk,
    `HTTP ${createRes.status}, batchId=${batch1Id || "none"}, pin=${pickupCode || "missing"}, summary="${batch1?.foodSummary}"`
  );

  if (!createOk) {
    throw new Error(`Batch 1 creation failed: ${JSON.stringify(createRes.body)}`);
  }

  // =========================================================================
  // 3. GET /batches Privacy & Legacy Compatibility
  // =========================================================================
  const publicFeed = await pacedJson("GET", "/batches?limit=50");
  const publicBatches = publicFeed.body?.batches || [];
  const publicB1 = publicBatches.find((b) => b.batchId === batch1Id);
  runner.record(
    "3a. GET /batches omits pickupCode everywhere and handles legacy rows cleanly",
    publicFeed.status === 200 &&
      Boolean(publicB1) &&
      publicBatches.every((b) => !("pickupCode" in b)) &&
      publicB1?.itemsList?.length === 2 &&
      publicB1?.lat === expectedLat &&
      publicB1?.lng === expectedLng,
    `HTTP ${publicFeed.status}, totalRows=${publicBatches.length}, legacyRows=${publicBatches.filter((b) => b.isLegacy).length}`
  );

  const hostFeed = await pacedJson("GET", "/batches?includeHostFields=true&limit=50");
  const hostB1 = (hostFeed.body?.batches || []).find((b) => b.batchId === batch1Id);
  runner.record(
    "3b. GET /batches?includeHostFields=true includes pickupCode",
    hostFeed.status === 200 && hostB1?.pickupCode === pickupCode,
    `HTTP ${hostFeed.status}, pinMatches=${hostB1?.pickupCode === pickupCode}`
  );

  // =========================================================================
  // 4. Multi-Volunteer Split Claim Flow (8+3 then 4+1 then C rejected 409)
  // =========================================================================
  const unknownItemClaim = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    { volunteerId: "vol-priya", items: [{ itemId: "item_99", qty: 1 }] }
  );
  const dupItemClaim = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    {
      volunteerId: "vol-priya",
      items: [
        { itemId: "item_1", qty: 1 },
        { itemId: "item_1", qty: 1 },
      ],
    }
  );
  const missingBatchClaim = await pacedJson(
    "POST",
    `/batches/${crypto.randomUUID()}/claim`,
    { volunteerId: "vol-priya", items: [{ itemId: "item_1", qty: 1 }] }
  );
  runner.record(
    "4a. Invalid claim inputs (400 unknown/dup itemId) and missing batch (404)",
    unknownItemClaim.status === 400 &&
      dupItemClaim.status === 400 &&
      missingBatchClaim.status === 404,
    `unknown:${unknownItemClaim.status}, dup:${dupItemClaim.status}, missing:${missingBatchClaim.status}`
  );

  // Vol A claims 8 Paneer + 3 Dal (11 trays) -> PARTIALLY_CLAIMED, 4 Paneer + 1 Dal left
  const claimARes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    {
      volunteerId: "vol-priya",
      items: [
        { itemId: "item_1", qty: 8 },
        { itemId: "item_2", qty: 3 },
      ],
    }
  );
  const claimAId = claimARes.body?.claim?.claimId;
  const claimAOk =
    claimARes.status === 200 &&
    typeof claimAId === "string" &&
    claimARes.body?.batch?.status === "PARTIALLY_CLAIMED" &&
    claimARes.body?.batch?.traysAvailable === 5 &&
    claimARes.body?.batch?.items?.item_1?.traysAvailable === 4 &&
    claimARes.body?.batch?.items?.item_2?.traysAvailable === 1 &&
    !("pickupCode" in claimARes.body.batch) &&
    typeof claimARes.body?.noShowExecutionArn === "string";

  runner.record(
    "4b. Vol A claims 8 Paneer + 3 Dal -> PARTIALLY_CLAIMED (4+1 left, no PIN leak)",
    claimAOk,
    `HTTP ${claimARes.status}, claimId=${claimAId}, status=${claimARes.body?.batch?.status}, avail=${claimARes.body?.batch?.traysAvailable}`
  );

  // Vol B claims 4 Paneer + 1 Dal (5 trays) -> CLAIMED, 0 left
  const claimBRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    {
      volunteerId: "vol-rohan",
      items: [
        { itemId: "item_1", qty: 4 },
        { itemId: "item_2", qty: 1 },
      ],
    }
  );
  const claimBId = claimBRes.body?.claim?.claimId;
  const claimBOk =
    claimBRes.status === 200 &&
    typeof claimBId === "string" &&
    claimBRes.body?.batch?.status === "CLAIMED" &&
    claimBRes.body?.batch?.traysAvailable === 0 &&
    claimBRes.body?.batch?.items?.item_1?.traysAvailable === 0 &&
    claimBRes.body?.batch?.items?.item_2?.traysAvailable === 0 &&
    !("pickupCode" in claimBRes.body.batch);

  runner.record(
    "4c. Vol B claims remaining 4 Paneer + 1 Dal -> CLAIMED (0 left)",
    claimBOk,
    `HTTP ${claimBRes.status}, claimId=${claimBId}, status=${claimBRes.body?.batch?.status}`
  );

  // Vol C tries to claim 2 Paneer -> 409 Conflict with shortage details
  const claimCRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    { volunteerId: "vol-aarav", items: [{ itemId: "item_1", qty: 2 }] }
  );
  const shortages = claimCRes.body?.details?.shortages;
  runner.record(
    "4d. Vol C trying to claim 2 Paneer gets 409 Conflict with shortage details",
    claimCRes.status === 409 &&
      Array.isArray(shortages) &&
      shortages[0]?.itemId === "item_1" &&
      shortages[0]?.available === 0,
    `HTTP ${claimCRes.status}, error="${claimCRes.body?.error}"`
  );

  // =========================================================================
  // 5. Double-Cancel Race & Independent Per-Claim Lifecycles
  // =========================================================================
  const wrongCancel = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/cancel`,
    { volunteerId: "vol-rohan", claimId: claimAId }
  );
  runner.record(
    "5a. Wrong volunteer /cancel on Vol A claim rejected (403)",
    wrongCancel.status === 403,
    `HTTP ${wrongCancel.status}`
  );

  // Fire 2 simultaneous /cancel requests for Vol A's claim -> 1x 200, 1x 409, zero double-refund!
  const [cancel1, cancel2] = await Promise.all([
    postJson(`/batches/${encodeURIComponent(batch1Id)}/cancel`, {
      volunteerId: "vol-priya",
      claimId: claimAId,
    }),
    postJson(`/batches/${encodeURIComponent(batch1Id)}/cancel`, {
      volunteerId: "vol-priya",
      claimId: claimAId,
    }),
  ]);
  await sleep(500);
  const cancelStatuses = [cancel1.status, cancel2.status].sort((a, b) => a - b);
  const cancelWin = cancel1.status === 200 ? cancel1 : cancel2;
  const cancelWinBatch = cancelWin.body?.batch;
  const doubleCancelSafe =
    cancelStatuses[0] === 200 &&
    cancelStatuses[1] === 409 &&
    cancelWinBatch?.status === "PARTIALLY_CLAIMED" &&
    cancelWinBatch?.traysAvailable === 11 &&
    cancelWinBatch?.items?.item_1?.traysAvailable === 8 &&
    cancelWinBatch?.items?.item_2?.traysAvailable === 3 &&
    cancelWinBatch?.claims?.[claimBId]?.status === "CLAIMED" &&
    !("pickupCode" in cancelWinBatch);

  runner.record(
    "5b. Double-cancel race produces 1x 200 + 1x 409, refunds ONCE, keeps Vol B intact",
    doubleCancelSafe,
    `statuses=[${cancelStatuses.join(",")}], avail=${cancelWinBatch?.traysAvailable} (8+3), volB=${cancelWinBatch?.claims?.[claimBId]?.status}`
  );

  // Vol C re-claims the released 8 Paneer + 3 Dal
  const reclaimCRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/claim`,
    {
      volunteerId: "vol-aarav",
      items: [
        { itemId: "item_1", qty: 8 },
        { itemId: "item_2", qty: 3 },
      ],
    }
  );
  const claimCId = reclaimCRes.body?.claim?.claimId;
  runner.record(
    "5c. Vol C re-claims released 8 Paneer + 3 Dal -> CLAIMED",
    reclaimCRes.status === 200 &&
      typeof claimCId === "string" &&
      reclaimCRes.body?.batch?.status === "CLAIMED",
    `HTTP ${reclaimCRes.status}, claimId=${claimCId}`
  );

  // Per-claim PIN & auth guards on Vol B
  const wrongVolCheckin = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/checkin`,
    { volunteerId: "vol-aarav", claimId: claimBId, pickupCode }
  );
  const wrongPin = pickupCode === "0000" ? "9999" : "0000";
  const wrongPinCheckin = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/checkin`,
    { volunteerId: "vol-rohan", claimId: claimBId, pickupCode: wrongPin }
  );
  const skipDeliver = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/deliver`,
    { volunteerId: "vol-rohan", claimId: claimBId }
  );
  runner.record(
    "5d. Per-claim guards: wrong vol checkin (403), wrong PIN (403), skip deliver (409)",
    wrongVolCheckin.status === 403 &&
      wrongPinCheckin.status === 403 &&
      skipDeliver.status === 409,
    `wrongVol:${wrongVolCheckin.status}, wrongPin:${wrongPinCheckin.status}, skipDeliver:${skipDeliver.status}`
  );

  // Vol B checks in with PIN -> CHECKED_IN; Vol C stays CLAIMED
  const checkinBRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/checkin`,
    { volunteerId: "vol-rohan", claimId: claimBId, pickupCode }
  );
  runner.record(
    "5e. Vol B checks in with valid PIN (Vol C stays CLAIMED, no PIN leak)",
    checkinBRes.status === 200 &&
      checkinBRes.body?.claim?.status === "CHECKED_IN" &&
      checkinBRes.body?.claim?.claimExpiresAt === null &&
      checkinBRes.body?.batch?.claims?.[claimCId]?.status === "CLAIMED" &&
      !("pickupCode" in checkinBRes.body.batch),
    `HTTP ${checkinBRes.status}, volB=${checkinBRes.body?.claim?.status}, volC=${checkinBRes.body?.batch?.claims?.[claimCId]?.status}`
  );

  // Wrong volunteer deliver -> 403; Vol B delivers -> 200; duplicate deliver -> 409
  const wrongDeliver = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/deliver`,
    { volunteerId: "vol-aarav", claimId: claimBId }
  );
  const deliverBRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/deliver`,
    { volunteerId: "vol-rohan", claimId: claimBId }
  );
  const dupDeliverB = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/deliver`,
    { volunteerId: "vol-rohan", claimId: claimBId }
  );
  runner.record(
    "5f. Vol B deliver flow: wrong vol (403), deliver (200), duplicate (409)",
    wrongDeliver.status === 403 &&
      deliverBRes.status === 200 &&
      deliverBRes.body?.batch?.traysDelivered === 5 &&
      dupDeliverB.status === 409 &&
      !("pickupCode" in deliverBRes.body.batch),
    `wrongVol:${wrongDeliver.status}, deliver:${deliverBRes.status}, dup:${dupDeliverB.status}`
  );

  // Vol C checks in & delivers -> entire batch reaches DELIVERED (16/16)
  const checkinCRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/checkin`,
    { volunteerId: "vol-aarav", claimId: claimCId, pickupCode }
  );
  const deliverCRes = await pacedJson(
    "POST",
    `/batches/${encodeURIComponent(batch1Id)}/deliver`,
    { volunteerId: "vol-aarav", claimId: claimCId }
  );
  const finalEvents = (deliverCRes.body?.batch?.history || []).map((h) => h.event);
  runner.record(
    "5g. Vol C completes delivery -> batch status DELIVERED (16/16) with full history",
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

  // =========================================================================
  // 6. 10-Way Concurrent Partial Claim Race (12 Paneer + 4 Dal)
  // =========================================================================
  const raceCreate = await pacedJson("POST", "/batches", {
    venueName: "10-Way Partial Race Hall",
    location: "Connaught Place, New Delhi",
    lat: 28.631451,
    lng: 77.219684,
    items: [
      { name: "Shahi Paneer", traysTotal: 12 },
      { name: "Dal Makhani", traysTotal: 4 },
    ],
    safetyMinutes: 90,
    demoMode: false,
  });
  const raceBatchId = raceCreate.body?.batch?.batchId;
  if (raceCreate.status !== 201 || !raceBatchId) {
    throw new Error(`Race batch creation failed: ${JSON.stringify(raceCreate.body)}`);
  }

  // Wait for API Gateway burst bucket (20) to refill cleanly
  await sleep(1600);

  const raceRequests = Array.from({ length: 10 }, (_, idx) => {
    const isLarge = idx < 5;
    return {
      volunteerId: `race-vol-${idx + 1}`,
      paneer: isLarge ? 8 : 4,
      dal: isLarge ? 3 : 1,
    };
  });

  const raceResponses = await Promise.all(
    raceRequests.map(async (req) => {
      const res = await postJson(
        `/batches/${encodeURIComponent(raceBatchId)}/claim`,
        {
          volunteerId: req.volunteerId,
          items: [
            { itemId: "item_1", qty: req.paneer },
            { itemId: "item_2", qty: req.dal },
          ],
        }
      );
      return { ...req, ...res };
    })
  );
  await sleep(1200);

  const raceWinners = raceResponses.filter((r) => r.status === 200);
  const raceConflicts = raceResponses.filter((r) => r.status === 409);
  const raceOthers = raceResponses.filter(
    (r) => r.status !== 200 && r.status !== 409
  );
  const claimedPaneer = raceWinners.reduce((sum, w) => sum + w.paneer, 0);
  const claimedDal = raceWinners.reduce((sum, w) => sum + w.dal, 0);

  const postRaceFeed = await pacedJson("GET", "/batches?limit=50");
  const raceBatchFinal = (postRaceFeed.body?.batches || []).find(
    (b) => b.batchId === raceBatchId
  );

  const raceMathOk =
    raceOthers.length === 0 &&
    raceWinners.length >= 1 &&
    raceWinners.length + raceConflicts.length === 10 &&
    claimedPaneer <= 12 &&
    claimedDal <= 4 &&
    raceBatchFinal?.items?.item_1?.traysAvailable === 12 - claimedPaneer &&
    raceBatchFinal?.items?.item_2?.traysAvailable === 4 - claimedDal &&
    raceBatchFinal?.traysAvailable === 16 - (claimedPaneer + claimedDal) &&
    raceBatchFinal.items.item_1.traysAvailable >= 0 &&
    raceBatchFinal.items.item_2.traysAvailable >= 0;

  runner.record(
    "6. 10-way concurrent partial claim race: zero over-allocation, exact inventory",
    raceMathOk,
    `200=${raceWinners.length}, 409=${raceConflicts.length}, other=${raceOthers.length}, claimed=${claimedPaneer}P+${claimedDal}D, remaining=${raceBatchFinal?.items?.item_1?.traysAvailable}P+${raceBatchFinal?.items?.item_2?.traysAvailable}D`
  );

  // =========================================================================
  // 7. POST /alerts/subscribe
  // =========================================================================
  const badSub = await pacedJson("POST", "/alerts/subscribe", {
    email: "not-an-email",
  });
  requireEnv("TEST_EMAIL");
  const goodSub = await pacedJson("POST", "/alerts/subscribe", {
    email: process.env.TEST_EMAIL,
  });
  runner.record(
    "7. POST /alerts/subscribe rejects invalid (400) and accepts TEST_EMAIL (200)",
    badSub.status === 400 &&
      goodSub.status === 200 &&
      goodSub.body?.status === "pending_confirmation",
    `invalid:${badSub.status}, valid:${goodSub.status}`
  );

  runner.summarize();
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
