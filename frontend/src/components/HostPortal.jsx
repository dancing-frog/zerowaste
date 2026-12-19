import { useCallback, useEffect, useMemo, useState } from "react";
import { LocationPickerMap } from "./Maps.jsx";
import {
  CLAIM_STATUS,
  DEFAULT_SAFETY_MINUTES,
  formatClaimBreakdown,
  formatCountdown,
  formatShortTime,
  getHostActiveBatches,
  getHostClaimedItems,
  getHostExpiredBatches,
  getHostPastDeliveries,
  getSafetyUrgency,
  hasValidCoords,
  isClaimTimerCritical,
  MAX_DISH_NAME_LEN,
  MAX_DISHES,
  MAX_TRAYS,
  pluralizeTrays,
  validateHostItemRows,
} from "../utils/core.js";

let rowSeq = 2;
const createEmptyRow = () => ({ rowKey: `dish-${++rowSeq}`, name: "", traysTotal: "6" });
const initialRows = () => [
  { rowKey: `dish-${++rowSeq}`, name: "Shahi Paneer", traysTotal: "12" },
  { rowKey: `dish-${++rowSeq}`, name: "Dal Makhani", traysTotal: "4" },
];

function formatClaimSummary(claim) {
  const dishes = formatClaimBreakdown(claim);
  const trays = Number(claim.traysCount ?? 0);
  return `${dishes ? `${dishes} \u00b7 ` : ""}${trays} ${pluralizeTrays(trays)}`;
}

export function PostBatchModal({ onClose, onCreateBatch, onCreated }) {
  const [venueName, setVenueName] = useState("");
  const [location, setLocation] = useState("");
  const [itemRows, setItemRows] = useState(initialRows);
  const [safetyMinutes, setSafetyMinutes] = useState(String(DEFAULT_SAFETY_MINUTES));
  const [coords, setCoords] = useState({ lat: null, lng: null });
  const [submitting, setSubmitting] = useState(false);

  const validation = useMemo(() => validateHostItemRows(itemRows), [itemRows]);
  const coordsValid = hasValidCoords(coords);
  const parsedSafety = Number.parseFloat(safetyMinutes);
  const canSubmit = !submitting && venueName.trim().length > 0 && validation.valid && Number.isFinite(parsedSafety) && parsedSafety > 0 && coordsValid;

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !submitting) onClose(); };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prevOverflow; window.removeEventListener("keydown", onKey); };
  }, [onClose, submitting]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    const res = await onCreateBatch({
      venueName: venueName.trim(),
      location: location.trim(),
      lat: coords.lat,
      lng: coords.lng,
      items: validation.parsedItems,
      safetyMinutes: parsedSafety,
      demoMode: false,
    });
    setSubmitting(false);
    if (res?.ok && res.data?.batch) onCreated();
  };

  return (
    <div className="modal-backdrop" role="presentation" onClick={(e) => { if (e.target === e.currentTarget && !submitting) onClose(); }}>
      <div className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="post-batch-title">
        <div className="modal-dialog__head">
          <div>
            <h2 id="post-batch-title" className="modal-dialog__title">Post Surplus Food</h2>
            <p className="modal-dialog__sub">List available dishes and drop your venue pin to alert nearby volunteers.</p>
          </div>
          <button type="button" className="modal-dialog__close" onClick={onClose} disabled={submitting} aria-label="Close post food dialog">&times;</button>
        </div>

        <form className="host-form" onSubmit={handleSubmit}>
          <div className="host-form__row">
            <div className="field-group">
              <label className="field-label" htmlFor="host-venue">Venue Name</label>
              <input id="host-venue" type="text" className="field-input" value={venueName} onChange={(e) => setVenueName(e.target.value)} placeholder="Royal Orchid Banquet Hall" required />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="host-safety">Safety Window (min)</label>
              <input id="host-safety" type="number" min={1} step={1} className="field-input mono" value={safetyMinutes} onChange={(e) => setSafetyMinutes(e.target.value)} required />
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="host-location">Venue Address / Landmark</label>
            <input id="host-location" type="text" className="field-input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Gate 2, Ring Road, South Delhi" />
          </div>

          <div className="items-builder">
            <div className="items-builder__head">
              <span className="field-label">Food Items</span>
              <span className="items-builder__total mono">Total: {validation.totalTrays} {pluralizeTrays(validation.totalTrays)}</span>
            </div>
            {itemRows.map((row, idx) => (
              <div key={row.rowKey} className="items-builder__row">
                <input
                  type="text"
                  className="field-input"
                  value={row.name}
                  onChange={(e) => setItemRows((p) => p.map((r) => (r.rowKey === row.rowKey ? { ...r, name: e.target.value } : r)))}
                  placeholder={`Dish ${idx + 1} (e.g., Shahi Paneer)`}
                  aria-label={`Dish ${idx + 1} name`}
                  maxLength={MAX_DISH_NAME_LEN}
                  required
                />
                <input
                  type="number"
                  min={1}
                  max={MAX_TRAYS}
                  step={1}
                  className="field-input mono"
                  value={row.traysTotal}
                  onChange={(e) => setItemRows((p) => p.map((r) => (r.rowKey === row.rowKey ? { ...r, traysTotal: e.target.value } : r)))}
                  aria-label={`Dish ${idx + 1} trays`}
                  required
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => itemRows.length > 1 && setItemRows((p) => p.filter((r) => r.rowKey !== row.rowKey))}
                  disabled={itemRows.length <= 1}
                  aria-label={`Remove dish ${idx + 1}`}
                >
                  Remove
                </button>
              </div>
            ))}
            {validation.error && <span className="items-builder__error">{validation.error}</span>}
            <div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => itemRows.length < MAX_DISHES && setItemRows((p) => [...p, createEmptyRow()])} disabled={itemRows.length >= MAX_DISHES}>
                + Add Dish
              </button>
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Pickup Pin Location</span>
            <LocationPickerMap lat={coords.lat} lng={coords.lng} onChange={setCoords} />
            {!coordsValid && <span className="field-hint">Drop a pin on the map or click Use My Location before posting.</span>}
          </div>

          <div className="modal-dialog__actions">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={submitting}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
              {submitting ? "Posting..." : `Post Food (${validation.totalTrays} ${pluralizeTrays(validation.totalTrays)})`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function HostActiveCard({ batch, nowMs }) {
  const safetyMs = typeof batch.expiresAt === "number" ? batch.expiresAt - nowMs : null;
  const urgency = getSafetyUrgency(safetyMs, batch.demoMode);
  const availDishes = (Array.isArray(batch.itemsList) ? batch.itemsList : []).filter((d) => Number(d.traysAvailable ?? 0) > 0);
  const availTotal = Number(batch.traysAvailable ?? 0);

  return (
    <article className="host-card">
      <div className="host-card__top">
        <div className="host-card__title">
          <h3 className="host-card__venue">{batch.venueName}</h3>
          {batch.location && <p className="host-card__loc">{batch.location}</p>}
        </div>
        {safetyMs !== null && (
          <span className={`host-card__time mono${urgency !== "normal" ? ` batch-metric__time--${urgency}` : ""}`}>
            {safetyMs > 0 ? `${formatCountdown(safetyMs)} left` : "Expired"}
          </span>
        )}
      </div>

      <div className="host-active-body">
        <ul className="host-active-dishes">
          {availDishes.map((d) => (
            <li key={d.itemId} className="host-active-dish">
              <span className="host-active-dish__name">{d.name}</span>
              <span className="meta-dot" aria-hidden="true">·</span>
              <span className="host-active-dish__qty mono">{d.traysAvailable} {pluralizeTrays(d.traysAvailable)}</span>
            </li>
          ))}
        </ul>
        <span className="host-active-total mono">{availTotal} {pluralizeTrays(availTotal)} available</span>
      </div>
    </article>
  );
}

export function HostClaimedCard({ batch, claim, nowMs, copiedId, onCopyPin }) {
  const isPending = claim.status === CLAIM_STATUS.CLAIMED;
  const remMs = isPending && typeof claim.claimExpiresAt === "number" ? claim.claimExpiresAt - nowMs : null;
  const critical = isClaimTimerCritical(remMs, batch.demoMode);
  const copyKey = `${batch.batchId}:${claim.claimId}`;

  return (
    <article className={`host-claim-card${isPending ? " host-claim-card--pending" : " host-claim-card--checkedin"}`}>
      <div className="host-claim-card__info">
        <div className="host-claim-card__head">
          <span className="host-claim-card__vol mono">{claim.volunteerId}</span>
          <span className="meta-dot" aria-hidden="true">·</span>
          <span className="host-claim-card__venue">{batch.venueName}</span>
        </div>
        <p className="host-claim-card__items">{formatClaimSummary(claim)}</p>
        {isPending ? (
          remMs !== null && (
            <span className={`host-claim-card__status mono${critical ? " host-claim-card__status--critical" : ""}`}>
              {remMs > 0 ? `Auto-releases in ${formatCountdown(remMs)}` : "Auto-releasing..."}
            </span>
          )
        ) : (
          <span className="host-claim-card__status host-claim-card__status--checkedin">Checked in · En route</span>
        )}
      </div>

      {isPending && typeof batch.pickupCode === "string" && (
        <div className="host-pin-lookup">
          <span className="host-pin-lookup__label">PIN</span>
          <span className="host-pin-lookup__code mono">{batch.pickupCode}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onCopyPin?.(batch.pickupCode, copyKey)}>
            {copiedId === copyKey ? "Copied" : "Copy"}
          </button>
        </div>
      )}
    </article>
  );
}

function HostPastDeliveryCard({ batch, claim }) {
  const deliveredTime = formatShortTime(claim.deliveredAt);
  return (
    <article className="host-card">
      <div className="host-card__top">
        <div className="host-claim-card__head">
          <span className="host-claim-card__vol mono">{claim.volunteerId}</span>
          <span className="meta-dot" aria-hidden="true">·</span>
          <span className="host-claim-card__venue">{batch.venueName}</span>
        </div>
        <span className="past-order-card__delivered mono">Delivered{deliveredTime ? ` \u00b7 ${deliveredTime}` : ""}</span>
      </div>
      <p className="host-card__summary">{formatClaimSummary(claim)}</p>
    </article>
  );
}

function HostExpiredCard({ batch }) {
  const expiredTime = formatShortTime(batch.expiresAt);
  const delivered = Number(batch.traysDelivered ?? 0);
  const checkedIn = Number(batch.traysCheckedIn ?? 0);
  const unrescued = Math.max(0, Number(batch.traysTotal ?? 0) - delivered - checkedIn);

  return (
    <article className="host-card host-card--expired">
      <div className="host-card__top">
        <div className="host-card__title">
          <h3 className="host-card__venue">{batch.venueName}</h3>
          {batch.location && <p className="host-card__loc">{batch.location}</p>}
        </div>
        <span className="host-card__expired-time mono">Expired{expiredTime ? ` \u00b7 ${expiredTime}` : ""}</span>
      </div>
      <div className="host-card__expired-body">
        <span className="host-card__summary">{batch.foodSummary || "Surplus batch"}</span>
        <span className="host-card__unrescued mono">
          {unrescued} {pluralizeTrays(unrescued)} unrescued{delivered > 0 ? ` \u00b7 ${delivered} rescued` : ""}
        </span>
      </div>
    </article>
  );
}

export default function HostPortal({ batches, loading, nowMs, onCreateBatch, onPushToast }) {
  const [hostTab, setHostTab] = useState("active");
  const [modalOpen, setModalOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(null);

  const activeBatches = useMemo(() => getHostActiveBatches(batches), [batches]);
  const claimedItems = useMemo(() => getHostClaimedItems(batches), [batches]);
  const pastDeliveries = useMemo(() => getHostPastDeliveries(batches), [batches]);
  const expiredBatches = useMemo(() => getHostExpiredBatches(batches), [batches]);

  const copyPin = useCallback(async (pin, key) => {
    try {
      await navigator.clipboard.writeText(pin);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId((p) => (p === key ? null : p)), 1800);
    } catch {
      onPushToast?.({ status: 200, tone: "warn", title: `Pickup PIN: ${pin}`, detail: "Clipboard permission unavailable — copy the PIN manually." });
    }
  }, [onPushToast]);

  const tabs = [
    ["active", "Active", activeBatches.length],
    ["claimed", "Claimed", claimedItems.length],
    ["past", "Past Deliveries", pastDeliveries.length],
    ["expired", "Expired", expiredBatches.length],
  ];

  return (
    <section className="host-shell" aria-label="Host and Caterer Portal">
      <div className="host-header">
        <div className="feed-tabs" role="tablist" aria-label="Host batch views">
          {tabs.map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={hostTab === id}
              className={`feed-tab${hostTab === id ? " feed-tab--active" : ""}`}
              onClick={() => setHostTab(id)}
            >
              {label}
              {count > 0 && <span className={`feed-tab__count mono${id === "claimed" ? " feed-tab__count--accent" : ""}`}>{count}</span>}
            </button>
          ))}
        </div>

        <button type="button" className="btn btn-primary btn-sm" onClick={() => setModalOpen(true)}>
          + Post Food
        </button>
      </div>

      {loading && !batches.length ? (
        <div className="empty-state">
          <p className="empty-state__title">Loading host tracker...</p>
        </div>
      ) : hostTab === "active" ? (
        !activeBatches.length ? (
          <div className="empty-state">
            <p className="empty-state__title">No active batches right now.</p>
            <p className="empty-state__text">Click + Post Food to list surplus trays for nearby volunteers.</p>
          </div>
        ) : (
          <div className="host-list">
            {activeBatches.map((b) => <HostActiveCard key={b.batchId} batch={b} nowMs={nowMs} />)}
          </div>
        )
      ) : hostTab === "claimed" ? (
        !claimedItems.length ? (
          <div className="empty-state">
            <p className="empty-state__title">No active claims right now.</p>
            <p className="empty-state__text">When volunteers claim trays, their 4-digit pickup PINs appear here.</p>
          </div>
        ) : (
          <div className="host-list">
            {claimedItems.map(({ batch, claim }) => (
              <HostClaimedCard key={`${batch.batchId}:${claim.claimId}`} batch={batch} claim={claim} nowMs={nowMs} copiedId={copiedId} onCopyPin={copyPin} />
            ))}
          </div>
        )
      ) : hostTab === "past" ? (
        !pastDeliveries.length ? (
          <div className="empty-state">
            <p className="empty-state__title">No past deliveries yet.</p>
            <p className="empty-state__text">Completed volunteer handoffs will be listed here.</p>
          </div>
        ) : (
          <div className="host-list">
            {pastDeliveries.map(({ batch, claim }) => (
              <HostPastDeliveryCard key={`${batch.batchId}:${claim.claimId}`} batch={batch} claim={claim} />
            ))}
          </div>
        )
      ) : !expiredBatches.length ? (
        <div className="empty-state">
          <p className="empty-state__title">No expired batches.</p>
          <p className="empty-state__text">Batches whose food safety window closed will appear here.</p>
        </div>
      ) : (
        <div className="host-list">
          {expiredBatches.map((b) => <HostExpiredCard key={b.batchId} batch={b} />)}
        </div>
      )}

      {modalOpen && (
        <PostBatchModal
          onClose={() => setModalOpen(false)}
          onCreateBatch={onCreateBatch}
          onCreated={() => { setModalOpen(false); setHostTab("active"); }}
        />
      )}
    </section>
  );
}
