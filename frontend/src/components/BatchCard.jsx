import { useState } from "react";
import {
  BATCH_STATUS,
  buildMapsDirectionsUrl,
  CLAIM_STATUS,
  computeRemainingRatio,
  formatClaimDishes,
  formatCountdown,
  formatDistance,
  formatStatusLabel,
  formatTimestamp,
  getSafetyUrgency,
  hasValidCoords,
  isClaimTimerCritical,
  isExpiringCandidate,
  isPickableBatch,
  PIN_LEN,
  pluralizeTrays,
} from "../utils/core.js";

const OTHER_CLAIM_VISIBLE = new Set([CLAIM_STATUS.CLAIMED, CLAIM_STATUS.CHECKED_IN, CLAIM_STATUS.DELIVERED]);

export function AuditTrailAccordion({ history }) {
  const [open, setOpen] = useState(false);
  const items = Array.isArray(history) ? history : [];
  if (!items.length) return null;

  return (
    <div className="audit-section" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="audit-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>Audit Trail ({items.length} {items.length === 1 ? "event" : "events"})</span>
        <span className="mono">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <ol className="audit-list">
          {items.map((entry, i) => (
            <li key={`${entry.event}-${entry.at}-${i}`} className="audit-item">
              <span className="audit-item__event">{entry.event}</span>
              <span className="audit-item__note">{entry.note} ({entry.actor})</span>
              <span className="audit-item__time">{formatTimestamp(entry.at)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function DishClaimSelector({ batchId, itemsList, activeVolunteer, mapsUrl, busyAction, onClaim }) {
  const [qtyByItem, setQtyByItem] = useState({});
  const clamped = {};
  let selectedTotal = 0;
  for (const d of itemsList) {
    const q = Math.max(0, Math.min(qtyByItem[d.itemId] ?? 0, Number(d.traysAvailable ?? 0)));
    clamped[d.itemId] = q;
    selectedTotal += q;
  }

  const stepQty = (id, max, delta) =>
    setQtyByItem((p) => ({ ...p, [id]: Math.max(0, Math.min(Math.min(p[id] ?? 0, max) + delta, max)) }));

  const handleClaim = async () => {
    const requested = itemsList.map((d) => ({ itemId: d.itemId, qty: clamped[d.itemId] || 0 })).filter((e) => e.qty > 0);
    if (requested.length && (await onClaim(batchId, requested))) setQtyByItem({});
  };

  return (
    <div className="dish-selector" onClick={(e) => e.stopPropagation()}>
      <div className="dish-selector__head">
        <span className="dish-selector__title">Select Trays to Claim</span>
        <div className="dish-selector__quick">
          <button
            type="button"
            className="text-link-btn"
            onClick={() => setQtyByItem(Object.fromEntries(itemsList.map((d) => [d.itemId, Number(d.traysAvailable ?? 0)])))}
            disabled={Boolean(busyAction)}
          >
            All Remaining
          </button>
          {selectedTotal > 0 && (
            <button type="button" className="text-link-btn" onClick={() => setQtyByItem({})} disabled={Boolean(busyAction)}>
              Clear
            </button>
          )}
        </div>
      </div>

      <div className="dish-rows">
        {itemsList.map((d) => {
          const avail = Number(d.traysAvailable ?? 0);
          const qty = clamped[d.itemId] ?? 0;
          return (
            <div key={d.itemId} className={`dish-row ${avail === 0 ? "dish-row--empty" : ""}`}>
              <div className="dish-row__info">
                <div className="dish-row__name">{d.name}</div>
                <div className="dish-row__stock">{avail} / {d.traysTotal} left</div>
              </div>
              <div className="qty-stepper">
                <button type="button" className="qty-stepper__btn" onClick={() => stepQty(d.itemId, avail, -1)} disabled={qty <= 0 || Boolean(busyAction)} aria-label={`Decrease ${d.name}`}>-</button>
                <span className="qty-stepper__val">{qty}</span>
                <button type="button" className="qty-stepper__btn" onClick={() => stepQty(d.itemId, avail, 1)} disabled={qty >= avail || Boolean(busyAction)} aria-label={`Increase ${d.name}`}>+</button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="batch-actions">
        <button type="button" className="btn btn-primary" disabled={!activeVolunteer || selectedTotal === 0 || Boolean(busyAction)} onClick={handleClaim}>
          {busyAction === "claim" ? "Claiming..." : `Claim Selected (${selectedTotal} ${pluralizeTrays(selectedTotal)})`}
        </button>
        {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">Navigate</a>}
      </div>
    </div>
  );
}

function VolunteerClaimPanel({ batch, claim, nowMs, mapsUrl, busyAction, onCancel, onCheckin, onDeliver }) {
  const [pin, setPin] = useState("");
  const status = claim.status || CLAIM_STATUS.CLAIMED;
  const remainingMs = status === CLAIM_STATUS.CLAIMED && typeof claim.claimExpiresAt === "number" ? claim.claimExpiresAt - nowMs : null;
  const ratio = computeRemainingRatio(claim.claimedAt, claim.claimExpiresAt, nowMs);
  const critical = isClaimTimerCritical(remainingMs, batch.demoMode);
  const mod = critical ? "critical" : "urgent";

  const handleCheckin = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (pin.length === PIN_LEN && (await onCheckin(batch.batchId, claim.claimId, pin))) setPin("");
  };

  return (
    <div className={`claim-panel claim-panel--${status}`}>
      <div className="claim-panel__top">
        <span className="claim-panel__dishes">{formatClaimDishes(claim)}</span>
        <span className={`status-badge status-badge--${status}`}>{formatStatusLabel(status)}</span>
      </div>

      {status === CLAIM_STATUS.CLAIMED && remainingMs !== null && (
        <div className={`timer-block timer-block--${mod}`}>
          <div className="timer-block__row">
            <span className="timer-block__label">Check-In Auto-Release Timer</span>
            <span className="timer-block__value">{formatCountdown(remainingMs)}</span>
          </div>
          <div className="timer-bar">
            <div className={`timer-bar__fill timer-bar__fill--${mod}`} style={{ transform: `scaleX(${ratio})` }} />
          </div>
        </div>
      )}

      {status === CLAIM_STATUS.CLAIMED && (
        <div className="batch-actions">
          <form className="pin-checkin-form" onSubmit={handleCheckin}>
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={PIN_LEN}
              className="pin-input"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, PIN_LEN))}
              placeholder="PIN"
              aria-label="4-digit venue pickup PIN"
            />
            <button type="submit" className="btn btn-emerald btn-sm" disabled={pin.length !== PIN_LEN || Boolean(busyAction)}>
              {busyAction === `checkin:${claim.claimId}` ? "Checking In..." : "Check In"}
            </button>
          </form>
          <button type="button" className="btn btn-danger-outline btn-sm" disabled={Boolean(busyAction)} onClick={() => onCancel(batch.batchId, claim.claimId)}>
            {busyAction === `cancel:${claim.claimId}` ? "Releasing..." : "Cancel Claim"}
          </button>
          {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">Navigate</a>}
        </div>
      )}

      {status === CLAIM_STATUS.CHECKED_IN && (
        <div className="batch-actions">
          <button type="button" className="btn btn-emerald btn-sm" disabled={Boolean(busyAction)} onClick={() => onDeliver(batch.batchId, claim.claimId)}>
            {busyAction === `deliver:${claim.claimId}` ? "Saving..." : "Mark Delivered"}
          </button>
          {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">Navigate</a>}
        </div>
      )}

      {status === CLAIM_STATUS.DELIVERED && (
        <div style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--emerald)" }}>
          Delivered at {formatTimestamp(claim.deliveredAt)} — {claim.traysCount} {pluralizeTrays(claim.traysCount)} rescued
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
  const status = batch.status || BATCH_STATUS.OPEN;
  const activeVolunteer = volunteerId.trim();
  const itemsList = Array.isArray(batch.itemsList) ? batch.itemsList : [];
  const claimsList = Array.isArray(batch.claimsList) ? batch.claimsList : [];
  const mapsUrl = hasValidCoords(batch) ? buildMapsDirectionsUrl(batch.lat, batch.lng) : null;
  const myClaims = activeVolunteer ? claimsList.filter((c) => c.volunteerId === activeVolunteer) : [];
  const otherClaims = claimsList.filter((c) => c.volunteerId !== activeVolunteer && OTHER_CLAIM_VISIBLE.has(c.status));

  const safetyMs = typeof batch.expiresAt === "number" ? batch.expiresAt - nowMs : null;
  const urgency = getSafetyUrgency(safetyMs, batch.demoMode);
  const stopProp = (e) => e.stopPropagation();

  return (
    <article
      ref={cardRef}
      className={`batch-card batch-card--${status}${isSelected ? " batch-card--selected" : ""}`}
      onClick={() => onSelect?.(batch.batchId)}
    >
      <div className="batch-card__header">
        <div className="batch-card__title-group">
          <h3 className="batch-card__venue">{batch.venueName}</h3>
          <div className="batch-card__meta">
            <span>{batch.location || "Location pin set on map"}</span>
            {distanceKm !== null && <span className="batch-card__distance">{formatDistance(distanceKm)}</span>}
          </div>
        </div>
        <div className="batch-card__badges">
          {batch.demoMode && <span className="demo-tag">DEMO</span>}
          <span className={`status-badge status-badge--${status}`}>{formatStatusLabel(status)}</span>
        </div>
      </div>

      <div className="batch-card__summary-row">
        <p className="batch-card__food">{batch.foodSummary}</p>
        <span className="batch-card__trays">{batch.traysAvailable ?? 0} / {batch.traysTotal ?? 0} left</span>
      </div>

      {isExpiringCandidate(batch) && safetyMs !== null && (
        <div className="batch-timers">
          <div className={`timer-block${urgency === "normal" ? "" : ` timer-block--${urgency}`}`}>
            <div className="timer-block__row">
              <span className="timer-block__label">Food Safety Window</span>
              <span className="timer-block__value">{formatCountdown(safetyMs)}</span>
            </div>
            <div className="timer-bar">
              <div
                className={`timer-bar__fill${urgency === "normal" ? "" : ` timer-bar__fill--${urgency}`}`}
                style={{ transform: `scaleX(${computeRemainingRatio(batch.createdAt, batch.expiresAt, nowMs)})` }}
              />
            </div>
          </div>
        </div>
      )}

      {isPickableBatch(batch) && (
        <DishClaimSelector batchId={batch.batchId} itemsList={itemsList} activeVolunteer={activeVolunteer} mapsUrl={mapsUrl} busyAction={busyAction} onClaim={onClaim} />
      )}

      {myClaims.length > 0 && (
        <div className="claims-group" onClick={stopProp}>
          <span className="claims-group__title">Your Claims ({myClaims.length})</span>
          {myClaims.map((claim) => (
            <VolunteerClaimPanel key={claim.claimId} batch={batch} claim={claim} nowMs={nowMs} mapsUrl={mapsUrl} busyAction={busyAction} onCancel={onCancel} onCheckin={onCheckin} onDeliver={onDeliver} />
          ))}
        </div>
      )}

      {otherClaims.length > 0 && (
        <div className="claims-group" onClick={stopProp}>
          <span className="claims-group__title">Other Volunteers&apos; Pickups</span>
          <div className="other-claims-list">
            {otherClaims.map((c) => {
              const left = c.status === CLAIM_STATUS.CLAIMED && typeof c.claimExpiresAt === "number" ? c.claimExpiresAt - nowMs : null;
              return (
                <span key={c.claimId} className="other-claim-pill">
                  <span className="other-claim-pill__vol">{c.volunteerId}</span>
                  <span>{formatClaimDishes(c)}</span>
                  <span className={`status-badge status-badge--${c.status}`}>{formatStatusLabel(c.status)}</span>
                  {left !== null && <span className="mono">{formatCountdown(left)}</span>}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {batch.isLegacy && <div className="batch-notice batch-notice--expired">Legacy single-item batch (read-only) — status: {status}</div>}
      {!batch.isLegacy && status === BATCH_STATUS.DELIVERED && !myClaims.length && (
        <div className="batch-notice batch-notice--delivered">All {batch.traysDelivered} trays rescued and delivered</div>
      )}
      {!batch.isLegacy && (status === BATCH_STATUS.EXPIRED || status === BATCH_STATUS.PARTIALLY_DELIVERED) && !myClaims.length && (
        <div className="batch-notice batch-notice--expired">
          {status === BATCH_STATUS.PARTIALLY_DELIVERED
            ? `${batch.traysDelivered} / ${batch.traysTotal} trays rescued before food safety window closed`
            : "Food safety window closed — unavailable for pickup"}
        </div>
      )}

      <AuditTrailAccordion history={batch.history} />
    </article>
  );
}
