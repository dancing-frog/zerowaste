import {
  API_BASE_URL,
  waitWithProgress,
  requestJson,
  getDemoTokens,
  createTestRunner,
} from "./test-helpers.mjs";

const STALE_TIMER_SEPARATION_SEC = 8;
const NOSHOW_CHECK_WAIT_SEC = 16;
const DEMO_EXPIRY_WAIT_BUFFER_MS = 96000;

async function fetchBatchMap(token) {
  const res = await requestJson("GET", "/batches?limit=50", undefined, { token });
  if (res.status !== 200 || !Array.isArray(res.body?.batches)) {
    throw new Error(`GET /batches failed with HTTP ${res.status}: ${JSON.stringify(res.body)}`);
  }
  return new Map(res.body.batches.map((batch) => [batch.batchId, batch]));
}

async function setupPartialSplitBatchA(runner, tokens) {
  const createdAtLocal = Date.now();
  const createA = await requestJson(
    "POST",
    "/batches",
    {
      venueName: "StepFn Multi-Claim Venue A",
      location: "Chhatarpur, New Delhi",
      lat: 28.504126,
      lng: 77.184612,
      items: [{ name: "Shahi Paneer", traysTotal: 12 }, { name: "Dal Makhani", traysTotal: 4 }],
      demoMode: true,
    },
    { token: tokens["demo-host"] }
  );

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
  if (!createAOk) throw new Error(`Batch A creation failed: ${JSON.stringify(createA.body)}`);

  const claimHeroA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/claim`,
    { items: [{ itemId: "item_1", qty: 8 }, { itemId: "item_2", qty: 3 }] },
    { token: tokens["vol-priya"] }
  );
  const heroClaimId = claimHeroA.body?.claim?.claimId;

  const checkinHeroA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/checkin`,
    { claimId: heroClaimId, pickupCode: batchAPin },
    { token: tokens["vol-priya"] }
  );

  const claimNoShowA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/claim`,
    { items: [{ itemId: "item_1", qty: 4 }, { itemId: "item_2", qty: 1 }] },
    { token: tokens["vol-rohan"] }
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
    "2. Batch A split: vol-priya checks in (8+3), vol-rohan claims (4+1)",
    setupAOk,
    `heroClaim=${heroClaimId}(CHECKED_IN), noShowClaim=${noShowClaimId}(CLAIMED)`
  );
  if (!setupAOk) throw new Error("Batch A split setup failed");

  return { batchAId, heroClaimId, noShowClaimId, createdAtLocal };
}

async function setupStaleTimerBatchB(runner, tokens) {
  const createdAtLocal = Date.now();
  const createB = await requestJson(
    "POST",
    "/batches",
    {
      venueName: "StepFn Stale-Timer Partial Venue B",
      location: "Dwarka Sector 10, New Delhi",
      lat: 28.581942,
      lng: 77.058814,
      items: [{ name: "Veg Biryani", traysTotal: 10 }],
      demoMode: true,
    },
    { token: tokens["demo-host"] }
  );

  const batchBId = createB.body?.batch?.batchId;
  const batchBPin = createB.body?.batch?.pickupCode;
  const claimBFirst = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/claim`,
    { items: [{ itemId: "item_1", qty: 6 }] },
    { token: tokens["vol-aarav"] }
  );
  const firstClaimId = claimBFirst.body?.claim?.claimId;
  const cancelBFirst = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/cancel`,
    { claimId: firstClaimId },
    { token: tokens["vol-aarav"] }
  );

  const setupBOk =
    createB.status === 201 &&
    claimBFirst.status === 200 &&
    cancelBFirst.status === 200 &&
    cancelBFirst.body?.batch?.traysAvailable === 10;

  runner.record(
    "3. Batch B stale-timer setup: create (10x Biryani) -> vol-aarav claim (6) -> cancel",
    setupBOk,
    `create:${createB.status}, claim:${claimBFirst.status}, cancel:${cancelBFirst.status}`
  );
  if (!setupBOk) throw new Error("Batch B setup failed");

  await waitWithProgress(STALE_TIMER_SEPARATION_SEC, "separate stale timer #1 from vol-meera timer #2 on Batch B");

  const claimBSecond = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/claim`,
    { items: [{ itemId: "item_1", qty: 6 }] },
    { token: tokens["vol-meera"] }
  );
  const secondClaimId = claimBSecond.body?.claim?.claimId;
  runner.record(
    "4. Batch B re-claimed (6x Biryani) by vol-meera (starts timer #2)",
    claimBSecond.status === 200 && typeof secondClaimId === "string" && claimBSecond.body?.batch?.traysAvailable === 4,
    `HTTP ${claimBSecond.status}, claimId=${secondClaimId}, avail=${claimBSecond.body?.batch?.traysAvailable}`
  );

  return { batchBId, batchBPin, secondClaimId, createdAtLocal };
}

async function verifyNoShowAndStaleTimerOutcomes(runner, tokens, stateA, stateB) {
  await waitWithProgress(NOSHOW_CHECK_WAIT_SEC, "let Batch A partial no-show timer AND Batch B stale timer #1 fire");

  const midMap = await fetchBatchMap(tokens["vol-priya"]);

  const midB = midMap.get(stateB.batchBId);
  const secondClaimMid = midB?.claims?.[stateB.secondClaimId];
  runner.record(
    "5. Batch B vol-meera claim stays CLAIMED after stale timer #1 fired",
    secondClaimMid?.status === "CLAIMED" && midB?.traysAvailable === 4,
    `claimStatus=${secondClaimMid?.status}, avail=${midB?.traysAvailable}`
  );

  const checkinBSecond = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(stateB.batchBId)}/checkin`,
    { claimId: stateB.secondClaimId, pickupCode: stateB.batchBPin },
    { token: tokens["vol-meera"] }
  );
  runner.record(
    "6. vol-meera checks in Batch B with valid PIN before timer #2 fires",
    checkinBSecond.status === 200 && checkinBSecond.body?.claim?.status === "CHECKED_IN",
    `HTTP ${checkinBSecond.status}, status=${checkinBSecond.body?.claim?.status}`
  );

  const midA = midMap.get(stateA.batchAId);
  const midAHistory = (midA?.history || []).map((entry) => entry.event);
  const partialAutoReleaseOk =
    midA?.status === "PARTIALLY_CLAIMED" &&
    midA?.traysAvailable === 5 &&
    midA?.items?.item_1?.traysAvailable === 4 &&
    midA?.items?.item_2?.traysAvailable === 1 &&
    midA?.claims?.[stateA.noShowClaimId]?.status === "AUTO_RELEASED" &&
    midA?.claims?.[stateA.heroClaimId]?.status === "CHECKED_IN" &&
    midAHistory.includes("AUTO_RELEASED_NOSHOW");

  runner.record(
    "7. Batch A partial no-show released ONLY vol-rohan (4+1), kept vol-priya CHECKED_IN",
    partialAutoReleaseOk,
    `status=${midA?.status}, avail=${midA?.traysAvailable} (${midA?.items?.item_1?.traysAvailable}P+${midA?.items?.item_2?.traysAvailable}D), hero=${midA?.claims?.[stateA.heroClaimId]?.status}, noShow=${midA?.claims?.[stateA.noShowClaimId]?.status}`
  );
}

async function verifyPartialExpiryAndPostExpiryDelivery(runner, tokens, stateA, stateB) {
  const targetTime = Math.max(stateA.createdAtLocal, stateB.createdAtLocal) + DEMO_EXPIRY_WAIT_BUFFER_MS;
  const remainingSeconds = Math.max(1, Math.ceil((targetTime - Date.now()) / 1000));
  await waitWithProgress(remainingSeconds, "90s demo food safety expiry window for Batch A and Batch B");

  const finalMap = await fetchBatchMap(tokens["vol-priya"]);
  const finalA = finalMap.get(stateA.batchAId);
  const finalB = finalMap.get(stateB.batchBId);
  const finalAHistory = (finalA?.history || []).map((entry) => entry.event);

  const partialExpiryOk =
    finalA?.expired === true &&
    finalA?.traysAvailable === 0 &&
    finalA?.items?.item_1?.traysAvailable === 0 &&
    finalA?.items?.item_2?.traysAvailable === 0 &&
    finalA?.claims?.[stateA.heroClaimId]?.status === "CHECKED_IN" &&
    finalA?.status === "CHECKED_IN" &&
    finalAHistory.includes("EXPIRED");

  runner.record(
    "8. Batch A partial expiry: unclaimed 4+1 expired, vol-priya CHECKED_IN protected",
    partialExpiryOk,
    `expired=${finalA?.expired}, avail=${finalA?.traysAvailable}, status=${finalA?.status}, hero=${finalA?.claims?.[stateA.heroClaimId]?.status}`
  );

  const claimExpiredA = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(stateA.batchAId)}/claim`,
    { items: [{ itemId: "item_1", qty: 1 }] },
    { token: tokens["vol-rohan"] }
  );
  runner.record(
    "9. /claim on expired Batch A rejected (409)",
    claimExpiredA.status === 409,
    `HTTP ${claimExpiredA.status}, error="${claimExpiredA.body?.error}"`
  );

  const deliverHeroAfterExpiry = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(stateA.batchAId)}/deliver`,
    { claimId: stateA.heroClaimId },
    { token: tokens["vol-priya"] }
  );
  runner.record(
    "10. vol-priya delivers CHECKED_IN claim AFTER batch expiry -> PARTIALLY_DELIVERED (200)",
    deliverHeroAfterExpiry.status === 200 &&
      deliverHeroAfterExpiry.body?.claim?.status === "DELIVERED" &&
      deliverHeroAfterExpiry.body?.batch?.status === "PARTIALLY_DELIVERED" &&
      deliverHeroAfterExpiry.body?.batch?.traysDelivered === 11,
    `HTTP ${deliverHeroAfterExpiry.status}, batchStatus=${deliverHeroAfterExpiry.body?.batch?.status}, rescued=${deliverHeroAfterExpiry.body?.batch?.traysDelivered}/16`
  );

  runner.record(
    "11. Batch B unclaimed 4 Biryani expired while vol-meera stayed CHECKED_IN",
    finalB?.expired === true && finalB?.traysAvailable === 0 && finalB?.claims?.[stateB.secondClaimId]?.status === "CHECKED_IN",
    `expired=${finalB?.expired}, avail=${finalB?.traysAvailable}, volSecond=${finalB?.claims?.[stateB.secondClaimId]?.status}`
  );
}

async function main() {
  console.log(`Target API: ${API_BASE_URL}`);
  console.log("Authenticating Cognito demo accounts...");
  const tokens = await getDemoTokens();
  console.log("------------------------------------------------------------");

  const runner = createTestRunner();
  const stateA = await setupPartialSplitBatchA(runner, tokens);
  const stateB = await setupStaleTimerBatchB(runner, tokens);
  await verifyNoShowAndStaleTimerOutcomes(runner, tokens, stateA, stateB);
  await verifyPartialExpiryAndPostExpiryDelivery(runner, tokens, stateA, stateB);
  runner.summarize();
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
