import { useMemo, useState } from "react";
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

export default function ConcurrencyArena({
  batches,
  onRefreshBatches,
  onPushToast,
}) {
  const openBatches = useMemo(
    () => batches.filter((b) => b.status === "OPEN"),
    [batches]
  );

  const [selectedId, setSelectedId] = useState("");
  const [postingDemo, setPostingDemo] = useState(false);
  const [racing, setRacing] = useState(false);
  const [lastRaceMeta, setLastRaceMeta] = useState(null);
  const [laneResults, setLaneResults] = useState(() =>
    RACE_VOLUNTEERS.map((volunteerId) => ({
      volunteerId,
      state: "idle",
      status: null,
      durationMs: null,
      message: "Ready to fire simultaneous claim request",
      executionId: null,
    }))
  );

  const activeBatchId =
    openBatches.some((b) => b.batchId === selectedId)
      ? selectedId
      : openBatches[0]?.batchId || "";

  const handlePostDemoBatch = async () => {
    setPostingDemo(true);
    const preset = DEMO_PRESETS[Math.floor(Math.random() * DEMO_PRESETS.length)];
    const res = await createBatch({
      venueName: preset.venueName,
      foodSummary: preset.foodSummary,
      location: preset.location,
      lat: preset.lat,
      lng: preset.lng,
      traysTotal: preset.traysTotal,
      safetyMinutes: 90,
      demoMode: true,
    });
    setPostingDemo(false);

    if (res.ok && res.data?.batch?.batchId) {
      setSelectedId(res.data.batch.batchId);
      setLaneResults(
        RACE_VOLUNTEERS.map((volunteerId) => ({
          volunteerId,
          state: "idle",
          status: null,
          durationMs: null,
          message: "Ready to race on new demo batch",
          executionId: null,
        }))
      );
      setLastRaceMeta(null);
      onPushToast({
        status: res.status,
        tone: "success",
        title: `Posted demo batch at ${res.data.batch.venueName}`,
        detail: `20s no-show / 90s expiry timers armed. PIN: ${res.data.batch.pickupCode}`,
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
    if (!activeBatchId || racing) {
      return;
    }

    const targetBatch = openBatches.find((b) => b.batchId === activeBatchId);
    setRacing(true);
    setLaneResults(
      RACE_VOLUNTEERS.map((volunteerId) => ({
        volunteerId,
        state: "racing",
        status: null,
        durationMs: null,
        message: "Sending POST /claim concurrently...",
        executionId: null,
      }))
    );

    const raceStart = performance.now();
    const responses = await Promise.all(
      RACE_VOLUNTEERS.map(async (volunteerId) => {
        const started = performance.now();
        const res = await claimBatch(activeBatchId, volunteerId);
        const durationMs = Math.max(1, Math.round(performance.now() - started));
        return { volunteerId, durationMs, res };
      })
    );
    const totalMs = Math.max(1, Math.round(performance.now() - raceStart));

    const nextLanes = responses.map(({ volunteerId, durationMs, res }) => {
      if (res.ok && res.status === 200) {
        return {
          volunteerId,
          state: "winner",
          status: res.status,
          durationMs,
          message: "HTTP 200 OK — Lock Acquired",
          executionId: shortArnId(res.data?.noShowExecutionArn),
        };
      }
      return {
        volunteerId,
        state: "conflict",
        status: res.status,
        durationMs,
        message:
          res.status === 409
            ? "HTTP 409 Conflict — Rejected by DynamoDB Conditional Write"
            : res.error || `HTTP ${res.status}`,
        executionId: null,
      };
    });

    const winners = nextLanes.filter((l) => l.state === "winner");
    const conflicts = nextLanes.filter((l) => l.status === 409);

    setLaneResults(nextLanes);
    setLastRaceMeta({
      batchName: targetBatch?.venueName || activeBatchId,
      winner: winners[0]?.volunteerId || "none",
      winnersCount: winners.length,
      conflictsCount: conflicts.length,
      totalMs,
    });
    setRacing(false);

    onPushToast({
      status: winners.length === 1 ? 200 : 409,
      tone: winners.length === 1 ? "success" : "error",
      title: `4-Volunteer Race Complete (${winners.length}x 200, ${conflicts.length}x 409)`,
      detail: winners[0]
        ? `${winners[0].volunteerId} won the atomic DynamoDB lock in ${winners[0].durationMs} ms.`
        : "No volunteer acquired the lock (batch may have already been claimed or expired).",
    });

    await onRefreshBatches();
  };

  return (
    <section className="arena-shell" aria-label="Concurrency Race Arena">
      <div className="arena-card">
        <div className="arena-head">
          <div>
            <h2 className="arena-title">Atomic Claim Concurrency Arena</h2>
            <p className="arena-sub">
              Fires 4 simultaneous POST /batches/&#123;batchId&#125;/claim requests via Promise.all
              against live DynamoDB Conditional Writes to prove exactly one volunteer acquires the
              lock while the other three receive HTTP 409 Conflict.
            </p>
          </div>
          <span className="demo-tag">LIVE AWS DEMO</span>
        </div>

        <div className="arena-controls">
          <div className="field-group">
            <label className="field-label" htmlFor="arena-batch-select">
              Target OPEN Batch ({openBatches.length} available)
            </label>
            <select
              id="arena-batch-select"
              className="field-select"
              value={activeBatchId}
              onChange={(event) => setSelectedId(event.target.value)}
              disabled={openBatches.length === 0 || racing}
            >
              {openBatches.length === 0 ? (
                <option value="">No OPEN batches — click Post Fresh Demo Batch</option>
              ) : (
                openBatches.map((batch) => (
                  <option key={batch.batchId} value={batch.batchId}>
                    {batch.venueName} ({batch.traysAvailable} trays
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
            {racing ? "Racing 4 Volunteers..." : "Run 4-Volunteer Claim Race"}
          </button>
        </div>

        {lastRaceMeta && (
          <div className="arena-summary-strip">
            <span>
              <strong>Last Race:</strong> {lastRaceMeta.batchName} — Winner:{" "}
              <span className="mono">{lastRaceMeta.winner}</span>
            </span>
            <span className="mono">
              {lastRaceMeta.winnersCount}x 200 OK | {lastRaceMeta.conflictsCount}x 409 Conflict |{" "}
              {lastRaceMeta.totalMs} ms wall time
            </span>
          </div>
        )}
      </div>

      <div className="arena-lanes">
        {laneResults.map((lane) => (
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

            <span className={`lane-card__status lane-card__status--${lane.state}`}>
              {lane.state === "idle"
                ? "READY"
                : lane.state === "racing"
                  ? "IN FLIGHT"
                  : `HTTP ${lane.status}`}
            </span>

            <p className="lane-card__verdict">{lane.message}</p>

            {lane.executionId && (
              <div className="lane-card__arn">
                StepFn No-Show ID: {lane.executionId}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
