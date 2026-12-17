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

async function postJson(path, payload) {
  return requestJson("POST", path, payload);
}

async function main() {
  console.log(`Target API: ${API_BASE_URL}`);
  console.log("------------------------------------------------------------");

  const traysTotal = 15;

  // 1. Create a fresh test batch and capture pickupCode
  const createRes = await postJson("/batches", {
    venueName: "Concurrency Test Banquet Hall",
    foodSummary: "15 trays veg pulao and paneer tikka",
    location: "Malviya Nagar, Jaipur",
    traysTotal,
    safetyMinutes: 90,
    demoMode: false,
  });

  const createdBatch = createRes.body?.batch;
  const batchId = createdBatch?.batchId;
  const pickupCode = createdBatch?.pickupCode;
  const createdOk =
    createRes.status === 201 &&
    typeof batchId === "string" &&
    createdBatch?.status === "OPEN" &&
    createdBatch?.entityType === "BATCH" &&
    typeof createdBatch?.ttl === "number" &&
    typeof pickupCode === "string" &&
    /^\d{4}$/.test(pickupCode);

  record(
    "1. Create fresh test batch with pickupCode, entityType, ttl",
    createdOk,
    `HTTP ${createRes.status}, batchId=${batchId || "none"}, pickupCode=${pickupCode || "missing"}, ttl=${createdBatch?.ttl}`
  );

  if (!createdOk) {
    throw new Error(
      `Cannot continue without created batch. Response: ${JSON.stringify(createRes.body)}`
    );
  }

  // 2. Verify GET /batches omits pickupCode by default and includes it with ?includeHostFields=true
  const publicFeedRes = await requestJson("GET", "/batches?limit=50");
  const publicBatch = publicFeedRes.body?.batches?.find(
    (b) => b.batchId === batchId
  );
  const publicFeedOk =
    publicFeedRes.status === 200 &&
    Boolean(publicBatch) &&
    !("pickupCode" in publicBatch);

  record(
    "2. GET /batches (public) omits pickupCode",
    publicFeedOk,
    `HTTP ${publicFeedRes.status}, found=${Boolean(publicBatch)}, hasPickupCode=${publicBatch ? "pickupCode" in publicBatch : "n/a"}`
  );

  const hostFeedRes = await requestJson(
    "GET",
    "/batches?includeHostFields=true&limit=50"
  );
  const hostBatch = hostFeedRes.body?.batches?.find(
    (b) => b.batchId === batchId
  );
  const hostFeedOk =
    hostFeedRes.status === 200 &&
    Boolean(hostBatch) &&
    hostBatch?.pickupCode === pickupCode;

  record(
    "3. GET /batches?includeHostFields=true includes pickupCode",
    hostFeedOk,
    `HTTP ${hostFeedRes.status}, found=${Boolean(hostBatch)}, pinMatches=${hostBatch?.pickupCode === pickupCode}`
  );

  // 3. Fire 10 simultaneous claim requests (vol-1 through vol-10)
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
    typeof winnerBatch?.claimedAt === "number" &&
    !("pickupCode" in winnerBatch);

  record(
    "4. 10 simultaneous claims (1x 200, 9x 409, no PIN leak)",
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

  // 4. Test early cancel: wrong volunteer -> 403, claiming volunteer -> 200 back to OPEN
  const wrongCancelRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/cancel`,
    { volunteerId: nonWinnerId }
  );
  record(
    "5. Non-winning volunteer /cancel rejected (403)",
    wrongCancelRes.status === 403,
    `volunteerId=${nonWinnerId}, HTTP ${wrongCancelRes.status}, error=${wrongCancelRes.body?.error || "none"}`
  );

  const validCancelRes = await postJson(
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
    !("pickupCode" in cancelledBatch);

  record(
    "6. Claiming volunteer /cancel releases batch to OPEN (200)",
    cancelOk,
    `volunteerId=${firstWinnerId}, HTTP ${validCancelRes.status}, status=${cancelledBatch?.status}, traysAvailable=${cancelledBatch?.traysAvailable}/${traysTotal}`
  );

  // 5. Re-claim batch after early release
  const reclaimVolunteerId = nonWinnerId;
  const otherVolunteerId = firstWinnerId;
  const reclaimRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/claim`,
    { volunteerId: reclaimVolunteerId }
  );
  const reclaimOk =
    reclaimRes.status === 200 &&
    reclaimRes.body?.batch?.status === "CLAIMED" &&
    reclaimRes.body?.batch?.claimedBy === reclaimVolunteerId;

  record(
    "7. Re-claim released batch succeeds (200)",
    reclaimOk,
    `volunteerId=${reclaimVolunteerId}, HTTP ${reclaimRes.status}, status=${reclaimRes.body?.batch?.status}`
  );

  // 6. Test /checkin guards: wrong volunteer -> 403, wrong PIN -> 403, right PIN -> 200
  const wrongVolCheckinRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: otherVolunteerId, pickupCode }
  );
  record(
    "8. Non-claiming volunteer /checkin rejected (403)",
    wrongVolCheckinRes.status === 403,
    `volunteerId=${otherVolunteerId}, HTTP ${wrongVolCheckinRes.status}, error=${wrongVolCheckinRes.body?.error || "none"}`
  );

  const wrongPin = pickupCode === "0000" ? "9999" : "0000";
  const wrongPinCheckinRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: reclaimVolunteerId, pickupCode: wrongPin }
  );
  record(
    "9. Wrong pickupCode /checkin rejected (403)",
    wrongPinCheckinRes.status === 403,
    `volunteerId=${reclaimVolunteerId}, HTTP ${wrongPinCheckinRes.status}, error=${wrongPinCheckinRes.body?.error || "none"}`
  );

  const winnerCheckinRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: reclaimVolunteerId, pickupCode }
  );
  const checkinOk =
    winnerCheckinRes.status === 200 &&
    winnerCheckinRes.body?.batch?.status === "CHECKED_IN" &&
    typeof winnerCheckinRes.body?.batch?.checkedInAt === "number" &&
    !("pickupCode" in winnerCheckinRes.body.batch);

  record(
    "10. Correct pickupCode /checkin succeeds (200, CHECKED_IN)",
    checkinOk,
    `volunteerId=${reclaimVolunteerId}, HTTP ${winnerCheckinRes.status}, status=${winnerCheckinRes.body?.batch?.status}`
  );

  // 7. Deliver batch and verify duplicate delivery is rejected
  const deliverRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: reclaimVolunteerId }
  );
  const deliveredBatch = deliverRes.body?.batch;
  const deliverOk =
    deliverRes.status === 200 &&
    deliveredBatch?.status === "DELIVERED" &&
    typeof deliveredBatch?.deliveredAt === "number" &&
    !("pickupCode" in deliveredBatch);

  record(
    "11. Claiming volunteer /deliver succeeds (200, DELIVERED)",
    deliverOk,
    `volunteerId=${reclaimVolunteerId}, HTTP ${deliverRes.status}, status=${deliveredBatch?.status}`
  );

  const secondDeliverRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: reclaimVolunteerId }
  );
  record(
    "12. Duplicate /deliver rejected (409)",
    secondDeliverRes.status === 409,
    `volunteerId=${reclaimVolunteerId}, HTTP ${secondDeliverRes.status}, error=${secondDeliverRes.body?.error || "none"}`
  );

  // 8. Verify complete ordered audit trail in batch.history
  const expectedEvents = [
    "CREATED",
    "CLAIMED",
    "CANCELLED",
    "CLAIMED",
    "CHECKED_IN",
    "DELIVERED",
  ];
  const actualEvents = Array.isArray(deliveredBatch?.history)
    ? deliveredBatch.history.map((entry) => entry.event)
    : [];
  const historyValidStructure =
    Array.isArray(deliveredBatch?.history) &&
    deliveredBatch.history.every(
      (entry) =>
        typeof entry.event === "string" &&
        typeof entry.at === "number" &&
        typeof entry.actor === "string" &&
        typeof entry.note === "string"
    );
  const historyOk =
    historyValidStructure &&
    actualEvents.length === expectedEvents.length &&
    expectedEvents.every((evt, idx) => actualEvents[idx] === evt);

  record(
    "13. Audit trail batch.history matches full ordered lifecycle",
    historyOk,
    `events=[${actualEvents.join(" -> ")}]`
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
