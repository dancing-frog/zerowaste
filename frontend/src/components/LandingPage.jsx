import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
      ref={sectionRef}
      className={`landing-pulse landing-pulse--console${inView ? " landing-pulse--inview" : ""}`}
      aria-label="Live platform activity"
    >
      <div className="landing-pulse__shimmer" aria-hidden="true" />

      <div className="landing-pulse__head">
        <span className="landing-pulse__dot" aria-hidden="true" />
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
          <span className="landing-metric__label landing-metric__label--row">
            <span>Available Right Now</span>
            {hasActiveOpen && <span className="landing-metric__live-dot" aria-hidden="true" />}
          </span>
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
    <section ref={stageRef} className="landing-section accordion-stage" aria-label="How it works">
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
