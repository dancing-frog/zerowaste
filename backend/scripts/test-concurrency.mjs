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

async function postJson(path, payload) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  return { status: response.status, body };
}

async function main() {
  console.log(`Target API: ${API_BASE_URL}`);
  console.log("------------------------------------------------------------");

  // 1. Create a fresh test batch
  const createRes = await postJson("/batches", {
    venueName: "Concurrency Test Banquet Hall",
    foodSummary: "15 trays veg pulao and paneer tikka",
    location: "Malviya Nagar, Jaipur",
    traysTotal: 15,
    safetyMinutes: 90,
    demoMode: false,
  });

  const batchId = createRes.body?.batch?.batchId;
  const createdOk =
    createRes.status === 201 &&
    typeof batchId === "string" &&
    createRes.body?.batch?.status === "OPEN";
  record(
    "1. Create fresh test batch",
    createdOk,
    `HTTP ${createRes.status}, batchId=${batchId || "none"}, status=${createRes.body?.batch?.status}`
  );

  if (!createdOk) {
    throw new Error(
      `Cannot continue without created batch. Response: ${JSON.stringify(createRes.body)}`
    );
  }

  // 2 & 3. Fire 10 simultaneous claim requests (vol-1 through vol-10)
  const volunteers = Array.from({ length: 10 }, (_, idx) => `vol-${idx + 1}`);
  const claimResponses = await Promise.all(
    volunteers.map(async (volunteerId) => {
      const res = await postJson(`/batches/${encodeURIComponent(batchId)}/claim`, {
        volunteerId,
      });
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
    typeof winnerBatch?.claimedAt === "number";

  record(
    "2. 10 simultaneous claims (1x 200, 9x 409)",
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

  const winnerId = winner.volunteerId;
  const nonWinnerId = volunteers.find((id) => id !== winnerId);

  // 4. Non-winning volunteer attempts /checkin -> expect 403
  const wrongCheckinRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: nonWinnerId }
  );
  record(
    "3. Non-winning volunteer /checkin rejected (403)",
    wrongCheckinRes.status === 403,
    `volunteerId=${nonWinnerId}, HTTP ${wrongCheckinRes.status}, error=${wrongCheckinRes.body?.error || "none"}`
  );

  // 5. Winning volunteer calls /checkin -> expect 200 & CHECKED_IN
  const winnerCheckinRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/checkin`,
    { volunteerId: winnerId }
  );
  const checkinOk =
    winnerCheckinRes.status === 200 &&
    winnerCheckinRes.body?.batch?.status === "CHECKED_IN" &&
    typeof winnerCheckinRes.body?.batch?.checkedInAt === "number";
  record(
    "4. Winning volunteer /checkin succeeds (200, CHECKED_IN)",
    checkinOk,
    `volunteerId=${winnerId}, HTTP ${winnerCheckinRes.status}, status=${winnerCheckinRes.body?.batch?.status}`
  );

  // 6. Winning volunteer calls /deliver -> expect 200 & DELIVERED
  const deliverRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: winnerId }
  );
  const deliverOk =
    deliverRes.status === 200 &&
    deliverRes.body?.batch?.status === "DELIVERED" &&
    typeof deliverRes.body?.batch?.deliveredAt === "number";
  record(
    "5. Winning volunteer /deliver succeeds (200, DELIVERED)",
    deliverOk,
    `volunteerId=${winnerId}, HTTP ${deliverRes.status}, status=${deliverRes.body?.batch?.status}`
  );

  // 7. Second /deliver attempt -> expect 409
  const secondDeliverRes = await postJson(
    `/batches/${encodeURIComponent(batchId)}/deliver`,
    { volunteerId: winnerId }
  );
  record(
    "6. Duplicate /deliver rejected (409)",
    secondDeliverRes.status === 409,
    `volunteerId=${winnerId}, HTTP ${secondDeliverRes.status}, error=${secondDeliverRes.body?.error || "none"}`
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
