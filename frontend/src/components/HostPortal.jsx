import { useState } from "react";
import LocationPickerMap from "./LocationPickerMap.jsx";
import { AuditTrailAccordion } from "./BatchCard.jsx";
import { hasValidCoords } from "../utils/geo.js";
import { formatCountdown } from "../utils/time.js";
import "./HostPortal.css";

const STATUS_LABELS = {
  OPEN: "Open",
  CLAIMED: "Claimed",
  CHECKED_IN: "Checked In",
  DELIVERED: "Delivered",
  EXPIRED: "Expired",
};

export default function HostPortal({
  batches,
  loading,
  nowMs,
  presets = [],
  onCreateBatch,
  onPushToast,
}) {
  const [venueName, setVenueName] = useState("");
  const [foodSummary, setFoodSummary] = useState("");
  const [location, setLocation] = useState("");
  const [traysTotal, setTraysTotal] = useState("15");
  const [safetyMinutes, setSafetyMinutes] = useState("90");
  const [demoMode, setDemoMode] = useState(false);
  const [coords, setCoords] = useState({ lat: null, lng: null });
  const [submitting, setSubmitting] = useState(false);
  const [createdBanner, setCreatedBanner] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  const coordsValid = hasValidCoords(coords);
  const parsedTrays = Number.parseInt(traysTotal, 10);
  const parsedSafety = Number.parseFloat(safetyMinutes);
  const canSubmit =
    !submitting &&
    venueName.trim().length > 0 &&
    foodSummary.trim().length > 0 &&
    Number.isInteger(parsedTrays) &&
    parsedTrays >= 1 &&
    (demoMode || (Number.isFinite(parsedSafety) && parsedSafety > 0)) &&
    coordsValid;

  const applyPreset = (preset) => {
    setVenueName(preset.venueName);
    setFoodSummary(preset.foodSummary);
    setLocation(preset.location);
    setTraysTotal(String(preset.traysTotal));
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
      foodSummary: foodSummary.trim(),
      location: location.trim(),
      lat: coords.lat,
      lng: coords.lng,
      traysTotal: parsedTrays,
      safetyMinutes: demoMode ? 90 : parsedSafety,
      demoMode,
    };

    const res = await onCreateBatch(payload);
    setSubmitting(false);

    if (res?.ok && res.data?.batch) {
      setCreatedBanner(res.data.batch);
      setVenueName("");
      setFoodSummary("");
      setLocation("");
      setTraysTotal("15");
      setSafetyMinutes("90");
    }
  };

  return (
    <section className="host-grid" aria-label="Host and Caterer Portal">
      <div className="host-panel">
        <div className="host-panel__head">
          <div>
            <h2 className="host-panel__title">Post Surplus Food Batch</h2>
            <p className="host-panel__sub">
              Publish excess wedding trays to nearby volunteers with a 4-digit venue pickup PIN.
            </p>
          </div>
        </div>

        {Array.isArray(presets) && presets.length > 0 && (
          <div className="preset-bar">
            <div className="preset-bar__label">Quick-fill venue presets</div>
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
            <label className="field-label" htmlFor="host-food">
              Food Summary
            </label>
            <input
              id="host-food"
              type="text"
              className="field-input"
              value={foodSummary}
              onChange={(event) => setFoodSummary(event.target.value)}
              placeholder="18 trays dal makhani, paneer tikka, jeera rice"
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

          <div className="form-row">
            <div className="field-group">
              <label className="field-label" htmlFor="host-trays">
                Total Trays
              </label>
              <input
                id="host-trays"
                type="number"
                min={1}
                step={1}
                className="field-input mono"
                value={traysTotal}
                onChange={(event) => setTraysTotal(event.target.value)}
                required
              />
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="host-safety">
                Food Safety Window (mins)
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
          </div>

          <div className="demo-toggle-card">
            <div>
              <div className="demo-toggle-card__title">Demo Timers (demoMode)</div>
              <div className="demo-toggle-card__desc">
                20s check-in no-show auto-release and 90s food safety expiry via Step Functions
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
            {submitting ? "Posting Batch & Alerting Volunteers..." : "Post Surplus Batch"}
          </button>
        </form>

        {createdBanner && (
          <div className="pin-banner" role="status">
            <div>
              <div className="pin-banner__title">Batch Live — Share Venue Pickup PIN</div>
              <div className="pin-banner__sub">
                Give this 4-digit PIN to the arriving volunteer at{" "}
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
              Showing host pickup PINs, volunteer assignments, and Step Functions timers.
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
              const showPin =
                (status === "OPEN" || status === "CLAIMED") &&
                typeof batch.pickupCode === "string";
              const safetyLeft =
                typeof batch.expiresAt === "number" ? batch.expiresAt - nowMs : null;
              const claimLeft =
                typeof batch.claimExpiresAt === "number"
                  ? batch.claimExpiresAt - nowMs
                  : null;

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

                  <p className="host-batch-item__food">{batch.foodSummary}</p>

                  <div className="host-batch-item__grid">
                    <div className="host-kv">
                      <span className="host-kv__label">Trays</span>
                      <span className="host-kv__value mono">
                        {batch.traysAvailable} / {batch.traysTotal}
                      </span>
                    </div>
                    <div className="host-kv">
                      <span className="host-kv__label">Assigned Volunteer</span>
                      <span className="host-kv__value mono">
                        {batch.claimedBy || "Unassigned"}
                      </span>
                    </div>
                    <div className="host-kv">
                      <span className="host-kv__label">
                        {status === "CLAIMED" ? "Check-In Auto-Release" : "Food Safety Window"}
                      </span>
                      <span className="host-kv__value mono">
                        {status === "DELIVERED"
                          ? "Rescued"
                          : status === "EXPIRED"
                            ? "Expired"
                            : status === "CLAIMED" && claimLeft !== null
                              ? formatCountdown(claimLeft)
                              : safetyLeft !== null
                                ? formatCountdown(safetyLeft)
                                : "--"}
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
