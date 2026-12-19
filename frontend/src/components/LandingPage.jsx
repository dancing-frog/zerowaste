import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fetchBatches } from "../api.js";
import BeforeAfterHero from "./BeforeAfterHero.jsx";
import LandingFooter from "./LandingFooter.jsx";
import SpatialDispatchShowcase from "./SpatialDispatchShowcase.jsx";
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
    {
      num: "01",
      shortTitle: "List & Pin",
      tag: "Host Portal · 6-Decimal GPS",
      title: "List surplus dishes & pin location",
      desc: "Enter dish names, tray counts, a food safety window, and drop your venue pin on the map.",
      bg: "/assets/before-bg.jpg",
      bgPos: "22% 45%",
      tone: "terracotta",
      scene: "host-list",
    },
    {
      num: "02",
      shortTitle: "Alert & Split",
      tag: "Amazon SNS · Atomic Splits",
      title: "Volunteers get alerted & split trays",
      desc: "Subscribed volunteers receive an email alert with a Google Maps link and atomically claim what they can carry.",
      bg: "/assets/before-bg.jpg",
      bgPos: "78% 52%",
      tone: "forest",
      scene: "host-split",
    },
    {
      num: "03",
      shortTitle: "PIN Handoff",
      tag: "Host-Only 4-Digit PIN",
      title: "Confirm pickup with a 4-digit PIN",
      desc: "Share your host-only 4-digit Venue PIN at the gate; every claim, check-in, and delivery is recorded in the audit trail.",
      bg: "/assets/after-bg.jpg",
      bgPos: "50% 45%",
      tone: "emerald",
      scene: "host-pin",
    },
  ],
  volunteer: [
    {
      num: "01",
      shortTitle: "Live Radar",
      tag: "SNS Alerts · Nearest-First Map",
      title: "Receive alerts or browse the live map",
      desc: "Subscribe to instant Amazon SNS email alerts or sort live batches by nearest GPS distance and expiry timer.",
      bg: "/assets/before-bg.jpg",
      bgPos: "50% 30%",
      tone: "forest",
      scene: "vol-radar",
    },
    {
      num: "02",
      shortTitle: "Atomic Claim",
      tag: "DynamoDB Conditional Lock",
      title: "Claim exact trays with one atomic lock",
      desc: "Pick partial or full quantities per dish; DynamoDB conditional writes block double-claims and over-allocation.",
      bg: "/assets/before-bg.jpg",
      bgPos: "28% 72%",
      tone: "terracotta",
      scene: "vol-claim",
    },
    {
      num: "03",
      shortTitle: "Verify & Deliver",
      tag: "15-Min Check-In · Shelter Drop",
      title: "Check in with the PIN & deliver",
      desc: "Verify pickup at the venue with the 4-digit PIN within 15 minutes (or cancel early to release trays) and mark delivered.",
      bg: "/assets/after-bg.jpg",
      bgPos: "65% 55%",
      tone: "emerald",
      scene: "vol-deliver",
    },
  ],
};

const EVENT_TYPES = [
  { id: "wedding", label: "Wedding (~15% surplus)", ctaLabel: "wedding" },
  { id: "corporate", label: "Corporate Offsite (~12%)", ctaLabel: "corporate offsite" },
  { id: "private", label: "Birthday / Private (~10%)", ctaLabel: "private event" },
];

const ESTIMATOR_MIN_GUESTS = 50;
const ESTIMATOR_MAX_GUESTS = 1000;
const ESTIMATOR_STEP = 25;
const ESTIMATOR_TICKS = [
  { value: 50, label: "50" },
  { value: 250, label: "250" },
  { value: 500, label: "500" },
  { value: 750, label: "750" },
  { value: 1000, label: "1,000+" },
];
const MAX_VISIBLE_TRAYS = 12;
const ROLL_DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

const SAFETY_PILLARS = [
  {
    id: "timer",
    tag: "01 · TIMER",
    pillLabel: "01 Auto-Expiring",
    title: "Auto-Expiring Safety Windows",
    desc: "AWS Step Functions automatically expires unclaimed trays when the host's safety timer closes, while protecting pickups already checked in so volunteers can complete delivery.",
    status: "Status: TTL Enforced",
    baseAngle: 0,
    scrollStop: 0.04,
  },
  {
    id: "pin",
    tag: "02 · GATE PIN",
    pillLabel: "02 4-Digit PIN",
    title: "Host-Only 4-Digit Pickup PIN",
    desc: "Every batch generates a random 4-digit PIN visible only in the Host Portal and verified atomically in DynamoDB at check-in—never exposed on the public feed.",
    status: "Status: Host-Only Secret",
    baseAngle: 120,
    scrollStop: 0.5,
  },
  {
    id: "release",
    tag: "03 · AUTO-RELEASE",
    pillLabel: "03 Auto-Release",
    title: "No-Show Auto-Release & Audit Trail",
    desc: "If a volunteer does not check in within 15 minutes, Step Functions automatically refunds their trays to the open pool, sends a re-alert email, and logs every state change.",
    status: "Status: 15-Min Auto-Refund",
    baseAngle: -120,
    scrollStop: 0.96,
  },
];

function smoothstep(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

// Piecewise dwell curve: gentle pauses at Card 1 (0.0), Card 2 (0.5), Card 3 (1.0)
function mapOrbitProgress(raw) {
  if (raw <= 0.12) return 0;
  if (raw < 0.44) return 0.5 * smoothstep((raw - 0.12) / 0.32);
  if (raw <= 0.56) return 0.5;
  if (raw < 0.88) return 0.5 + 0.5 * smoothstep((raw - 0.56) / 0.32);
  return 1;
}

const NIGHT_STEPS = [
  {
    id: "close",
    time: "10:45 PM",
    mins: 45,
    elapsed: "+00 min",
    stepLabel: "STEP 01 / 04",
    title: "Buffet closes",
    desc: "Kitchen staff pack remaining untouched trays from the evening service.",
    baseAngle: 0,
    scrollStop: 0.03,
  },
  {
    id: "post",
    time: "10:50 PM",
    mins: 50,
    elapsed: "+05 min",
    stepLabel: "STEP 02 / 04",
    title: "Host posts batch + GPS pin",
    desc: "Lists 12× Shahi Paneer & 4× Dal Makhani with a 90-minute safety window; SNS pickup alert emails go out.",
    baseAngle: 90,
    scrollStop: 0.34,
  },
  {
    id: "split",
    time: "10:56 PM",
    mins: 56,
    elapsed: "+11 min",
    stepLabel: "STEP 03 / 04",
    title: "Volunteers split pickup atomically",
    desc: "Volunteer A claims 8 Paneer + 3 Dal; Volunteer B claims the remaining 4 Paneer + 1 Dal with zero conflict.",
    baseAngle: 180,
    scrollStop: 0.66,
  },
  {
    id: "deliver",
    time: "11:25 PM",
    mins: 85,
    elapsed: "+40 min",
    stepLabel: "STEP 04 / 04",
    title: "PIN handoff & delivery",
    desc: "Both volunteers enter the 4-digit Venue PIN at the gate, pick up hot trays, and mark delivery complete.",
    baseAngle: 270,
    scrollStop: 0.97,
  },
];

// 4-stop piecewise dwell curve for Section 6 (stops at 0, 1/3, 2/3, 1)
function mapNightProgress(raw) {
  if (raw <= 0.08) return 0;
  if (raw < 0.3) return (1 / 3) * smoothstep((raw - 0.08) / 0.22);
  if (raw <= 0.38) return 1 / 3;
  if (raw < 0.62) return 1 / 3 + (1 / 3) * smoothstep((raw - 0.38) / 0.24);
  if (raw <= 0.7) return 2 / 3;
  if (raw < 0.92) return 2 / 3 + (1 / 3) * smoothstep((raw - 0.7) / 0.22);
  return 1;
}

// Piecewise linear minute interpolation: 10:45 (45) -> 10:50 (50) -> 10:56 (56) -> 11:25 (85)
function progressToNightMinutes(p) {
  const c = Math.max(0, Math.min(1, p));
  if (c <= 1 / 3) return 45 + (c / (1 / 3)) * 5;
  if (c <= 2 / 3) return 50 + ((c - 1 / 3) / (1 / 3)) * 6;
  return 56 + ((c - 2 / 3) / (1 / 3)) * 29;
}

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

const ROLE_TABS = [
  ["host", "For Event Hosts"],
  ["volunteer", "For Volunteers & NGOs"],
];

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

function useInViewOnce(ref, threshold = 0.25) {
  const [inView, setInView] = useState(() => prefersReducedMotion() || typeof IntersectionObserver === "undefined");

  useEffect(() => {
    if (inView) return undefined;
    const node = ref.current;
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { threshold }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, ref, threshold]);

  return inView;
}

const ODO_DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

function OdometerValue({ value, prefix = "", suffix = "", active, loading }) {
  const [rolled, setRolled] = useState(() => prefersReducedMotion());

  useEffect(() => {
    if (!active || loading || prefersReducedMotion()) return undefined;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setRolled(true));
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [active, loading]);

  if (loading) {
    return <span className="odo-value">--</span>;
  }

  const isRolled = rolled || prefersReducedMotion();
  const safeNum = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const formatted = `${prefix}${safeNum.toLocaleString()}${suffix}`;
  const isNonZero = safeNum > 0;
  let digitOrder = 0;

  return (
    <span className="odo-value" aria-label={formatted}>
      {Array.from(formatted).map((ch, idx) => {
        if (ch < "0" || ch > "9") {
          return (
            <span key={`s-${idx}`} className="odo-static" aria-hidden="true">
              {ch}
            </span>
          );
        }
        const d = Number(ch);
        const targetSlot = d === 0 && isNonZero ? 10 : d;
        const slot = isRolled ? targetSlot : 0;
        const delayMs = digitOrder * 75;
        digitOrder += 1;
        return (
          <span key={`d-${idx}`} className="odo-digit" aria-hidden="true">
            <span
              className="odo-reel"
              style={{
                transform: `translate3d(0, calc(${slot} * -1.18em), 0)`,
                transitionDelay: `${delayMs}ms`,
              }}
            >
              {ODO_DIGITS.map((n, slotIdx) => (
                <span key={slotIdx} className="odo-cell">
                  {n}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

function useGridSpotlight({ enableTilt = false } = {}) {
  const gridRef = useRef(null);
  const tilesRef = useRef([]);
  const settersRef = useRef([]);

  const setTileRef = useCallback((index) => {
    if (!settersRef.current[index]) {
      settersRef.current[index] = (node) => {
        tilesRef.current[index] = node;
      };
    }
    return settersRef.current[index];
  }, []);

  const onPointerMove = useCallback(
    (event) => {
      if (event.pointerType === "touch" || prefersReducedMotion()) return;
      const grid = gridRef.current;
      if (!grid) return;
      grid.dataset.glow = "true";
      const { clientX, clientY } = event;
      for (const tile of tilesRef.current) {
        if (!tile) continue;
        const rect = tile.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        tile.style.setProperty("--mouse-x", `${x}px`);
        tile.style.setProperty("--mouse-y", `${y}px`);
        if (enableTilt) {
          const inside = x >= 0 && x <= rect.width && y >= 0 && y <= rect.height;
          if (inside && rect.width > 0 && rect.height > 0) {
            const nx = (x / rect.width - 0.5) * 2;
            const ny = (y / rect.height - 0.5) * 2;
            tile.style.setProperty("--tilt-x", `${(-ny * 4.5).toFixed(2)}deg`);
            tile.style.setProperty("--tilt-y", `${(nx * 4.5).toFixed(2)}deg`);
            tile.setAttribute("data-hovered", "true");
          } else {
            tile.style.setProperty("--tilt-x", "0deg");
            tile.style.setProperty("--tilt-y", "0deg");
            tile.removeAttribute("data-hovered");
          }
        }
      }
    },
    [enableTilt]
  );

  const onPointerLeave = useCallback(() => {
    gridRef.current?.removeAttribute("data-glow");
    if (!enableTilt) return;
    for (const tile of tilesRef.current) {
      if (!tile) continue;
      tile.style.setProperty("--tilt-x", "0deg");
      tile.style.setProperty("--tilt-y", "0deg");
      tile.removeAttribute("data-hovered");
    }
  }, [enableTilt]);

  return { gridRef, setTileRef, onPointerMove, onPointerLeave };
}

function LiveSnapshotSection({ impact, latestBatch, statsLoading, statsError }) {
  const sectionRef = useRef(null);
  const inView = useInViewOnce(sectionRef, 0.18);
  const spotlight = useGridSpotlight({ enableTilt: true });

  // Scroll-scrubbed 3D perspective unfold (zero React re-renders; writes --scroll-p directly)
  useEffect(() => {
    const node = sectionRef.current;
    if (!node) return undefined;
    if (prefersReducedMotion()) {
      node.style.setProperty("--scroll-p", "1");
      return undefined;
    }

    let rafId = 0;
    const syncScroll = () => {
      rafId = 0;
      const rect = node.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const raw = (vh * 0.98 - rect.top) / (vh * 0.48);
      const clamped = Math.max(0, Math.min(1, raw));
      node.style.setProperty("--scroll-p", clamped.toFixed(4));
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(syncScroll);
    };

    syncScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  const shouldRoll = inView && !statsLoading && !statsError;
  const hasActiveOpen = !statsLoading && !statsError && impact.traysOpen > 0;
  const decidedTrays = impact.traysRescued + impact.traysExpired;
  const rescuePct = decidedTrays > 0 ? Math.round((impact.traysRescued / decidedTrays) * 100) : 0;

  return (
    <section
      id="live-snapshot"
      ref={sectionRef}
      className={`landing-pulse landing-pulse--console${inView ? " landing-pulse--inview" : ""}`}
      aria-label="Live platform activity"
    >
      <div className="landing-pulse__shimmer" aria-hidden="true" />

      <div className="landing-pulse__head">
        <span className="landing-pulse__title">
          {statsLoading
            ? "Fetching live rescue & expiry totals from DynamoDB..."
            : statsError
              ? "Live database stats temporarily unavailable"
              : `Live Platform Snapshot · ${impact.totalBatches} recent batches tracked · est. ${AVG_MEALS_PER_TRAY} meals/tray avg`}
        </span>
        {!statsLoading && !statsError && decidedTrays > 0 && (
          <span className="landing-pulse__ratio mono">{rescuePct}% rescued rate</span>
        )}
      </div>

      <div
        ref={spotlight.gridRef}
        className="landing-pulse__grid"
        onPointerMove={spotlight.onPointerMove}
        onPointerLeave={spotlight.onPointerLeave}
      >
        <div ref={spotlight.setTileRef(0)} className="landing-metric landing-metric--glass" style={{ "--tile-idx": 0 }}>
          <span className="landing-metric__label">Food Rescued & Delivered</span>
          <span className="landing-metric__val landing-metric__val--ivory mono">
            <OdometerValue value={impact.traysRescued} suffix=" trays" active={shouldRoll} loading={statsLoading} />
          </span>
          <span className="landing-metric__sub mono">Verified delivered batches</span>
        </div>

        <div ref={spotlight.setTileRef(1)} className="landing-metric landing-metric--glass" style={{ "--tile-idx": 1 }}>
          <span className="landing-metric__label">Est. Meals Given</span>
          <span className="landing-metric__val landing-metric__val--mint mono">
            <OdometerValue value={impact.estimatedMealsGiven} prefix="~" active={shouldRoll} loading={statsLoading} />
          </span>
          <span className="landing-metric__sub mono">Calculated at {AVG_MEALS_PER_TRAY} meals / tray</span>
        </div>

        <div
          ref={spotlight.setTileRef(2)}
          className={`landing-metric landing-metric--glass${hasActiveOpen ? " landing-metric--terracotta-live" : ""}`}
          style={{ "--tile-idx": 2 }}
        >
          <span className="landing-metric__label">Available Right Now</span>
          <span className="landing-metric__val landing-metric__val--terracotta mono">
            <OdometerValue value={impact.traysOpen} suffix=" trays" active={shouldRoll} loading={statsLoading} />
          </span>
          <span className="landing-metric__sub mono">Ready for atomic pickup</span>
        </div>

        <div ref={spotlight.setTileRef(3)} className="landing-metric landing-metric--glass" style={{ "--tile-idx": 3 }}>
          <span className="landing-metric__label">Food Expired (Unrescued)</span>
          <span className="landing-metric__val landing-metric__val--coral mono">
            <OdometerValue value={impact.traysExpired} suffix=" trays" active={shouldRoll} loading={statsLoading} />
          </span>
          <span className="landing-metric__sub mono">
            {statsLoading ? "" : `~${impact.estimatedMealsLost.toLocaleString()} est. meals lost`}
          </span>
        </div>
      </div>

      {!statsLoading && !statsError && decidedTrays > 0 && (
        <div className="landing-pulse__bar-wrap" aria-hidden="true">
          <div className="landing-pulse__bar-fill" style={{ "--rescue-pct": `${rescuePct}%` }} />
        </div>
      )}

      {latestBatch && (
        <div className={`landing-pulse__latest${inView ? " landing-pulse__latest--visible" : ""}`}>
          <span className="landing-pulse__latest-label">Latest recorded batch:</span>
          <strong className="landing-pulse__latest-food">{latestBatch.foodSummary}</strong>
          <span className={`status-badge status-badge--${latestBatch.status}`}>
            {formatStatusLabel(latestBatch.status)}
          </span>
        </div>
      )}
    </section>
  );
}

function AccordionVisualScene({ scene }) {
  switch (scene) {
    case "host-list":
      return (
        <svg className="acc-scene" viewBox="0 0 280 156" fill="none" aria-hidden="true">
          <rect x="8" y="8" width="264" height="140" rx="14" fill="rgba(16,42,32,0.78)" stroke="rgba(250,248,245,0.22)" />
          <rect x="24" y="26" width="142" height="28" rx="7" fill="rgba(255,255,255,0.1)" />
          <text x="34" y="44" fill="#FAF8F5" fontSize="11" fontFamily="JetBrains Mono, monospace">12x Shahi Paneer</text>
          <rect x="24" y="62" width="142" height="28" rx="7" fill="rgba(255,255,255,0.1)" />
          <text x="34" y="80" fill="#FAF8F5" fontSize="11" fontFamily="JetBrains Mono, monospace">4x Dal Makhani</text>
          <rect x="24" y="102" width="108" height="26" rx="13" fill="#D96B43" />
          <text x="41" y="119" fill="#FAF8F5" fontSize="10.5" fontWeight="700" fontFamily="Plus Jakarta Sans, sans-serif">Post 16 Trays</text>
          <circle cx="218" cy="76" r="34" fill="rgba(217,107,67,0.18)" />
          <circle cx="218" cy="76" r="20" fill="rgba(217,107,67,0.34)" />
          <path d="M218 58c-8 0-14 6.2-14 14 0 10.5 14 25 14 25s14-14.5 14-25c0-7.8-6-14-14-14z" fill="#D96B43" stroke="#FAF8F5" strokeWidth="2" />
          <circle cx="218" cy="72" r="4.5" fill="#FAF8F5" />
        </svg>
      );
    case "host-split":
      return (
        <svg className="acc-scene" viewBox="0 0 280 156" fill="none" aria-hidden="true">
          <rect x="8" y="8" width="264" height="140" rx="14" fill="rgba(16,42,32,0.82)" stroke="rgba(250,248,245,0.22)" />
          <path d="M56 78 C112 36, 152 38, 198 48" stroke="#34D399" strokeWidth="2.2" strokeDasharray="5 5" />
          <path d="M56 78 C112 118, 152 118, 198 108" stroke="#F27D52" strokeWidth="2.2" strokeDasharray="5 5" />
          <circle cx="56" cy="78" r="18" fill="#D96B43" />
          <text x="45" y="82" fill="#FAF8F5" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">16T</text>
          <rect x="174" y="28" width="84" height="38" rx="9" fill="rgba(52,211,153,0.18)" stroke="rgba(52,211,153,0.55)" />
          <text x="184" y="45" fill="#34D399" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">vol-priya</text>
          <text x="184" y="59" fill="#FAF8F5" fontSize="9.5" fontFamily="JetBrains Mono, monospace">11 trays</text>
          <rect x="174" y="88" width="84" height="38" rx="9" fill="rgba(242,125,82,0.18)" stroke="rgba(242,125,82,0.55)" />
          <text x="184" y="105" fill="#F27D52" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">vol-rohan</text>
          <text x="184" y="119" fill="#FAF8F5" fontSize="9.5" fontFamily="JetBrains Mono, monospace">5 trays</text>
        </svg>
      );
    case "host-pin":
      return (
        <svg className="acc-scene" viewBox="0 0 280 156" fill="none" aria-hidden="true">
          <rect x="8" y="8" width="264" height="140" rx="14" fill="rgba(16,42,32,0.84)" stroke="rgba(250,248,245,0.24)" />
          <text x="30" y="38" fill="rgba(250,248,245,0.72)" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">HOST-ONLY PICKUP PIN</text>
          {[4, 8, 2, 9].map((d, i) => (
            <g key={i} transform={`translate(${30 + i * 56}, 50)`}>
              <rect width="46" height="52" rx="10" fill="rgba(255,255,255,0.1)" stroke="rgba(52,211,153,0.55)" />
              <text x="15" y="34" fill="#FAF8F5" fontSize="22" fontWeight="800" fontFamily="JetBrains Mono, monospace">{d}</text>
            </g>
          ))}
          <rect x="30" y="114" width="214" height="22" rx="11" fill="rgba(52,211,153,0.18)" />
          <text x="58" y="129" fill="#34D399" fontSize="10.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">VERIFIED · AUDIT LOGGED</text>
        </svg>
      );
    case "vol-radar":
      return (
        <svg className="acc-scene" viewBox="0 0 280 156" fill="none" aria-hidden="true">
          <rect x="8" y="8" width="264" height="140" rx="14" fill="rgba(16,42,32,0.82)" stroke="rgba(250,248,245,0.22)" />
          <circle cx="110" cy="80" r="56" stroke="rgba(52,211,153,0.25)" strokeDasharray="4 4" />
          <circle cx="110" cy="80" r="34" stroke="rgba(52,211,153,0.4)" />
          <circle cx="110" cy="80" r="7" fill="#34D399" />
          <circle cx="144" cy="54" r="6" fill="#F27D52" />
          <circle cx="78" cy="104" r="5" fill="#F6D28B" />
          <rect x="166" y="42" width="92" height="32" rx="8" fill="rgba(242,125,82,0.2)" stroke="rgba(242,125,82,0.6)" />
          <text x="176" y="56" fill="#FAF8F5" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">1.2 km away</text>
          <text x="176" y="68" fill="#F6D28B" fontSize="9.5" fontFamily="JetBrains Mono, monospace">16 trays · 88m</text>
          <rect x="166" y="84" width="92" height="28" rx="8" fill="rgba(255,255,255,0.09)" />
          <text x="176" y="102" fill="#34D399" fontSize="9.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">SNS Ping Live</text>
        </svg>
      );
    case "vol-claim":
      return (
        <svg className="acc-scene" viewBox="0 0 280 156" fill="none" aria-hidden="true">
          <rect x="8" y="8" width="264" height="140" rx="14" fill="rgba(16,42,32,0.82)" stroke="rgba(250,248,245,0.22)" />
          <rect x="24" y="24" width="232" height="34" rx="9" fill="rgba(52,211,153,0.16)" stroke="rgba(52,211,153,0.55)" />
          <text x="36" y="45" fill="#34D399" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">200 OK · 8 Paneer + 3 Dal</text>
          <rect x="24" y="68" width="232" height="30" rx="9" fill="rgba(251,113,133,0.14)" stroke="rgba(251,113,133,0.42)" />
          <text x="36" y="87" fill="#FDA4AF" fontSize="10.5" fontFamily="JetBrains Mono, monospace">409 CONFLICT · Over-claim blocked</text>
          <rect x="24" y="108" width="232" height="24" rx="8" fill="rgba(255,255,255,0.08)" />
          <text x="36" y="124" fill="rgba(250,248,245,0.85)" fontSize="10" fontFamily="JetBrains Mono, monospace">DynamoDB Conditional Write</text>
        </svg>
      );
    default:
      return (
        <svg className="acc-scene" viewBox="0 0 280 156" fill="none" aria-hidden="true">
          <rect x="8" y="8" width="264" height="140" rx="14" fill="rgba(16,42,32,0.84)" stroke="rgba(250,248,245,0.22)" />
          <path d="M40 104 C92 48, 176 112, 236 52" stroke="#34D399" strokeWidth="2.5" strokeDasharray="6 5" />
          <circle cx="40" cy="104" r="9" fill="#F27D52" />
          <circle cx="142" cy="78" r="8" fill="#F6D28B" />
          <circle cx="236" cy="52" r="12" fill="#34D399" />
          <path d="M231 52l3.5 3.5 6.5-7" stroke="#102A20" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="26" y="20" width="146" height="24" rx="12" fill="rgba(52,211,153,0.2)" />
          <text x="40" y="36" fill="#34D399" fontSize="10.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">PIN CHECKED IN · DELIVERED</text>
        </svg>
      );
  }
}

function HowItWorksSection({ roleTab, onSelectRole }) {
  const stageRef = useRef(null);
  const tablistRef = useRef(null);
  const tabRefs = useRef({});
  const pillRef = useRef(null);
  const lastScrollIdxRef = useRef(0);
  const [pillReady, setPillReady] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);

  const selectRole = useCallback(
    (nextRole) => {
      if (nextRole === roleTab) return;
      onSelectRole(nextRole);
      lastScrollIdxRef.current = 0;
      setActiveIdx(0);
    },
    [onSelectRole, roleTab]
  );

  const syncPill = useCallback(() => {
    const activeBtn = tabRefs.current[roleTab];
    const pill = pillRef.current;
    if (!activeBtn || !pill) return;
    pill.style.width = `${activeBtn.offsetWidth}px`;
    pill.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0)`;
  }, [roleTab]);

  useLayoutEffect(() => {
    syncPill();
  }, [syncPill]);

  useEffect(() => {
    const frameId = requestAnimationFrame(() => setPillReady(true));
    const onResize = () => syncPill();
    window.addEventListener("resize", onResize);

    let observer;
    if (typeof ResizeObserver !== "undefined" && tablistRef.current) {
      observer = new ResizeObserver(syncPill);
      observer.observe(tablistRef.current);
    }

    let alive = true;
    document.fonts?.ready?.then(() => {
      if (alive) syncPill();
    });

    return () => {
      alive = false;
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [syncPill]);

  // Scroll-driven image accordion progression on desktop (>= 860px)
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || prefersReducedMotion()) return undefined;

    let rafId = 0;
    const syncStage = () => {
      rafId = 0;
      if (window.innerWidth < 860) {
        stage.style.setProperty("--stage-p", "0");
        return;
      }
      const rect = stage.getBoundingClientRect();
      const scrollable = Math.max(1, rect.height - window.innerHeight * 0.85);
      const raw = (84 - rect.top) / scrollable;
      const p = Math.max(0, Math.min(1, raw));
      stage.style.setProperty("--stage-p", p.toFixed(4));

      const nextIdx = p < 0.34 ? 0 : p < 0.68 ? 1 : 2;
      if (nextIdx !== lastScrollIdxRef.current) {
        lastScrollIdxRef.current = nextIdx;
        setActiveIdx(nextIdx);
      }
    };

    const onScroll = () => {
      if (!rafId) rafId = requestAnimationFrame(syncStage);
    };

    syncStage();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  const handleTabKeyDown = useCallback(
    (event) => {
      const idx = ROLE_TABS.findIndex(([id]) => id === roleTab);
      let nextIdx = -1;
      if (event.key === "ArrowRight") nextIdx = (idx + 1) % ROLE_TABS.length;
      else if (event.key === "ArrowLeft") nextIdx = (idx - 1 + ROLE_TABS.length) % ROLE_TABS.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = ROLE_TABS.length - 1;
      if (nextIdx === -1) return;

      event.preventDefault();
      const [nextId] = ROLE_TABS[nextIdx];
      selectRole(nextId);
      tabRefs.current[nextId]?.focus();
    },
    [roleTab, selectRole]
  );

  const steps = ROLE_STEPS[roleTab];

  return (
    <section id="how-it-works" ref={stageRef} className="landing-section accordion-stage" aria-label="How it works">
      <div className="accordion-stage__sticky">
        <div className="landing-section__head">
          <div>
            <h2 className="landing-section__title">How It Works</h2>
            <p className="landing-section__sub">
              Scroll or click any panel to step through the rescue workflow.
            </p>
          </div>

          <div
            ref={tablistRef}
            className={`role-tabs${pillReady ? " role-tabs--ready" : ""}`}
            role="tablist"
            aria-label="Workflow role"
            onKeyDown={handleTabKeyDown}
          >
            <span ref={pillRef} className="role-tabs__pill" aria-hidden="true" />
            {ROLE_TABS.map(([id, label]) => {
              const active = roleTab === id;
              return (
                <button
                  key={id}
                  ref={(el) => { tabRefs.current[id] = el; }}
                  id={`role-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls="how-it-works-panel"
                  tabIndex={active ? 0 : -1}
                  className={`role-tabs__btn${active ? " role-tabs__btn--active" : ""}`}
                  onClick={() => selectRole(id)}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          id="how-it-works-panel"
          role="tabpanel"
          aria-labelledby={`role-tab-${roleTab}`}
          className="img-accordion"
        >
          {steps.map((step, idx) => {
            const isActive = activeIdx === idx;
            return (
              <div
                key={`${roleTab}-${step.num}`}
                role="button"
                tabIndex={0}
                aria-expanded={isActive}
                className={`img-acc-panel img-acc-panel--${step.tone}${isActive ? " img-acc-panel--active" : ""}`}
                onClick={() => setActiveIdx(idx)}
                onPointerEnter={(e) => {
                  if (e.pointerType !== "touch") setActiveIdx(idx);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveIdx(idx);
                  } else if (e.key === "ArrowRight") {
                    e.preventDefault();
                    setActiveIdx((idx + 1) % steps.length);
                  } else if (e.key === "ArrowLeft") {
                    e.preventDefault();
                    setActiveIdx((idx - 1 + steps.length) % steps.length);
                  }
                }}
              >
                <img
                  className="img-acc-panel__bg"
                  src={step.bg}
                  alt=""
                  style={{ objectPosition: step.bgPos }}
                  draggable={false}
                />
                <div className="img-acc-panel__tint" aria-hidden="true" />

                {/* Collapsed rail (visible cleanly when panel is folded on desktop) */}
                <div className="img-acc-panel__rail" aria-hidden={isActive ? "true" : undefined}>
                  <span className="img-acc-badge mono">{step.num}</span>
                  <span className="img-acc-panel__vertical-title">{step.shortTitle}</span>
                  <span className="img-acc-panel__plus mono">+</span>
                </div>

                {/* Expanded editorial content */}
                <div className="img-acc-panel__body">
                  <div className="img-acc-panel__top">
                    <span className="img-acc-badge img-acc-badge--active mono">{step.num}</span>
                    <span className="img-acc-tag mono">{step.tag}</span>
                  </div>

                  <div className="img-acc-panel__scene-wrap">
                    <AccordionVisualScene scene={step.scene} />
                  </div>

                  <div className="img-acc-panel__copy">
                    <h3 className="img-acc-panel__title">{step.title}</h3>
                    <p className="img-acc-panel__desc">{step.desc}</p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="accordion-progress" aria-hidden="true">
          <div className="accordion-progress__track">
            <div className="accordion-progress__fill" />
          </div>
          <div className="accordion-progress__labels mono">
            {steps.map((s, idx) => (
              <button
                key={s.num}
                type="button"
                tabIndex={-1}
                className={`accordion-progress__step${activeIdx === idx ? " accordion-progress__step--active" : ""}`}
                onClick={() => setActiveIdx(idx)}
              >
                {s.num} · {s.shortTitle}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

function RollingNumber({ value, prefix = "" }) {
  const safeVal = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const formatted = `${prefix}${safeVal.toLocaleString()}`;
  const chars = Array.from(formatted);

  return (
    <span className="roll-num" aria-label={formatted}>
      {chars.map((ch, idx) => {
        const rightKey = chars.length - idx;
        if (ch < "0" || ch > "9") {
          return (
            <span key={`s-${rightKey}-${ch}`} className="roll-static" aria-hidden="true">
              {ch}
            </span>
          );
        }
        return (
          <span key={`d-${rightKey}`} className="roll-digit" aria-hidden="true">
            <span className="roll-strip" style={{ "--digit": Number(ch) }}>
              {ROLL_DIGITS.map((d) => (
                <span key={d} className="roll-cell">
                  {d}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

function CateringTrayIcon() {
  return (
    <svg className="calc-tray-icon" width="22" height="16" viewBox="0 0 22 16" fill="none" aria-hidden="true">
      <path d="M7.5 3.2c0-.9.6-1.4.6-2.2M11 3.2c0-.9.6-1.4.6-2.2M14.5 3.2c0-.9.6-1.4.6-2.2" stroke="#D96B43" strokeWidth="1.3" strokeLinecap="round" />
      <rect x="2" y="5.2" width="18" height="2.4" rx="1.2" fill="#163A2B" />
      <path d="M3.4 7.6h15.2l-1.3 5.2a1.6 1.6 0 0 1-1.55 1.2H6.25a1.6 1.6 0 0 1-1.55-1.2L3.4 7.6Z" fill="rgba(22, 58, 43, 0.14)" stroke="#163A2B" strokeWidth="1.4" strokeLinejoin="round" />
      <line x1="7" y1="10.6" x2="15" y2="10.6" stroke="#D96B43" strokeWidth="1.2" strokeLinecap="round" opacity="0.85" />
    </svg>
  );
}

function EventEstimatorSection({ eventType, onSelectEventType, guests, onChangeGuests, estimate, onEnterApp }) {
  const radioGroupRef = useRef(null);
  const radioRefs = useRef({});
  const radioPillRef = useRef(null);
  const [radioPillReady, setRadioPillReady] = useState(false);

  const sliderWrapRef = useRef(null);
  const floatingPillRef = useRef(null);
  const draggingRef = useRef(false);
  const lastClientXRef = useRef(0);
  const lastGuestsRef = useRef(guests);
  const tiltResetTimerRef = useRef(0);

  const outputsRef = useRef(null);

  const syncRadioPill = useCallback(() => {
    const group = radioGroupRef.current;
    const pill = radioPillRef.current;
    const activeBtn = radioRefs.current[eventType];
    if (!group || !pill || !activeBtn) return;

    const firstBtn = radioRefs.current[EVENT_TYPES[0].id];
    const lastBtn = radioRefs.current[EVENT_TYPES[EVENT_TYPES.length - 1].id];
    const wrapped = Boolean(firstBtn && lastBtn && Math.abs(lastBtn.offsetTop - firstBtn.offsetTop) > 4);
    if (wrapped) {
      group.setAttribute("data-wrapped", "true");
      return;
    }
    group.removeAttribute("data-wrapped");
    pill.style.width = `${activeBtn.offsetWidth}px`;
    pill.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0)`;
  }, [eventType]);

  useLayoutEffect(() => {
    syncRadioPill();
  }, [syncRadioPill]);

  useEffect(() => {
    const frameId = requestAnimationFrame(() => setRadioPillReady(true));
    const onResize = () => syncRadioPill();
    window.addEventListener("resize", onResize);

    let observer;
    if (typeof ResizeObserver !== "undefined" && radioGroupRef.current) {
      observer = new ResizeObserver(syncRadioPill);
      observer.observe(radioGroupRef.current);
    }

    let alive = true;
    document.fonts?.ready?.then(() => {
      if (alive) syncRadioPill();
    });

    return () => {
      alive = false;
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
    };
  }, [syncRadioPill]);

  useEffect(() => {
    return () => {
      if (tiltResetTimerRef.current) window.clearTimeout(tiltResetTimerRef.current);
    };
  }, []);

  const applyThumbTilt = useCallback((deg) => {
    if (prefersReducedMotion()) return;
    const pill = floatingPillRef.current;
    if (!pill) return;
    const clamped = Math.max(-12, Math.min(12, deg));
    pill.style.setProperty("--thumb-tilt", `${clamped.toFixed(2)}deg`);
    if (tiltResetTimerRef.current) window.clearTimeout(tiltResetTimerRef.current);
    if (clamped !== 0) {
      tiltResetTimerRef.current = window.setTimeout(() => {
        floatingPillRef.current?.style.setProperty("--thumb-tilt", "0deg");
        tiltResetTimerRef.current = 0;
      }, 90);
    }
  }, []);

  const handleSliderPointerDown = useCallback((event) => {
    draggingRef.current = true;
    lastClientXRef.current = event.clientX;
    sliderWrapRef.current?.setAttribute("data-dragging", "true");
  }, []);

  const handleSliderPointerMove = useCallback(
    (event) => {
      if (!draggingRef.current) return;
      const dx = event.clientX - lastClientXRef.current;
      lastClientXRef.current = event.clientX;
      if (Math.abs(dx) > 0.4) {
        applyThumbTilt(dx * 1.15);
      }
    },
    [applyThumbTilt]
  );

  const endSliderDrag = useCallback(() => {
    draggingRef.current = false;
    sliderWrapRef.current?.removeAttribute("data-dragging");
    if (tiltResetTimerRef.current) {
      window.clearTimeout(tiltResetTimerRef.current);
      tiltResetTimerRef.current = 0;
    }
    floatingPillRef.current?.style.setProperty("--thumb-tilt", "0deg");
  }, []);

  const handleSliderChange = useCallback(
    (event) => {
      const next = Number(event.target.value);
      if (!draggingRef.current && next !== lastGuestsRef.current) {
        applyThumbTilt(next > lastGuestsRef.current ? 6 : -6);
      }
      lastGuestsRef.current = next;
      onChangeGuests(next);
    },
    [applyThumbTilt, onChangeGuests]
  );

  const handleRadioKeyDown = useCallback(
    (event) => {
      const idx = EVENT_TYPES.findIndex((t) => t.id === eventType);
      let nextIdx = -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") nextIdx = (idx + 1) % EVENT_TYPES.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") nextIdx = (idx - 1 + EVENT_TYPES.length) % EVENT_TYPES.length;
      else if (event.key === "Home") nextIdx = 0;
      else if (event.key === "End") nextIdx = EVENT_TYPES.length - 1;
      if (nextIdx === -1) return;

      event.preventDefault();
      const nextId = EVENT_TYPES[nextIdx].id;
      onSelectEventType(nextId);
      radioRefs.current[nextId]?.focus();
    },
    [eventType, onSelectEventType]
  );

  const handleOutputsPointerMove = useCallback((event) => {
    if (event.pointerType === "touch" || prefersReducedMotion()) return;
    const container = outputsRef.current;
    if (!container) return;
    const { clientX, clientY } = event;
    for (const card of container.children) {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mouse-x", `${clientX - rect.left}px`);
      card.style.setProperty("--mouse-y", `${clientY - rect.top}px`);
      card.style.setProperty("--glow-opacity", "1");
    }
  }, []);

  const handleOutputsPointerLeave = useCallback(() => {
    const container = outputsRef.current;
    if (!container) return;
    for (const card of container.children) {
      card.style.setProperty("--glow-opacity", "0");
    }
  }, []);

  const pct = ((guests - ESTIMATOR_MIN_GUESTS) / (ESTIMATOR_MAX_GUESTS - ESTIMATOR_MIN_GUESTS)) * 100;
  const activeEvent = EVENT_TYPES.find((t) => t.id === eventType) || EVENT_TYPES[0];
  const guestsLabel = guests >= ESTIMATOR_MAX_GUESTS ? "1,000+" : guests.toLocaleString();
  const visibleTrayCount = Math.min(estimate.surplusTrays, MAX_VISIBLE_TRAYS);
  const overflowTrays = Math.max(0, estimate.surplusTrays - MAX_VISIBLE_TRAYS);
  const volunteersNeeded = Math.max(1, Math.ceil(estimate.surplusTrays / 4));
  const volunteersLabel = volunteersNeeded === 1 ? "1 volunteer" : `~${volunteersNeeded} volunteers`;
  const carKm = Math.round(estimate.co2Kg / 0.21);

  return (
    <section id="surplus-estimator" className="landing-section" aria-label="Event waste estimator">
      <div className="landing-calc">
        <div className="landing-calc__top">
          <div className="landing-calc__controls">
            <h2 className="landing-section__title">Event Surplus Estimator</h2>
            <p className="landing-section__sub">
              Estimate typical post-event surplus from guest count (illustrative catering averages).
            </p>

            <div
              ref={radioGroupRef}
              className={`event-radios${radioPillReady ? " event-radios--ready" : ""}`}
              role="radiogroup"
              aria-label="Event type"
              onKeyDown={handleRadioKeyDown}
            >
              <span ref={radioPillRef} className="event-radios__pill" aria-hidden="true" />
              {EVENT_TYPES.map((type) => {
                const checked = eventType === type.id;
                return (
                  <button
                    key={type.id}
                    ref={(el) => { radioRefs.current[type.id] = el; }}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={checked ? 0 : -1}
                    className={`event-radios__btn${checked ? " event-radios__btn--active" : ""}`}
                    onClick={() => onSelectEventType(type.id)}
                  >
                    {type.label}
                  </button>
                );
              })}
            </div>

            <div
              ref={sliderWrapRef}
              className="calc-slider"
              style={{ "--pct": pct.toFixed(4) }}
            >
              <div className="calc-slider__head">
                <label htmlFor="estimator-guest-slider" className="calc-slider__label">
                  Guest count
                </label>
                <span className="calc-slider__range-hint mono">50 – 1,000+</span>
              </div>

              <div className="calc-slider__track-area">
                <div ref={floatingPillRef} className="calc-slider__pill mono" aria-hidden="true">
                  {guestsLabel} guests
                </div>
                <input
                  id="estimator-guest-slider"
                  type="range"
                  className="calc-slider__input"
                  min={ESTIMATOR_MIN_GUESTS}
                  max={ESTIMATOR_MAX_GUESTS}
                  step={ESTIMATOR_STEP}
                  value={guests}
                  aria-label="Guest count"
                  aria-valuetext={`${guestsLabel} guests`}
                  onChange={handleSliderChange}
                  onPointerDown={handleSliderPointerDown}
                  onPointerMove={handleSliderPointerMove}
                  onPointerUp={endSliderDrag}
                  onPointerCancel={endSliderDrag}
                  onBlur={endSliderDrag}
                />
              </div>

              <div className="calc-slider__ticks mono" aria-hidden="true">
                {ESTIMATOR_TICKS.map((tick, idx) => {
                  const tickPct = ((tick.value - ESTIMATOR_MIN_GUESTS) / (ESTIMATOR_MAX_GUESTS - ESTIMATOR_MIN_GUESTS)) * 100;
                  const alignMod = idx === 0 ? " calc-slider__tick--start" : idx === ESTIMATOR_TICKS.length - 1 ? " calc-slider__tick--end" : "";
                  return (
                    <span
                      key={tick.value}
                      className={`calc-slider__tick${alignMod}`}
                      style={{ "--tick-pct": tickPct.toFixed(4) }}
                    >
                      <span className="calc-slider__tick-mark" />
                      <span>{tick.label}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="landing-calc__right">
            <div
              ref={outputsRef}
              className="calc-outputs"
              onPointerMove={handleOutputsPointerMove}
              onPointerLeave={handleOutputsPointerLeave}
            >
              <div className="calc-out-card">
                <span className="calc-out-card__label">Est. Surplus Trays</span>
                <div className="calc-out-card__row">
                  <span className="calc-out-card__num mono">
                    <RollingNumber value={estimate.surplusTrays} />
                  </span>
                  <span className="calc-out-card__unit">{pluralizeTrays(estimate.surplusTrays)}</span>
                </div>
              </div>

              <div className="calc-out-card">
                <span className="calc-out-card__label">Est. Meals Rescuable</span>
                <div className="calc-out-card__row">
                  <span className="calc-out-card__num calc-out-card__num--emerald mono">
                    <RollingNumber value={estimate.surplusMeals} prefix="~" />
                  </span>
                  <span className="calc-out-card__unit">meals</span>
                </div>
              </div>

              <div className="calc-out-card">
                <span className="calc-out-card__label">Est. CO₂e Avoided</span>
                <div className="calc-out-card__row">
                  <span className="calc-out-card__num calc-out-card__num--forest mono">
                    <RollingNumber value={estimate.co2Kg} prefix="~" />
                  </span>
                  <span className="calc-out-card__unit">kg</span>
                </div>
              </div>
            </div>

            <div
              className="calc-trays-stack"
              aria-label={`Visual estimate: ${estimate.surplusTrays} catering ${pluralizeTrays(estimate.surplusTrays)}`}
            >
              <span className="calc-trays-stack__caption mono">Tray footprint</span>
              <div className="calc-trays-stack__icons">
                {Array.from({ length: visibleTrayCount }, (_, i) => (
                  <span key={i} className="calc-tray-wrap">
                    <CateringTrayIcon />
                  </span>
                ))}
                {overflowTrays > 0 && (
                  <span className="calc-trays-stack__more mono">+{overflowTrays} more trays</span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="landing-calc__footer">
          <div className="calc-translation">
            <span className="calc-translation__item">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>
                Needs <strong className="mono">{volunteersLabel}</strong> to clear
              </span>
            </span>
            <span className="calc-translation__sep" aria-hidden="true">·</span>
            <span className="calc-translation__item">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path d="M5 17h14M6 17l1.2-5.2A2 2 0 0 1 9.15 10h5.7a2 2 0 0 1 1.95 1.8L18 17M7.5 17a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>
                Equivalent to <strong className="mono">~{carKm.toLocaleString()} km</strong> of car emissions avoided
              </span>
            </span>
          </div>

          <button
            type="button"
            className="calc-cta-bridge"
            onClick={() => onEnterApp("host")}
          >
            <span>
              Hosting a ~{guestsLabel}-guest {activeEvent.ctaLabel}? Open Host Portal
            </span>
            <span className="calc-cta-bridge__arrow" aria-hidden="true">→</span>
          </button>
        </div>

        <p className="landing-calc__note">
          Estimates assume {Math.round(estimate.surplusRate * 100)}% catered surplus, {AVG_MEALS_PER_TRAY} meals/tray, 0.35 kg/meal, and 2.5 kg CO₂e/kg food waste.
        </p>
      </div>
    </section>
  );
}

function SafetyPillarIcon({ id }) {
  if (id === "timer") {
    return (
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <circle cx="14" cy="15.5" r="8.5" stroke="#163A2B" strokeWidth="1.9" fill="rgba(22, 58, 43, 0.05)" />
        <path d="M11 4.5h6M14 4.5V7M20.2 9.2l1.6-1.6" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" />
        <path d="M14 11.2v4.3l3 1.9" stroke="#D96B43" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="14" cy="15.5" r="1.4" fill="#D96B43" />
      </svg>
    );
  }
  if (id === "pin") {
    return (
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <path d="M14 3.5L22.5 7v6.6c0 5.1-3.5 9.6-8.5 11.2-5-1.6-8.5-6.1-8.5-11.2V7L14 3.5Z" stroke="#163A2B" strokeWidth="1.9" fill="rgba(22, 58, 43, 0.05)" strokeLinejoin="round" />
        <circle cx="11.4" cy="12" r="1.35" fill="#163A2B" />
        <circle cx="16.6" cy="12" r="1.35" fill="#163A2B" />
        <circle cx="11.4" cy="16.4" r="1.35" fill="#D96B43" />
        <circle cx="16.6" cy="16.4" r="1.35" fill="#D96B43" />
      </svg>
    );
  }
  return (
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <path d="M21.5 12.2A7.8 7.8 0 0 0 7.4 9.5M6.5 15.8a7.8 7.8 0 0 0 14.1 2.7" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" />
      <path d="M7.2 6.2v3.6h3.6M20.8 21.8v-3.6h-3.6" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11.4 14.2l1.8 1.8 3.6-3.8" stroke="#D96B43" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SafetyOrbitSection() {
  const runwayRef = useRef(null);
  const stageRef = useRef(null);
  const trackRef = useRef(null);
  const ringRef = useRef(null);
  const card0Ref = useRef(null);
  const card1Ref = useRef(null);
  const card2Ref = useRef(null);

  const nearViewportRef = useRef(true);
  const targetProgressRef = useRef(0);
  const currentProgressRef = useRef(0);
  const activeIdxRef = useRef(0);
  const rafIdRef = useRef(0);

  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const runway = runwayRef.current;
    const stage = stageRef.current;
    const cards = [card0Ref.current, card1Ref.current, card2Ref.current];
    if (!runway || !stage || cards.some((c) => !c)) return undefined;

    const isOrbitalDesktop = () => window.innerWidth >= 900 && !prefersReducedMotion();

    const clearInlineStyles = () => {
      for (const card of cards) {
        card.style.removeProperty("transform");
        card.style.removeProperty("opacity");
        card.style.removeProperty("z-index");
        card.removeAttribute("data-centered");
      }
      ringRef.current?.style.removeProperty("transform");
    };

    const renderOrbit = (progress) => {
      if (!isOrbitalDesktop()) {
        clearInlineStyles();
        return;
      }

      const stageWidth = stage.clientWidth || 1100;
      const radiusX = Math.max(290, Math.min(440, stageWidth * 0.34));
      const thetaDeg = progress * 240;

      if (ringRef.current) {
        ringRef.current.style.transform = `rotate(${(thetaDeg * 0.6).toFixed(2)}deg)`;
      }

      let bestIdx = 0;
      let bestDepth = -1;

      for (let i = 0; i < SAFETY_PILLARS.length; i += 1) {
        const card = cards[i];
        const alpha = ((SAFETY_PILLARS[i].baseAngle - thetaDeg) * Math.PI) / 180;
        const sinA = Math.sin(alpha);
        const cosA = Math.cos(alpha);
        const depth01 = (cosA + 1) / 2;

        const x = sinA * radiusX;
        const z = cosA * 190;
        const y = cosA * 24;
        const rotateY = -sinA * 24;
        const scale = 0.78 + depth01 * 0.22;
        const opacity = 0.25 + Math.pow(depth01, 0.25) * 0.75;
        const zIndex = Math.round(depth01 * 30);

        card.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateY(${rotateY.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        card.style.opacity = opacity.toFixed(3);
        card.style.zIndex = String(zIndex);

        if (depth01 > 0.85) {
          card.setAttribute("data-centered", "true");
        } else {
          card.removeAttribute("data-centered");
        }

        if (depth01 > bestDepth) {
          bestDepth = depth01;
          bestIdx = i;
        }
      }

      if (bestIdx !== activeIdxRef.current) {
        activeIdxRef.current = bestIdx;
        setActiveIdx(bestIdx);
      }
    };

    const readTargetProgress = () => {
      const rect = runway.getBoundingClientRect();
      const maxScroll = Math.max(1, rect.height - window.innerHeight);
      const raw = Math.max(0, Math.min(1, -rect.top / maxScroll));
      return mapOrbitProgress(raw);
    };

    const tick = () => {
      rafIdRef.current = 0;
      if (!isOrbitalDesktop()) {
        clearInlineStyles();
        return;
      }
      const target = targetProgressRef.current;
      const diff = target - currentProgressRef.current;
      if (Math.abs(diff) < 0.0004) {
        currentProgressRef.current = target;
        renderOrbit(target);
        return;
      }
      currentProgressRef.current += diff * 0.12;
      renderOrbit(currentProgressRef.current);
      if (nearViewportRef.current) {
        rafIdRef.current = requestAnimationFrame(tick);
      }
    };

    const scheduleTick = () => {
      if (!isOrbitalDesktop()) {
        clearInlineStyles();
        return;
      }
      targetProgressRef.current = readTargetProgress();
      if (!rafIdRef.current && nearViewportRef.current) {
        rafIdRef.current = requestAnimationFrame(tick);
      }
    };

    const onResize = () => {
      if (!isOrbitalDesktop()) {
        if (rafIdRef.current) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = 0;
        }
        clearInlineStyles();
        return;
      }
      const target = readTargetProgress();
      targetProgressRef.current = target;
      currentProgressRef.current = target;
      renderOrbit(target);
    };

    let observer;
    if (typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        (entries) => {
          const near = entries.some((entry) => entry.isIntersecting);
          nearViewportRef.current = near;
          if (near) scheduleTick();
          else if (rafIdRef.current) {
            cancelAnimationFrame(rafIdRef.current);
            rafIdRef.current = 0;
          }
        },
        { rootMargin: "220px 0px" }
      );
      observer.observe(runway);
    }

    onResize();
    window.addEventListener("scroll", scheduleTick, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      observer?.disconnect();
      window.removeEventListener("scroll", scheduleTick);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const focusCard = useCallback((idx) => {
    const cards = [card0Ref.current, card1Ref.current, card2Ref.current];
    if (window.innerWidth < 900) {
      activeIdxRef.current = idx;
      setActiveIdx(idx);
      cards[idx]?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", inline: "center", block: "nearest" });
      return;
    }
    if (prefersReducedMotion()) {
      activeIdxRef.current = idx;
      setActiveIdx(idx);
      return;
    }
    const runway = runwayRef.current;
    if (!runway) return;
    const runwayTop = runway.getBoundingClientRect().top + window.scrollY;
    const maxScroll = Math.max(0, runway.offsetHeight - window.innerHeight);
    const targetY = runwayTop + SAFETY_PILLARS[idx].scrollStop * maxScroll;
    window.scrollTo({ top: targetY, behavior: "smooth" });
  }, []);

  const handleMobileTrackScroll = useCallback(() => {
    if (window.innerWidth >= 900) return;
    const track = trackRef.current;
    if (!track) return;
    const cards = [card0Ref.current, card1Ref.current, card2Ref.current];
    const center = track.scrollLeft + track.clientWidth / 2;
    let closest = 0;
    let minDist = Infinity;
    for (let i = 0; i < cards.length; i += 1) {
      const card = cards[i];
      if (!card) continue;
      const cardCenter = card.offsetLeft + card.offsetWidth / 2;
      const dist = Math.abs(cardCenter - center);
      if (dist < minDist) {
        minDist = dist;
        closest = i;
      }
    }
    if (closest !== activeIdxRef.current) {
      activeIdxRef.current = closest;
      setActiveIdx(closest);
    }
  }, []);

  const cardRefs = [card0Ref, card1Ref, card2Ref];

  return (
    <section id="safety-controls" ref={runwayRef} className="orbital-runway" aria-label="Food safety and trust">
      <div className="orbital-sticky">
        <div className="orbital-head">
          <h2 className="landing-section__title">Food Safety & Handoff Controls</h2>
          <p className="landing-section__sub">
            Built-in serverless guardrails enforced in DynamoDB and AWS Step Functions.
          </p>
        </div>

        <div ref={stageRef} className="orbital-stage">
          {/* 3D Perspective Elliptical Orbital Path */}
          <svg className="orbital-ellipse" viewBox="0 0 920 220" fill="none" aria-hidden="true">
            <ellipse cx="460" cy="110" rx="410" ry="72" stroke="#D6CFC4" strokeWidth="1.5" strokeDasharray="4 6" opacity="0.65" />
          </svg>

          {/* Central Guardrail Core Hub */}
          <div className="orbital-core" aria-hidden="true">
            <div className="orbital-core__halo" />
            <svg ref={ringRef} className="orbital-core__ring" viewBox="0 0 164 164" fill="none">
              <circle cx="82" cy="82" r="75" stroke="#D6CFC4" strokeWidth="1.25" strokeDasharray="4 6" />
              <circle cx="82" cy="7" r="3" fill="#D96B43" />
              <circle cx="146.95" cy="119.5" r="2.6" fill="#163A2B" opacity="0.65" />
              <circle cx="17.05" cy="119.5" r="2.6" fill="#163A2B" opacity="0.65" />
            </svg>
            <div className="orbital-core__medallion">
              <svg width="44" height="44" viewBox="0 0 44 44" fill="none">
                <path d="M22 5L35 10.2v10.2c0 8.2-5.4 15.1-13 17.6-7.6-2.5-13-9.4-13-17.6V10.2L22 5Z" stroke="#163A2B" strokeWidth="2.1" fill="rgba(22, 58, 43, 0.06)" strokeLinejoin="round" />
                <rect x="16.5" y="20" width="11" height="8.5" rx="2.2" stroke="#163A2B" strokeWidth="1.9" fill="#FAF8F5" />
                <path d="M19 20v-2.4a3 3 0 0 1 6 0V20" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" />
                <circle cx="22" cy="24.2" r="1.5" fill="#D96B43" />
              </svg>
            </div>
          </div>

          {/* 3 Orbital Showcase Cards (Horizontal Scroll-Snap Track on Mobile < 900px) */}
          <div ref={trackRef} className="orbital-cards" onScroll={handleMobileTrackScroll}>
            {SAFETY_PILLARS.map((pillar, idx) => (
              <article
                key={pillar.id}
                ref={cardRefs[idx]}
                className="orbital-card"
                onClick={() => {
                  if (activeIdx !== idx) focusCard(idx);
                }}
              >
                <div className="orbital-card__top">
                  <span className="orbital-card__tag mono">{pillar.tag}</span>
                  <span className="orbital-card__icon">
                    <SafetyPillarIcon id={pillar.id} />
                  </span>
                </div>
                <div className="orbital-card__body">
                  <h3 className="orbital-card__title">{pillar.title}</h3>
                  <p className="orbital-card__text">{pillar.desc}</p>
                </div>
                <div className="orbital-card__status mono">
                  <span className="orbital-card__status-dot" aria-hidden="true" />
                  <span>{pillar.status}</span>
                </div>
              </article>
            ))}
          </div>
        </div>

        <div className="orbital-nav" role="tablist" aria-label="Food safety guardrails">
          {SAFETY_PILLARS.map((pillar, idx) => {
            const isActive = activeIdx === idx;
            return (
              <button
                key={pillar.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`orbital-pill mono${isActive ? " orbital-pill--active" : ""}`}
                onClick={() => focusCard(idx)}
              >
                {pillar.pillLabel}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function ClockDigitDrum({ digit }) {
  return (
    <span className="clock-digit" aria-hidden="true">
      <span className="clock-digit__strip" style={{ "--digit": digit }}>
        {ROLL_DIGITS.map((d) => (
          <span key={d} className="clock-digit__cell">
            {d}
          </span>
        ))}
      </span>
    </span>
  );
}

function SingleNightSection({ onEnterApp }) {
  const runwayRef = useRef(null);
  const barFillRef = useRef(null);
  const card0Ref = useRef(null);
  const card1Ref = useRef(null);
  const card2Ref = useRef(null);
  const card3Ref = useRef(null);

  const nearViewportRef = useRef(true);
  const targetProgressRef = useRef(0);
  const currentProgressRef = useRef(0);
  const lastMinsRef = useRef(45);
  const activeIdxRef = useRef(0);
  const rafIdRef = useRef(0);

  const [displayMins, setDisplayMins] = useState(45);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const runway = runwayRef.current;
    const cards = [card0Ref.current, card1Ref.current, card2Ref.current, card3Ref.current];
    if (!runway || cards.some((c) => !c)) return undefined;

    const isDrumDesktop = () => window.innerWidth >= 900 && !prefersReducedMotion();

    const clearInlineStyles = () => {
      for (const card of cards) {
        card.style.removeProperty("transform");
        card.style.removeProperty("opacity");
        card.style.removeProperty("z-index");
        card.style.removeProperty("pointer-events");
        card.removeAttribute("data-centered");
      }
      if (barFillRef.current) {
        barFillRef.current.style.transform = `scaleX(${((lastMinsRef.current - 45) / 40).toFixed(4)})`;
      }
    };

    const renderDrum = (progress) => {
      if (!isDrumDesktop()) {
        clearInlineStyles();
        return;
      }

      const thetaDeg = progress * 270;
      const rawMins = progressToNightMinutes(progress);
      const roundedMins = Math.round(rawMins);

      if (barFillRef.current) {
        const fillPct = Math.max(0, Math.min(1, (rawMins - 45) / 40));
        barFillRef.current.style.transform = `scaleX(${fillPct.toFixed(4)})`;
      }

      if (roundedMins !== lastMinsRef.current) {
        lastMinsRef.current = roundedMins;
        setDisplayMins(roundedMins);
      }

      let bestIdx = 0;
      let bestCos = -2;

      for (let i = 0; i < NIGHT_STEPS.length; i += 1) {
        const card = cards[i];
        const alpha = ((NIGHT_STEPS[i].baseAngle - thetaDeg) * Math.PI) / 180;
        const sinA = Math.sin(alpha);
        const cosA = Math.cos(alpha);
        const depth01 = (cosA + 1) / 2;

        const y = sinA * 195;
        const z = cosA * 180;
        const rotateX = -sinA * 24;
        const scale = 0.8 + depth01 * 0.2;
        const opacity = cosA >= 0 ? 0.48 + cosA * 0.52 : Math.max(0, 0.48 * (1 + cosA / 0.42));
        const zIndex = Math.round(depth01 * 30);

        card.style.transform = `translate3d(0, ${y.toFixed(2)}px, ${z.toFixed(2)}px) rotateX(${rotateX.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        card.style.opacity = opacity.toFixed(3);
        card.style.zIndex = String(zIndex);
        card.style.pointerEvents = opacity < 0.2 ? "none" : "auto";

        if (cosA > 0.85) {
          card.setAttribute("data-centered", "true");
        } else {
          card.removeAttribute("data-centered");
        }

        if (cosA > bestCos) {
          bestCos = cosA;
          bestIdx = i;
        }
      }

      if (bestIdx !== activeIdxRef.current) {
        activeIdxRef.current = bestIdx;
        setActiveIdx(bestIdx);
      }
    };

    const readTargetProgress = () => {
      const rect = runway.getBoundingClientRect();
      const maxScroll = Math.max(1, rect.height - window.innerHeight);
      const raw = Math.max(0, Math.min(1, -rect.top / maxScroll));
      return mapNightProgress(raw);
    };

    const tick = () => {
      rafIdRef.current = 0;
      if (!isDrumDesktop()) {
        clearInlineStyles();
        return;
      }
      const target = targetProgressRef.current;
      const diff = target - currentProgressRef.current;
      if (Math.abs(diff) < 0.0004) {
        currentProgressRef.current = target;
        renderDrum(target);
        return;
      }
      currentProgressRef.current += diff * 0.12;
      renderDrum(currentProgressRef.current);
      if (nearViewportRef.current) {
        rafIdRef.current = requestAnimationFrame(tick);
      }
    };

    const scheduleTick = () => {
      if (!isDrumDesktop()) {
        clearInlineStyles();
        return;
      }
      targetProgressRef.current = readTargetProgress();
      if (!rafIdRef.current && nearViewportRef.current) {
        rafIdRef.current = requestAnimationFrame(tick);
      }
    };

    const onResize = () => {
      if (!isDrumDesktop()) {
        if (rafIdRef.current) {
          cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = 0;
        }
        clearInlineStyles();
        return;
      }
      const target = readTargetProgress();
      targetProgressRef.current = target;
      currentProgressRef.current = target;
      renderDrum(target);
    };

    let runwayObserver;
    let mobileObserver;
    if (typeof IntersectionObserver !== "undefined") {
      runwayObserver = new IntersectionObserver(
        (entries) => {
          const near = entries.some((entry) => entry.isIntersecting);
          nearViewportRef.current = near;
          if (near) scheduleTick();
          else if (rafIdRef.current) {
            cancelAnimationFrame(rafIdRef.current);
            rafIdRef.current = 0;
          }
        },
        { rootMargin: "220px 0px" }
      );
      runwayObserver.observe(runway);

      // Mobile (< 900px) IntersectionObserver to update sticky mini clock pill as user scrolls stacked cards
      mobileObserver = new IntersectionObserver(
        (entries) => {
          if (window.innerWidth >= 900 || prefersReducedMotion()) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const idx = Number(entry.target.getAttribute("data-step-idx"));
            if (!Number.isFinite(idx) || idx === activeIdxRef.current) continue;
            const mins = NIGHT_STEPS[idx].mins;
            activeIdxRef.current = idx;
            lastMinsRef.current = mins;
            setActiveIdx(idx);
            setDisplayMins(mins);
            if (barFillRef.current) {
              barFillRef.current.style.transform = `scaleX(${((mins - 45) / 40).toFixed(4)})`;
            }
          }
        },
        { rootMargin: "-32% 0px -48% 0px", threshold: 0.1 }
      );
      for (const card of cards) {
        mobileObserver.observe(card);
      }
    }

    onResize();
    window.addEventListener("scroll", scheduleTick, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      if (rafIdRef.current) cancelAnimationFrame(rafIdRef.current);
      runwayObserver?.disconnect();
      mobileObserver?.disconnect();
      window.removeEventListener("scroll", scheduleTick);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const focusStep = useCallback((idx) => {
    const cards = [card0Ref.current, card1Ref.current, card2Ref.current, card3Ref.current];
    if (window.innerWidth < 900 || prefersReducedMotion()) {
      const mins = NIGHT_STEPS[idx].mins;
      activeIdxRef.current = idx;
      lastMinsRef.current = mins;
      setActiveIdx(idx);
      setDisplayMins(mins);
      if (barFillRef.current) {
        barFillRef.current.style.transform = `scaleX(${((mins - 45) / 40).toFixed(4)})`;
      }
      cards[idx]?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
      return;
    }
    const runway = runwayRef.current;
    if (!runway) return;
    const runwayTop = runway.getBoundingClientRect().top + window.scrollY;
    const maxScroll = Math.max(0, runway.offsetHeight - window.innerHeight);
    const targetY = runwayTop + NIGHT_STEPS[idx].scrollStop * maxScroll;
    window.scrollTo({ top: targetY, behavior: "smooth" });
  }, []);

  const hour = 10 + Math.floor(displayMins / 60);
  const minute = displayMins % 60;
  const h1 = Math.floor(hour / 10);
  const h2 = hour % 10;
  const m1 = Math.floor(minute / 10);
  const m2 = minute % 10;
  const elapsedLabel = `+${String(Math.max(0, displayMins - 45)).padStart(2, "0")} min`;
  const formattedClock = `${hour}:${String(minute).padStart(2, "0")} PM`;
  const cardRefs = [card0Ref, card1Ref, card2Ref, card3Ref];

  return (
    <section id="night-walkthrough" ref={runwayRef} className="night-runway" aria-label="Example single-night rescue walkthrough">
      <div className="night-sticky">
        <div className="night-split">
          {/* Left Column: Heading + Live-Ticking Digital Clock + Timestamp Chips */}
          <div className="night-left">
            <div className="night-head">
              <span className="landing-eyebrow">Example Walkthrough</span>
              <h2 className="landing-section__title">How a single night plays out</h2>
            </div>

            {/* Mobile (< 900px) sticky mini clock pill */}
            <div className="night-mobile-clock mono" aria-hidden="true">
              <strong className="night-mobile-clock__time">{formattedClock}</strong>
              <span className="night-mobile-clock__sep">·</span>
              <span className="night-mobile-clock__elapsed">{elapsedLabel}</span>
            </div>

            {/* Desktop & Reduced-Motion Architectural Digital Clock Enclosure */}
            <div className="night-clock">
              <div className="night-clock__top">
                <span className="night-clock__live mono">
                  <span>LIVE RESCUE TIMELINE</span>
                </span>
                <span className="night-clock__elapsed mono">{elapsedLabel}</span>
              </div>

              <div className="night-clock__readout mono" aria-label={formattedClock}>
                <ClockDigitDrum digit={h1} />
                <ClockDigitDrum digit={h2} />
                <span className="night-clock__colon" aria-hidden="true">:</span>
                <ClockDigitDrum digit={m1} />
                <ClockDigitDrum digit={m2} />
                <sup className="night-clock__ampm">PM</sup>
              </div>

              <div className="night-clock__static-range mono">
                10:45 PM — 11:25 PM · 40 min rescue
              </div>

              <div className="night-clock__rail">
                <div className="night-clock__rail-track">
                  <div ref={barFillRef} className="night-clock__rail-fill" />
                </div>
                <span className="night-clock__caption">
                  40 mins from buffet close to hot meals delivered
                </span>
              </div>
            </div>

            <div className="night-chips" role="tablist" aria-label="Walkthrough timestamps">
              {NIGHT_STEPS.map((step, idx) => {
                const isActive = activeIdx === idx;
                return (
                  <button
                    key={step.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`night-chip mono${isActive ? " night-chip--active" : ""}`}
                    onClick={() => focusStep(idx)}
                  >
                    {step.time}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className="night-portal-cta"
              onClick={() => onEnterApp("host")}
            >
              <span>Open Host Portal</span>
              <span className="night-portal-cta__arrow" aria-hidden="true">→</span>
            </button>
          </div>

          {/* Right Column: 3D Vertical Rotating Card Drum */}
          <div className="night-drum">
            <svg className="night-drum__arc" viewBox="0 0 120 520" fill="none" aria-hidden="true">
              <path d="M22 18 C108 135, 108 385, 22 502" stroke="#D6CFC4" strokeWidth="1.5" strokeDasharray="4 6" opacity="0.65" />
            </svg>
            <div className="night-drum__fade night-drum__fade--top" aria-hidden="true" />
            <div className="night-drum__fade night-drum__fade--bottom" aria-hidden="true" />

            <div className="night-drum__cards">
              {NIGHT_STEPS.map((step, idx) => (
                <article
                  key={step.id}
                  ref={cardRefs[idx]}
                  data-step-idx={idx}
                  className={`night-card${activeIdx === idx ? " night-card--mobile-active" : ""}`}
                  onClick={() => {
                    if (activeIdx !== idx) focusStep(idx);
                  }}
                >
                  <div className="night-card__top">
                    <span className="night-card__time mono">{step.time}</span>
                    <span className="night-card__step mono">{step.stepLabel}</span>
                  </div>
                  <h3 className="night-card__title">{step.title}</h3>
                  <p className="night-card__desc">{step.desc}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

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
        {/* 2. Live Impact & Waste Pulse Strip (Single GET /batches Call) */}
        <LiveSnapshotSection
          impact={impact}
          latestBatch={latestBatch}
          statsLoading={statsLoading}
          statsError={statsError}
        />

        {/* 3. Interactive Role-Switcher ("How It Works") */}
        <HowItWorksSection roleTab={roleTab} onSelectRole={setRoleTab} />

        {/* 4. Interactive Event Waste Estimator */}
        <EventEstimatorSection
          eventType={eventType}
          onSelectEventType={setEventType}
          guests={guests}
          onChangeGuests={setGuests}
          estimate={estimate}
          onEnterApp={onEnterApp}
        />

        {/* 5. Food Safety & Trust Shield (3D Wrap-Around Orbital Showcase) */}
        <SafetyOrbitSection />

        {/* 6. Scroll-Driven Single-Night Walkthrough (Digital Clock + 3D Vertical Card Drum) */}
        <SingleNightSection onEnterApp={onEnterApp} />

        {/* 7. Scroll-Driven Spatial Dispatch Video Showcase */}
        <SpatialDispatchShowcase />

        {/* 8. Platform Highlights + Interactive Live Listing Preview */}
        <section className="landing-section" aria-label="Platform highlights">
          <div className="landing-bento">
            <HeroPreviewCard liveBatch={impact.openBatch} nowMs={nowMs} onEnterApp={onEnterApp} />

            <div className="landing-bento__stack">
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
          </div>
        </section>

        {/* 8. Persona FAQ Accordion */}
        <section id="common-questions" className="landing-section" aria-label="Frequently asked questions">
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

      {/* 9. Deep Forest Footer + Interactive Draggable Stickers Kitchen Tray */}
      <LandingFooter onEnterApp={onEnterApp} />
    </div>
  );
}
