import { useMemo, useRef, useState } from "react";
import { claimBatch, createBatch } from "../api.js";
import { DEMO_PRESETS } from "./demoPresets.js";
import "./demo.css";

const RACE_VOLUNTEERS = ["vol-priya", "vol-rohan", "vol-aarav", "vol-meera"];

function shortArnId(arn) {
  if (typeof arn !== "string" || !arn) {
    return null;
  }
  const parts = arn.split(":");
  return parts[parts.length - 1] || arn;
}

function buildPartialRacePlan(batch) {
  const availableDishes = (batch?.itemsList || []).filter(
    (d) => Number(d.traysAvailable ?? 0) > 0
  );
  if (availableDishes.length === 0) {
    return RACE_VOLUNTEERS.map((volunteerId) => ({
      volunteerId,
      items: [],
      label: "No trays left",
    }));
  }

  const pickByRatio = (ratio, remainder = false) =>
    availableDishes
      .map((dish) => {
        const avail = Number(dish.traysAvailable);
        const major = Math.max(1, Math.min(avail, Math.round(avail * ratio)));
        const qty = remainder ? Math.max(1, avail - major) : major;
        return { itemId: dish.itemId, name: dish.name, qty: Math.min(avail, qty) };
      })
      .filter((entry) => entry.qty > 0);

  const splits = [
    pickByRatio(0.67, false), // vol-priya: ~65% (e.g. 8 Paneer + 3 Dal)
    pickByRatio(0.67, true), // vol-rohan: complementary ~35% (e.g. 4 Paneer + 1 Dal)
    pickByRatio(0.67, false), // vol-aarav: overlapping ~65% share
    pickByRatio(0.5, false), // vol-meera: overlapping ~50% share
  ];

  return RACE_VOLUNTEERS.map((volunteerId, idx) => {
    const chosen = splits[idx];
    return {
      volunteerId,
      items: chosen.map(({ itemId, qty }) => ({ itemId, qty })),
      label: chosen.map(({ name, qty }) => `${qty}x ${name}`).join(", "),
    };
  });
}

export default function ConcurrencyArena({
  batches,
  onRefreshBatches,
  onPushToast,
}) {
  const claimableBatches = useMemo(
    () =>
      batches.filter(
        (b) =>
          !b.isLegacy &&
          !b.expired &&
          Number(b.traysAvailable ?? 0) > 0 &&
          (b.status === "OPEN" || b.status === "PARTIALLY_CLAIMED")
      ),
    [batches]
  );

  const [selectedId, setSelectedId] = useState("");
  const [postingDemo, setPostingDemo] = useState(false);
  const [racing, setRacing] = useState(false);
  const [lastRaceMeta, setLastRaceMeta] = useState(null);
  const presetCursorRef = useRef(0);
  const [laneResults, setLaneResults] = useState(() =>
    RACE_VOLUNTEERS.map((volunteerId) => ({
      volunteerId,
      state: "idle",
      status: null,
      durationMs: null,
      requestedLabel: "Select or post an OPEN batch to preview split",
      message: "Ready to fire simultaneous partial claim",
      claimId: null,
      executionId: null,
    }))
  );

  const targetBatch =
    claimableBatches.find((b) => b.batchId === selectedId) ||
    claimableBatches[0] ||
    null;
  const activeBatchId = targetBatch?.batchId || "";

  const previewPlan = useMemo(
    () => (targetBatch ? buildPartialRacePlan(targetBatch) : null),
    [targetBatch]
  );

  const handlePostDemoBatch = async () => {
    setPostingDemo(true);
    const preset = DEMO_PRESETS[presetCursorRef.current % DEMO_PRESETS.length];
    presetCursorRef.current += 1;

    const res = await createBatch({
      venueName: preset.venueName,
      location: preset.location,
      lat: preset.lat,
      lng: preset.lng,
      items: preset.items,
      safetyMinutes: 90,
      demoMode: true,
    });
    setPostingDemo(false);

    if (res.ok && res.data?.batch?.batchId) {
      const created = res.data.batch;
      setSelectedId(created.batchId);
      const nextPlan = buildPartialRacePlan(created);
      setLaneResults(
        nextPlan.map((slot) => ({
          volunteerId: slot.volunteerId,
          state: "idle",
          status: null,
          durationMs: null,
          requestedLabel: slot.label,
          message: "Ready to race on new multi-dish demo batch",
          claimId: null,
          executionId: null,
        }))
      );
      setLastRaceMeta(null);
      onPushToast({
        status: res.status,
        tone: "success",
        title: `Posted demo batch at ${created.venueName}`,
        detail: `${created.foodSummary} · PIN ${created.pickupCode} · 20s/90s demo timers armed.`,
      });
      await onRefreshBatches();
    } else {
      onPushToast({
        status: res.status,
        tone: "error",
        title: "Could not post demo batch",
        detail: res.error || "Unknown error",
      });
    }
  };

  const handleRunRace = async () => {
    if (!targetBatch || racing) {
      return;
    }

    const plan = buildPartialRacePlan(targetBatch);
    setRacing(true);
    setLaneResults(
      plan.map((slot) => ({
        volunteerId: slot.volunteerId,
        state: "racing",
        status: null,
        durationMs: null,
        requestedLabel: slot.label,
        message: "Sending POST /claim concurrently...",
        claimId: null,
        executionId: null,
      }))
    );

    const raceStart = performance.now();
    const responses = await Promise.all(
      plan.map(async (slot) => {
        const started = performance.now();
        const res = await claimBatch(
          targetBatch.batchId,
          slot.volunteerId,
          slot.items
        );
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        return { ...slot, durationMs, res };
      })
    );
    const totalMs = Math.max(1, Math.round(performance.now() - raceStart));

    const nextLanes = responses.map(
      ({ volunteerId, label, durationMs, res }) => {
        if (res.ok && res.status === 200) {
          return {
            volunteerId,
            state: "winner",
            status: res.status,
            durationMs,
            requestedLabel: label,
            message: "HTTP 200 OK — Partial Lock Acquired",
            claimId: res.data?.claim?.claimId || null,
            executionId: shortArnId(res.data?.noShowExecutionArn),
          };
        }
        return {
          volunteerId,
          state: "conflict",
          status: res.status,
          durationMs,
          requestedLabel: label,
          message:
            res.status === 409
              ? `HTTP 409 Conflict — ${res.error || "Rejected by DynamoDB Conditional Write"}`
              : res.error || `HTTP ${res.status}`,
          claimId: null,
          executionId: null,
        };
      }
    );

    const winners = nextLanes.filter((l) => l.state === "winner");
    const conflicts = nextLanes.filter((l) => l.status === 409);

    setLaneResults(nextLanes);
    setLastRaceMeta({
      batchName: targetBatch.venueName,
      winners: winners.map((w) => w.volunteerId),
      winnersCount: winners.length,
      conflictsCount: conflicts.length,
      totalMs,
    });
    setRacing(false);

    onPushToast({
      status: winners.length >= 1 ? 200 : 409,
      tone: winners.length >= 1 ? "success" : "error",
      title: `Partial Claim Race Complete (${winners.length}x 200, ${conflicts.length}x 409)`,
      detail:
        winners.length > 0
          ? `Winners: ${winners.map((w) => w.volunteerId).join(", ")} — over-allocation blocked atomically.`
          : "No volunteer acquired trays (inventory already claimed or expired).",
    });

    await onRefreshBatches();
  };

  return (
    <section className="arena-shell" aria-label="Partial Claim Concurrency Arena">
      <div className="arena-card">
        <div className="arena-head">
          <div>
            <h2 className="arena-title">Multi-Item Partial Claim Concurrency Arena</h2>
            <p className="arena-sub">
              Fires 4 simultaneous partial POST /batches/&#123;batchId&#125;/claim requests via
              Promise.all with complementary and overlapping dish quantities — proving DynamoDB
              Conditional Writes allow valid splits (e.g., 8+3 and 4+1) while atomically blocking
              any over-allocation with HTTP 409 Conflict.
            </p>
          </div>
          <span className="demo-tag">LIVE AWS DEMO</span>
        </div>

        <div className="arena-controls">
          <div className="field-group">
            <label className="field-label" htmlFor="arena-batch-select">
              Target Claimable Batch ({claimableBatches.length} available)
            </label>
            <select
              id="arena-batch-select"
              className="field-select"
              value={activeBatchId}
              onChange={(event) => setSelectedId(event.target.value)}
              disabled={claimableBatches.length === 0 || racing}
            >
              {claimableBatches.length === 0 ? (
                <option value="">No claimable multi-item batches — click Post Fresh Demo Batch</option>
              ) : (
                claimableBatches.map((batch) => (
                  <option key={batch.batchId} value={batch.batchId}>
                    {batch.venueName} ({batch.traysAvailable}/{batch.traysTotal} trays left
                    {batch.demoMode ? " - DEMO" : ""})
                  </option>
                ))
              )}
            </select>
          </div>

          <button
            type="button"
            className="btn btn-secondary"
            onClick={handlePostDemoBatch}
            disabled={postingDemo || racing}
          >
            {postingDemo ? "Posting Demo Batch..." : "Post Fresh Demo Batch"}
          </button>

          <button
            type="button"
            className="btn btn-primary"
            onClick={handleRunRace}
            disabled={!activeBatchId || racing}
          >
            {racing ? "Racing 4 Volunteers..." : "Run 4-Volunteer Partial Claim Race"}
          </button>
        </div>

        {targetBatch && Array.isArray(targetBatch.itemsList) && (
          <div className="arena-dishes-strip">
            {targetBatch.itemsList.map((dish) => (
              <span key={dish.itemId} className="arena-dish-chip">
                <span>{dish.name}</span>
                <span className="mono" style={{ fontWeight: 700, color: "var(--amber)" }}>
                  {dish.traysAvailable}/{dish.traysTotal} left
                </span>
              </span>
            ))}
          </div>
        )}

        {lastRaceMeta && (
          <div className="arena-summary-strip">
            <span>
              <strong>Last Race:</strong> {lastRaceMeta.batchName} — Winners:{" "}
              <span className="mono">
                {lastRaceMeta.winners.length > 0
                  ? lastRaceMeta.winners.join(", ")
                  : "none"}
              </span>
            </span>
            <span className="mono">
              {lastRaceMeta.winnersCount}x 200 OK | {lastRaceMeta.conflictsCount}x 409 Conflict |{" "}
              {lastRaceMeta.totalMs} ms wall time
            </span>
          </div>
        )}
      </div>

      <div className="arena-lanes">
        {laneResults.map((lane, idx) => {
          const previewLabel =
            lane.state === "idle" && previewPlan?.[idx]?.label
              ? previewPlan[idx].label
              : lane.requestedLabel;

          return (
            <div
              key={lane.volunteerId}
              className={`lane-card ${
                lane.state === "winner"
                  ? "lane-card--winner"
                  : lane.state === "conflict"
                    ? "lane-card--conflict"
                    : ""
              }`}
            >
              <div className="lane-card__head">
                <span className="lane-card__vol">{lane.volunteerId}</span>
                <span className="lane-card__latency">
                  {lane.durationMs !== null ? `${lane.durationMs} ms` : "--"}
                </span>
              </div>

              <div className="lane-card__requested">
                <strong>Requests:</strong> {previewLabel}
              </div>

              <span className={`lane-card__status lane-card__status--${lane.state}`}>
                {lane.state === "idle"
                  ? "READY"
                  : lane.state === "racing"
                    ? "IN FLIGHT"
                    : `HTTP ${lane.status}`}
              </span>

              <p className="lane-card__verdict">{lane.message}</p>

              {(lane.claimId || lane.executionId) && (
                <div className="lane-card__arn">
                  {lane.claimId && <div>Claim: {lane.claimId}</div>}
                  {lane.executionId && <div>No-Show SFN: {lane.executionId}</div>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
