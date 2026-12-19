import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchBatches } from "../api.js";
import { loadSession } from "../auth.js";
import BeforeAfterHero from "./BeforeAfterHero.jsx";
import LandingFooter from "./LandingFooter.jsx";
import SpatialDispatchShowcase from "./SpatialDispatchShowcase.jsx";
import { AVG_MEALS_PER_TRAY, clamp, clamp01, computeClockOffset, computeLandingImpact, estimateEventWaste, formatCountdown, formatStatusLabel, MS_PER_SECOND, pluralizeTrays, prefersReducedMotion, smoothstep } from "../utils/core.js";
import { useInViewOnce, useRunwayLerp, useScrollRaf, useSlidingPill, useSpotlight } from "../utils/motion.js";

const SAMPLE_PREVIEW_BATCH = { isSample: true, venueName: "Sample Banquet Hall", location: "South Delhi (Example Preview)", foodSummary: "12x Shahi Paneer, 4x Dal Makhani", traysTotal: 16, traysAvailable: 16, itemsList: [{ itemId: "item_1", name: "Shahi Paneer", traysTotal: 12, traysAvailable: 12 }, { itemId: "item_2", name: "Dal Makhani", traysTotal: 4, traysAvailable: 4 }] };
const ROLE_TABS = [["host", "For Event Hosts"], ["volunteer", "For Volunteers & NGOs"]];
const ROLE_STEPS = {
  host: [
    { num: "01", shortTitle: "List & Pin", tag: "Host Portal · 6-Decimal GPS", title: "List surplus dishes & pin location", desc: "Enter dish names, tray counts, a food safety window, and drop your venue pin on the map.", bg: "/assets/before-bg.jpg", bgPos: "22% 45%", tone: "terracotta", scene: "host-list" },
    { num: "02", shortTitle: "Alert & Split", tag: "Amazon SNS · Atomic Splits", title: "Volunteers get alerted & split trays", desc: "Subscribed volunteers receive an email alert with a Google Maps link and atomically claim what they can carry.", bg: "/assets/before-bg.jpg", bgPos: "78% 52%", tone: "forest", scene: "host-split" },
    { num: "03", shortTitle: "PIN Handoff", tag: "Host-Only 4-Digit PIN", title: "Confirm pickup with a 4-digit PIN", desc: "Share your host-only 4-digit Venue PIN at the gate; every claim, check-in, and delivery is recorded in the audit trail.", bg: "/assets/after-bg.jpg", bgPos: "50% 45%", tone: "emerald", scene: "host-pin" },
  ],
  volunteer: [
    { num: "01", shortTitle: "Live Radar", tag: "SNS Alerts · Nearest-First Map", title: "Receive alerts or browse the live map", desc: "Subscribe to instant Amazon SNS email alerts or sort live batches by nearest GPS distance and expiry timer.", bg: "/assets/before-bg.jpg", bgPos: "50% 30%", tone: "forest", scene: "vol-radar" },
    { num: "02", shortTitle: "Atomic Claim", tag: "DynamoDB Conditional Lock", title: "Claim exact trays with one atomic lock", desc: "Pick partial or full quantities per dish; DynamoDB conditional writes block double-claims and over-allocation.", bg: "/assets/before-bg.jpg", bgPos: "28% 72%", tone: "terracotta", scene: "vol-claim" },
    { num: "03", shortTitle: "Verify & Deliver", tag: "15-Min Check-In · Shelter Drop", title: "Check in with the PIN & deliver", desc: "Verify pickup at the venue with the 4-digit PIN within 15 minutes (or cancel early to release trays) and mark delivered.", bg: "/assets/after-bg.jpg", bgPos: "65% 55%", tone: "emerald", scene: "vol-deliver" },
  ],
};
const EVENT_TYPES = [{ id: "wedding", label: "Wedding (~15% surplus)", ctaLabel: "wedding" }, { id: "corporate", label: "Corporate Offsite (~12%)", ctaLabel: "corporate offsite" }, { id: "private", label: "Birthday / Private (~10%)", ctaLabel: "private event" }];
const EVENT_EDGE_IDS = ["wedding", "private"], ESTIMATOR_TICKS = [[50, "50"], [250, "250"], [500, "500"], [750, "750"], [1000, "1,000+"]];
const MIN_GUESTS = 50, MAX_GUESTS = 1000, GUEST_STEP = 25, MAX_VISIBLE_TRAYS = 12;
const DIGITS_10 = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"], ODO_DIGITS = [...DIGITS_10, "0"];
const SAFETY_PILLARS = [
  { id: "timer", tag: "01 · TIMER", pillLabel: "01 Auto-Expiring", title: "Auto-Expiring Safety Windows", desc: "AWS Step Functions automatically expires unclaimed trays when the host's safety timer closes, while protecting pickups already checked in so volunteers can complete delivery.", status: "Status: TTL Enforced", baseAngle: 0, scrollStop: 0.04 },
  { id: "pin", tag: "02 · GATE PIN", pillLabel: "02 4-Digit PIN", title: "Host-Only 4-Digit Pickup PIN", desc: "Every batch generates a random 4-digit PIN visible only in the Host Portal and verified atomically in DynamoDB at check-in—never exposed on the public feed.", status: "Status: Host-Only Secret", baseAngle: 120, scrollStop: 0.5 },
  { id: "release", tag: "03 · AUTO-RELEASE", pillLabel: "03 Auto-Release", title: "No-Show Auto-Release & Audit Trail", desc: "If a volunteer does not check in within 15 minutes, Step Functions automatically refunds their trays to the open pool, sends a re-alert email, and logs every state change.", status: "Status: 15-Min Auto-Refund", baseAngle: -120, scrollStop: 0.96 },
];
const NIGHT_STEPS = [
  { id: "close", time: "10:45 PM", mins: 45, stepLabel: "STEP 01 / 04", title: "Buffet closes", desc: "Kitchen staff pack remaining untouched trays from the evening service.", baseAngle: 0, scrollStop: 0.03 },
  { id: "post", time: "10:50 PM", mins: 50, stepLabel: "STEP 02 / 04", title: "Host posts batch + GPS pin", desc: "Lists 12× Shahi Paneer & 4× Dal Makhani with a 90-minute safety window; SNS pickup alert emails go out.", baseAngle: 90, scrollStop: 0.34 },
  { id: "split", time: "10:56 PM", mins: 56, stepLabel: "STEP 03 / 04", title: "Volunteers split pickup atomically", desc: "Volunteer A claims 8 Paneer + 3 Dal; Volunteer B claims the remaining 4 Paneer + 1 Dal with zero conflict.", baseAngle: 180, scrollStop: 0.66 },
  { id: "deliver", time: "11:25 PM", mins: 85, stepLabel: "STEP 04 / 04", title: "PIN handoff & delivery", desc: "Both volunteers enter the 4-digit Venue PIN at the gate, pick up hot trays, and mark delivery complete.", baseAngle: 270, scrollStop: 0.97 },
];
const FAQS = {
  host: [["What is the minimum amount of food I can list?", "You can list as little as 1 tray of a single dish, or up to 15 distinct dishes totaling 500 trays in a single batch."], ["What if one volunteer cannot carry all our trays?", "ZeroWaste supports multi-item partial claims. Multiple volunteers can claim different portions of the same batch simultaneously without over-booking."], ["How do we prevent strangers from showing up unverified?", "Every batch generates a private 4-digit Venue Pickup PIN shown only to the host. Volunteers must enter that PIN at handoff to check in."]],
  volunteer: [["How do I find out when late-night surplus is posted?", "Click Email Alerts in the app header to subscribe via Amazon SNS. You will receive instant emails containing dish breakdowns and a Google Maps Directions link."], ["What happens if I claim trays and get stuck in traffic?", "Use Cancel Claim to release your trays immediately so someone else can pick them up. If you do not check in within 15 minutes, Step Functions releases them automatically."], ["Can I still mark a batch delivered if the safety window closes while I am en route?", "Yes. Once you check in with the 4-digit Venue PIN before expiry, your claimed trays are protected from batch expiration so you can finish delivery."]],
};
const ACC_SCENES = {
  "host-list": <><rect x="24" y="26" width="142" height="28" rx="7" fill="rgba(255,255,255,0.1)" /><text x="34" y="44" fill="#FAF8F5" fontSize="11" fontFamily="JetBrains Mono, monospace">12x Shahi Paneer</text><rect x="24" y="62" width="142" height="28" rx="7" fill="rgba(255,255,255,0.1)" /><text x="34" y="80" fill="#FAF8F5" fontSize="11" fontFamily="JetBrains Mono, monospace">4x Dal Makhani</text><rect x="24" y="102" width="108" height="26" rx="13" fill="#D96B43" /><text x="41" y="119" fill="#FAF8F5" fontSize="10.5" fontWeight="700" fontFamily="Plus Jakarta Sans, sans-serif">Post 16 Trays</text><circle cx="218" cy="76" r="34" fill="rgba(217,107,67,0.18)" /><circle cx="218" cy="76" r="20" fill="rgba(217,107,67,0.34)" /><path d="M218 58c-8 0-14 6.2-14 14 0 10.5 14 25 14 25s14-14.5 14-25c0-7.8-6-14-14-14z" fill="#D96B43" stroke="#FAF8F5" strokeWidth="2" /><circle cx="218" cy="72" r="4.5" fill="#FAF8F5" /></>,
  "host-split": <><path d="M56 78 C112 36, 152 38, 198 48" stroke="#34D399" strokeWidth="2.2" strokeDasharray="5 5" /><path d="M56 78 C112 118, 152 118, 198 108" stroke="#F27D52" strokeWidth="2.2" strokeDasharray="5 5" /><circle cx="56" cy="78" r="18" fill="#D96B43" /><text x="45" y="82" fill="#FAF8F5" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">16T</text><rect x="174" y="28" width="84" height="38" rx="9" fill="rgba(52,211,153,0.18)" stroke="rgba(52,211,153,0.55)" /><text x="184" y="45" fill="#34D399" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">vol-priya</text><text x="184" y="59" fill="#FAF8F5" fontSize="9.5" fontFamily="JetBrains Mono, monospace">11 trays</text><rect x="174" y="88" width="84" height="38" rx="9" fill="rgba(242,125,82,0.18)" stroke="rgba(242,125,82,0.55)" /><text x="184" y="105" fill="#F27D52" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">vol-rohan</text><text x="184" y="119" fill="#FAF8F5" fontSize="9.5" fontFamily="JetBrains Mono, monospace">5 trays</text></>,
  "host-pin": <><text x="30" y="38" fill="rgba(250,248,245,0.72)" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">HOST-ONLY PICKUP PIN</text>{[4, 8, 2, 9].map((d, i) => <g key={i} transform={`translate(${30 + i * 56}, 50)`}><rect width="46" height="52" rx="10" fill="rgba(255,255,255,0.1)" stroke="rgba(52,211,153,0.55)" /><text x="15" y="34" fill="#FAF8F5" fontSize="22" fontWeight="800" fontFamily="JetBrains Mono, monospace">{d}</text></g>)}<rect x="30" y="114" width="214" height="22" rx="11" fill="rgba(52,211,153,0.18)" /><text x="58" y="129" fill="#34D399" fontSize="10.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">VERIFIED · AUDIT LOGGED</text></>,
  "vol-radar": <><circle cx="110" cy="80" r="56" stroke="rgba(52,211,153,0.25)" strokeDasharray="4 4" /><circle cx="110" cy="80" r="34" stroke="rgba(52,211,153,0.4)" /><circle cx="110" cy="80" r="7" fill="#34D399" /><circle cx="144" cy="54" r="6" fill="#F27D52" /><circle cx="78" cy="104" r="5" fill="#F6D28B" /><rect x="166" y="42" width="92" height="32" rx="8" fill="rgba(242,125,82,0.2)" stroke="rgba(242,125,82,0.6)" /><text x="176" y="56" fill="#FAF8F5" fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">1.2 km away</text><text x="176" y="68" fill="#F6D28B" fontSize="9.5" fontFamily="JetBrains Mono, monospace">16 trays · 88m</text><rect x="166" y="84" width="92" height="28" rx="8" fill="rgba(255,255,255,0.09)" /><text x="176" y="102" fill="#34D399" fontSize="9.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">SNS Ping Live</text></>,
  "vol-claim": <><rect x="24" y="24" width="232" height="34" rx="9" fill="rgba(52,211,153,0.16)" stroke="rgba(52,211,153,0.55)" /><text x="36" y="45" fill="#34D399" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">200 OK · 8 Paneer + 3 Dal</text><rect x="24" y="68" width="232" height="30" rx="9" fill="rgba(251,113,133,0.14)" stroke="rgba(251,113,133,0.42)" /><text x="36" y="87" fill="#FDA4AF" fontSize="10.5" fontFamily="JetBrains Mono, monospace">409 CONFLICT · Over-claim blocked</text><rect x="24" y="108" width="232" height="24" rx="8" fill="rgba(255,255,255,0.08)" /><text x="36" y="124" fill="rgba(250,248,245,0.85)" fontSize="10" fontFamily="JetBrains Mono, monospace">DynamoDB Conditional Write</text></>,
  "vol-deliver": <><path d="M40 104 C92 48, 176 112, 236 52" stroke="#34D399" strokeWidth="2.5" strokeDasharray="6 5" /><circle cx="40" cy="104" r="9" fill="#F27D52" /><circle cx="142" cy="78" r="8" fill="#F6D28B" /><circle cx="236" cy="52" r="12" fill="#34D399" /><path d="M231 52l3.5 3.5 6.5-7" stroke="#102A20" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /><rect x="26" y="20" width="146" height="24" rx="12" fill="rgba(52,211,153,0.2)" /><text x="40" y="36" fill="#34D399" fontSize="10.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">PIN CHECKED IN · DELIVERED</text></>,
};
const SAFETY_ICONS = {
  timer: <><circle cx="14" cy="15.5" r="8.5" stroke="#163A2B" strokeWidth="1.9" fill="rgba(22, 58, 43, 0.05)" /><path d="M11 4.5h6M14 4.5V7M20.2 9.2l1.6-1.6" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" /><path d="M14 11.2v4.3l3 1.9" stroke="#D96B43" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /><circle cx="14" cy="15.5" r="1.4" fill="#D96B43" /></>,
  pin: <><path d="M14 3.5L22.5 7v6.6c0 5.1-3.5 9.6-8.5 11.2-5-1.6-8.5-6.1-8.5-11.2V7L14 3.5Z" stroke="#163A2B" strokeWidth="1.9" fill="rgba(22, 58, 43, 0.05)" strokeLinejoin="round" /><circle cx="11.4" cy="12" r="1.35" fill="#163A2B" /><circle cx="16.6" cy="12" r="1.35" fill="#163A2B" /><circle cx="11.4" cy="16.4" r="1.35" fill="#D96B43" /><circle cx="16.6" cy="16.4" r="1.35" fill="#D96B43" /></>,
  release: <><path d="M21.5 12.2A7.8 7.8 0 0 0 7.4 9.5M6.5 15.8a7.8 7.8 0 0 0 14.1 2.7" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" /><path d="M7.2 6.2v3.6h3.6M20.8 21.8v-3.6h-3.6" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /><path d="M11.4 14.2l1.8 1.8 3.6-3.8" stroke="#D96B43" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" /></>,
};

const mapOrbitProgress = (r) => (r <= 0.12 ? 0 : r < 0.44 ? 0.5 * smoothstep((r - 0.12) / 0.32) : r <= 0.56 ? 0.5 : r < 0.88 ? 0.5 + 0.5 * smoothstep((r - 0.56) / 0.32) : 1);
const mapNightProgress = (r) => (r <= 0.08 ? 0 : r < 0.3 ? (1 / 3) * smoothstep((r - 0.08) / 0.22) : r <= 0.38 ? 1 / 3 : r < 0.62 ? 1 / 3 + (1 / 3) * smoothstep((r - 0.38) / 0.24) : r <= 0.7 ? 2 / 3 : r < 0.92 ? 2 / 3 + (1 / 3) * smoothstep((r - 0.7) / 0.22) : 1);
const progressToNightMinutes = (p) => { const c = clamp01(p); return c <= 1 / 3 ? 45 + c * 15 : c <= 2 / 3 ? 50 + (c - 1 / 3) * 18 : 56 + (c - 2 / 3) * 87; };

function OdometerValue({ value, prefix = "", suffix = "", active, loading }) {
  const [rolled, setRolled] = useState(() => prefersReducedMotion());
  useEffect(() => {
    if (!active || loading || prefersReducedMotion()) return undefined;
    let r2 = 0;
    const r1 = requestAnimationFrame(() => { r2 = requestAnimationFrame(() => setRolled(true)); });
    return () => { cancelAnimationFrame(r1); cancelAnimationFrame(r2); };
  }, [active, loading]);
  if (loading) return <span className="odo-value">--</span>;
  const isRolled = rolled || prefersReducedMotion(), safe = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0, formatted = `${prefix}${safe.toLocaleString()}${suffix}`;
  let order = 0;
  return (
    <span className="odo-value" aria-label={formatted}>
      {Array.from(formatted).map((ch, idx) => ch < "0" || ch > "9" ? <span key={`s-${idx}`} className="odo-static" aria-hidden="true">{ch}</span> : (
        <span key={`d-${idx}`} className="odo-digit" aria-hidden="true">
          <span className="odo-reel" style={{ transform: `translate3d(0, calc(${isRolled ? (Number(ch) === 0 && safe > 0 ? 10 : Number(ch)) : 0} * -1.18em), 0)`, transitionDelay: `${order++ * 75}ms` }}>
            {ODO_DIGITS.map((n, i) => <span key={i} className="odo-cell">{n}</span>)}
          </span>
        </span>
      ))}
    </span>
  );
}

function RollingNumber({ value, prefix = "" }) {
  const formatted = `${prefix}${(Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0).toLocaleString()}`, chars = Array.from(formatted);
  return (
    <span className="roll-num" aria-label={formatted}>
      {chars.map((ch, idx) => ch < "0" || ch > "9" ? <span key={`s-${chars.length - idx}-${ch}`} className="roll-static" aria-hidden="true">{ch}</span> : (
        <span key={`d-${chars.length - idx}`} className="roll-digit" aria-hidden="true">
          <span className="roll-strip" style={{ "--digit": Number(ch) }}>{DIGITS_10.map((d) => <span key={d} className="roll-cell">{d}</span>)}</span>
        </span>
      ))}
    </span>
  );
}

function LiveSnapshotSection({ impact, latestBatch, statsLoading, statsError, statsAuthRequired }) {
  const sectionRef = useRef(null), gridRef = useRef(null);
  const inView = useInViewOnce(sectionRef, 0.18), spotlight = useSpotlight(gridRef, { enableTilt: true });
  const syncScroll = useCallback(() => {
    const node = sectionRef.current; if (!node) return;
    const vh = window.innerHeight || 800;
    node.style.setProperty("--scroll-p", clamp01((vh * 0.98 - node.getBoundingClientRect().top) / (vh * 0.48)).toFixed(4));
  }, []);
  const setFullUnfold = useCallback(() => sectionRef.current?.style.setProperty("--scroll-p", "1"), []);
  useScrollRaf(syncScroll, setFullUnfold);

  const shouldRoll = inView && !statsLoading && !statsError && !statsAuthRequired, decided = impact.traysRescued + impact.traysExpired, rescuePct = decided > 0 ? Math.round((impact.traysRescued / decided) * 100) : 0;
  const tiles = [
    ["Food Rescued & Delivered", "ivory", impact.traysRescued, "", " trays", "Verified delivered batches", ""],
    ["Est. Meals Given", "mint", impact.estimatedMealsGiven, "~", "", `Calculated at ${AVG_MEALS_PER_TRAY} meals / tray`, ""],
    ["Available Right Now", "terracotta", impact.traysOpen, "", " trays", "Ready for atomic pickup", shouldRoll && impact.traysOpen > 0 ? " landing-metric--terracotta-live" : ""],
    ["Food Expired (Unrescued)", "coral", impact.traysExpired, "", " trays", statsLoading || statsAuthRequired ? "" : `~${impact.estimatedMealsLost.toLocaleString()} est. meals lost`, ""],
  ];

  return (
    <section id="live-snapshot" ref={sectionRef} className={`landing-pulse landing-pulse--console${inView ? " landing-pulse--inview" : ""}`} aria-label="Live platform activity">
      <div className="landing-pulse__shimmer" aria-hidden="true" />
      <div className="landing-pulse__head">
        <span className="landing-pulse__title">{statsLoading ? "Fetching live rescue & expiry totals from DynamoDB..." : statsAuthRequired ? "Sign in or launch Demo to load live DynamoDB rescue & expiry totals" : statsError ? "Live database stats temporarily unavailable" : `Live Platform Snapshot · ${impact.totalBatches} recent batches tracked · est. ${AVG_MEALS_PER_TRAY} meals/tray avg`}</span>
        {shouldRoll && decided > 0 && <span className="landing-pulse__ratio mono">{rescuePct}% rescued rate</span>}
      </div>
      <div ref={gridRef} className="landing-pulse__grid" onPointerMove={spotlight.onPointerMove} onPointerLeave={spotlight.onPointerLeave}>
        {tiles.map(([label, color, val, pre, suf, sub, extra], idx) => (
          <div key={label} className={`landing-metric landing-metric--glass${extra}`} style={{ "--tile-idx": idx }}>
            <span className="landing-metric__label">{label}</span>
            <span className={`landing-metric__val landing-metric__val--${color} mono`}><OdometerValue value={val} prefix={pre} suffix={suf} active={shouldRoll} loading={statsLoading || statsAuthRequired} /></span>
            <span className="landing-metric__sub mono">{sub}</span>
          </div>
        ))}
      </div>
      {shouldRoll && decided > 0 && <div className="landing-pulse__bar-wrap" aria-hidden="true"><div className="landing-pulse__bar-fill" style={{ "--rescue-pct": `${rescuePct}%` }} /></div>}
      {latestBatch && (
        <div className={`landing-pulse__latest${inView ? " landing-pulse__latest--visible" : ""}`}>
          <span className="landing-pulse__latest-label">Latest recorded batch:</span>
          <strong className="landing-pulse__latest-food">{latestBatch.foodSummary}</strong>
          <span className={`status-badge status-badge--${latestBatch.status}`}>{formatStatusLabel(latestBatch.status)}</span>
        </div>
      )}
    </section>
  );
}

function HowItWorksSection({ roleTab, onSelectRole }) {
  const stageRef = useRef(null), tablistRef = useRef(null), tabRefs = useRef({}), pillRef = useRef(null), lastIdxRef = useRef(0);
  const [activeIdx, setActiveIdx] = useState(0);
  const pillReady = useSlidingPill(tablistRef, tabRefs, pillRef, roleTab);
  const selectRole = useCallback((next) => { if (next !== roleTab) { onSelectRole(next); lastIdxRef.current = 0; setActiveIdx(0); } }, [onSelectRole, roleTab]);

  const syncStage = useCallback(() => {
    const stage = stageRef.current; if (!stage) return;
    if (window.innerWidth < 860) { stage.style.setProperty("--stage-p", "0"); return; }
    const r = stage.getBoundingClientRect(), p = clamp01((84 - r.top) / Math.max(1, r.height - window.innerHeight * 0.85));
    stage.style.setProperty("--stage-p", p.toFixed(4));
    const next = p < 0.34 ? 0 : p < 0.68 ? 1 : 2;
    if (next !== lastIdxRef.current) { lastIdxRef.current = next; setActiveIdx(next); }
  }, []);
  useScrollRaf(syncStage);

  const onTabKey = (e) => {
    const len = ROLE_TABS.length, idx = ROLE_TABS.findIndex(([id]) => id === roleTab);
    const n = e.key === "ArrowRight" ? (idx + 1) % len : e.key === "ArrowLeft" ? (idx + len - 1) % len : e.key === "Home" ? 0 : e.key === "End" ? len - 1 : -1;
    if (n !== -1) { e.preventDefault(); selectRole(ROLE_TABS[n][0]); tabRefs.current[ROLE_TABS[n][0]]?.focus(); }
  };
  const steps = ROLE_STEPS[roleTab];

  return (
    <section id="how-it-works" ref={stageRef} className="landing-section accordion-stage" aria-label="How it works">
      <div className="accordion-stage__sticky">
        <div className="landing-section__head">
          <div><h2 className="landing-section__title">How It Works</h2><p className="landing-section__sub">Scroll or click any panel to step through the rescue workflow.</p></div>
          <div ref={tablistRef} className={`role-tabs${pillReady ? " role-tabs--ready" : ""}`} role="tablist" aria-label="Workflow role" onKeyDown={onTabKey}>
            <span ref={pillRef} className="role-tabs__pill" aria-hidden="true" />
            {ROLE_TABS.map(([id, label]) => <button key={id} ref={(el) => { tabRefs.current[id] = el; }} id={`role-tab-${id}`} type="button" role="tab" aria-selected={roleTab === id} aria-controls="how-it-works-panel" tabIndex={roleTab === id ? 0 : -1} className={`role-tabs__btn${roleTab === id ? " role-tabs__btn--active" : ""}`} onClick={() => selectRole(id)}>{label}</button>)}
          </div>
        </div>
        <div id="how-it-works-panel" role="tabpanel" aria-labelledby={`role-tab-${roleTab}`} className="img-accordion">
          {steps.map((step, idx) => {
            const isActive = activeIdx === idx;
            return (
              <div key={`${roleTab}-${step.num}`} role="button" tabIndex={0} aria-expanded={isActive} className={`img-acc-panel img-acc-panel--${step.tone}${isActive ? " img-acc-panel--active" : ""}`} onClick={() => setActiveIdx(idx)} onPointerEnter={(e) => { if (e.pointerType !== "touch") setActiveIdx(idx); }} onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setActiveIdx(idx); }
                else if (e.key === "ArrowRight") { e.preventDefault(); setActiveIdx((idx + 1) % steps.length); }
                else if (e.key === "ArrowLeft") { e.preventDefault(); setActiveIdx((idx - 1 + steps.length) % steps.length); }
              }}>
                <img className="img-acc-panel__bg" src={step.bg} alt="" style={{ objectPosition: step.bgPos }} draggable={false} />
                <div className="img-acc-panel__tint" aria-hidden="true" />
                <div className="img-acc-panel__rail" aria-hidden={isActive ? "true" : undefined}><span className="img-acc-badge mono">{step.num}</span><span className="img-acc-panel__vertical-title">{step.shortTitle}</span><span className="img-acc-panel__plus mono">+</span></div>
                <div className="img-acc-panel__body">
                  <div className="img-acc-panel__top"><span className="img-acc-badge img-acc-badge--active mono">{step.num}</span><span className="img-acc-tag mono">{step.tag}</span></div>
                  <div className="img-acc-panel__scene-wrap"><svg className="acc-scene" viewBox="0 0 280 156" fill="none" aria-hidden="true"><rect x="8" y="8" width="264" height="140" rx="14" fill="rgba(16,42,32,0.82)" stroke="rgba(250,248,245,0.22)" />{ACC_SCENES[step.scene]}</svg></div>
                  <div className="img-acc-panel__copy"><h3 className="img-acc-panel__title">{step.title}</h3><p className="img-acc-panel__desc">{step.desc}</p></div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="accordion-progress" aria-hidden="true">
          <div className="accordion-progress__track"><div className="accordion-progress__fill" /></div>
          <div className="accordion-progress__labels mono">{steps.map((s, idx) => <button key={s.num} type="button" tabIndex={-1} className={`accordion-progress__step${activeIdx === idx ? " accordion-progress__step--active" : ""}`} onClick={() => setActiveIdx(idx)}>{s.num} · {s.shortTitle}</button>)}</div>
        </div>
      </div>
    </section>
  );
}

function EventEstimatorSection({ eventType, onSelectEventType, guests, onChangeGuests, estimate, onEnterApp }) {
  const radioGroupRef = useRef(null), radioRefs = useRef({}), radioPillRef = useRef(null);
  const sliderWrapRef = useRef(null), floatingPillRef = useRef(null), outputsRef = useRef(null);
  const dragRef = useRef({ active: false, lastX: 0, lastGuests: guests, timer: 0 });
  const radioPillReady = useSlidingPill(radioGroupRef, radioRefs, radioPillRef, eventType, EVENT_EDGE_IDS);
  const spotlight = useSpotlight(outputsRef, { useGlowVar: true });

  useEffect(() => () => { if (dragRef.current.timer) window.clearTimeout(dragRef.current.timer); }, []);
  const applyTilt = useCallback((deg) => {
    if (prefersReducedMotion() || !floatingPillRef.current) return;
    const c = clamp(deg, -12, 12);
    floatingPillRef.current.style.setProperty("--thumb-tilt", `${c.toFixed(2)}deg`);
    if (dragRef.current.timer) window.clearTimeout(dragRef.current.timer);
    if (c !== 0) dragRef.current.timer = window.setTimeout(() => { floatingPillRef.current?.style.setProperty("--thumb-tilt", "0deg"); dragRef.current.timer = 0; }, 90);
  }, []);
  const endDrag = useCallback(() => {
    dragRef.current.active = false; sliderWrapRef.current?.removeAttribute("data-dragging");
    if (dragRef.current.timer) { window.clearTimeout(dragRef.current.timer); dragRef.current.timer = 0; }
    floatingPillRef.current?.style.setProperty("--thumb-tilt", "0deg");
  }, []);
  const onRadioKey = (e) => {
    const len = EVENT_TYPES.length, idx = EVENT_TYPES.findIndex((t) => t.id === eventType);
    const n = e.key === "ArrowRight" || e.key === "ArrowDown" ? (idx + 1) % len : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (idx + len - 1) % len : e.key === "Home" ? 0 : e.key === "End" ? len - 1 : -1;
    if (n !== -1) { e.preventDefault(); onSelectEventType(EVENT_TYPES[n].id); radioRefs.current[EVENT_TYPES[n].id]?.focus(); }
  };

  const pct = ((guests - MIN_GUESTS) / (MAX_GUESTS - MIN_GUESTS)) * 100, activeEvent = EVENT_TYPES.find((t) => t.id === eventType) || EVENT_TYPES[0];
  const guestsLabel = guests >= MAX_GUESTS ? "1,000+" : guests.toLocaleString();
  const visibleTrays = Math.min(estimate.surplusTrays, MAX_VISIBLE_TRAYS), overflowTrays = Math.max(0, estimate.surplusTrays - MAX_VISIBLE_TRAYS);
  const vols = Math.max(1, Math.ceil(estimate.surplusTrays / 4)), carKm = Math.round(estimate.co2Kg / 0.21);

  return (
    <section id="surplus-estimator" className="landing-section" aria-label="Event waste estimator">
      <div className="landing-calc">
        <div className="landing-calc__top">
          <div className="landing-calc__controls">
            <h2 className="landing-section__title">Event Surplus Estimator</h2>
            <p className="landing-section__sub">Estimate typical post-event surplus from guest count (illustrative catering averages).</p>
            <div ref={radioGroupRef} className={`event-radios${radioPillReady ? " event-radios--ready" : ""}`} role="radiogroup" aria-label="Event type" onKeyDown={onRadioKey}>
              <span ref={radioPillRef} className="event-radios__pill" aria-hidden="true" />
              {EVENT_TYPES.map((t) => <button key={t.id} ref={(el) => { radioRefs.current[t.id] = el; }} type="button" role="radio" aria-checked={eventType === t.id} tabIndex={eventType === t.id ? 0 : -1} className={`event-radios__btn${eventType === t.id ? " event-radios__btn--active" : ""}`} onClick={() => onSelectEventType(t.id)}>{t.label}</button>)}
            </div>
            <div ref={sliderWrapRef} className="calc-slider" style={{ "--pct": pct.toFixed(4) }}>
              <div className="calc-slider__head"><label htmlFor="estimator-guest-slider" className="calc-slider__label">Guest count</label><span className="calc-slider__range-hint mono">50 – 1,000+</span></div>
              <div className="calc-slider__track-area">
                <div ref={floatingPillRef} className="calc-slider__pill mono" aria-hidden="true">{guestsLabel} guests</div>
                <input id="estimator-guest-slider" type="range" className="calc-slider__input" min={MIN_GUESTS} max={MAX_GUESTS} step={GUEST_STEP} value={guests} aria-label="Guest count" aria-valuetext={`${guestsLabel} guests`}
                  onChange={(e) => { const next = Number(e.target.value); if (!dragRef.current.active && next !== dragRef.current.lastGuests) applyTilt(next > dragRef.current.lastGuests ? 6 : -6); dragRef.current.lastGuests = next; onChangeGuests(next); }}
                  onPointerDown={(e) => { dragRef.current.active = true; dragRef.current.lastX = e.clientX; sliderWrapRef.current?.setAttribute("data-dragging", "true"); }}
                  onPointerMove={(e) => { if (!dragRef.current.active) return; const dx = e.clientX - dragRef.current.lastX; dragRef.current.lastX = e.clientX; if (Math.abs(dx) > 0.4) applyTilt(dx * 1.15); }}
                  onPointerUp={endDrag} onPointerCancel={endDrag} onBlur={endDrag} />
              </div>
              <div className="calc-slider__ticks mono" aria-hidden="true">
                {ESTIMATOR_TICKS.map(([val, lbl], idx) => <span key={val} className={`calc-slider__tick${idx === 0 ? " calc-slider__tick--start" : idx === ESTIMATOR_TICKS.length - 1 ? " calc-slider__tick--end" : ""}`} style={{ "--tick-pct": (((val - MIN_GUESTS) / (MAX_GUESTS - MIN_GUESTS)) * 100).toFixed(4) }}><span className="calc-slider__tick-mark" /><span>{lbl}</span></span>)}
              </div>
            </div>
          </div>
          <div className="landing-calc__right">
            <div ref={outputsRef} className="calc-outputs" onPointerMove={spotlight.onPointerMove} onPointerLeave={spotlight.onPointerLeave}>
              {[["Est. Surplus Trays", "", estimate.surplusTrays, "", pluralizeTrays(estimate.surplusTrays)], ["Est. Meals Rescuable", " calc-out-card__num--emerald", estimate.surplusMeals, "~", "meals"], ["Est. CO₂e Avoided", " calc-out-card__num--forest", estimate.co2Kg, "~", "kg"]].map(([lbl, mod, val, pre, unit]) => (
                <div key={lbl} className="calc-out-card"><span className="calc-out-card__label">{lbl}</span><div className="calc-out-card__row"><span className={`calc-out-card__num${mod} mono`}><RollingNumber value={val} prefix={pre} /></span><span className="calc-out-card__unit">{unit}</span></div></div>
              ))}
            </div>
            <div className="calc-trays-stack" aria-label={`Visual estimate: ${estimate.surplusTrays} catering ${pluralizeTrays(estimate.surplusTrays)}`}>
              <span className="calc-trays-stack__caption mono">Tray footprint</span>
              <div className="calc-trays-stack__icons">
                {Array.from({ length: visibleTrays }, (_, i) => <span key={i} className="calc-tray-wrap"><svg className="calc-tray-icon" width="22" height="16" viewBox="0 0 22 16" fill="none" aria-hidden="true"><path d="M7.5 3.2c0-.9.6-1.4.6-2.2M11 3.2c0-.9.6-1.4.6-2.2M14.5 3.2c0-.9.6-1.4.6-2.2" stroke="#D96B43" strokeWidth="1.3" strokeLinecap="round" /><rect x="2" y="5.2" width="18" height="2.4" rx="1.2" fill="#163A2B" /><path d="M3.4 7.6h15.2l-1.3 5.2a1.6 1.6 0 0 1-1.55 1.2H6.25a1.6 1.6 0 0 1-1.55-1.2L3.4 7.6Z" fill="rgba(22, 58, 43, 0.14)" stroke="#163A2B" strokeWidth="1.4" strokeLinejoin="round" /><line x1="7" y1="10.6" x2="15" y2="10.6" stroke="#D96B43" strokeWidth="1.2" strokeLinecap="round" opacity="0.85" /></svg></span>)}
                {overflowTrays > 0 && <span className="calc-trays-stack__more mono">+{overflowTrays} more trays</span>}
              </div>
            </div>
          </div>
        </div>
        <div className="landing-calc__footer">
          <div className="calc-translation">
            <span className="calc-translation__item"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg><span>Needs <strong className="mono">{vols === 1 ? "1 volunteer" : `~${vols} volunteers`}</strong> to clear</span></span>
            <span className="calc-translation__sep" aria-hidden="true">·</span>
            <span className="calc-translation__item"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 17h14M6 17l1.2-5.2A2 2 0 0 1 9.15 10h5.7a2 2 0 0 1 1.95 1.8L18 17M7.5 17a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm9 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" /></svg><span>Equivalent to <strong className="mono">~{carKm.toLocaleString()} km</strong> of car emissions avoided</span></span>
          </div>
          <button type="button" className="calc-cta-bridge" onClick={() => onEnterApp("host")}><span>Hosting a ~{guestsLabel}-guest {activeEvent.ctaLabel}? Open Host Portal</span><span className="calc-cta-bridge__arrow" aria-hidden="true">→</span></button>
        </div>
        <p className="landing-calc__note">Estimates assume {Math.round(estimate.surplusRate * 100)}% catered surplus, {AVG_MEALS_PER_TRAY} meals/tray, 0.35 kg/meal, and 2.5 kg CO₂e/kg food waste.</p>
      </div>
    </section>
  );
}

function SafetyOrbitSection() {
  const runwayRef = useRef(null), stageRef = useRef(null), trackRef = useRef(null), ringRef = useRef(null), cardsRef = useRef([]), activeIdxRef = useRef(0);
  const [activeIdx, setActiveIdx] = useState(0);
  const clearRef = useRef(() => {
    for (const c of cardsRef.current) if (c) { c.style.removeProperty("transform"); c.style.removeProperty("opacity"); c.style.removeProperty("z-index"); c.removeAttribute("data-centered"); }
    ringRef.current?.style.removeProperty("transform");
  });
  const renderRef = useRef((progress) => {
    const stage = stageRef.current; if (!stage) return;
    const radiusX = clamp((stage.clientWidth || 1100) * 0.34, 290, 440), theta = progress * 240;
    if (ringRef.current) ringRef.current.style.transform = `rotate(${(theta * 0.6).toFixed(2)}deg)`;
    let bestIdx = 0, bestDepth = -1;
    SAFETY_PILLARS.forEach((p, i) => {
      const card = cardsRef.current[i]; if (!card) return;
      const a = ((p.baseAngle - theta) * Math.PI) / 180, sinA = Math.sin(a), cosA = Math.cos(a), d01 = (cosA + 1) / 2;
      card.style.transform = `translate3d(${(sinA * radiusX).toFixed(2)}px, ${(cosA * 24).toFixed(2)}px, ${(cosA * 190).toFixed(2)}px) rotateY(${(-sinA * 24).toFixed(2)}deg) scale(${(0.78 + d01 * 0.22).toFixed(4)})`;
      card.style.opacity = (0.25 + d01 ** 0.25 * 0.75).toFixed(3); card.style.zIndex = String(Math.round(d01 * 30));
      if (d01 > 0.85) card.setAttribute("data-centered", "true"); else card.removeAttribute("data-centered");
      if (d01 > bestDepth) { bestDepth = d01; bestIdx = i; }
    });
    if (bestIdx !== activeIdxRef.current) { activeIdxRef.current = bestIdx; setActiveIdx(bestIdx); }
  });
  useRunwayLerp(runwayRef, mapOrbitProgress, renderRef, clearRef);

  const focusCard = (idx) => {
    if (window.innerWidth < 900 || prefersReducedMotion()) {
      activeIdxRef.current = idx; setActiveIdx(idx);
      if (window.innerWidth < 900) cardsRef.current[idx]?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", inline: "center", block: "nearest" });
      return;
    }
    const r = runwayRef.current; if (!r) return;
    window.scrollTo({ top: r.getBoundingClientRect().top + window.scrollY + SAFETY_PILLARS[idx].scrollStop * Math.max(0, r.offsetHeight - window.innerHeight), behavior: "smooth" });
  };
  const onTrackScroll = () => {
    if (window.innerWidth >= 900 || !trackRef.current) return;
    const center = trackRef.current.scrollLeft + trackRef.current.clientWidth / 2;
    let closest = 0, minDist = Infinity;
    cardsRef.current.forEach((c, i) => { if (!c) return; const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - center); if (d < minDist) { minDist = d; closest = i; } });
    if (closest !== activeIdxRef.current) { activeIdxRef.current = closest; setActiveIdx(closest); }
  };

  return (
    <section id="safety-controls" ref={runwayRef} className="orbital-runway" aria-label="Food safety and trust">
      <div className="orbital-sticky">
        <div className="orbital-head"><h2 className="landing-section__title">Food Safety & Handoff Controls</h2><p className="landing-section__sub">Built-in serverless guardrails enforced in DynamoDB and AWS Step Functions.</p></div>
        <div ref={stageRef} className="orbital-stage">
          <svg className="orbital-ellipse" viewBox="0 0 920 220" fill="none" aria-hidden="true"><ellipse cx="460" cy="110" rx="410" ry="72" stroke="#D6CFC4" strokeWidth="1.5" strokeDasharray="4 6" opacity="0.65" /></svg>
          <div className="orbital-core" aria-hidden="true">
            <div className="orbital-core__halo" />
            <svg ref={ringRef} className="orbital-core__ring" viewBox="0 0 164 164" fill="none"><circle cx="82" cy="82" r="75" stroke="#D6CFC4" strokeWidth="1.25" strokeDasharray="4 6" /><circle cx="82" cy="7" r="3" fill="#D96B43" /><circle cx="146.95" cy="119.5" r="2.6" fill="#163A2B" opacity="0.65" /><circle cx="17.05" cy="119.5" r="2.6" fill="#163A2B" opacity="0.65" /></svg>
            <div className="orbital-core__medallion"><svg width="44" height="44" viewBox="0 0 44 44" fill="none"><path d="M22 5L35 10.2v10.2c0 8.2-5.4 15.1-13 17.6-7.6-2.5-13-9.4-13-17.6V10.2L22 5Z" stroke="#163A2B" strokeWidth="2.1" fill="rgba(22, 58, 43, 0.06)" strokeLinejoin="round" /><rect x="16.5" y="20" width="11" height="8.5" rx="2.2" stroke="#163A2B" strokeWidth="1.9" fill="#FAF8F5" /><path d="M19 20v-2.4a3 3 0 0 1 6 0V20" stroke="#163A2B" strokeWidth="1.9" strokeLinecap="round" /><circle cx="22" cy="24.2" r="1.5" fill="#D96B43" /></svg></div>
          </div>
          <div ref={trackRef} className="orbital-cards" onScroll={onTrackScroll}>
            {SAFETY_PILLARS.map((p, idx) => (
              <article key={p.id} ref={(el) => { cardsRef.current[idx] = el; }} className="orbital-card" onClick={() => activeIdx !== idx && focusCard(idx)}>
                <div className="orbital-card__top"><span className="orbital-card__tag mono">{p.tag}</span><span className="orbital-card__icon"><svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">{SAFETY_ICONS[p.id]}</svg></span></div>
                <div className="orbital-card__body"><h3 className="orbital-card__title">{p.title}</h3><p className="orbital-card__text">{p.desc}</p></div>
                <div className="orbital-card__status mono"><span className="orbital-card__status-dot" aria-hidden="true" /><span>{p.status}</span></div>
              </article>
            ))}
          </div>
        </div>
        <div className="orbital-nav" role="tablist" aria-label="Food safety guardrails">{SAFETY_PILLARS.map((p, idx) => <button key={p.id} type="button" role="tab" aria-selected={activeIdx === idx} className={`orbital-pill mono${activeIdx === idx ? " orbital-pill--active" : ""}`} onClick={() => focusCard(idx)}>{p.pillLabel}</button>)}</div>
      </div>
    </section>
  );
}

function SingleNightSection({ onEnterApp }) {
  const runwayRef = useRef(null), barFillRef = useRef(null), cardsRef = useRef([]), lastMinsRef = useRef(45), activeIdxRef = useRef(0);
  const [displayMins, setDisplayMins] = useState(45), [activeIdx, setActiveIdx] = useState(0);

  const clearRef = useRef(() => {
    for (const c of cardsRef.current) if (c) { c.style.removeProperty("transform"); c.style.removeProperty("opacity"); c.style.removeProperty("z-index"); c.style.removeProperty("pointer-events"); c.removeAttribute("data-centered"); }
    if (barFillRef.current) barFillRef.current.style.transform = `scaleX(${((lastMinsRef.current - 45) / 40).toFixed(4)})`;
  });
  const renderRef = useRef((progress) => {
    const theta = progress * 270, rawMins = progressToNightMinutes(progress), rounded = Math.round(rawMins);
    if (barFillRef.current) barFillRef.current.style.transform = `scaleX(${clamp01((rawMins - 45) / 40).toFixed(4)})`;
    if (rounded !== lastMinsRef.current) { lastMinsRef.current = rounded; setDisplayMins(rounded); }
    let bestIdx = 0, bestCos = -2;
    NIGHT_STEPS.forEach((step, i) => {
      const card = cardsRef.current[i]; if (!card) return;
      const a = ((step.baseAngle - theta) * Math.PI) / 180, sinA = Math.sin(a), cosA = Math.cos(a), d01 = (cosA + 1) / 2;
      const op = cosA >= 0 ? 0.48 + cosA * 0.52 : Math.max(0, 0.48 * (1 + cosA / 0.42));
      card.style.transform = `translate3d(0, ${(sinA * 195).toFixed(2)}px, ${(cosA * 180).toFixed(2)}px) rotateX(${(-sinA * 24).toFixed(2)}deg) scale(${(0.8 + d01 * 0.2).toFixed(4)})`;
      card.style.opacity = op.toFixed(3); card.style.zIndex = String(Math.round(d01 * 30)); card.style.pointerEvents = op < 0.2 ? "none" : "auto";
      if (cosA > 0.85) card.setAttribute("data-centered", "true"); else card.removeAttribute("data-centered");
      if (cosA > bestCos) { bestCos = cosA; bestIdx = i; }
    });
    if (bestIdx !== activeIdxRef.current) { activeIdxRef.current = bestIdx; setActiveIdx(bestIdx); }
  });
  const setupExtraRef = useRef(() => {
    if (typeof IntersectionObserver === "undefined") return undefined;
    const mob = new IntersectionObserver((entries) => {
      if (window.innerWidth >= 900 || prefersReducedMotion()) return;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const idx = Number(e.target.getAttribute("data-step-idx"));
        if (!Number.isFinite(idx) || idx === activeIdxRef.current) continue;
        const mins = NIGHT_STEPS[idx].mins;
        activeIdxRef.current = idx; lastMinsRef.current = mins; setActiveIdx(idx); setDisplayMins(mins);
        if (barFillRef.current) barFillRef.current.style.transform = `scaleX(${((mins - 45) / 40).toFixed(4)})`;
      }
    }, { rootMargin: "-32% 0px -48% 0px", threshold: 0.1 });
    cardsRef.current.forEach((c) => c && mob.observe(c));
    return () => mob.disconnect();
  });
  useRunwayLerp(runwayRef, mapNightProgress, renderRef, clearRef, setupExtraRef);

  const focusStep = (idx) => {
    if (window.innerWidth < 900 || prefersReducedMotion()) {
      const mins = NIGHT_STEPS[idx].mins;
      activeIdxRef.current = idx; lastMinsRef.current = mins; setActiveIdx(idx); setDisplayMins(mins);
      if (barFillRef.current) barFillRef.current.style.transform = `scaleX(${((mins - 45) / 40).toFixed(4)})`;
      cardsRef.current[idx]?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
      return;
    }
    const r = runwayRef.current; if (!r) return;
    window.scrollTo({ top: r.getBoundingClientRect().top + window.scrollY + NIGHT_STEPS[idx].scrollStop * Math.max(0, r.offsetHeight - window.innerHeight), behavior: "smooth" });
  };

  const hour = 10 + Math.floor(displayMins / 60), minute = displayMins % 60;
  const elapsedLabel = `+${String(Math.max(0, displayMins - 45)).padStart(2, "0")} min`, formattedClock = `${hour}:${String(minute).padStart(2, "0")} PM`;
  const renderClockDigit = (digit, key) => <span key={key} className="clock-digit" aria-hidden="true"><span className="clock-digit__strip" style={{ "--digit": digit }}>{DIGITS_10.map((d) => <span key={d} className="clock-digit__cell">{d}</span>)}</span></span>;

  return (
    <section id="night-walkthrough" ref={runwayRef} className="night-runway" aria-label="Example single-night rescue walkthrough">
      <div className="night-sticky">
        <div className="night-split">
          <div className="night-left">
            <div className="night-head"><span className="landing-eyebrow">Example Walkthrough</span><h2 className="landing-section__title">How a single night plays out</h2></div>
            <div className="night-mobile-clock mono" aria-hidden="true"><strong className="night-mobile-clock__time">{formattedClock}</strong><span className="night-mobile-clock__sep">·</span><span className="night-mobile-clock__elapsed">{elapsedLabel}</span></div>
            <div className="night-clock">
              <div className="night-clock__top"><span className="night-clock__live mono"><span>LIVE RESCUE TIMELINE</span></span><span className="night-clock__elapsed mono">{elapsedLabel}</span></div>
              <div className="night-clock__readout mono" aria-label={formattedClock}>
                {renderClockDigit(Math.floor(hour / 10), "h1")}{renderClockDigit(hour % 10, "h2")}
                <span className="night-clock__colon" aria-hidden="true">:</span>
                {renderClockDigit(Math.floor(minute / 10), "m1")}{renderClockDigit(minute % 10, "m2")}
                <sup className="night-clock__ampm">PM</sup>
              </div>
              <div className="night-clock__static-range mono">10:45 PM — 11:25 PM · 40 min rescue</div>
              <div className="night-clock__rail"><div className="night-clock__rail-track"><div ref={barFillRef} className="night-clock__rail-fill" /></div><span className="night-clock__caption">40 mins from buffet close to hot meals delivered</span></div>
            </div>
            <div className="night-chips" role="tablist" aria-label="Walkthrough timestamps">{NIGHT_STEPS.map((s, idx) => <button key={s.id} type="button" role="tab" aria-selected={activeIdx === idx} className={`night-chip mono${activeIdx === idx ? " night-chip--active" : ""}`} onClick={() => focusStep(idx)}>{s.time}</button>)}</div>
            <button type="button" className="night-portal-cta" onClick={() => onEnterApp("host")}><span>Open Host Portal</span><span className="night-portal-cta__arrow" aria-hidden="true">→</span></button>
          </div>
          <div className="night-drum">
            <svg className="night-drum__arc" viewBox="0 0 120 520" fill="none" aria-hidden="true"><path d="M22 18 C108 135, 108 385, 22 502" stroke="#D6CFC4" strokeWidth="1.5" strokeDasharray="4 6" opacity="0.65" /></svg>
            <div className="night-drum__fade night-drum__fade--top" aria-hidden="true" /><div className="night-drum__fade night-drum__fade--bottom" aria-hidden="true" />
            <div className="night-drum__cards">
              {NIGHT_STEPS.map((s, idx) => (
                <article key={s.id} ref={(el) => { cardsRef.current[idx] = el; }} data-step-idx={idx} className={`night-card${activeIdx === idx ? " night-card--mobile-active" : ""}`} onClick={() => activeIdx !== idx && focusStep(idx)}>
                  <div className="night-card__top"><span className="night-card__time mono">{s.time}</span><span className="night-card__step mono">{s.stepLabel}</span></div>
                  <h3 className="night-card__title">{s.title}</h3><p className="night-card__desc">{s.desc}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

let landingSnapshotPromise = null;
const fetchLandingSnapshotOnce = () => {
  if (!landingSnapshotPromise) {
    landingSnapshotPromise = fetchBatches({ includeHostFields: false, limit: 100 }).then((res) => {
      if (!res.ok) landingSnapshotPromise = null;
      return res;
    });
  }
  return landingSnapshotPromise;
};

function HeroPreviewCard({ liveBatch, nowMs, onEnterApp }) {
  const [sampleExpiresAt] = useState(() => Date.now() + 90 * 60 * 1000), [previewOpen, setPreviewOpen] = useState(false), [previewQty, setPreviewQty] = useState(4);
  const batch = liveBatch || SAMPLE_PREVIEW_BATCH, remainingMs = Math.max(0, (liveBatch?.expiresAt ?? sampleExpiresAt) - nowMs);
  const firstDish = batch.itemsList?.[0], maxQty = Math.max(1, Number(firstDish?.traysAvailable || batch.traysAvailable || 1)), clampedQty = Math.min(previewQty, maxQty);
  const estMeals = Number(batch.traysAvailable || batch.traysTotal || 0) * AVG_MEALS_PER_TRAY;

  return (
    <div className="landing-preview-card">
      <div className="landing-preview-card__top"><span className="status-badge status-badge--OPEN">{liveBatch ? "Live Open Batch" : "Interactive Sample Preview"}</span><span className="landing-preview-card__timer mono">{formatCountdown(remainingMs)} left</span></div>
      <h3 className="landing-preview-card__venue">{batch.venueName}</h3>
      <p className="landing-preview-card__loc">{batch.location || "GPS coordinates pinned on dispatch map"}</p>
      <div className="landing-preview-card__dishes">{(batch.itemsList || []).slice(0, 3).map((d) => <div key={d.itemId} className="landing-preview-dish"><span>{d.name}</span><span className="mono">{d.traysAvailable}/{d.traysTotal} left</span></div>)}</div>
      <div className="landing-preview-card__meta"><span className="mono">~{estMeals} est. meals</span><span className="mono">4-Digit PIN Handoff</span></div>
      {!previewOpen ? <button type="button" className="btn btn-primary" style={{ width: "100%" }} onClick={() => setPreviewOpen(true)}>Preview Claim Flow</button> : (
        <div className="landing-preview-flow">
          <div className="landing-preview-flow__row">
            <span>{firstDish?.name || "Surplus trays"}</span>
            <div className="qty-stepper">
              <button type="button" className="qty-stepper__btn" onClick={() => setPreviewQty((q) => Math.max(1, q - 1))} disabled={clampedQty <= 1} aria-label="Decrease preview trays">-</button>
              <span className="qty-stepper__val">{clampedQty}</span>
              <button type="button" className="qty-stepper__btn" onClick={() => setPreviewQty((q) => Math.min(maxQty, q + 1))} disabled={clampedQty >= maxQty} aria-label="Increase preview trays">+</button>
            </div>
          </div>
          <p className="landing-preview-flow__hint">Reserves {clampedQty} {pluralizeTrays(clampedQty)} (~{clampedQty * AVG_MEALS_PER_TRAY} est. meals) atomically with a 15-min check-in timer.</p>
          <div className="batch-actions"><button type="button" className="btn btn-emerald btn-sm" onClick={() => onEnterApp("volunteer")}>Open Live Dispatch</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setPreviewOpen(false)}>Close</button></div>
        </div>
      )}
    </div>
  );
}

export default function LandingPage({ showDemoEntry = false, demoToolsEnabled = false, demoLoading = false, onOpenAuth, onEnterDemo, onEnterApp }) {
  const [hasSession] = useState(() => Boolean(loadSession()));
  const [batches, setBatches] = useState([]), [statsLoading, setStatsLoading] = useState(hasSession), [statsError, setStatsError] = useState(false), [statsAuthRequired, setStatsAuthRequired] = useState(!hasSession);
  const [clockOffsetMs, setClockOffsetMs] = useState(0), [localNowMs, setLocalNowMs] = useState(() => Date.now());
  const [roleTab, setRoleTab] = useState("host"), [eventType, setEventType] = useState("wedding"), [guests, setGuests] = useState(300);
  const [faqPersona, setFaqPersona] = useState("host"), [openFaqIdx, setOpenFaqIdx] = useState(0);

  useEffect(() => {
    if (!hasSession) return undefined;
    let active = true;
    fetchLandingSnapshotOnce().then((res) => {
      if (!active) return;
      setStatsLoading(false);
      if (res.ok && Array.isArray(res.data?.batches)) { setBatches(res.data.batches); setClockOffsetMs(computeClockOffset(res.data.serverTime)); setStatsError(false); setStatsAuthRequired(false); }
      else if (res.status === 401) setStatsAuthRequired(true);
      else setStatsError(true);
    });
    return () => { active = false; };
  }, [hasSession]);
  useEffect(() => { const id = window.setInterval(() => setLocalNowMs(Date.now()), MS_PER_SECOND); return () => window.clearInterval(id); }, []);

  const impact = useMemo(() => computeLandingImpact(batches), [batches]), estimate = useMemo(() => estimateEventWaste({ eventType, guests }), [eventType, guests]);
  const showDemo = Boolean(showDemoEntry || demoToolsEnabled);

  return (
    <div className="app-shell">
      <BeforeAfterHero showDemoEntry={showDemo} demoLoading={demoLoading} onOpenAuth={onOpenAuth} onEnterDemo={onEnterDemo} onEnterApp={onEnterApp} />
      <main className="landing-main">
        <LiveSnapshotSection impact={impact} latestBatch={impact.recentBatches[0] || null} statsLoading={statsLoading} statsError={statsError} statsAuthRequired={statsAuthRequired} />
        <HowItWorksSection roleTab={roleTab} onSelectRole={setRoleTab} />
        <EventEstimatorSection eventType={eventType} onSelectEventType={setEventType} guests={guests} onChangeGuests={setGuests} estimate={estimate} onEnterApp={onEnterApp} />
        <SafetyOrbitSection />
        <SingleNightSection onEnterApp={onEnterApp} />
        <SpatialDispatchShowcase />
        <section className="landing-section" aria-label="Platform highlights">
          <div className="landing-bento">
            <HeroPreviewCard liveBatch={impact.openBatch} nowMs={localNowMs + clockOffsetMs} onEnterApp={onEnterApp} />
            <div className="landing-bento__stack">
              <div className="landing-card"><span className="landing-eyebrow">Zero Double-Claims</span><h3 className="landing-card__title">Atomic partial inventory</h3><p className="landing-card__text">Pre-read-free DynamoDB conditional writes ensure dish quantities never go negative—even when multiple volunteers claim simultaneously.</p></div>
              <div className="landing-card"><span className="landing-eyebrow">Built to Stay Open</span><h3 className="landing-card__title">Zero commission · Serverless</h3><p className="landing-card__text">Designed on free-tier serverless infrastructure (HTTP API, Lambda, DynamoDB, Step Functions, SNS Email) with zero platform fees.</p></div>
            </div>
          </div>
        </section>
        <section id="common-questions" className="landing-section" aria-label="Frequently asked questions">
          <div className="landing-section__head">
            <h2 className="landing-section__title">Common Questions</h2>
            <div className="filter-pills" role="tablist" aria-label="FAQ persona">
              {[["host", "Event Hosts"], ["volunteer", "Volunteers & NGOs"]].map(([id, lbl]) => <button key={id} type="button" role="tab" aria-selected={faqPersona === id} className={`filter-pill ${faqPersona === id ? "filter-pill--active" : ""}`} onClick={() => { setFaqPersona(id); setOpenFaqIdx(0); }}>{lbl}</button>)}
            </div>
          </div>
          <div className="landing-faq-list">
            {FAQS[faqPersona].map(([q, a], idx) => <div key={q} className="landing-faq-item"><button type="button" className="landing-faq-btn" aria-expanded={openFaqIdx === idx} onClick={() => setOpenFaqIdx(openFaqIdx === idx ? -1 : idx)}><span>{q}</span><span className="mono">{openFaqIdx === idx ? "-" : "+"}</span></button>{openFaqIdx === idx && <p className="landing-faq-ans">{a}</p>}</div>)}
          </div>
        </section>
      </main>
      <LandingFooter onEnterApp={onEnterApp} />
    </div>
  );
}
