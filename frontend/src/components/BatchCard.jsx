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
  PARTIALLY_CLAIMED: "Partially Claimed",
  CLAIMED: "Claimed",
  CHECKED_IN: "Checked In",
  PARTIALLY_DELIVERED: "Partially Delivered",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  AUTO_RELEASED: "Auto-Released",
  EXPIRED: "Expired",
};

function formatClaimDishes(claim) {
  if (Array.isArray(claim.itemBreakdown) && claim.itemBreakdown.length > 0) {
    return claim.itemBreakdown.map((it) => `${it.qty}x ${it.name}`).join(", ");
  }
  return `${claim.traysCount || 0} trays`;
}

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
        <span>
          Audit Trail ({items.length} {items.length === 1 ? "event" : "events"})
        </span>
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

function VolunteerClaimPanel({
  batch,
  claim,
  nowMs,
  mapsUrl,
  busyAction,
  onCancel,
  onCheckin,
  onDeliver,
}) {
  const [pinInput, setPinInput] = useState("");
  const claimStatus = claim.status || "CLAIMED";
  const claimRemainingMs =
    claimStatus === "CLAIMED" && typeof claim.claimExpiresAt === "number"
      ? claim.claimExpiresAt - nowMs
      : null;
  const claimRatio = computeRemainingRatio(
    claim.claimedAt,
    claim.claimExpiresAt,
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
    const ok = await onCheckin(batch.batchId, claim.claimId, pinInput);
    if (ok) {
      setPinInput("");
    }
  };

  return (
    <div className={`claim-panel claim-panel--${claimStatus}`}>
      <div className="claim-panel__top">
        <span className="claim-panel__dishes">{formatClaimDishes(claim)}</span>
        <span className={`status-badge status-badge--${claimStatus}`}>
          {STATUS_LABELS[claimStatus] || claimStatus}
        </span>
      </div>

      {claimStatus === "CLAIMED" && claimRemainingMs !== null && (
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

      {claimStatus === "CLAIMED" && (
        <div className="batch-actions">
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
              className="btn btn-emerald btn-sm"
              disabled={pinInput.length !== 4 || Boolean(busyAction)}
            >
              {busyAction === `checkin:${claim.claimId}` ? "Checking In..." : "Check In"}
            </button>
          </form>
          <button
            type="button"
            className="btn btn-danger-outline btn-sm"
            disabled={Boolean(busyAction)}
            onClick={() => onCancel(batch.batchId, claim.claimId)}
          >
            {busyAction === `cancel:${claim.claimId}` ? "Releasing..." : "Cancel Claim"}
          </button>
          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
            >
              Navigate
            </a>
          )}
        </div>
      )}

      {claimStatus === "CHECKED_IN" && (
        <div className="batch-actions">
          <button
            type="button"
            className="btn btn-emerald btn-sm"
            disabled={Boolean(busyAction)}
            onClick={() => onDeliver(batch.batchId, claim.claimId)}
          >
            {busyAction === `deliver:${claim.claimId}` ? "Saving..." : "Mark Delivered"}
          </button>
          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-secondary btn-sm"
            >
              Navigate
            </a>
          )}
        </div>
      )}

      {claimStatus === "DELIVERED" && (
        <div style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--emerald)" }}>
          Delivered at {formatTimestamp(claim.deliveredAt)} — {claim.traysCount} trays rescued
        </div>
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
  const [selectedQtyByItem, setSelectedQtyByItem] = useState({});

  const status = batch.status || "OPEN";
  const activeVolunteer = volunteerId.trim();
  const itemsList = Array.isArray(batch.itemsList) ? batch.itemsList : [];
  const claimsList = Array.isArray(batch.claimsList) ? batch.claimsList : [];
  const mapsUrl = hasValidCoords(batch)
    ? buildMapsDirectionsUrl(batch.lat, batch.lng)
    : null;

  const canPartialClaim =
    !batch.isLegacy &&
    !batch.expired &&
    Number(batch.traysAvailable ?? 0) > 0 &&
    status !== "EXPIRED" &&
    status !== "DELIVERED";

  // Clamp user-selected quantities dynamically against live server traysAvailable
  const clampedSelection = {};
  let selectedTotal = 0;
  for (const dish of itemsList) {
    const rawQty = selectedQtyByItem[dish.itemId] ?? 0;
    const clamped = Math.max(0, Math.min(rawQty, Number(dish.traysAvailable ?? 0)));
    clampedSelection[dish.itemId] = clamped;
    selectedTotal += clamped;
  }

  const updateDishQty = (itemId, maxAvail, delta) => {
    setSelectedQtyByItem((prev) => {
      const current = Math.max(0, Math.min(prev[itemId] ?? 0, maxAvail));
      const next = Math.max(0, Math.min(current + delta, maxAvail));
      return { ...prev, [itemId]: next };
    });
  };

  const selectAllRemaining = () => {
    const next = {};
    for (const dish of itemsList) {
      next[dish.itemId] = Number(dish.traysAvailable ?? 0);
    }
    setSelectedQtyByItem(next);
  };

  const clearSelection = () => {
    setSelectedQtyByItem({});
  };

  const handleClaimSelected = async () => {
    const requestedItems = itemsList
      .map((dish) => ({
        itemId: dish.itemId,
        qty: clampedSelection[dish.itemId] || 0,
      }))
      .filter((entry) => entry.qty > 0);
    if (requestedItems.length === 0) {
      return;
    }
    const ok = await onClaim(batch.batchId, requestedItems);
    if (ok) {
      setSelectedQtyByItem({});
    }
  };

  const myClaims = activeVolunteer
    ? claimsList.filter((c) => c.volunteerId === activeVolunteer)
    : [];
  const otherClaims = claimsList.filter(
    (c) =>
      c.volunteerId !== activeVolunteer &&
      (c.status === "CLAIMED" ||
        c.status === "CHECKED_IN" ||
        c.status === "DELIVERED")
  );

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

  const showSafetyTimer =
    !batch.expired &&
    (status === "OPEN" || status === "PARTIALLY_CLAIMED" || status === "CLAIMED") &&
    safetyRemainingMs !== null;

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
          {batch.traysAvailable ?? 0} / {batch.traysTotal ?? 0} left
        </span>
      </div>

      {showSafetyTimer && (
        <div className="batch-timers">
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
        </div>
      )}

      {canPartialClaim && (
        <div className="dish-selector" onClick={stopProp}>
          <div className="dish-selector__head">
            <span className="dish-selector__title">Select Trays to Claim</span>
            <div className="dish-selector__quick">
              <button
                type="button"
                className="text-link-btn"
                onClick={selectAllRemaining}
                disabled={Boolean(busyAction)}
              >
                All Remaining
              </button>
              {selectedTotal > 0 && (
                <button
                  type="button"
                  className="text-link-btn"
                  onClick={clearSelection}
                  disabled={Boolean(busyAction)}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="dish-rows">
            {itemsList.map((dish) => {
              const avail = Number(dish.traysAvailable ?? 0);
              const qty = clampedSelection[dish.itemId] ?? 0;
              return (
                <div
                  key={dish.itemId}
                  className={`dish-row ${avail === 0 ? "dish-row--empty" : ""}`}
                >
                  <div className="dish-row__info">
                    <div className="dish-row__name">{dish.name}</div>
                    <div className="dish-row__stock">
                      {avail} / {dish.traysTotal} left
                    </div>
                  </div>
                  <div className="qty-stepper">
                    <button
                      type="button"
                      className="qty-stepper__btn"
                      onClick={() => updateDishQty(dish.itemId, avail, -1)}
                      disabled={qty <= 0 || Boolean(busyAction)}
                      aria-label={`Decrease ${dish.name}`}
                    >
                      -
                    </button>
                    <span className="qty-stepper__val">{qty}</span>
                    <button
                      type="button"
                      className="qty-stepper__btn"
                      onClick={() => updateDishQty(dish.itemId, avail, 1)}
                      disabled={qty >= avail || Boolean(busyAction)}
                      aria-label={`Increase ${dish.name}`}
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="batch-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeVolunteer || selectedTotal === 0 || Boolean(busyAction)}
              onClick={handleClaimSelected}
            >
              {busyAction === "claim"
                ? "Claiming..."
                : `Claim Selected (${selectedTotal} ${selectedTotal === 1 ? "tray" : "trays"})`}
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
          </div>
        </div>
      )}

      {myClaims.length > 0 && (
        <div className="claims-group" onClick={stopProp}>
          <span className="claims-group__title">
            Your Claims ({myClaims.length})
          </span>
          {myClaims.map((claim) => (
            <VolunteerClaimPanel
              key={claim.claimId}
              batch={batch}
              claim={claim}
              nowMs={nowMs}
              mapsUrl={mapsUrl}
              busyAction={busyAction}
              onCancel={onCancel}
              onCheckin={onCheckin}
              onDeliver={onDeliver}
            />
          ))}
        </div>
      )}

      {otherClaims.length > 0 && (
        <div className="claims-group" onClick={stopProp}>
          <span className="claims-group__title">Other Volunteers&apos; Pickups</span>
          <div className="other-claims-list">
            {otherClaims.map((claim) => {
              const otherLeft =
                claim.status === "CLAIMED" && typeof claim.claimExpiresAt === "number"
                  ? claim.claimExpiresAt - nowMs
                  : null;
              return (
                <span key={claim.claimId} className="other-claim-pill">
                  <span className="other-claim-pill__vol">{claim.volunteerId}</span>
                  <span>{formatClaimDishes(claim)}</span>
                  <span className={`status-badge status-badge--${claim.status}`}>
                    {STATUS_LABELS[claim.status] || claim.status}
                  </span>
                  {otherLeft !== null && (
                    <span className="mono">{formatCountdown(otherLeft)}</span>
                  )}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {batch.isLegacy && (
        <div className="batch-notice batch-notice--expired" style={{ marginTop: "8px" }}>
          Legacy single-item batch (read-only) — status: {status}
        </div>
      )}

      {!batch.isLegacy && status === "DELIVERED" && myClaims.length === 0 && (
        <div className="batch-notice batch-notice--delivered" style={{ marginTop: "8px" }}>
          All {batch.traysDelivered} trays rescued and delivered
        </div>
      )}

      {!batch.isLegacy &&
        (status === "EXPIRED" || status === "PARTIALLY_DELIVERED") &&
        myClaims.length === 0 && (
          <div className="batch-notice batch-notice--expired" style={{ marginTop: "8px" }}>
            {status === "PARTIALLY_DELIVERED"
              ? `${batch.traysDelivered} / ${batch.traysTotal} trays rescued before food safety window closed`
              : "Food safety window closed — unavailable for pickup"}
          </div>
        )}

      <AuditTrailAccordion history={batch.history} />
    </article>
  );
}
