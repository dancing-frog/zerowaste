const API_BASE_URL = (
  process.env.API_BASE_URL ||
  "https://spbaf82a9l.execute-api.ap-southeast-2.amazonaws.com"
).replace(/\/+$/, "");

const results = [];

function record(name, passed, details) {
  results.push({ name, passed, details });
  const label = passed ? "[PASS]" : "[FAIL]";
  console.log(`${label} ${name} - ${details}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitWithProgress(totalSeconds, reason) {
  console.log(`[WAIT] Waiting ${totalSeconds}s (${reason})...`);
  let remaining = totalSeconds;
  while (remaining > 0) {
    const chunk = Math.min(10, remaining);
    await sleep(chunk * 1000);
    remaining -= chunk;
    if (remaining > 0) {
      console.log(`[WAIT]   ${remaining}s remaining (${reason})`);
    }
  }
}

async function requestJson(method, path, payload) {
  const init = {
    method,
    headers: {},
  };
  if (payload !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(payload);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, init);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  return { status: response.status, body };
}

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

  // 1. Create Batch A (demoMode: true, 90s expiry) and leave it unclaimed
  const batchACreatedLocal = Date.now();
  const createA = await requestJson("POST", "/batches", {
    venueName: "StepFn Expiry Test Venue A",
    foodSummary: "12 trays dal tadka and jeera rice",
    location: "C-Scheme, Jaipur",
    traysTotal: 12,
    demoMode: true,
  });

  const batchAId = createA.body?.batch?.batchId;
  const createAOk =
    createA.status === 201 &&
    typeof batchAId === "string" &&
    createA.body?.batch?.status === "OPEN" &&
    typeof createA.body?.expiryExecutionArn === "string";

  record(
    "1. Create Batch A (demoMode: true, unclaimed)",
    createAOk,
    `HTTP ${createA.status}, batchId=${batchAId || "none"}, expiryExecutionArn=${createA.body?.expiryExecutionArn ? "started" : "missing"}`
  );

  if (!createAOk) {
    throw new Error(`Batch A creation failed: ${JSON.stringify(createA.body)}`);
  }

  // 2. Create Batch B (demoMode: true), capture pickupCode, claim as vol-noshow
  const batchBCreatedLocal = Date.now();
  const batchBTrays = 10;
  const createB = await requestJson("POST", "/batches", {
    venueName: "StepFn No-Show Test Venue B",
    foodSummary: "10 trays paneer butter masala and naan",
    location: "Vaishali Nagar, Jaipur",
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
    createB.body?.batch?.status === "OPEN" &&
    typeof createB.body?.expiryExecutionArn === "string";

  record(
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

  record(
    "3. Claim Batch B as vol-noshow",
    claimNoShowOk,
    `HTTP ${claimNoShow.status}, status=${claimNoShow.body?.batch?.status}, noShowExecutionArn=${claimNoShow.body?.noShowExecutionArn ? "started" : "missing"}`
  );

  if (!claimNoShowOk) {
    throw new Error(
      `Batch B initial claim failed: ${JSON.stringify(claimNoShow.body)}`
    );
  }

  await waitWithProgress(25, "20s demo no-show auto-release timer on Batch B");

  const mapAfterNoShow = await fetchBatchMap();
  const batchBAfterNoShow = mapAfterNoShow.get(batchBId);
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

  record(
    "4. Batch B auto-released to OPEN with AUTO_RELEASED_NOSHOW history",
    autoReleasedOk,
    `status=${batchBAfterNoShow?.status}, traysAvailable=${batchBAfterNoShow?.traysAvailable}/${batchBTrays}, history=[${noShowHistoryEvents.join(" -> ")}]`
  );

  // 3. Re-claim Batch B as vol-hero and check in with pickupCode; wait 25s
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

  record(
    "5. Re-claim Batch B as vol-hero and check in with pickupCode",
    heroCheckinOk,
    `claim HTTP ${claimHero.status}, checkin HTTP ${checkinHero.status}, status=${checkinHero.body?.batch?.status}`
  );

  if (!heroCheckinOk) {
    throw new Error(
      `Hero claim/check-in failed: claim=${JSON.stringify(claimHero.body)}, checkin=${JSON.stringify(checkinHero.body)}`
    );
  }

  await waitWithProgress(
    25,
    "verify vol-hero 20s no-show timer does NOT release CHECKED_IN Batch B"
  );

  const mapAfterHeroWait = await fetchBatchMap();
  const batchBAfterHeroWait = mapAfterHeroWait.get(batchBId);
  const stayedCheckedInOk =
    batchBAfterHeroWait?.status === "CHECKED_IN" &&
    batchBAfterHeroWait?.claimedBy === "vol-hero";

  record(
    "6. Batch B remains CHECKED_IN after no-show window",
    stayedCheckedInOk,
    `status=${batchBAfterHeroWait?.status}, claimedBy=${batchBAfterHeroWait?.claimedBy}`
  );

  // 4. Wait until >= 96s have elapsed since both Batch A and Batch B were created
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
  const finalBatchA = finalMap.get(batchAId);
  const finalBatchB = finalMap.get(batchBId);

  const batchAHistoryEvents = Array.isArray(finalBatchA?.history)
    ? finalBatchA.history.map((e) => e.event)
    : [];
  const batchAExpiredOk =
    finalBatchA?.status === "EXPIRED" &&
    finalBatchA?.traysAvailable === 0 &&
    batchAHistoryEvents.includes("EXPIRED");
  record(
    "7. Unclaimed Batch A transitioned to EXPIRED with EXPIRED history",
    batchAExpiredOk,
    `status=${finalBatchA?.status}, traysAvailable=${finalBatchA?.traysAvailable}, history=[${batchAHistoryEvents.join(" -> ")}]`
  );

  const batchBHistoryEvents = Array.isArray(finalBatchB?.history)
    ? finalBatchB.history.map((e) => e.event)
    : [];
  const batchBNotExpiredOk =
    finalBatchB?.status === "CHECKED_IN" &&
    finalBatchB?.claimedBy === "vol-hero" &&
    !batchBHistoryEvents.includes("EXPIRED");
  record(
    "8. Checked-in Batch B did NOT expire",
    batchBNotExpiredOk,
    `status=${finalBatchB?.status}, claimedBy=${finalBatchB?.claimedBy}, history=[${batchBHistoryEvents.join(" -> ")}]`
  );

  console.log("------------------------------------------------------------");
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  console.log(
    `Summary: ${passedCount}/${results.length} passed, ${failedCount} failed`
  );

  if (failedCount > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("[ERROR]", err.message || err);
  process.exit(1);
});
