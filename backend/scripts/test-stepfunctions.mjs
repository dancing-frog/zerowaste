import {
  API_BASE_URL,
  waitWithProgress,
  requestJson,
  createTestRunner,
} from "./test-helpers.mjs";

async function fetchBatchMap() {
  const res = await requestJson("GET", "/batches?limit=50");
  if (res.status !== 200 || !Array.isArray(res.body?.batches)) {
    throw new Error(
      `GET /batches failed with HTTP ${res.status}: ${JSON.stringify(res.body)}`
    );
  }
  const map = new Map();
  for (const batch of res.body.batches) {
    map.set(batch.batchId, batch);
  }
  return map;
}

async function main() {
  console.log(`Target API: ${API_BASE_URL}`);
  console.log("------------------------------------------------------------");

  const runner = createTestRunner();

  // =========================================================================
  // 1. Batch A (demoMode: true, 12x Shahi Paneer + 4x Dal Makhani)
  //    - Vol A (vol-hero) claims 8 Paneer + 3 Dal and checks in with PIN.
  //    - Vol B (vol-noshow) claims 4 Paneer + 1 Dal and does NOT check in.
  // =========================================================================
  const batchACreatedLocal = Date.now();
  const createA = await requestJson("POST", "/batches", {
    venueName: "StepFn Multi-Claim Venue A",
    location: "Chhatarpur, New Delhi",
    lat: 28.504126,
    lng: 77.184612,
    items: [
      { name: "Shahi Paneer", traysTotal: 12 },
      { name: "Dal Makhani", traysTotal: 4 },
    ],
    demoMode: true,
  });

  const batchAId = createA.body?.batch?.batchId;
  const batchAPin = createA.body?.batch?.pickupCode;
  const createAOk =
    createA.status === 201 &&
    typeof batchAId === "string" &&
    typeof batchAPin === "string" &&
    /^\d{4}$/.test(batchAPin) &&
    typeof createA.body?.expiryExecutionArn === "string";

  runner.record(
    "1. Create Batch A (demoMode: true, 12x Paneer + 4x Dal)",
    createAOk,
    `HTTP ${createA.status}, batchId=${batchAId || "none"}, pin=${batchAPin || "missing"}`
  );
  if (!createAOk) {
    throw new Error(`Batch A creation failed: ${JSON.stringify(createA.body)}`);
  }

  const claimHeroA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/claim`,
    {
      volunteerId: "vol-hero",
      items: [
        { itemId: "item_1", qty: 8 },
        { itemId: "item_2", qty: 3 },
      ],
    }
  );
  const heroClaimId = claimHeroA.body?.claim?.claimId;

  const checkinHeroA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/checkin`,
    { volunteerId: "vol-hero", claimId: heroClaimId, pickupCode: batchAPin }
  );

  const claimNoShowA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/claim`,
    {
      volunteerId: "vol-noshow",
      items: [
        { itemId: "item_1", qty: 4 },
        { itemId: "item_2", qty: 1 },
      ],
    }
  );
  const noShowClaimId = claimNoShowA.body?.claim?.claimId;

  const setupAOk =
    claimHeroA.status === 200 &&
    checkinHeroA.status === 200 &&
    checkinHeroA.body?.claim?.status === "CHECKED_IN" &&
    claimNoShowA.status === 200 &&
    typeof noShowClaimId === "string" &&
    claimNoShowA.body?.batch?.traysAvailable === 0;

  runner.record(
    "2. Batch A split: vol-hero checks in (8+3), vol-noshow claims (4+1)",
    setupAOk,
    `heroClaim=${heroClaimId}(CHECKED_IN), noShowClaim=${noShowClaimId}(CLAIMED)`
  );
  if (!setupAOk) {
    throw new Error("Batch A split setup failed");
  }

  // =========================================================================
  // 2. Batch B (Stale-Timer Race on Partial Claims)
  //    - vol-first claims 6x Veg Biryani (timer #1) and immediately cancels.
  //    - wait 8s -> vol-second claims 6x Veg Biryani (timer #2).
  // =========================================================================
  const batchBCreatedLocal = Date.now();
  const createB = await requestJson("POST", "/batches", {
    venueName: "StepFn Stale-Timer Partial Venue B",
    location: "Dwarka Sector 10, New Delhi",
    lat: 28.581942,
    lng: 77.058814,
    items: [{ name: "Veg Biryani", traysTotal: 10 }],
    demoMode: true,
  });

  const batchBId = createB.body?.batch?.batchId;
  const batchBPin = createB.body?.batch?.pickupCode;
  const claimBFirst = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/claim`,
    { volunteerId: "vol-first", items: [{ itemId: "item_1", qty: 6 }] }
  );
  const firstClaimId = claimBFirst.body?.claim?.claimId;
  const cancelBFirst = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/cancel`,
    { volunteerId: "vol-first", claimId: firstClaimId }
  );

  const setupBOk =
    createB.status === 201 &&
    claimBFirst.status === 200 &&
    cancelBFirst.status === 200 &&
    cancelBFirst.body?.batch?.traysAvailable === 10;

  runner.record(
    "3. Batch B stale-timer setup: create (10x Biryani) -> vol-first claim (6) -> cancel",
    setupBOk,
    `create:${createB.status}, claim:${claimBFirst.status}, cancel:${cancelBFirst.status}`
  );
  if (!setupBOk) {
    throw new Error("Batch B setup failed");
  }

  await waitWithProgress(
    8,
    "separate stale timer #1 from vol-second timer #2 on Batch B"
  );

  const claimBSecond = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/claim`,
    { volunteerId: "vol-second", items: [{ itemId: "item_1", qty: 6 }] }
  );
  const secondClaimId = claimBSecond.body?.claim?.claimId;
  runner.record(
    "4. Batch B re-claimed (6x Biryani) by vol-second (starts timer #2)",
    claimBSecond.status === 200 &&
      typeof secondClaimId === "string" &&
      claimBSecond.body?.batch?.traysAvailable === 4,
    `HTTP ${claimBSecond.status}, claimId=${secondClaimId}, avail=${claimBSecond.body?.batch?.traysAvailable}`
  );

  // Wait 16s:
  //  - Batch A's vol-noshow timer (~25s elapsed) HAS fired.
  //  - Batch B's stale timer #1 (~24s elapsed) HAS fired.
  //  - Batch B's vol-second timer #2 (~16s elapsed) has NOT fired yet (~4s margin).
  await waitWithProgress(
    16,
    "let Batch A partial no-show timer AND Batch B stale timer #1 fire"
  );

  const midMap = await fetchBatchMap();

  // Check Batch B stale timer #1 did NOT touch vol-second's claim
  const midB = midMap.get(batchBId);
  const secondClaimMid = midB?.claims?.[secondClaimId];
  runner.record(
    "5. Batch B vol-second claim stays CLAIMED after stale timer #1 fired",
    secondClaimMid?.status === "CLAIMED" && midB?.traysAvailable === 4,
    `claimStatus=${secondClaimMid?.status}, avail=${midB?.traysAvailable}`
  );

  // Check in Batch B vol-second with PIN before timer #2 fires
  const checkinBSecond = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/checkin`,
    { volunteerId: "vol-second", claimId: secondClaimId, pickupCode: batchBPin }
  );
  runner.record(
    "6. vol-second checks in Batch B with valid PIN before timer #2 fires",
    checkinBSecond.status === 200 &&
      checkinBSecond.body?.claim?.status === "CHECKED_IN",
    `HTTP ${checkinBSecond.status}, status=${checkinBSecond.body?.claim?.status}`
  );

  // Check Batch A: ONLY vol-noshow's 4 Paneer + 1 Dal auto-released; vol-hero stayed CHECKED_IN!
  const midA = midMap.get(batchAId);
  const midAHistory = (midA?.history || []).map((h) => h.event);
  const partialAutoReleaseOk =
    midA?.status === "PARTIALLY_CLAIMED" &&
    midA?.traysAvailable === 5 &&
    midA?.items?.item_1?.traysAvailable === 4 &&
    midA?.items?.item_2?.traysAvailable === 1 &&
    midA?.claims?.[noShowClaimId]?.status === "AUTO_RELEASED" &&
    midA?.claims?.[heroClaimId]?.status === "CHECKED_IN" &&
    midAHistory.includes("AUTO_RELEASED_NOSHOW");

  runner.record(
    "7. Batch A partial no-show released ONLY vol-noshow (4+1), kept vol-hero CHECKED_IN",
    partialAutoReleaseOk,
    `status=${midA?.status}, avail=${midA?.traysAvailable} (${midA?.items?.item_1?.traysAvailable}P+${midA?.items?.item_2?.traysAvailable}D), hero=${midA?.claims?.[heroClaimId]?.status}, noShow=${midA?.claims?.[noShowClaimId]?.status}`
  );

  // Wait until >= 96s have elapsed since both Batch A and Batch B were created
  const targetTime = Math.max(batchACreatedLocal, batchBCreatedLocal) + 96000;
  const remainingSeconds = Math.max(
    1,
    Math.ceil((targetTime - Date.now()) / 1000)
  );
  await waitWithProgress(
    remainingSeconds,
    "90s demo food safety expiry window for Batch A and Batch B"
  );

  const finalMap = await fetchBatchMap();
  const finalA = finalMap.get(batchAId);
  const finalB = finalMap.get(batchBId);
  const finalAHistory = (finalA?.history || []).map((h) => h.event);

  // Batch A: unclaimed 4 Paneer + 1 Dal expired (traysAvailable = 0, expired = true),
  // while vol-hero's CHECKED_IN claim was NOT expired!
  const partialExpiryOk =
    finalA?.expired === true &&
    finalA?.traysAvailable === 0 &&
    finalA?.items?.item_1?.traysAvailable === 0 &&
    finalA?.items?.item_2?.traysAvailable === 0 &&
    finalA?.claims?.[heroClaimId]?.status === "CHECKED_IN" &&
    finalA?.status === "CHECKED_IN" &&
    finalAHistory.includes("EXPIRED");

  runner.record(
    "8. Batch A partial expiry: unclaimed 4+1 expired, vol-hero CHECKED_IN protected",
    partialExpiryOk,
    `expired=${finalA?.expired}, avail=${finalA?.traysAvailable}, status=${finalA?.status}, hero=${finalA?.claims?.[heroClaimId]?.status}`
  );

  // Claiming expired Batch A must return 409
  const claimExpiredA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/claim`,
    { volunteerId: "vol-late", items: [{ itemId: "item_1", qty: 1 }] }
  );
  runner.record(
    "9. /claim on expired Batch A rejected (409)",
    claimExpiredA.status === 409,
    `HTTP ${claimExpiredA.status}, error="${claimExpiredA.body?.error}"`
  );

  // Vol A (checked in before expiry) CAN STILL complete delivery after expiry -> PARTIALLY_DELIVERED
  const deliverHeroAfterExpiry = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/deliver`,
    { volunteerId: "vol-hero", claimId: heroClaimId }
  );
  runner.record(
    "10. vol-hero delivers CHECKED_IN claim AFTER batch expiry -> PARTIALLY_DELIVERED (200)",
    deliverHeroAfterExpiry.status === 200 &&
      deliverHeroAfterExpiry.body?.claim?.status === "DELIVERED" &&
      deliverHeroAfterExpiry.body?.batch?.status === "PARTIALLY_DELIVERED" &&
      deliverHeroAfterExpiry.body?.batch?.traysDelivered === 11,
    `HTTP ${deliverHeroAfterExpiry.status}, batchStatus=${deliverHeroAfterExpiry.body?.batch?.status}, rescued=${deliverHeroAfterExpiry.body?.batch?.traysDelivered}/16`
  );

  // Batch B: unclaimed 4 Biryani expired, vol-second stayed CHECKED_IN
  runner.record(
    "11. Batch B unclaimed 4 Biryani expired while vol-second stayed CHECKED_IN",
    finalB?.expired === true &&
      finalB?.traysAvailable === 0 &&
      finalB?.claims?.[secondClaimId]?.status === "CHECKED_IN",
    `expired=${finalB?.expired}, avail=${finalB?.traysAvailable}, volSecond=${finalB?.claims?.[secondClaimId]?.status}`
  );

  runner.summarize();
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
