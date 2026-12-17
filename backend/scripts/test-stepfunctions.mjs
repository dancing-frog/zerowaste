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

  // 1. Create Batch A (demoMode: true, 90s expiry) and leave it unclaimed
  const batchACreatedLocal = Date.now();
  const createA = await requestJson("POST", "/batches", {
    venueName: "StepFn Expiry Test Venue A",
    foodSummary: "12 trays dal tadka and jeera rice",
    location: "C-Scheme, Jaipur",
    lat: 26.912434,
    lng: 75.78727,
    traysTotal: 12,
    demoMode: true,
  });

  const batchAId = createA.body?.batch?.batchId;
  const createAOk =
    createA.status === 201 &&
    typeof batchAId === "string" &&
    createA.body?.batch?.status === "OPEN" &&
    typeof createA.body?.expiryExecutionArn === "string";

  runner.record(
    "1. Create Batch A (demoMode: true, unclaimed)",
    createAOk,
    `HTTP ${createA.status}, batchId=${batchAId || "none"}, expiryExecutionArn=${createA.body?.expiryExecutionArn ? "started" : "missing"}`
  );

  if (!createAOk) {
    throw new Error(`Batch A creation failed: ${JSON.stringify(createA.body)}`);
  }

  // 2. Create Batch B (demoMode: true), claim as vol-noshow (20s timer #B1)
  const batchBCreatedLocal = Date.now();
  const batchBTrays = 10;
  const createB = await requestJson("POST", "/batches", {
    venueName: "StepFn No-Show Test Venue B",
    foodSummary: "10 trays paneer butter masala and naan",
    location: "Vaishali Nagar, Jaipur",
    lat: 26.905612,
    lng: 75.741289,
    traysTotal: batchBTrays,
    demoMode: true,
  });

  const batchBId = createB.body?.batch?.batchId;
  const batchBPin = createB.body?.batch?.pickupCode;
  const createBOk =
    createB.status === 201 &&
    typeof batchBId === "string" &&
    typeof batchBPin === "string" &&
    /^\d{4}$/.test(batchBPin) &&
    typeof createB.body?.expiryExecutionArn === "string";

  runner.record(
    "2. Create Batch B (demoMode: true, capture pickupCode)",
    createBOk,
    `HTTP ${createB.status}, batchId=${batchBId || "none"}, pickupCode=${batchBPin || "missing"}`
  );

  if (!createBOk) {
    throw new Error(`Batch B creation failed: ${JSON.stringify(createB.body)}`);
  }

  const claimNoShow = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/claim`,
    { volunteerId: "vol-noshow" }
  );
  const claimNoShowOk =
    claimNoShow.status === 200 &&
    claimNoShow.body?.batch?.status === "CLAIMED" &&
    claimNoShow.body?.batch?.claimedBy === "vol-noshow" &&
    typeof claimNoShow.body?.batch?.claimExpiresAt === "number" &&
    typeof claimNoShow.body?.noShowExecutionArn === "string";

  runner.record(
    "3. Claim Batch B as vol-noshow (starts 20s no-show timer)",
    claimNoShowOk,
    `HTTP ${claimNoShow.status}, status=${claimNoShow.body?.batch?.status}`
  );

  if (!claimNoShowOk) {
    throw new Error(
      `Batch B initial claim failed: ${JSON.stringify(claimNoShow.body)}`
    );
  }

  // 3. Stale-Timer Race Setup on Batch C:
  //    vol-first claims (starts timer #C1 at T0), immediately cancels,
  //    wait 8s, vol-second claims (starts timer #C2 at T0+8s).
  const batchCCreatedLocal = Date.now();
  const createC = await requestJson("POST", "/batches", {
    venueName: "StepFn Stale-Timer Race Venue C",
    foodSummary: "8 trays rajma chawal",
    location: "Raja Park, Jaipur",
    lat: 26.898123,
    lng: 75.829411,
    traysTotal: 8,
    demoMode: true,
  });

  const batchCId = createC.body?.batch?.batchId;
  const batchCPin = createC.body?.batch?.pickupCode;
  const claimCFirst = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchCId)}/claim`,
    { volunteerId: "vol-first" }
  );
  const cancelCFirst = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchCId)}/cancel`,
    { volunteerId: "vol-first" }
  );
  const setupCOk =
    createC.status === 201 &&
    typeof batchCId === "string" &&
    typeof batchCPin === "string" &&
    claimCFirst.status === 200 &&
    cancelCFirst.status === 200 &&
    cancelCFirst.body?.batch?.status === "OPEN";

  runner.record(
    "4. Batch C stale-timer setup: create -> vol-first claim (timer #1) -> cancel",
    setupCOk,
    `create:${createC.status}, claim:${claimCFirst.status}, cancel:${cancelCFirst.status}`
  );

  if (!setupCOk) {
    throw new Error(`Batch C setup failed`);
  }

  // Wait 8s so timer #1 (T0+20s) and timer #2 (T0+28s) have a wide 8s separation
  await waitWithProgress(8, "separate stale timer #1 from vol-second timer #2 on Batch C");

  const claimCSecond = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchCId)}/claim`,
    { volunteerId: "vol-second" }
  );
  runner.record(
    "5. Batch C re-claimed by vol-second (starts timer #2)",
    claimCSecond.status === 200 &&
      claimCSecond.body?.batch?.claimedBy === "vol-second",
    `HTTP ${claimCSecond.status}, claimedBy=${claimCSecond.body?.batch?.claimedBy}`
  );

  // Wait 15s -> now ~23-24s since timer #1 and ~25s since Batch B's vol-noshow claim,
  // while Batch C's timer #2 still has ~5s remaining before firing!
  await waitWithProgress(
    15,
    "let Batch B no-show timer AND Batch C stale timer #1 fire while Batch C timer #2 is still pending"
  );

  const midMap = await fetchBatchMap();

  // Verify Batch C was NOT released by stale timer #1
  const batchCAfterStale = midMap.get(batchCId);
  const staleNoOpOk =
    batchCAfterStale?.status === "CLAIMED" &&
    batchCAfterStale?.claimedBy === "vol-second";
  runner.record(
    "6. Batch C still CLAIMED by vol-second after stale timer #1 fired",
    staleNoOpOk,
    `status=${batchCAfterStale?.status}, claimedBy=${batchCAfterStale?.claimedBy}`
  );

  // Immediately check in Batch C as vol-second with valid PIN
  const checkinCSecond = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchCId)}/checkin`,
    { volunteerId: "vol-second", pickupCode: batchCPin }
  );
  runner.record(
    "7. vol-second checks in Batch C with valid PIN before timer #2 fires",
    checkinCSecond.status === 200 &&
      checkinCSecond.body?.batch?.status === "CHECKED_IN",
    `HTTP ${checkinCSecond.status}, status=${checkinCSecond.body?.batch?.status}`
  );

  // Verify Batch B auto-released back to OPEN
  const batchBAfterNoShow = midMap.get(batchBId);
  const noShowHistoryEvents = Array.isArray(batchBAfterNoShow?.history)
    ? batchBAfterNoShow.history.map((e) => e.event)
    : [];
  const autoReleasedOk =
    batchBAfterNoShow?.status === "OPEN" &&
    batchBAfterNoShow?.claimedBy === null &&
    batchBAfterNoShow?.claimedAt === null &&
    batchBAfterNoShow?.claimExpiresAt === null &&
    batchBAfterNoShow?.traysAvailable === batchBTrays &&
    noShowHistoryEvents.includes("AUTO_RELEASED_NOSHOW");

  runner.record(
    "8. Batch B auto-released to OPEN with AUTO_RELEASED_NOSHOW history",
    autoReleasedOk,
    `status=${batchBAfterNoShow?.status}, traysAvailable=${batchBAfterNoShow?.traysAvailable}/${batchBTrays}, history=[${noShowHistoryEvents.join(" -> ")}]`
  );

  // Re-claim Batch B as vol-hero and check in with pickupCode
  const claimHero = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/claim`,
    { volunteerId: "vol-hero" }
  );
  const checkinHero = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchBId)}/checkin`,
    { volunteerId: "vol-hero", pickupCode: batchBPin }
  );
  const heroCheckinOk =
    claimHero.status === 200 &&
    checkinHero.status === 200 &&
    checkinHero.body?.batch?.status === "CHECKED_IN" &&
    checkinHero.body?.batch?.claimedBy === "vol-hero" &&
    checkinHero.body?.batch?.claimExpiresAt === null;

  runner.record(
    "9. Re-claim Batch B as vol-hero and check in with pickupCode",
    heroCheckinOk,
    `claim HTTP ${claimHero.status}, checkin HTTP ${checkinHero.status}, status=${checkinHero.body?.batch?.status}`
  );

  // Wait 25s so both Batch C timer #2 and Batch B hero timer have fired and no-oped
  await waitWithProgress(
    25,
    "verify checked-in Batch B and Batch C ignore their remaining no-show timers"
  );

  const mapAfterHeroWait = await fetchBatchMap();
  const batchBAfterWait = mapAfterHeroWait.get(batchBId);
  const batchCAfterWait = mapAfterHeroWait.get(batchCId);
  runner.record(
    "10. Batch B and Batch C remain CHECKED_IN after no-show windows",
    batchBAfterWait?.status === "CHECKED_IN" &&
      batchBAfterWait?.claimedBy === "vol-hero" &&
      batchCAfterWait?.status === "CHECKED_IN" &&
      batchCAfterWait?.claimedBy === "vol-second",
    `B=${batchBAfterWait?.status}(${batchBAfterWait?.claimedBy}), C=${batchCAfterWait?.status}(${batchCAfterWait?.claimedBy})`
  );

  // Wait until >= 96s have elapsed since all three batches were created
  const targetTime =
    Math.max(batchACreatedLocal, batchBCreatedLocal, batchCCreatedLocal) +
    96000;
  const remainingSeconds = Math.max(
    1,
    Math.ceil((targetTime - Date.now()) / 1000)
  );
  await waitWithProgress(
    remainingSeconds,
    "90s demo food safety expiry window for Batch A, Batch B, and Batch C"
  );

  const finalMap = await fetchBatchMap();
  const finalBatchA = finalMap.get(batchAId);
  const finalBatchB = finalMap.get(batchBId);
  const finalBatchC = finalMap.get(batchCId);

  const batchAHistoryEvents = Array.isArray(finalBatchA?.history)
    ? finalBatchA.history.map((e) => e.event)
    : [];
  runner.record(
    "11. Unclaimed Batch A transitioned to EXPIRED with EXPIRED history",
    finalBatchA?.status === "EXPIRED" &&
      finalBatchA?.traysAvailable === 0 &&
      batchAHistoryEvents.includes("EXPIRED"),
    `status=${finalBatchA?.status}, traysAvailable=${finalBatchA?.traysAvailable}, history=[${batchAHistoryEvents.join(" -> ")}]`
  );

  // Claiming an EXPIRED batch must return 409
  const claimExpiredRes = await requestJson(
    "POST",
    `/batches/${encodeURIComponent(batchAId)}/claim`,
    { volunteerId: "vol-late" }
  );
  runner.record(
    "12. /claim on EXPIRED Batch A rejected (409)",
    claimExpiredRes.status === 409,
    `HTTP ${claimExpiredRes.status}, error=${claimExpiredRes.body?.error || "none"}`
  );

  const batchBHistoryEvents = Array.isArray(finalBatchB?.history)
    ? finalBatchB.history.map((e) => e.event)
    : [];
  const batchCHistoryEvents = Array.isArray(finalBatchC?.history)
    ? finalBatchC.history.map((e) => e.event)
    : [];
  runner.record(
    "13. Checked-in Batch B and Batch C did NOT expire",
    finalBatchB?.status === "CHECKED_IN" &&
      !batchBHistoryEvents.includes("EXPIRED") &&
      finalBatchC?.status === "CHECKED_IN" &&
      !batchCHistoryEvents.includes("EXPIRED"),
    `B=[${batchBHistoryEvents.join(" -> ")}], C=[${batchCHistoryEvents.join(" -> ")}]`
  );

  runner.summarize();
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
