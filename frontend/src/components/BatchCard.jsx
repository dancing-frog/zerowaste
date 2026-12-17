import { useState } from "react";
import {
  buildMapsDirectionsUrl,
  formatDistance,
  hasValidCoords,
} from "../utils/geo.js";
import {
  computeRemainingRatio,
  formatCountdown,
  formatTimestamp,
} from "../utils/time.js";
import "./BatchCard.css";

const STATUS_LABELS = {
  OPEN: "Open",
  CLAIMED: "Claimed",
  CHECKED_IN: "Checked In",
  DELIVERED: "Delivered",
  EXPIRED: "Expired",
};

export function AuditTrailAccordion({ history }) {
  const [open, setOpen] = useState(false);
  const items = Array.isArray(history) ? history : [];

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="audit-section" onClick={(event) => event.stopPropagation()}>
      <button
        type="button"
        className="audit-toggle"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
      >
        <span>Audit Trail ({items.length} {items.length === 1 ? "event" : "events"})</span>
        <span className="mono">{open ? "Hide" : "Show"}</span>
      </button>

      {open && (
        <ol className="audit-list">
          {items.map((entry, idx) => (
            <li key={`${entry.event}-${entry.at}-${idx}`} className="audit-item">
              <span className="audit-item__event">{entry.event}</span>
              <span className="audit-item__note">
                {entry.note} ({entry.actor})
              </span>
              <span className="audit-item__time">{formatTimestamp(entry.at)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export default function BatchCard({
  batch,
  nowMs,
  volunteerId,
  distanceKm,
  isSelected,
  onSelect,
  onClaim,
  onCancel,
  onCheckin,
  onDeliver,
  busyAction,
  cardRef,
}) {
  const [pinInput, setPinInput] = useState("");

  const status = batch.status || "OPEN";
  const activeVolunteer = volunteerId.trim();
  const isOwner = Boolean(activeVolunteer && batch.claimedBy === activeVolunteer);
  const mapsUrl = hasValidCoords(batch)
    ? buildMapsDirectionsUrl(batch.lat, batch.lng)
    : null;

  const safetyRemainingMs =
    typeof batch.expiresAt === "number" ? batch.expiresAt - nowMs : null;
  const safetyRatio = computeRemainingRatio(batch.createdAt, batch.expiresAt, nowMs);
  const safetyCritical =
    safetyRemainingMs !== null &&
    (batch.demoMode ? safetyRemainingMs <= 30000 : safetyRemainingMs <= 10 * 60 * 1000);
  const safetyUrgent =
    !safetyCritical &&
    safetyRemainingMs !== null &&
    (batch.demoMode ? safetyRemainingMs <= 60000 : safetyRemainingMs <= 25 * 60 * 1000);

  const claimRemainingMs =
    typeof batch.claimExpiresAt === "number" ? batch.claimExpiresAt - nowMs : null;
  const claimRatio = computeRemainingRatio(
    batch.claimedAt,
    batch.claimExpiresAt,
    nowMs
  );
  const claimCritical =
    claimRemainingMs !== null &&
    (batch.demoMode ? claimRemainingMs <= 10000 : claimRemainingMs <= 3 * 60 * 1000);

  const handleCheckinSubmit = async (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (pinInput.length !== 4) {
      return;
    }
    const ok = await onCheckin(batch.batchId, pinInput);
    if (ok) {
      setPinInput("");
    }
  };

  const stopProp = (event) => event.stopPropagation();

  return (
    <article
      ref={cardRef}
      className={`batch-card batch-card--${status} ${isSelected ? "batch-card--selected" : ""}`}
      onClick={() => onSelect?.(batch.batchId)}
    >
      <div className="batch-card__header">
        <div className="batch-card__title-group">
          <h3 className="batch-card__venue">{batch.venueName}</h3>
          <div className="batch-card__meta">
            <span>{batch.location || "Location pin set on map"}</span>
            {distanceKm !== null && (
              <span className="batch-card__distance">{formatDistance(distanceKm)}</span>
            )}
          </div>
        </div>
        <div className="batch-card__badges">
          {batch.demoMode && <span className="demo-tag">DEMO</span>}
          <span className={`status-badge status-badge--${status}`}>
            {STATUS_LABELS[status] || status}
          </span>
        </div>
      </div>

      <div className="batch-card__summary-row">
        <p className="batch-card__food">{batch.foodSummary}</p>
        <span className="batch-card__trays">
          {batch.traysAvailable} / {batch.traysTotal} trays
        </span>
      </div>

      {(status === "OPEN" || status === "CLAIMED") && (
        <div className="batch-timers">
          {safetyRemainingMs !== null && (
            <div
              className={`timer-block ${
                safetyCritical
                  ? "timer-block--critical"
                  : safetyUrgent
                    ? "timer-block--urgent"
                    : ""
              }`}
            >
              <div className="timer-block__row">
                <span className="timer-block__label">Food Safety Window</span>
                <span className="timer-block__value">
                  {formatCountdown(safetyRemainingMs)}
                </span>
              </div>
              <div className="timer-bar">
                <div
                  className={`timer-bar__fill ${
                    safetyCritical
                      ? "timer-bar__fill--critical"
                      : safetyUrgent
                        ? "timer-bar__fill--urgent"
                        : ""
                  }`}
                  style={{ transform: `scaleX(${safetyRatio})` }}
                />
              </div>
            </div>
          )}

          {status === "CLAIMED" && claimRemainingMs !== null && (
            <div
              className={`timer-block ${
                claimCritical ? "timer-block--critical" : "timer-block--urgent"
              }`}
            >
              <div className="timer-block__row">
                <span className="timer-block__label">Check-In Auto-Release Timer</span>
                <span className="timer-block__value">
                  {formatCountdown(claimRemainingMs)}
                </span>
              </div>
              <div className="timer-bar">
                <div
                  className={`timer-bar__fill ${
                    claimCritical ? "timer-bar__fill--critical" : "timer-bar__fill--urgent"
                  }`}
                  style={{ transform: `scaleX(${claimRatio})` }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      <div className="batch-actions" onClick={stopProp}>
        {status === "OPEN" && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeVolunteer || Boolean(busyAction)}
              onClick={() => onClaim(batch.batchId)}
            >
              {busyAction === "claim" ? "Claiming..." : "Claim Pickup"}
            </button>
            {mapsUrl && (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary"
              >
                Navigate
              </a>
            )}
          </>
        )}

        {status === "CLAIMED" && isOwner && (
          <>
            <form className="pin-checkin-form" onSubmit={handleCheckinSubmit}>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                className="pin-input"
                value={pinInput}
                onChange={(event) =>
                  setPinInput(event.target.value.replace(/\D/g, "").slice(0, 4))
                }
                placeholder="PIN"
                aria-label="4-digit venue pickup PIN"
              />
              <button
                type="submit"
                className="btn btn-emerald"
                disabled={pinInput.length !== 4 || Boolean(busyAction)}
              >
                {busyAction === "checkin" ? "Checking In..." : "Check In"}
              </button>
            </form>
            <button
              type="button"
              className="btn btn-danger-outline"
              disabled={Boolean(busyAction)}
              onClick={() => onCancel(batch.batchId)}
            >
              {busyAction === "cancel" ? "Releasing..." : "Cancel Claim"}
            </button>
            {mapsUrl && (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary"
              >
                Navigate
              </a>
            )}
          </>
        )}

        {status === "CLAIMED" && !isOwner && (
          <div className="batch-notice batch-notice--claimed">
            Claimed by <span className="mono">{batch.claimedBy}</span>
            {claimRemainingMs !== null && (
              <>
                {" — "}Auto-releases in{" "}
                <span className="mono">{formatCountdown(claimRemainingMs)}</span>
              </>
            )}
          </div>
        )}

        {status === "CHECKED_IN" && isOwner && (
          <>
            <button
              type="button"
              className="btn btn-emerald"
              disabled={Boolean(busyAction)}
              onClick={() => onDeliver(batch.batchId)}
            >
              {busyAction === "deliver" ? "Saving..." : "Mark Delivered"}
            </button>
            {mapsUrl && (
              <a
                href={mapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary"
              >
                Navigate
              </a>
            )}
          </>
        )}

        {status === "CHECKED_IN" && !isOwner && (
          <div className="batch-notice batch-notice--transit">
            Picked up by <span className="mono">{batch.claimedBy}</span> — En route to shelter
          </div>
        )}

        {status === "DELIVERED" && (
          <div className="batch-notice batch-notice--delivered">
            Rescued by <span className="mono">{batch.claimedBy || "volunteer"}</span>
            {batch.deliveredAt ? ` at ${formatTimestamp(batch.deliveredAt)}` : ""}
          </div>
        )}

        {status === "EXPIRED" && (
          <div className="batch-notice batch-notice--expired">
            Food safety window closed — unavailable for pickup
          </div>
        )}
      </div>

      <AuditTrailAccordion history={batch.history} />
    </article>
  );
}
