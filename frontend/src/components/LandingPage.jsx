import { useEffect, useMemo, useState } from "react";
import { fetchBatches } from "../api.js";
import BeforeAfterHero from "./BeforeAfterHero.jsx";
import {
  AVG_MEALS_PER_TRAY,
  computeClockOffset,
  computeLandingImpact,
  estimateEventWaste,
  formatCountdown,
  formatStatusLabel,
  MS_PER_SECOND,
  pluralizeTrays,
} from "../utils/core.js";

const SAMPLE_PREVIEW_BATCH = {
  isSample: true,
  venueName: "Sample Banquet Hall",
  location: "South Delhi (Example Preview)",
  foodSummary: "12x Shahi Paneer, 4x Dal Makhani",
  traysTotal: 16,
  traysAvailable: 16,
  itemsList: [
    { itemId: "item_1", name: "Shahi Paneer", traysTotal: 12, traysAvailable: 12 },
    { itemId: "item_2", name: "Dal Makhani", traysTotal: 4, traysAvailable: 4 },
  ],
};

const ROLE_STEPS = {
  host: [
    ["01", "List surplus dishes & pin location", "Enter dish names, tray counts, a food safety window, and drop your venue pin on the map."],
    ["02", "Volunteers get alerted & split trays", "Subscribed volunteers receive an email alert with a Google Maps link and atomically claim what they can carry."],
    ["03", "Confirm pickup with a 4-digit PIN", "Share your host-only 4-digit Venue PIN at the gate; every claim, check-in, and delivery is recorded in the audit trail."],
  ],
  volunteer: [
    ["01", "Receive alerts or browse the live map", "Subscribe to instant Amazon SNS email alerts or sort live batches by nearest GPS distance and expiry timer."],
    ["02", "Claim exact trays with one atomic lock", "Pick partial or full quantities per dish; DynamoDB conditional writes block double-claims and over-allocation."],
    ["03", "Check in with the PIN & deliver", "Verify pickup at the venue with the 4-digit PIN within 15 minutes (or cancel early to release trays) and mark delivered."],
  ],
};

const EVENT_TYPES = [
  ["wedding", "Wedding (~15% surplus)"],
  ["corporate", "Corporate Offsite (~12%)"],
  ["private", "Birthday / Private (~10%)"],
];

const SAFETY_PILLARS = [
  ["Auto-Expiring Safety Windows", "AWS Step Functions automatically expires unclaimed trays when the host's safety timer closes, while protecting pickups already checked in so volunteers can complete delivery."],
  ["Host-Only 4-Digit Pickup PIN", "Every batch generates a random 4-digit PIN visible only in the Host Portal and verified atomically in DynamoDB at check-in—never exposed on the public feed."],
  ["No-Show Auto-Release & Audit Trail", "If a volunteer does not check in within 15 minutes, Step Functions automatically refunds their trays to the open pool, sends a re-alert email, and logs every state change."],
];

const EXAMPLE_TIMELINE = [
  ["10:45 PM", "Buffet closes", "Kitchen staff pack remaining untouched trays from the evening service."],
  ["10:50 PM", "Host posts batch + GPS pin", "Lists 12x Shahi Paneer & 4x Dal Makhani with a 90-minute safety window; SNS pickup alert emails go out."],
  ["10:56 PM", "Volunteers split pickup atomically", "Volunteer A claims 8 Paneer + 3 Dal; Volunteer B claims the remaining 4 Paneer + 1 Dal with zero conflict."],
  ["11:25 PM", "PIN handoff & delivery", "Both volunteers enter the 4-digit Venue PIN at the gate, pick up hot trays, and mark delivery complete."],
];

const FAQS = {
  host: [
    ["What is the minimum amount of food I can list?", "You can list as little as 1 tray of a single dish, or up to 15 distinct dishes totaling 500 trays in a single batch."],
    ["What if one volunteer cannot carry all our trays?", "ZeroWaste supports multi-item partial claims. Multiple volunteers can claim different portions of the same batch simultaneously without over-booking."],
    ["How do we prevent strangers from showing up unverified?", "Every batch generates a private 4-digit Venue Pickup PIN shown only to the host. Volunteers must enter that PIN at handoff to check in."],
  ],
  volunteer: [
    ["How do I find out when late-night surplus is posted?", "Click Email Alerts in the app header to subscribe via Amazon SNS. You will receive instant emails containing dish breakdowns and a Google Maps Directions link."],
    ["What happens if I claim trays and get stuck in traffic?", "Use Cancel Claim to release your trays immediately so someone else can pick them up. If you do not check in within 15 minutes, Step Functions releases them automatically."],
    ["Can I still mark a batch delivered if the safety window closes while I am en route?", "Yes. Once you check in with the 4-digit Venue PIN before expiry, your claimed trays are protected from batch expiration so you can finish delivery."],
  ],
};

// Ensures strictly ONE GET /batches call per page load even under React StrictMode dev double-mount.
let landingSnapshotPromise = null;
function fetchLandingSnapshotOnce() {
  if (!landingSnapshotPromise) {
    landingSnapshotPromise = fetchBatches({ includeHostFields: false, limit: 100 });
  }
  return landingSnapshotPromise;
}

function HeroPreviewCard({ liveBatch, nowMs, onEnterApp }) {
  const [sampleExpiresAt] = useState(() => Date.now() + 90 * 60 * 1000);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewQty, setPreviewQty] = useState(4);

  const batch = liveBatch || SAMPLE_PREVIEW_BATCH;
  const expiresAt = liveBatch?.expiresAt ?? sampleExpiresAt;
  const remainingMs = Math.max(0, expiresAt - nowMs);
  const firstDish = batch.itemsList?.[0];
  const maxQty = Math.max(1, Number(firstDish?.traysAvailable || batch.traysAvailable || 1));
  const clampedQty = Math.min(previewQty, maxQty);
  const estMeals = Number(batch.traysAvailable || batch.traysTotal || 0) * AVG_MEALS_PER_TRAY;

  return (
    <div className="landing-preview-card">
      <div className="landing-preview-card__top">
        <span className="status-badge status-badge--OPEN">
          {liveBatch ? "Live Open Batch" : "Interactive Sample Preview"}
        </span>
        <span className="landing-preview-card__timer mono">
          {formatCountdown(remainingMs)} left
        </span>
      </div>

      <h3 className="landing-preview-card__venue">{batch.venueName}</h3>
      <p className="landing-preview-card__loc">{batch.location || "GPS coordinates pinned on dispatch map"}</p>

      <div className="landing-preview-card__dishes">
        {(batch.itemsList || []).slice(0, 3).map((d) => (
          <div key={d.itemId} className="landing-preview-dish">
            <span>{d.name}</span>
            <span className="mono">{d.traysAvailable}/{d.traysTotal} left</span>
          </div>
        ))}
      </div>

      <div className="landing-preview-card__meta">
        <span className="mono">~{estMeals} est. meals</span>
        <span className="mono">4-Digit PIN Handoff</span>
      </div>

      {!previewOpen ? (
        <button type="button" className="btn btn-primary" style={{ width: "100%" }} onClick={() => setPreviewOpen(true)}>
          Preview Claim Flow
        </button>
      ) : (
        <div className="landing-preview-flow">
          <div className="landing-preview-flow__row">
            <span>{firstDish?.name || "Surplus trays"}</span>
            <div className="qty-stepper">
              <button type="button" className="qty-stepper__btn" onClick={() => setPreviewQty((q) => Math.max(1, q - 1))} disabled={clampedQty <= 1} aria-label="Decrease preview trays">-</button>
              <span className="qty-stepper__val">{clampedQty}</span>
              <button type="button" className="qty-stepper__btn" onClick={() => setPreviewQty((q) => Math.min(maxQty, q + 1))} disabled={clampedQty >= maxQty} aria-label="Increase preview trays">+</button>
            </div>
          </div>
          <p className="landing-preview-flow__hint">
            Reserves {clampedQty} {pluralizeTrays(clampedQty)} (~{clampedQty * AVG_MEALS_PER_TRAY} est. meals) atomically with a 15-min check-in timer.
          </p>
          <div className="batch-actions">
            <button type="button" className="btn btn-emerald btn-sm" onClick={() => onEnterApp("volunteer")}>
              Open Live Dispatch
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewOpen(false)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function LandingPage({ demoToolsEnabled, onEnterApp }) {
  const [batches, setBatches] = useState([]);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState(false);
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [localNowMs, setLocalNowMs] = useState(() => Date.now());

  const [roleTab, setRoleTab] = useState("host");
  const [eventType, setEventType] = useState("wedding");
  const [guests, setGuests] = useState(300);
  const [faqPersona, setFaqPersona] = useState("host");
  const [openFaqIdx, setOpenFaqIdx] = useState(0);

  useEffect(() => {
    let active = true;
    fetchLandingSnapshotOnce().then((res) => {
      if (!active) return;
      setStatsLoading(false);
      if (res.ok && Array.isArray(res.data?.batches)) {
        setBatches(res.data.batches);
        setClockOffsetMs(computeClockOffset(res.data.serverTime));
        setStatsError(false);
      } else {
        setStatsError(true);
      }
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setLocalNowMs(Date.now()), MS_PER_SECOND);
    return () => window.clearInterval(id);
  }, []);

  const impact = useMemo(() => computeLandingImpact(batches), [batches]);
  const estimate = useMemo(() => estimateEventWaste({ eventType, guests }), [eventType, guests]);
  const latestBatch = impact.recentBatches[0] || null;
  const nowMs = localNowMs + clockOffsetMs;

  return (
    <div className="app-shell">
      <BeforeAfterHero demoToolsEnabled={demoToolsEnabled} onEnterApp={onEnterApp} />

      <main className="landing-main">
        {/* 1. Live Impact & Waste Pulse Strip (Single GET /batches Call) */}
        <section className="landing-pulse" aria-label="Live platform activity">
          <div className="landing-pulse__head">
            <span className="landing-pulse__dot" aria-hidden="true" />
            <span className="landing-pulse__title">
              {statsLoading
                ? "Fetching live rescue & expiry totals from DynamoDB..."
                : statsError
                  ? "Live database stats temporarily unavailable"
                  : `Live Platform Snapshot (${impact.totalBatches} recent batches tracked · est. ${AVG_MEALS_PER_TRAY} meals/tray avg)`}
            </span>
          </div>

          <div className="landing-pulse__grid">
            <div className="landing-metric">
              <span className="landing-metric__label">Food Expired (Unrescued)</span>
              <span className="landing-metric__val landing-metric__val--crimson mono">
                {statsLoading ? "--" : `${impact.traysExpired} trays`}
              </span>
              <span className="landing-metric__sub mono">
                {statsLoading ? "" : `~${impact.estimatedMealsLost.toLocaleString()} est. meals lost`}
              </span>
            </div>

            <div className="landing-metric">
              <span className="landing-metric__label">Food Rescued & Delivered</span>
              <span className="landing-metric__val landing-metric__val--forest mono">
                {statsLoading ? "--" : `${impact.traysRescued} trays`}
              </span>
              <span className="landing-metric__sub mono">Verified delivered batches</span>
            </div>

            <div className="landing-metric">
              <span className="landing-metric__label">Est. Meals Given</span>
              <span className="landing-metric__val landing-metric__val--emerald mono">
                {statsLoading ? "--" : `~${impact.estimatedMealsGiven.toLocaleString()}`}
              </span>
              <span className="landing-metric__sub mono">Calculated at {AVG_MEALS_PER_TRAY} meals / tray</span>
            </div>

            <div className="landing-metric">
              <span className="landing-metric__label">Available Right Now</span>
              <span className="landing-metric__val landing-metric__val--amber mono">
                {statsLoading ? "--" : `${impact.traysOpen} trays`}
              </span>
              <span className="landing-metric__sub mono">Ready for atomic pickup</span>
            </div>
          </div>

          {latestBatch && (
            <div className="landing-pulse__latest">
              <span>Latest recorded batch:</span>
              <strong>{latestBatch.foodSummary}</strong>
              <span className={`status-badge status-badge--${latestBatch.status}`}>
                {formatStatusLabel(latestBatch.status)}
              </span>
            </div>
          )}
        </section>

        {/* 3. Interactive Role-Switcher ("How It Works") */}
        <section className="landing-section" aria-label="How it works">
          <div className="landing-section__head">
            <div>
              <h2 className="landing-section__title">How It Works</h2>
              <p className="landing-section__sub">Two workflows engineered for speed at closing time.</p>
            </div>
            <div className="filter-pills" role="tablist" aria-label="Workflow role">
              <button type="button" role="tab" aria-selected={roleTab === "host"} className={`filter-pill ${roleTab === "host" ? "filter-pill--active" : ""}`} onClick={() => setRoleTab("host")}>
                For Event Hosts
              </button>
              <button type="button" role="tab" aria-selected={roleTab === "volunteer"} className={`filter-pill ${roleTab === "volunteer" ? "filter-pill--active" : ""}`} onClick={() => setRoleTab("volunteer")}>
                For Volunteers & NGOs
              </button>
            </div>
          </div>

          <div className="landing-steps-grid">
            {ROLE_STEPS[roleTab].map(([num, title, desc]) => (
              <div key={num} className="landing-card">
                <span className="landing-step-num mono">{num}</span>
                <h3 className="landing-card__title">{title}</h3>
                <p className="landing-card__text">{desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 4. Interactive Event Waste Estimator */}
        <section className="landing-section" aria-label="Event waste estimator">
          <div className="landing-calc">
            <div>
              <h2 className="landing-section__title">Event Surplus Estimator</h2>
              <p className="landing-section__sub">
                Estimate typical post-event surplus from guest count (illustrative catering averages).
              </p>

              <div className="landing-calc__types" role="group" aria-label="Event type">
                {EVENT_TYPES.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`btn btn-sm ${eventType === id ? "btn-forest" : "btn-secondary"}`}
                    onClick={() => setEventType(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <label className="landing-calc__slider">
                <span>Guest count: <strong className="mono">{guests} guests</strong></span>
                <input type="range" min={50} max={1000} step={25} value={guests} onChange={(e) => setGuests(Number(e.target.value))} />
              </label>
            </div>

            <div className="landing-calc__outputs">
              <div className="landing-metric">
                <span className="landing-metric__label">Est. Surplus Trays</span>
                <span className="landing-metric__val mono">{estimate.surplusTrays} {pluralizeTrays(estimate.surplusTrays)}</span>
              </div>
              <div className="landing-metric">
                <span className="landing-metric__label">Est. Meals Rescuable</span>
                <span className="landing-metric__val landing-metric__val--emerald mono">~{estimate.surplusMeals} meals</span>
              </div>
              <div className="landing-metric">
                <span className="landing-metric__label">Est. CO₂e Avoided</span>
                <span className="landing-metric__val landing-metric__val--forest mono">~{estimate.co2Kg} kg</span>
              </div>
              <p className="landing-calc__note">
                Estimates assume {Math.round(estimate.surplusRate * 100)}% catered surplus, {AVG_MEALS_PER_TRAY} meals/tray, 0.35 kg/meal, and 2.5 kg CO₂e/kg food waste.
              </p>
            </div>
          </div>
        </section>

        {/* 5. Food Safety & Trust Shield */}
        <section className="landing-section" aria-label="Food safety and trust">
          <h2 className="landing-section__title">Food Safety & Handoff Controls</h2>
          <p className="landing-section__sub">Built-in serverless guardrails enforced in DynamoDB and AWS Step Functions.</p>
          <div className="landing-steps-grid" style={{ marginTop: "14px" }}>
            {SAFETY_PILLARS.map(([title, desc]) => (
              <div key={title} className="landing-card">
                <h3 className="landing-card__title">{title}</h3>
                <p className="landing-card__text">{desc}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 6. Host Perks + Example Single-Night Timeline */}
        <section className="landing-section landing-two-col" aria-label="Host benefits and example timeline">
          <div className="landing-card">
            <span className="landing-eyebrow">For Kitchens & Caterers</span>
            <h2 className="landing-section__title" style={{ marginTop: "6px" }}>Built for closing time at 11:30 PM</h2>
            <ul className="landing-perks-list">
              <li><strong>Clear surplus trays faster:</strong> Post once with exact dish counts instead of making late-night calls.</li>
              <li><strong>Automatic multi-volunteer splits:</strong> Large leftover batches divide safely across multiple volunteers with zero over-claiming.</li>
              <li><strong>Low-friction gate handoff:</strong> Drop a single GPS map pin and share one 4-digit Pickup PIN when volunteers arrive.</li>
            </ul>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => onEnterApp("host")}>
              Open Host Portal
            </button>
          </div>

          <div className="landing-card">
            <span className="landing-eyebrow">Example Walkthrough</span>
            <h2 className="landing-section__title" style={{ marginTop: "6px" }}>How a single night plays out</h2>
            <ol className="landing-timeline">
              {EXAMPLE_TIMELINE.map(([time, title, desc]) => (
                <li key={time} className="landing-timeline__item">
                  <span className="landing-timeline__time mono">{time}</span>
                  <div>
                    <div className="landing-timeline__title">{title}</div>
                    <p className="landing-card__text">{desc}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 7. Rough Bento Highlights + Interactive Live Listing Preview */}
        <section className="landing-section" aria-label="Platform highlights">
          <div className="landing-bento">
            <div className="landing-card">
              <span className="landing-eyebrow">Spatial Dispatch</span>
              <h3 className="landing-card__title">Map-first pickup routing</h3>
              <p className="landing-card__text">
                Every batch stores 6-decimal GPS coordinates, renders on a live Leaflet dispatch map with nearest-first sorting,
                and generates one-tap Google Maps Directions links inside email alerts.
              </p>
              <svg className="landing-route-svg" viewBox="0 0 420 110" fill="none" aria-hidden="true">
                <rect width="420" height="110" rx="10" fill="var(--bg-subtle)" />
                <path d="M58 68 C130 22, 210 92, 355 44" stroke="var(--forest)" strokeWidth="2.5" strokeDasharray="6 5" />
                <path d="M58 68 C145 78, 220 84, 308 82" stroke="var(--terracotta)" strokeWidth="2" strokeDasharray="5 5" />
                <circle cx="58" cy="68" r="9" fill="var(--terracotta)" />
                <circle cx="355" cy="44" r="8" fill="var(--emerald)" />
                <circle cx="308" cy="82" r="7" fill="var(--royal)" />
              </svg>
            </div>

            <HeroPreviewCard liveBatch={impact.openBatch} nowMs={nowMs} onEnterApp={onEnterApp} />

            <div className="landing-card">
              <span className="landing-eyebrow">Zero Double-Claims</span>
              <h3 className="landing-card__title">Atomic partial inventory</h3>
              <p className="landing-card__text">
                Pre-read-free DynamoDB conditional writes ensure dish quantities never go negative—even when multiple volunteers claim simultaneously.
              </p>
            </div>

            <div className="landing-card">
              <span className="landing-eyebrow">Built to Stay Open</span>
              <h3 className="landing-card__title">Zero commission · Serverless</h3>
              <p className="landing-card__text">
                Designed on free-tier serverless infrastructure (HTTP API, Lambda, DynamoDB, Step Functions, SNS Email) with zero platform fees.
              </p>
            </div>
          </div>
        </section>

        {/* 8. Persona FAQ Accordion */}
        <section className="landing-section" aria-label="Frequently asked questions">
          <div className="landing-section__head">
            <h2 className="landing-section__title">Common Questions</h2>
            <div className="filter-pills" role="tablist" aria-label="FAQ persona">
              <button type="button" role="tab" aria-selected={faqPersona === "host"} className={`filter-pill ${faqPersona === "host" ? "filter-pill--active" : ""}`} onClick={() => { setFaqPersona("host"); setOpenFaqIdx(0); }}>
                Event Hosts
              </button>
              <button type="button" role="tab" aria-selected={faqPersona === "volunteer"} className={`filter-pill ${faqPersona === "volunteer" ? "filter-pill--active" : ""}`} onClick={() => { setFaqPersona("volunteer"); setOpenFaqIdx(0); }}>
                Volunteers & NGOs
              </button>
            </div>
          </div>

          <div className="landing-faq-list">
            {FAQS[faqPersona].map(([q, a], idx) => {
              const isOpen = openFaqIdx === idx;
              return (
                <div key={q} className="landing-faq-item">
                  <button
                    type="button"
                    className="landing-faq-btn"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqIdx(isOpen ? -1 : idx)}
                  >
                    <span>{q}</span>
                    <span className="mono">{isOpen ? "-" : "+"}</span>
                  </button>
                  {isOpen && <p className="landing-faq-ans">{a}</p>}
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
