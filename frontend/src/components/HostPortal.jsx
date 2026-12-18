import { useCallback, useMemo, useState } from "react";
import { LocationPickerMap } from "./Maps.jsx";
import { AuditTrailAccordion } from "./BatchCard.jsx";
import {
  BATCH_STATUS,
  CLAIM_STATUS,
  DEFAULT_SAFETY_MINUTES,
  formatClaimDishes,
  formatCountdown,
  formatStatusLabel,
  hasValidCoords,
  MAX_DISH_NAME_LEN,
  MAX_DISHES,
  MAX_TRAYS,
  pluralizeTrays,
  validateHostItemRows,
} from "../utils/core.js";

let rowSeq = 2;
const newRow = () => ({ rowKey: `dish-${++rowSeq}`, name: "", traysTotal: "6" });

function shouldShowHostPin(batch, status, claims) {
  return (
    typeof batch.pickupCode === "string" &&
    (status === BATCH_STATUS.OPEN ||
      status === BATCH_STATUS.PARTIALLY_CLAIMED ||
      status === BATCH_STATUS.CLAIMED ||
      claims.some((c) => c.status === CLAIM_STATUS.CLAIMED))
  );
}

export default function HostPortal({ batches, loading, nowMs, presets = [], onCreateBatch, onPushToast }) {
  const [venueName, setVenueName] = useState("");
  const [location, setLocation] = useState("");
  const [itemRows, setItemRows] = useState([
    { rowKey: "dish-1", name: "Shahi Paneer", traysTotal: "12" },
    { rowKey: "dish-2", name: "Dal Makhani", traysTotal: "4" },
  ]);
  const [safetyMinutes, setSafetyMinutes] = useState(String(DEFAULT_SAFETY_MINUTES));
  const [demoMode, setDemoMode] = useState(false);
  const [coords, setCoords] = useState({ lat: null, lng: null });
  const [submitting, setSubmitting] = useState(false);
  const [createdBanner, setCreatedBanner] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  const validation = useMemo(() => validateHostItemRows(itemRows), [itemRows]);
  const coordsValid = hasValidCoords(coords);
  const parsedSafety = Number.parseFloat(safetyMinutes);
  const canSubmit = !submitting && venueName.trim().length > 0 && validation.valid && (demoMode || (Number.isFinite(parsedSafety) && parsedSafety > 0)) && coordsValid;

  const copyPin = useCallback(
    async (pin, key) => {
      try {
        await navigator.clipboard.writeText(pin);
        setCopiedId(key);
        window.setTimeout(() => setCopiedId((p) => (p === key ? null : p)), 1800);
      } catch {
        onPushToast({ status: 200, tone: "warn", title: `Pickup PIN: ${pin}`, detail: "Clipboard permission unavailable — copy the PIN manually." });
      }
    },
    [onPushToast]
  );

  const applyPreset = (p) => {
    setVenueName(p.venueName);
    setLocation(p.location);
    if (Array.isArray(p.items) && p.items.length) {
      setItemRows(p.items.map((it, i) => ({ rowKey: `preset-${p.id}-${i}-${Date.now()}`, name: it.name, traysTotal: String(it.traysTotal) })));
    }
    setSafetyMinutes(String(p.safetyMinutes ?? DEFAULT_SAFETY_MINUTES));
    setCoords({ lat: p.lat, lng: p.lng });
  };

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
      safetyMinutes: demoMode ? DEFAULT_SAFETY_MINUTES : parsedSafety,
      demoMode,
    });
    setSubmitting(false);
    if (res?.ok && res.data?.batch) {
      setCreatedBanner(res.data.batch);
      setVenueName("");
      setLocation("");
      setItemRows([newRow()]);
      setSafetyMinutes(String(DEFAULT_SAFETY_MINUTES));
    }
  };

  return (
    <section className="host-grid" aria-label="Host and Caterer Portal">
      <div className="host-panel">
        <div className="host-panel__head">
          <div>
            <h2 className="host-panel__title">Post Multi-Dish Surplus Batch</h2>
            <p className="host-panel__sub">List each dish and tray count so multiple volunteers can split pickup cleanly using one venue PIN.</p>
          </div>
        </div>

        {presets.length > 0 && (
          <div className="preset-bar">
            <div className="preset-bar__label">Quick-fill multi-dish venue presets</div>
            <div className="preset-bar__list">
              {presets.map((p) => (
                <button key={p.id} type="button" className="btn btn-secondary btn-sm" onClick={() => applyPreset(p)}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <form className="host-form" onSubmit={handleSubmit}>
          <div className="field-group">
            <label className="field-label" htmlFor="host-venue">Venue Name</label>
            <input id="host-venue" type="text" className="field-input" value={venueName} onChange={(e) => setVenueName(e.target.value)} placeholder="Royal Orchid Banquet Hall" required />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="host-location">Venue Address / Landmark</label>
            <input id="host-location" type="text" className="field-input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Gate 2, Ring Road, South Delhi" />
          </div>

          <div className="items-builder">
            <div className="items-builder__head">
              <span className="field-label">Food Items ({itemRows.length} / {MAX_DISHES})</span>
              <span className="items-builder__total">Total: {validation.totalTrays} {pluralizeTrays(validation.totalTrays)}</span>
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
                  title="Remove dish"
                >
                  Remove
                </button>
              </div>
            ))}

            {validation.error && <span className="items-builder__error">{validation.error}</span>}
            <div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => itemRows.length < MAX_DISHES && setItemRows((p) => [...p, newRow()])} disabled={itemRows.length >= MAX_DISHES}>
                + Add Dish
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="host-safety">Food Safety Window (minutes)</label>
            <input id="host-safety" type="number" min={1} step={1} className="field-input mono" value={demoMode ? String(DEFAULT_SAFETY_MINUTES) : safetyMinutes} onChange={(e) => setSafetyMinutes(e.target.value)} disabled={demoMode} />
            {demoMode && <span className="field-hint">Overridden to 90s while Demo Timers are on</span>}
          </div>

          <div className="demo-toggle-card">
            <div>
              <div className="demo-toggle-card__title">Demo Timers (demoMode)</div>
              <div className="demo-toggle-card__desc">20s per-claim check-in no-show auto-release and 90s food safety expiry</div>
            </div>
            <label className="toggle-switch" aria-label="Toggle demo timers">
              <input type="checkbox" checked={demoMode} onChange={(e) => setDemoMode(e.target.checked)} />
              <span className="toggle-switch__track" />
            </label>
          </div>

          <div className="field-group">
            <span className="field-label">Pickup Pin Location (required)</span>
            <LocationPickerMap lat={coords.lat} lng={coords.lng} onChange={setCoords} />
            {!coordsValid && <span className="field-hint">Drop a pin on the map or click Use My Location before posting.</span>}
          </div>

          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            {submitting ? "Posting Batch & Alerting Volunteers..." : `Post Surplus Batch (${validation.totalTrays} ${pluralizeTrays(validation.totalTrays)})`}
          </button>
        </form>

        {createdBanner && (
          <div className="pin-banner" role="status">
            <div>
              <div className="pin-banner__title">Batch Live — Share Venue Pickup PIN</div>
              <div className="pin-banner__sub">Share this 4-digit PIN with arriving volunteers at <strong>{createdBanner.venueName}</strong> to unlock check-in.</div>
            </div>
            <div className="pin-banner__actions">
              <span className="pin-banner__code">{createdBanner.pickupCode}</span>
              <button type="button" className="btn btn-emerald btn-sm" onClick={() => copyPin(createdBanner.pickupCode, "banner")}>
                {copiedId === "banner" ? "Copied" : "Copy PIN"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCreatedBanner(null)}>Dismiss</button>
            </div>
          </div>
        )}
      </div>

      <div className="host-panel">
        <div className="host-panel__head">
          <div>
            <h2 className="host-panel__title">Live Host Batch Tracker</h2>
            <p className="host-panel__sub">Itemized dish inventory, per-volunteer claims, timers, and 4-digit venue PINs.</p>
          </div>
          <span className="mono" style={{ fontSize: "12.5px", color: "var(--ink-muted)" }}>{batches.length} batches</span>
        </div>

        {loading && !batches.length ? (
          <div className="empty-state"><p className="empty-state__title">Loading host tracker...</p></div>
        ) : !batches.length ? (
          <div className="empty-state">
            <p className="empty-state__title">No batches posted yet</p>
            <p className="empty-state__text">Post a surplus batch on the left to generate a 4-digit venue pickup PIN.</p>
          </div>
        ) : (
          <div className="host-tracker-list">
            {batches.map((b) => {
              const status = b.status || BATCH_STATUS.OPEN;
              const items = Array.isArray(b.itemsList) ? b.itemsList : [];
              const claims = Array.isArray(b.claimsList) ? b.claimsList : [];
              const safetyText = status === BATCH_STATUS.DELIVERED ? "All rescued" : b.expired || status === BATCH_STATUS.EXPIRED ? "Expired" : typeof b.expiresAt === "number" ? formatCountdown(b.expiresAt - nowMs) : "--";
              const activeClaims = claims.filter((c) => c.status === CLAIM_STATUS.CLAIMED || c.status === CLAIM_STATUS.CHECKED_IN).length;
              const kvs = [
                ["Trays (Avail / Rescued / Total)", `${b.traysAvailable ?? 0} / ${b.traysDelivered ?? 0} / ${b.traysTotal ?? 0}`],
                ["Food Safety Window", safetyText],
                ["Active / Total Claims", `${activeClaims} / ${claims.length}`],
                ["Coordinates", hasValidCoords(b) ? `${b.lat.toFixed(4)}, ${b.lng.toFixed(4)}` : "Legacy (no pin)"],
              ];

              return (
                <article key={b.batchId} className="host-batch-item">
                  <div className="host-batch-item__top">
                    <h3 className="host-batch-item__venue">{b.venueName}</h3>
                    <div className="batch-card__badges">
                      {b.demoMode && <span className="demo-tag">DEMO</span>}
                      <span className={`status-badge status-badge--${status}`}>{formatStatusLabel(status)}</span>
                    </div>
                  </div>

                  {items.length > 0 && (
                    <div className="host-inventory-list">
                      {items.map((d) => (
                        <span key={d.itemId} className="host-dish-pill">
                          <span>{d.name}</span>
                          <span className={`host-dish-pill__qty${d.traysAvailable === 0 ? " host-dish-pill__qty--empty" : ""}`}>{d.traysAvailable}/{d.traysTotal} left</span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="host-batch-item__grid">
                    {kvs.map(([k, v]) => (
                      <div key={k} className="host-kv">
                        <span className="host-kv__label">{k}</span>
                        <span className="host-kv__value mono">{v}</span>
                      </div>
                    ))}
                  </div>

                  {claims.length > 0 && (
                    <div className="host-claims-box">
                      {claims.map((c) => {
                        const left = c.status === CLAIM_STATUS.CLAIMED && typeof c.claimExpiresAt === "number" ? c.claimExpiresAt - nowMs : null;
                        return (
                          <div key={c.claimId} className="host-claim-row">
                            <div className="host-claim-row__left">
                              <span className="host-claim-row__vol">{c.volunteerId}</span>
                              <span className="host-claim-row__dishes">{formatClaimDishes(c)}</span>
                            </div>
                            <div className="host-claim-row__right">
                              {left !== null && <span className="mono" style={{ fontSize: "11.5px", color: "var(--amber)" }}>{formatCountdown(left)}</span>}
                              <span className={`status-badge status-badge--${c.status}`}>{formatStatusLabel(c.status)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {shouldShowHostPin(b, status, claims) && (
                    <div className="host-pin-bar">
                      <div className="host-pin-bar__left">
                        <span className="host-pin-bar__label">Venue Pickup PIN</span>
                        <span className="host-pin-bar__code">{b.pickupCode}</span>
                      </div>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => copyPin(b.pickupCode, b.batchId)}>
                        {copiedId === b.batchId ? "Copied" : "Copy PIN"}
                      </button>
                    </div>
                  )}

                  <AuditTrailAccordion history={b.history} />
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
