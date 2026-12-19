import { useState } from "react";
import {
  ACTIVE_CLAIM_STATUSES,
  buildMapsDirectionsUrl,
  CLAIM_STATUS,
  computeRemainingRatio,
  formatCompactDistance,
  formatCountdown,
  formatShortTime,
  formatTimestamp,
  getSafetyUrgency,
  hasValidCoords,
  isClaimTimerCritical,
  isExpiringCandidate,
  isPickableBatch,
  PIN_LEN,
  pluralizeTrays,
} from "../utils/core.js";

const stopProp = (e) => e.stopPropagation();

function formatVolunteerDishes(claim) {
  if (!Array.isArray(claim?.itemBreakdown) || !claim.itemBreakdown.length) return "";
  return claim.itemBreakdown.map((it) => `${it.qty}\u00d7 ${it.name}`).join(", ");
}

function AuditTrailList({ items }) {
  return (
    <ol className="audit-list">
      {items.map((e, i) => (
        <li key={`${e.event}-${e.at}-${i}`} className="audit-item">
          <span className="audit-item__event">{e.event}</span>
          <span className="audit-item__note">{e.note} ({e.actor})</span>
          <span className="audit-item__time">{formatTimestamp(e.at)}</span>
        </li>
      ))}
    </ol>
  );
}

export function AuditTrailAccordion({ history }) {
  const [open, setOpen] = useState(false);
  const items = Array.isArray(history) ? history : [];
  if (!items.length) return null;
  return (
    <div className="audit-section" onClick={stopProp}>
      <button type="button" className="audit-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>Audit Trail ({items.length} {items.length === 1 ? "event" : "events"})</span>
        <span className="mono">{open ? "Hide" : "Show"}</span>
      </button>
      {open && <AuditTrailList items={items} />}
    </div>
  );
}

function ClaimDrawer({ batchId, availableItems, activeVolunteer, mapsUrl, history, busyAction, onClaim, onCollapse }) {
  const [qtyByItem, setQtyByItem] = useState({});
  const [historyOpen, setHistoryOpen] = useState(false);

  const clamped = {};
  let selectedTotal = 0;
  for (const d of availableItems) {
    const q = Math.max(0, Math.min(qtyByItem[d.itemId] ?? 0, Number(d.traysAvailable ?? 0)));
    clamped[d.itemId] = q;
    selectedTotal += q;
  }

  const stepQty = (id, max, delta) =>
    setQtyByItem((p) => ({ ...p, [id]: Math.max(0, Math.min(Math.min(p[id] ?? 0, max) + delta, max)) }));

  const handleSelectAll = () =>
    setQtyByItem(Object.fromEntries(availableItems.map((d) => [d.itemId, Number(d.traysAvailable ?? 0)])));

  const handleConfirm = async () => {
    const req = availableItems.map((d) => ({ itemId: d.itemId, qty: clamped[d.itemId] || 0 })).filter((e) => e.qty > 0);
    if (!req.length) return;
    if (await onClaim(batchId, req)) {
      setQtyByItem({});
      setHistoryOpen(false);
      onCollapse?.();
    }
  };

  return (
    <div className="claim-drawer" onClick={stopProp}>
      <div className="claim-drawer__head">
        <span className="claim-drawer__title">Select trays</span>
        <div className="claim-drawer__quick">
          <button type="button" className="text-link-btn" onClick={handleSelectAll} disabled={Boolean(busyAction)}>Select all</button>
          {selectedTotal > 0 && (
            <button type="button" className="text-link-btn text-link-btn--muted" onClick={() => setQtyByItem({})} disabled={Boolean(busyAction)}>Clear</button>
          )}
        </div>
      </div>

      <div className="drawer-dishes">
        {availableItems.map((d) => {
          const avail = Number(d.traysAvailable ?? 0), qty = clamped[d.itemId] ?? 0;
          return (
            <div key={d.itemId} className="drawer-dish">
              <div className="drawer-dish__info">
                <span className="drawer-dish__name">{d.name}</span>
                <span className="meta-dot" aria-hidden="true">·</span>
                <span className="drawer-dish__left mono">{avail} left</span>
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

      <div className="claim-drawer__actions">
        <div className="batch-actions">
          <button type="button" className="btn btn-primary btn-sm" disabled={!activeVolunteer || selectedTotal === 0 || Boolean(busyAction)} onClick={handleConfirm}>
            {busyAction === "claim" ? "Claiming..." : selectedTotal > 0 ? `Confirm Claim (${selectedTotal} ${pluralizeTrays(selectedTotal)})` : "Confirm Claim"}
          </button>
          {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">Navigate</a>}
        </div>
        {history.length > 0 && (
          <button type="button" className="history-inline-btn mono" onClick={() => setHistoryOpen((o) => !o)} aria-expanded={historyOpen}>
            History ({history.length})
          </button>
        )}
      </div>

      {historyOpen && history.length > 0 && <AuditTrailList items={history} />}
    </div>
  );
}

function ActivePickupPanel({ batch, claim, nowMs, mapsUrl, busyAction, onCancel, onCheckin, onDeliver }) {
  const [pin, setPin] = useState("");
  const status = claim.status || CLAIM_STATUS.CLAIMED;
  const remMs = status === CLAIM_STATUS.CLAIMED && typeof claim.claimExpiresAt === "number" ? claim.claimExpiresAt - nowMs : null;
  const critical = isClaimTimerCritical(remMs, batch.demoMode);
  const dishes = formatVolunteerDishes(claim);
  const trays = Number(claim.traysCount ?? 0);

  const handleCheckin = async (e) => {
    e.preventDefault(); e.stopPropagation();
    if (pin.length === PIN_LEN && (await onCheckin(batch.batchId, claim.claimId, pin))) setPin("");
  };

  return (
    <div className={`pickup-block pickup-block--${status}`} onClick={stopProp}>
      <div className="pickup-block__summary">
        <span className="pickup-block__label">Your pickup:</span>{" "}
        <span className="pickup-block__items">
          {dishes ? `${dishes} \u00b7 ` : ""}{trays} {pluralizeTrays(trays)}
        </span>
      </div>

      {status === CLAIM_STATUS.CLAIMED && (
        <>
          {remMs !== null && (
            <div className={`pickup-block__timer mono${critical ? " pickup-block__timer--critical" : ""}`}>
              {remMs > 0 ? `Check in within ${formatCountdown(remMs)}` : "Auto-releasing claim..."}
            </div>
          )}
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
              {busyAction === `cancel:${claim.claimId}` ? "Releasing..." : "Cancel"}
            </button>
            {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">Navigate</a>}
          </div>
        </>
      )}

      {status === CLAIM_STATUS.CHECKED_IN && (
        <div className="batch-actions">
          <button type="button" className="btn btn-emerald btn-sm" disabled={Boolean(busyAction)} onClick={() => onDeliver(batch.batchId, claim.claimId)}>
            {busyAction === `deliver:${claim.claimId}` ? "Saving..." : "Mark Delivered"}
          </button>
          {mapsUrl && <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">Navigate</a>}
        </div>
      )}
    </div>
  );
}

export function PastOrderCard({ batch, claim, isSelected, onSelect, cardRef }) {
  const dishes = formatVolunteerDishes(claim);
  const trays = Number(claim.traysCount ?? 0);
  const deliveredTime = formatShortTime(claim.deliveredAt);

  return (
    <article ref={cardRef} className={`past-order-card${isSelected ? " batch-card--selected" : ""}`} onClick={() => onSelect?.(batch.batchId)}>
      <div className="past-order-card__top">
        <div className="past-order-card__title">
          <h3 className="batch-card__venue">{batch.venueName}</h3>
          {batch.location && <p className="batch-card__loc">{batch.location}</p>}
        </div>
        <span className="past-order-card__delivered mono">Delivered{deliveredTime ? ` \u00b7 ${deliveredTime}` : ""}</span>
      </div>
      <div className="past-order-card__body">
        {dishes && <span className="past-order-card__dishes">{dishes}</span>}
        <span className="past-order-card__trays mono">{trays} {pluralizeTrays(trays)}</span>
      </div>
    </article>
  );
}

export default function BatchCard({
  batch,
  nowMs,
  volunteerId,
  distanceKm,
  isSelected,
  isExpanded,
  onSelect,
  onToggleExpand,
  onCollapse,
  onClaim,
  onCancel,
  onCheckin,
  onDeliver,
  busyAction,
  cardRef,
}) {
  const [localExpanded, setLocalExpanded] = useState(false);
  const controlled = typeof onToggleExpand === "function";
  const expanded = controlled ? Boolean(isExpanded) : localExpanded;

  const activeVolunteer = (volunteerId || "").trim();
  const itemsList = Array.isArray(batch.itemsList) ? batch.itemsList : [];
  const availableItems = itemsList.filter((d) => Number(d.traysAvailable ?? 0) > 0);
  const claimsList = Array.isArray(batch.claimsList) ? batch.claimsList : [];
  const history = Array.isArray(batch.history) ? batch.history : [];
  const mapsUrl = hasValidCoords(batch) ? buildMapsDirectionsUrl(batch.lat, batch.lng) : null;
  const myActiveClaims = activeVolunteer ? claimsList.filter((c) => c.volunteerId === activeVolunteer && ACTIVE_CLAIM_STATUSES.has(c.status)) : [];

  const pickable = isPickableBatch(batch) && availableItems.length > 0;
  const safetyMs = typeof batch.expiresAt === "number" ? batch.expiresAt - nowMs : null;
  const showSafety = isExpiringCandidate(batch) && safetyMs !== null;
  const urgency = getSafetyUrgency(safetyMs, batch.demoMode);
  const avail = Number(batch.traysAvailable ?? 0);
  const total = Number(batch.traysTotal ?? 0);
  const distanceText = distanceKm !== null ? formatCompactDistance(distanceKm) : "";

  const metrics = [];
  if (showSafety) {
    metrics.push(
      <span key="time" className={`batch-metric__time mono${urgency !== "normal" ? ` batch-metric__time--${urgency}` : ""}`}>
        {safetyMs > 0 ? `${formatCountdown(safetyMs)} left` : "Expired"}
      </span>
    );
  } else if (batch.expired) {
    metrics.push(<span key="time" className="batch-metric__time batch-metric__time--muted mono">Window closed</span>);
  }
  if (avail > 0) {
    metrics.push(
      <span key="trays" className="batch-metric__trays">
        {avail < total ? `${avail} of ${total} ${pluralizeTrays(total)}` : `${total} ${pluralizeTrays(total)}`}
      </span>
    );
  }
  if (distanceText) {
    metrics.push(<span key="dist" className="batch-metric__dist mono">{distanceText}</span>);
  }

  const handleToggle = (e) => {
    e.stopPropagation();
    if (controlled) onToggleExpand(batch.batchId);
    else setLocalExpanded((o) => !o);
  };

  const handleCollapse = () => {
    if (controlled) onCollapse?.();
    else setLocalExpanded(false);
  };

  return (
    <article ref={cardRef} className={`batch-card${isSelected ? " batch-card--selected" : ""}`} onClick={() => onSelect?.(batch.batchId)}>
      {showSafety && (
        <div className="batch-card__edge-track" aria-hidden="true">
          <div
            className={`batch-card__edge-fill${urgency !== "normal" ? ` batch-card__edge-fill--${urgency}` : ""}`}
            style={{ transform: `scaleX(${computeRemainingRatio(batch.createdAt, batch.expiresAt, nowMs)})` }}
          />
        </div>
      )}

      <div className="batch-card__top">
        <div className="batch-card__title-group">
          <h3 className="batch-card__venue">{batch.venueName}</h3>
          {batch.location && <p className="batch-card__loc">{batch.location}</p>}
        </div>
        {batch.demoMode && <span className="batch-card__demo mono">Demo</span>}
      </div>

      {metrics.length > 0 && (
        <div className="batch-card__metrics">
          {metrics.map((item, idx) => (
            <span key={item.key} className="batch-card__metric-slot">
              {idx > 0 && <span className="meta-dot" aria-hidden="true">·</span>}
              {item}
            </span>
          ))}
        </div>
      )}

      {pickable && (
        <div className="batch-card__primary-row">
          <button type="button" className="btn btn-primary btn-sm claim-trigger" aria-expanded={expanded} onClick={handleToggle}>
            <span>Claim</span>
            <svg className={`claim-trigger__chevron${expanded ? " claim-trigger__chevron--open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      )}

      {pickable && expanded && (
        <ClaimDrawer
          batchId={batch.batchId}
          availableItems={availableItems}
          activeVolunteer={activeVolunteer}
          mapsUrl={mapsUrl}
          history={history}
          busyAction={busyAction}
          onClaim={onClaim}
          onCollapse={handleCollapse}
        />
      )}

      {myActiveClaims.length > 0 && (
        <div className="pickup-stack">
          {myActiveClaims.map((claim) => (
            <ActivePickupPanel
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
    </article>
  );
}
