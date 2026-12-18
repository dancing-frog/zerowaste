import { useMemo, useState } from "react";
import LocationPickerMap from "./LocationPickerMap.jsx";
import { AuditTrailAccordion } from "./BatchCard.jsx";
import { hasValidCoords } from "../utils/geo.js";
import { formatCountdown } from "../utils/time.js";
import "./HostPortal.css";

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

let rowSeq = 2;

function createEmptyRow() {
  rowSeq += 1;
  return { rowKey: `dish-${rowSeq}`, name: "", traysTotal: "6" };
}

function formatClaimBreakdown(claim) {
  if (Array.isArray(claim.itemBreakdown) && claim.itemBreakdown.length > 0) {
    return claim.itemBreakdown.map((it) => `${it.qty}x ${it.name}`).join(", ");
  }
  return `${claim.traysCount || 0} trays`;
}

export default function HostPortal({
  batches,
  loading,
  nowMs,
  presets = [],
  onCreateBatch,
  onPushToast,
}) {
  const [venueName, setVenueName] = useState("");
  const [location, setLocation] = useState("");
  const [itemRows, setItemRows] = useState([
    { rowKey: "dish-1", name: "Shahi Paneer", traysTotal: "12" },
    { rowKey: "dish-2", name: "Dal Makhani", traysTotal: "4" },
  ]);
  const [safetyMinutes, setSafetyMinutes] = useState("90");
  const [demoMode, setDemoMode] = useState(false);
  const [coords, setCoords] = useState({ lat: null, lng: null });
  const [submitting, setSubmitting] = useState(false);
  const [createdBanner, setCreatedBanner] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  const itemsValidation = useMemo(() => {
    const parsedItems = [];
    const seen = new Set();
    let totalTrays = 0;
    let error = null;

    if (itemRows.length === 0) {
      return { valid: false, totalTrays: 0, parsedItems: [], error: "Add at least one dish." };
    }

    for (const row of itemRows) {
      const trimmedName = row.name.trim();
      const qty = Number.parseInt(row.traysTotal, 10);
      if (!trimmedName) {
        error = "Every dish row needs a name.";
        continue;
      }
      if (trimmedName.length > 80) {
        error = "Dish names must be 80 characters or fewer.";
        continue;
      }
      const lower = trimmedName.toLowerCase();
      if (seen.has(lower)) {
        error = `Duplicate dish name "${trimmedName}". Combine trays into one row.`;
        continue;
      }
      seen.add(lower);

      if (!Number.isInteger(qty) || qty < 1) {
        error = `Trays for "${trimmedName}" must be a whole number >= 1.`;
        continue;
      }

      totalTrays += qty;
      parsedItems.push({ name: trimmedName, traysTotal: qty });
    }

    if (!error && totalTrays > 500) {
      error = "Total trays across all dishes cannot exceed 500.";
    }

    return {
      valid: !error && parsedItems.length === itemRows.length,
      totalTrays,
      parsedItems,
      error,
    };
  }, [itemRows]);

  const coordsValid = hasValidCoords(coords);
  const parsedSafety = Number.parseFloat(safetyMinutes);
  const canSubmit =
    !submitting &&
    venueName.trim().length > 0 &&
    itemsValidation.valid &&
    (demoMode || (Number.isFinite(parsedSafety) && parsedSafety > 0)) &&
    coordsValid;

  const updateRow = (rowKey, field, value) => {
    setItemRows((prev) =>
      prev.map((row) => (row.rowKey === rowKey ? { ...row, [field]: value } : row))
    );
  };

  const addRow = () => {
    if (itemRows.length >= 15) {
      return;
    }
    setItemRows((prev) => [...prev, createEmptyRow()]);
  };

  const removeRow = (rowKey) => {
    if (itemRows.length <= 1) {
      return;
    }
    setItemRows((prev) => prev.filter((row) => row.rowKey !== rowKey));
  };

  const applyPreset = (preset) => {
    setVenueName(preset.venueName);
    setLocation(preset.location);
    if (Array.isArray(preset.items) && preset.items.length > 0) {
      setItemRows(
        preset.items.map((item, idx) => ({
          rowKey: `preset-${preset.id}-${idx}-${Date.now()}`,
          name: item.name,
          traysTotal: String(item.traysTotal),
        }))
      );
    }
    setSafetyMinutes(String(preset.safetyMinutes ?? 90));
    setCoords({ lat: preset.lat, lng: preset.lng });
  };

  const handleCopyPin = async (pin, key) => {
    try {
      await navigator.clipboard.writeText(pin);
      setCopiedId(key);
      setTimeout(() => {
        setCopiedId((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      onPushToast({
        status: 200,
        tone: "warn",
        title: `Pickup PIN: ${pin}`,
        detail: "Clipboard permission unavailable — copy the PIN manually.",
      });
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }

    setSubmitting(true);
    const payload = {
      venueName: venueName.trim(),
      location: location.trim(),
      lat: coords.lat,
      lng: coords.lng,
      items: itemsValidation.parsedItems,
      safetyMinutes: demoMode ? 90 : parsedSafety,
      demoMode,
    };

    const res = await onCreateBatch(payload);
    setSubmitting(false);

    if (res?.ok && res.data?.batch) {
      setCreatedBanner(res.data.batch);
      setVenueName("");
      setLocation("");
      setItemRows([createEmptyRow()]);
      setSafetyMinutes("90");
    }
  };

  return (
    <section className="host-grid" aria-label="Host and Caterer Portal">
      <div className="host-panel">
        <div className="host-panel__head">
          <div>
            <h2 className="host-panel__title">Post Multi-Dish Surplus Batch</h2>
            <p className="host-panel__sub">
              List each dish and tray count so multiple volunteers can split pickup cleanly using
              one venue PIN.
            </p>
          </div>
        </div>

        {Array.isArray(presets) && presets.length > 0 && (
          <div className="preset-bar">
            <div className="preset-bar__label">Quick-fill multi-dish venue presets</div>
            <div className="preset-bar__list">
              {presets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => applyPreset(preset)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <form className="host-form" onSubmit={handleSubmit}>
          <div className="field-group">
            <label className="field-label" htmlFor="host-venue">
              Venue Name
            </label>
            <input
              id="host-venue"
              type="text"
              className="field-input"
              value={venueName}
              onChange={(event) => setVenueName(event.target.value)}
              placeholder="Royal Orchid Banquet Hall"
              required
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="host-location">
              Venue Address / Landmark
            </label>
            <input
              id="host-location"
              type="text"
              className="field-input"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="Gate 2, Ring Road, South Delhi"
            />
          </div>

          <div className="items-builder">
            <div className="items-builder__head">
              <span className="field-label">Food Items ({itemRows.length} / 15)</span>
              <span className="items-builder__total">
                Total: {itemsValidation.totalTrays}{" "}
                {itemsValidation.totalTrays === 1 ? "tray" : "trays"}
              </span>
            </div>

            {itemRows.map((row, idx) => (
              <div key={row.rowKey} className="items-builder__row">
                <input
                  type="text"
                  className="field-input"
                  value={row.name}
                  onChange={(event) => updateRow(row.rowKey, "name", event.target.value)}
                  placeholder={`Dish ${idx + 1} (e.g., Shahi Paneer)`}
                  aria-label={`Dish ${idx + 1} name`}
                  maxLength={80}
                  required
                />
                <input
                  type="number"
                  min={1}
                  max={500}
                  step={1}
                  className="field-input mono"
                  value={row.traysTotal}
                  onChange={(event) =>
                    updateRow(row.rowKey, "traysTotal", event.target.value)
                  }
                  aria-label={`Dish ${idx + 1} trays`}
                  required
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => removeRow(row.rowKey)}
                  disabled={itemRows.length <= 1}
                  aria-label={`Remove dish ${idx + 1}`}
                  title="Remove dish"
                >
                  Remove
                </button>
              </div>
            ))}

            {itemsValidation.error && (
              <span className="items-builder__error">{itemsValidation.error}</span>
            )}

            <div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={addRow}
                disabled={itemRows.length >= 15}
              >
                + Add Dish
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="host-safety">
              Food Safety Window (minutes)
            </label>
            <input
              id="host-safety"
              type="number"
              min={1}
              step={1}
              className="field-input mono"
              value={demoMode ? "90" : safetyMinutes}
              onChange={(event) => setSafetyMinutes(event.target.value)}
              disabled={demoMode}
            />
            {demoMode && (
              <span className="field-hint">Overridden to 90s while Demo Timers are on</span>
            )}
          </div>

          <div className="demo-toggle-card">
            <div>
              <div className="demo-toggle-card__title">Demo Timers (demoMode)</div>
              <div className="demo-toggle-card__desc">
                20s per-claim check-in no-show auto-release and 90s food safety expiry
              </div>
            </div>
            <label className="toggle-switch" aria-label="Toggle demo timers">
              <input
                type="checkbox"
                checked={demoMode}
                onChange={(event) => setDemoMode(event.target.checked)}
              />
              <span className="toggle-switch__track" />
            </label>
          </div>

          <div className="field-group">
            <span className="field-label">Pickup Pin Location (required)</span>
            <LocationPickerMap
              lat={coords.lat}
              lng={coords.lng}
              onChange={(next) => setCoords(next)}
            />
            {!coordsValid && (
              <span className="field-hint">
                Drop a pin on the map or click Use My Location before posting.
              </span>
            )}
          </div>

          <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
            {submitting
              ? "Posting Batch & Alerting Volunteers..."
              : `Post Surplus Batch (${itemsValidation.totalTrays} trays)`}
          </button>
        </form>

        {createdBanner && (
          <div className="pin-banner" role="status">
            <div>
              <div className="pin-banner__title">Batch Live — Share Venue Pickup PIN</div>
              <div className="pin-banner__sub">
                Share this 4-digit PIN with arriving volunteers at{" "}
                <strong>{createdBanner.venueName}</strong> to unlock check-in.
              </div>
            </div>
            <div className="pin-banner__actions">
              <span className="pin-banner__code">{createdBanner.pickupCode}</span>
              <button
                type="button"
                className="btn btn-emerald btn-sm"
                onClick={() => handleCopyPin(createdBanner.pickupCode, "banner")}
              >
                {copiedId === "banner" ? "Copied" : "Copy PIN"}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setCreatedBanner(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="host-panel">
        <div className="host-panel__head">
          <div>
            <h2 className="host-panel__title">Live Host Batch Tracker</h2>
            <p className="host-panel__sub">
              Itemized dish inventory, per-volunteer claims, timers, and 4-digit venue PINs.
            </p>
          </div>
          <span className="mono" style={{ fontSize: "12.5px", color: "var(--ink-muted)" }}>
            {batches.length} batches
          </span>
        </div>

        {loading && batches.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__title">Loading host tracker...</p>
          </div>
        ) : batches.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state__title">No batches posted yet</p>
            <p className="empty-state__text">
              Post a surplus batch on the left to generate a 4-digit venue pickup PIN.
            </p>
          </div>
        ) : (
          <div className="host-tracker-list">
            {batches.map((batch) => {
              const status = batch.status || "OPEN";
              const itemsList = Array.isArray(batch.itemsList) ? batch.itemsList : [];
              const claimsList = Array.isArray(batch.claimsList) ? batch.claimsList : [];
              const hasActiveClaim = claimsList.some((c) => c.status === "CLAIMED");
              const showPin =
                typeof batch.pickupCode === "string" &&
                (status === "OPEN" ||
                  status === "PARTIALLY_CLAIMED" ||
                  status === "CLAIMED" ||
                  hasActiveClaim);
              const safetyLeft =
                typeof batch.expiresAt === "number" ? batch.expiresAt - nowMs : null;

              return (
                <article key={batch.batchId} className="host-batch-item">
                  <div className="host-batch-item__top">
                    <div>
                      <h3 className="host-batch-item__venue">{batch.venueName}</h3>
                    </div>
                    <div className="batch-card__badges">
                      {batch.demoMode && <span className="demo-tag">DEMO</span>}
                      <span className={`status-badge status-badge--${status}`}>
                        {STATUS_LABELS[status] || status}
                      </span>
                    </div>
                  </div>

                  {itemsList.length > 0 && (
                    <div className="host-inventory-list">
                      {itemsList.map((dish) => (
                        <span key={dish.itemId} className="host-dish-pill">
                          <span>{dish.name}</span>
                          <span
                            className={`host-dish-pill__qty ${
                              dish.traysAvailable === 0 ? "host-dish-pill__qty--empty" : ""
                            }`}
                          >
                            {dish.traysAvailable}/{dish.traysTotal} left
                          </span>
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="host-batch-item__grid">
                    <div className="host-kv">
                      <span className="host-kv__label">Trays (Avail / Rescued / Total)</span>
                      <span className="host-kv__value mono">
                        {batch.traysAvailable ?? 0} / {batch.traysDelivered ?? 0} /{" "}
                        {batch.traysTotal ?? 0}
                      </span>
                    </div>
                    <div className="host-kv">
                      <span className="host-kv__label">Food Safety Window</span>
                      <span className="host-kv__value mono">
                        {status === "DELIVERED"
                          ? "All rescued"
                          : batch.expired || status === "EXPIRED"
                            ? "Expired"
                            : safetyLeft !== null
                              ? formatCountdown(safetyLeft)
                              : "--"}
                      </span>
                    </div>
                    <div className="host-kv">
                      <span className="host-kv__label">Active / Total Claims</span>
                      <span className="host-kv__value mono">
                        {claimsList.filter(
                          (c) => c.status === "CLAIMED" || c.status === "CHECKED_IN"
                        ).length}{" "}
                        / {claimsList.length}
                      </span>
                    </div>
                    <div className="host-kv">
                      <span className="host-kv__label">Coordinates</span>
                      <span className="host-kv__value mono">
                        {hasValidCoords(batch)
                          ? `${batch.lat.toFixed(4)}, ${batch.lng.toFixed(4)}`
                          : "Legacy (no pin)"}
                      </span>
                    </div>
                  </div>

                  {claimsList.length > 0 && (
                    <div className="host-claims-box">
                      {claimsList.map((claim) => {
                        const claimLeft =
                          claim.status === "CLAIMED" &&
                          typeof claim.claimExpiresAt === "number"
                            ? claim.claimExpiresAt - nowMs
                            : null;
                        return (
                          <div key={claim.claimId} className="host-claim-row">
                            <div className="host-claim-row__left">
                              <span className="host-claim-row__vol">{claim.volunteerId}</span>
                              <span className="host-claim-row__dishes">
                                {formatClaimBreakdown(claim)}
                              </span>
                            </div>
                            <div className="host-claim-row__right">
                              {claimLeft !== null && (
                                <span
                                  className="mono"
                                  style={{ fontSize: "11.5px", color: "var(--amber)" }}
                                >
                                  {formatCountdown(claimLeft)}
                                </span>
                              )}
                              <span className={`status-badge status-badge--${claim.status}`}>
                                {STATUS_LABELS[claim.status] || claim.status}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {showPin && (
                    <div className="host-pin-bar">
                      <div className="host-pin-bar__left">
                        <span className="host-pin-bar__label">Venue Pickup PIN</span>
                        <span className="host-pin-bar__code">{batch.pickupCode}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleCopyPin(batch.pickupCode, batch.batchId)}
                      >
                        {copiedId === batch.batchId ? "Copied" : "Copy PIN"}
                      </button>
                    </div>
                  )}

                  <AuditTrailAccordion history={batch.history} />
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
