import { useMemo, useRef, useState } from "react";
import { claimBatch, createBatch } from "../api.js";
import { DEFAULT_SAFETY_MINUTES, isPickableBatch, shortArnId } from "../utils/core.js";
import { DEMO_PRESETS } from "./demoPresets.js";
import "./demo.css";

const RACE_VOLUNTEERS = ["vol-priya", "vol-rohan", "vol-aarav", "vol-meera"];
const SPLIT_SPECS = [
  [0.67, false],
  [0.67, true],
  [0.67, false],
  [0.5, false],
];

function buildPartialRacePlan(batch) {
  const dishes = (batch?.itemsList || []).filter((d) => Number(d.traysAvailable ?? 0) > 0);
  if (!dishes.length) return RACE_VOLUNTEERS.map((volunteerId) => ({ volunteerId, items: [], label: "No trays left" }));

  return RACE_VOLUNTEERS.map((volunteerId, idx) => {
    const [ratio, useRem] = SPLIT_SPECS[idx];
    const chosen = dishes
      .map((d) => {
        const avail = Number(d.traysAvailable);
        const major = Math.max(1, Math.min(avail, Math.round(avail * ratio)));
        return { itemId: d.itemId, name: d.name, qty: Math.min(avail, useRem ? Math.max(1, avail - major) : major) };
      })
      .filter((e) => e.qty > 0);
    return {
      volunteerId,
      items: chosen.map(({ itemId, qty }) => ({ itemId, qty })),
      label: chosen.map(({ name, qty }) => `${qty}x ${name}`).join(", "),
    };
  });
}

const makeIdleLanes = (plan, message) =>
  RACE_VOLUNTEERS.map((volunteerId, i) => ({
    volunteerId,
    state: "idle",
    status: null,
    durationMs: null,
    requestedLabel: plan?.[i]?.label || "Select or post an OPEN batch to preview split",
    message,
    claimId: null,
    executionId: null,
  }));

export default function ConcurrencyArena({ batches, onRefreshBatches, onPushToast }) {
  const claimable = useMemo(() => batches.filter(isPickableBatch), [batches]);
  const [selectedId, setSelectedId] = useState("");
  const [postingDemo, setPostingDemo] = useState(false);
  const [racing, setRacing] = useState(false);
  const [lastRace, setLastRace] = useState(null);
  const presetIdx = useRef(0);
  const [lanes, setLanes] = useState(() => makeIdleLanes(null, "Ready to fire simultaneous partial claim"));

  const target = claimable.find((b) => b.batchId === selectedId) || claimable[0] || null;
  const preview = useMemo(() => (target ? buildPartialRacePlan(target) : null), [target]);

  const handlePostDemo = async () => {
    setPostingDemo(true);
    const p = DEMO_PRESETS[presetIdx.current++ % DEMO_PRESETS.length];
    const res = await createBatch({
      venueName: p.venueName,
      location: p.location,
      lat: p.lat,
      lng: p.lng,
      items: p.items,
      safetyMinutes: DEFAULT_SAFETY_MINUTES,
      demoMode: true,
    });
    setPostingDemo(false);

    if (res.ok && res.data?.batch?.batchId) {
      const b = res.data.batch;
      setSelectedId(b.batchId);
      setLanes(makeIdleLanes(buildPartialRacePlan(b), "Ready to race on new multi-dish demo batch"));
      setLastRace(null);
      onPushToast({ status: res.status, tone: "success", title: `Posted demo batch at ${b.venueName}`, detail: `${b.foodSummary} · PIN ${b.pickupCode} · 20s/90s demo timers armed.` });
      await onRefreshBatches();
    } else {
      onPushToast({ status: res.status, tone: "error", title: "Could not post demo batch", detail: res.error || "Unknown error" });
    }
  };

  const handleRunRace = async () => {
    if (!target || racing) return;
    const plan = buildPartialRacePlan(target);
    setRacing(true);
    setLanes(plan.map((s) => ({ volunteerId: s.volunteerId, state: "racing", status: null, durationMs: null, requestedLabel: s.label, message: "Sending POST /claim concurrently...", claimId: null, executionId: null })));

    const t0 = performance.now();
    const responses = await Promise.all(
      plan.map(async (slot) => {
        const start = performance.now();
        const res = await claimBatch({ batchId: target.batchId, volunteerId: slot.volunteerId, items: slot.items });
        return { ...slot, durationMs: Math.max(1, Math.round(performance.now() - start)), res };
      })
    );
    const totalMs = Math.max(1, Math.round(performance.now() - t0));

    const next = responses.map(({ volunteerId, label, durationMs, res }) =>
      res.ok && res.status === 200
        ? { volunteerId, state: "winner", status: 200, durationMs, requestedLabel: label, message: "HTTP 200 OK — Partial Lock Acquired", claimId: res.data?.claim?.claimId || null, executionId: shortArnId(res.data?.noShowExecutionArn) }
        : { volunteerId, state: "conflict", status: res.status, durationMs, requestedLabel: label, message: res.status === 409 ? `HTTP 409 Conflict — ${res.error || "Rejected by DynamoDB Conditional Write"}` : res.error || `HTTP ${res.status}`, claimId: null, executionId: null }
    );

    const winners = next.filter((l) => l.state === "winner");
    const conflicts = next.filter((l) => l.status === 409);
    setLanes(next);
    setLastRace({ batchName: target.venueName, winners: winners.map((w) => w.volunteerId), winnersCount: winners.length, conflictsCount: conflicts.length, totalMs });
    setRacing(false);
    onPushToast({
      status: winners.length ? 200 : 409,
      tone: winners.length ? "success" : "error",
      title: `Partial Claim Race Complete (${winners.length}x 200, ${conflicts.length}x 409)`,
      detail: winners.length ? `Winners: ${winners.map((w) => w.volunteerId).join(", ")} — over-allocation blocked atomically.` : "No volunteer acquired trays (inventory already claimed or expired).",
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
              Fires 4 simultaneous partial POST /batches/&#123;batchId&#125;/claim requests via Promise.all with complementary and overlapping dish quantities — proving DynamoDB Conditional Writes allow valid splits while atomically blocking over-allocation with HTTP 409 Conflict.
            </p>
          </div>
          <span className="demo-tag">LIVE AWS DEMO</span>
        </div>

        <div className="arena-controls">
          <div className="field-group">
            <label className="field-label" htmlFor="arena-batch-select">Target Claimable Batch ({claimable.length} available)</label>
            <select id="arena-batch-select" className="field-select" value={target?.batchId || ""} onChange={(e) => setSelectedId(e.target.value)} disabled={!claimable.length || racing}>
              {!claimable.length ? (
                <option value="">No claimable multi-item batches — click Post Fresh Demo Batch</option>
              ) : (
                claimable.map((b) => (
                  <option key={b.batchId} value={b.batchId}>{b.venueName} ({b.traysAvailable}/{b.traysTotal} trays left{b.demoMode ? " - DEMO" : ""})</option>
                ))
              )}
            </select>
          </div>
          <button type="button" className="btn btn-secondary" onClick={handlePostDemo} disabled={postingDemo || racing}>
            {postingDemo ? "Posting Demo Batch..." : "Post Fresh Demo Batch"}
          </button>
          <button type="button" className="btn btn-primary" onClick={handleRunRace} disabled={!target || racing}>
            {racing ? "Racing 4 Volunteers..." : "Run 4-Volunteer Partial Claim Race"}
          </button>
        </div>

        {target && Array.isArray(target.itemsList) && (
          <div className="arena-dishes-strip">
            {target.itemsList.map((d) => (
              <span key={d.itemId} className="arena-dish-chip">
                <span>{d.name}</span>
                <span className="mono" style={{ fontWeight: 700, color: "var(--amber)" }}>{d.traysAvailable}/{d.traysTotal} left</span>
              </span>
            ))}
          </div>
        )}

        {lastRace && (
          <div className="arena-summary-strip">
            <span><strong>Last Race:</strong> {lastRace.batchName} — Winners: <span className="mono">{lastRace.winners.join(", ") || "none"}</span></span>
            <span className="mono">{lastRace.winnersCount}x 200 OK | {lastRace.conflictsCount}x 409 Conflict | {lastRace.totalMs} ms wall time</span>
          </div>
        )}
      </div>

      <div className="arena-lanes">
        {lanes.map((lane, i) => (
          <div key={lane.volunteerId} className={`lane-card${lane.state === "winner" ? " lane-card--winner" : lane.state === "conflict" ? " lane-card--conflict" : ""}`}>
            <div className="lane-card__head">
              <span className="lane-card__vol">{lane.volunteerId}</span>
              <span className="lane-card__latency">{lane.durationMs !== null ? `${lane.durationMs} ms` : "--"}</span>
            </div>
            <div className="lane-card__requested"><strong>Requests:</strong> {lane.state === "idle" && preview?.[i]?.label ? preview[i].label : lane.requestedLabel}</div>
            <span className={`lane-card__status lane-card__status--${lane.state}`}>
              {lane.state === "idle" ? "READY" : lane.state === "racing" ? "IN FLIGHT" : `HTTP ${lane.status}`}
            </span>
            <p className="lane-card__verdict">{lane.message}</p>
            {(lane.claimId || lane.executionId) && (
              <div className="lane-card__arn">
                {lane.claimId && <div>Claim: {lane.claimId}</div>}
                {lane.executionId && <div>No-Show SFN: {lane.executionId}</div>}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
