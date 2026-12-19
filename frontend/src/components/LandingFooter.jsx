import { useCallback, useEffect, useRef } from "react";
import { BrandMark } from "./TopBar.jsx";

const EXPLORE_LINKS = [
  ["live-snapshot", "Live Snapshot"],
  ["how-it-works", "How It Works"],
  ["surplus-estimator", "Surplus Estimator"],
  ["safety-controls", "Safety Controls"],
  ["night-walkthrough", "Night Walkthrough"],
  ["common-questions", "Common Questions"],
];

const STICKERS = [
  { id: "tray", label: "Hot and untouched catering tray sticker", w: 138, h: 92, tidyRot: -6 },
  { id: "pin-ticket", label: "Host Gate PIN 4829 ticket sticker", w: 134, h: 80, tidyRot: 5 },
  { id: "ttl-stamp", label: "90 minute auto-expiring safety window stamp", w: 102, h: 102, tidyRot: -9 },
  { id: "zero-waste-seal", label: "Zero Waste Rescue scalloped seal", w: 106, h: 106, tidyRot: 8 },
  { id: "gps-pin", label: "6-decimal GPS route pin sticker", w: 132, h: 74, tidyRot: -4 },
  { id: "meals-chit", label: "15 meals per tray kitchen chit sticker", w: 132, h: 84, tidyRot: 7 },
  { id: "zero-fees", label: "0 percent fees open rubber stamp sticker", w: 136, h: 72, tidyRot: -8 },
  { id: "atomic-split", label: "Atomic split 0 conflicts pill sticker", w: 146, h: 68, tidyRot: 4 },
];

const PAD = 12;
const TOP_CONTROL_CLEARANCE = 52;
const FRICTION = 0.91;
const BOUNCE = -0.42;
const STOP_SPEED = 0.15;
const MAX_THROW_SPEED = 34;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

function getBaseScale(trayWidth) {
  if (trayWidth < 500) return 0.7;
  if (trayWidth < 820) return 0.84;
  return 1;
}

function computeTidyPositions(trayW, trayH, baseScale) {
  const isCompact = trayW < 820;
  const cols = isCompact ? 4 : 8;
  const usableW = Math.max(120, trayW - PAD * 2);
  const topY = Math.min(TOP_CONTROL_CLEARANCE, trayH * 0.24);
  const usableH = Math.max(60, trayH - topY - PAD);

  return STICKERS.map((st, idx) => {
    const halfW = (st.w * baseScale) / 2;
    const halfH = (st.h * baseScale) / 2;
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cellW = usableW / cols;
    const rawCx = PAD + col * cellW + cellW / 2;
    let rawCy;
    if (isCompact) {
      const rowH = usableH / 2;
      rawCy = topY + row * rowH + rowH / 2;
    } else {
      const waveFrac = idx % 2 === 0 ? 0.34 : 0.68;
      rawCy = topY + waveFrac * usableH;
    }
    const minCx = PAD + halfW;
    const maxCx = Math.max(minCx, trayW - PAD - halfW);
    const minCy = topY + halfH;
    const maxCy = Math.max(minCy, trayH - PAD - halfH);
    return {
      cx: clamp(rawCx, minCx, maxCx),
      cy: clamp(rawCy, minCy, maxCy),
      rot: st.tidyRot,
    };
  });
}

function computeScatteredPositions(trayW, trayH, baseScale, jitterSeed = 0) {
  const tidy = computeTidyPositions(trayW, trayH, baseScale);
  const topY = Math.min(TOP_CONTROL_CLEARANCE, trayH * 0.24);
  return STICKERS.map((st, idx) => {
    const halfW = (st.w * baseScale) / 2;
    const halfH = (st.h * baseScale) / 2;
    const minCx = PAD + halfW;
    const maxCx = Math.max(minCx, trayW - PAD - halfW);
    const minCy = topY + halfH;
    const maxCy = Math.max(minCy, trayH - PAD - halfH);
    if (jitterSeed === 0) {
      const offsetX = ((idx % 3) - 1) * 10;
      const offsetY = idx % 2 === 0 ? -8 : 10;
      return {
        cx: clamp(tidy[idx].cx + offsetX, minCx, maxCx),
        cy: clamp(tidy[idx].cy + offsetY, minCy, maxCy),
        rot: st.tidyRot,
      };
    }
    const cols = trayW < 820 ? 4 : 8;
    const cellW = Math.max(40, (trayW - PAD * 2) / cols);
    const col = (idx + jitterSeed) % cols;
    const rcx = PAD + col * cellW + cellW * (0.2 + Math.random() * 0.6);
    const rcy = minCy + Math.random() * Math.max(1, maxCy - minCy);
    return {
      cx: clamp(rcx, minCx, maxCx),
      cy: clamp(rcy, minCy, maxCy),
      rot: -11 + Math.random() * 22,
    };
  });
}

function StickerArt({ id }) {
  switch (id) {
    case "tray":
      return (
        <svg width="138" height="92" viewBox="0 0 138 92" fill="none" aria-hidden="true">
          <path d="M40 16c0-7 6-12 13-12h32c7 0 13 5 13 12v8h18c9 0 16 7 16 16v30c0 9-7 16-16 16H22c-9 0-16-7-16-16V40c0-9 7-16 16-16h18v-8Z" fill="#FAF8F5" />
          <path d="M51 22c0-4 3-7 3-11M69 21c0-4 3-7 3-11M87 22c0-4 3-7 3-11" stroke="#D96B43" strokeWidth="2.6" strokeLinecap="round" />
          <rect x="16" y="30" width="106" height="9" rx="4.5" fill="#163A2B" />
          <path d="M22 39h94l-7 22c-1 4-5 7-9 7H38c-4 0-8-3-9-7l-7-22Z" fill="#E7E2DA" stroke="#163A2B" strokeWidth="2.4" strokeLinejoin="round" />
          <rect x="26" y="64" width="86" height="17" rx="8.5" fill="#D96B43" />
          <text x="69" y="76" textAnchor="middle" fill="#FAF8F5" fontSize="8.8" fontWeight="800" fontFamily="JetBrains Mono, monospace">HOT &amp; UNTOUCHED</text>
        </svg>
      );
    case "pin-ticket":
      return (
        <svg width="134" height="80" viewBox="0 0 134 80" fill="none" aria-hidden="true">
          <path d="M12 4h110a8 8 0 0 1 8 8v19a9 9 0 0 0 0 18v19a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8V49a9 9 0 0 0 0-18V12a8 8 0 0 1 8-8Z" fill="#FAF8F5" />
          <path d="M14 9h106a4 4 0 0 1 4 4v14H10V13a4 4 0 0 1 4-4Z" fill="#D96B43" />
          <text x="67" y="21.5" textAnchor="middle" fill="#FAF8F5" fontSize="8.5" fontWeight="800" letterSpacing="0.8" fontFamily="JetBrains Mono, monospace">HOST GATE PIN</text>
          <line x1="16" y1="33" x2="118" y2="33" stroke="#D3CBC0" strokeWidth="1.5" strokeDasharray="3 3" />
          {[4, 8, 2, 9].map((d, i) => (
            <g key={d} transform={`translate(${17 + i * 26}, 39)`}>
              <rect width="22" height="26" rx="5" fill="#EFEAE1" stroke="#163A2B" strokeWidth="1.6" />
              <text x="11" y="18" textAnchor="middle" fill="#163A2B" fontSize="14" fontWeight="800" fontFamily="JetBrains Mono, monospace">{d}</text>
            </g>
          ))}
        </svg>
      );
    case "ttl-stamp":
      return (
        <svg width="102" height="102" viewBox="0 0 102 102" fill="none" aria-hidden="true">
          <circle cx="51" cy="51" r="48" fill="#FAF8F5" />
          <circle cx="51" cy="51" r="43" fill="#D96B43" />
          <circle cx="51" cy="51" r="39" stroke="#FAF8F5" strokeWidth="1.3" strokeDasharray="3 3" />
          <defs>
            <path id="zw-ttl-arc-top" d="M 18,51 A 33,33 0 1,1 84,51" />
            <path id="zw-ttl-arc-bot" d="M 84,51 A 33,33 0 1,1 18,51" />
          </defs>
          <text fill="#FAF8F5" fontSize="6.7" fontWeight="800" letterSpacing="1.1" fontFamily="JetBrains Mono, monospace">
            <textPath href="#zw-ttl-arc-top" startOffset="50%" textAnchor="middle">AUTO-EXPIRING</textPath>
          </text>
          <text fill="#FAF8F5" fontSize="6.5" fontWeight="800" letterSpacing="1" fontFamily="JetBrains Mono, monospace">
            <textPath href="#zw-ttl-arc-bot" startOffset="50%" textAnchor="middle">SAFETY WINDOW</textPath>
          </text>
          <circle cx="51" cy="51" r="24" fill="#FAF8F5" />
          <text x="51" y="49" textAnchor="middle" fill="#163A2B" fontSize="12.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">90 MIN</text>
          <text x="51" y="61" textAnchor="middle" fill="#D96B43" fontSize="9.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">TTL</text>
        </svg>
      );
    case "zero-waste-seal":
      return (
        <svg width="106" height="106" viewBox="0 0 106 106" fill="none" aria-hidden="true">
          <path d="M53 3l8 6 10-2 5 9 10 2 1 10 9 5-2 10 6 8-6 8 2 10-9 5-1 10-10 2-5 9-10-2-8 6-8-6-10 2-5-9-10-2-1-10-9-5 2-10-6-8 6-8-2-10 9-5 1-10 10-2 5-9 10 2 8-6Z" fill="#FAF8F5" />
          <path d="M53 8l7 5.2 8.7-1.7 4.4 7.8 8.7 1.7.9 8.7 7.8 4.4-1.7 8.7L94 53l-5.2 7 1.7 8.7-7.8 4.4-.9 8.7-8.7 1.7-4.4 7.8-8.7-1.7L53 98l-7-5.2-8.7 1.7-4.4-7.8-8.7-1.7-.9-8.7-7.8-4.4 1.7-8.7L12 53l5.2-7-1.7-8.7 7.8-4.4.9-8.7 8.7-1.7 4.4-7.8 8.7 1.7L53 8Z" fill="#E8A838" />
          <circle cx="53" cy="53" r="32" fill="#163A2B" stroke="#FAF8F5" strokeWidth="1.6" />
          <text x="53" y="45" textAnchor="middle" fill="#E8A838" fontSize="10.5" fontWeight="800" fontFamily="Plus Jakarta Sans, sans-serif">ZERO</text>
          <text x="53" y="57" textAnchor="middle" fill="#FAF8F5" fontSize="10.5" fontWeight="800" fontFamily="Plus Jakarta Sans, sans-serif">WASTE</text>
          <text x="53" y="69" textAnchor="middle" fill="#E8A838" fontSize="7.4" fontWeight="800" letterSpacing="1" fontFamily="JetBrains Mono, monospace">RESCUE</text>
        </svg>
      );
    case "gps-pin":
      return (
        <svg width="132" height="74" viewBox="0 0 132 74" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="126" height="66" rx="33" fill="#FAF8F5" />
          <rect x="8" y="9" width="116" height="56" rx="28" fill="#F3EFE8" stroke="#163A2B" strokeWidth="2.2" />
          <path d="M35 48 C48 48, 52 24, 68 28" stroke="#0F766E" strokeWidth="2.2" strokeDasharray="3.5 3.5" strokeLinecap="round" />
          <path d="M35 20c-6.5 0-11.5 5-11.5 11.4 0 8.2 11.5 19.6 11.5 19.6s11.5-11.4 11.5-19.6C46.5 25 41.5 20 35 20Z" fill="#D96B43" />
          <circle cx="35" cy="31" r="4.2" fill="#FAF8F5" />
          <text x="88" y="36" textAnchor="middle" fill="#163A2B" fontSize="11" fontWeight="800" fontFamily="JetBrains Mono, monospace">6-DEC</text>
          <text x="88" y="49" textAnchor="middle" fill="#D96B43" fontSize="11" fontWeight="800" fontFamily="JetBrains Mono, monospace">GPS</text>
        </svg>
      );
    case "meals-chit":
      return (
        <svg width="132" height="84" viewBox="0 0 132 84" fill="none" aria-hidden="true">
          <path d="M12 4h108a8 8 0 0 1 8 8v64l-10-6-10 6-10-6-10 6-10-6-10 6-10-6-10 6-10-6-10 6-10-6-10 6-10-6V12a8 8 0 0 1 8-8Z" fill="#FAF8F5" />
          <rect x="10" y="9" width="112" height="19" rx="4" fill="#163A2B" />
          <text x="66" y="21.5" textAnchor="middle" fill="#FAF8F5" fontSize="8.2" fontWeight="700" letterSpacing="0.8" fontFamily="JetBrains Mono, monospace">KITCHEN CHIT</text>
          <text x="66" y="47" textAnchor="middle" fill="#163A2B" fontSize="14.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">~15 MEALS</text>
          <text x="66" y="61" textAnchor="middle" fill="#D96B43" fontSize="9.5" fontWeight="800" letterSpacing="0.6" fontFamily="JetBrains Mono, monospace">/ TRAY AVG</text>
        </svg>
      );
    case "zero-fees":
      return (
        <svg width="136" height="72" viewBox="0 0 136 72" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="130" height="64" rx="14" fill="#FAF8F5" />
          <rect x="9" y="10" width="118" height="52" rx="10" stroke="#D96B43" strokeWidth="3" />
          <rect x="14" y="15" width="108" height="42" rx="6" stroke="#D96B43" strokeWidth="1.4" strokeDasharray="4 3" />
          <text x="68" y="34" textAnchor="middle" fill="#D96B43" fontSize="13.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">0% FEES</text>
          <text x="68" y="49" textAnchor="middle" fill="#163A2B" fontSize="9.5" fontWeight="800" letterSpacing="1.2" fontFamily="JetBrains Mono, monospace">OPEN DISPATCH</text>
        </svg>
      );
    default:
      return (
        <svg width="146" height="68" viewBox="0 0 146 68" fill="none" aria-hidden="true">
          <rect x="3" y="4" width="140" height="60" rx="30" fill="#FAF8F5" />
          <path d="M33 9h45l-8 50H33a25 25 0 0 1 0-50Z" fill="#163A2B" />
          <path d="M78 9h35a25 25 0 0 1 0 50H70l8-50Z" fill="#D96B43" />
          <text x="41" y="31" textAnchor="middle" fill="#FAF8F5" fontSize="8.8" fontWeight="800" fontFamily="JetBrains Mono, monospace">ATOMIC</text>
          <text x="41" y="43" textAnchor="middle" fill="#F6D28B" fontSize="8.8" fontWeight="800" fontFamily="JetBrains Mono, monospace">SPLIT</text>
          <text x="105" y="31" textAnchor="middle" fill="#FAF8F5" fontSize="9.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">0</text>
          <text x="105" y="43" textAnchor="middle" fill="#FAF8F5" fontSize="7.6" fontWeight="800" fontFamily="JetBrains Mono, monospace">CONFLICTS</text>
        </svg>
      );
  }
}

export default function LandingFooter({ onEnterApp }) {
  const trayRef = useRef(null);
  const elRefs = useRef([]);
  const stateRef = useRef([]);
  const topZRef = useRef(STICKERS.length + 2);
  const baseScaleRef = useRef(1);
  const shuffleCountRef = useRef(0);
  const rafRef = useRef(0);
  const dragMetaRef = useRef({ index: -1, pointerId: null, lastX: 0, lastY: 0 });

  const renderSticker = useCallback((idx) => {
    const el = elRefs.current[idx];
    const s = stateRef.current[idx];
    if (!el || !s) return;
    const spinHopY = s.spinProgress > 0 ? Math.sin(s.spinProgress * Math.PI) * -14 : 0;
    const spinScale = s.spinProgress > 0 ? Math.sin(s.spinProgress * Math.PI) * 0.1 : 0;
    const spinAngle = s.spinProgress > 0 ? (1 - (1 - s.spinProgress) ** 3) * 360 : 0;
    const totalScale = (s.scale + spinScale) * baseScaleRef.current;
    const totalRot = s.visualRot + spinAngle;
    const tx = s.cx - s.w / 2;
    const ty = s.cy - s.h / 2 + spinHopY;
    el.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) rotate(${totalRot.toFixed(2)}deg) scale(${totalScale.toFixed(4)})`;
    el.style.zIndex = String(s.z);
  }, []);

  const startLoop = useCallback(() => {
    if (rafRef.current) return;
    const step = () => {
      rafRef.current = 0;
      const tray = trayRef.current;
      if (!tray) return;
      const trayW = tray.clientWidth || 1000;
      const trayH = tray.clientHeight || 270;
      const baseScale = baseScaleRef.current;
      let anyActive = false;

      for (let i = 0; i < stateRef.current.length; i += 1) {
        const s = stateRef.current[i];
        if (!s) continue;

        const halfW = (s.w * baseScale) / 2;
        const halfH = (s.h * baseScale) / 2;
        const minCx = PAD + halfW;
        const maxCx = Math.max(minCx, trayW - PAD - halfW);
        const minCy = PAD + halfH;
        const maxCy = Math.max(minCy, trayH - PAD - halfH);

        let moved = false;

        if (s.spinProgress > 0) {
          s.spinProgress += 0.042;
          if (s.spinProgress >= 1) s.spinProgress = 0;
          moved = true;
        }

        if (!s.dragging) {
          if (s.springing) {
            const dx = s.targetCx - s.cx;
            const dy = s.targetCy - s.cy;
            const dr = s.targetRot - s.rot;
            s.cx += dx * 0.18;
            s.cy += dy * 0.18;
            s.rot += dr * 0.18;
            s.visualRot = s.rot;
            if (Math.abs(dx) < 0.35 && Math.abs(dy) < 0.35 && Math.abs(dr) < 0.2) {
              s.cx = s.targetCx;
              s.cy = s.targetCy;
              s.rot = s.targetRot;
              s.visualRot = s.rot;
              s.springing = false;
            } else {
              moved = true;
            }
          } else {
            const speed = Math.hypot(s.vx, s.vy);
            if (speed >= STOP_SPEED) {
              s.cx += s.vx;
              s.cy += s.vy;
              s.vx *= FRICTION;
              s.vy *= FRICTION;

              if (s.cx < minCx) {
                s.cx = minCx;
                s.vx = Math.abs(s.vx) * Math.abs(BOUNCE);
                s.rot += s.vy >= 0 ? 3 : -3;
              } else if (s.cx > maxCx) {
                s.cx = maxCx;
                s.vx = -Math.abs(s.vx) * Math.abs(BOUNCE);
                s.rot += s.vy >= 0 ? -3 : 3;
              }

              if (s.cy < minCy) {
                s.cy = minCy;
                s.vy = Math.abs(s.vy) * Math.abs(BOUNCE);
                s.rot += s.vx >= 0 ? -3 : 3;
              } else if (s.cy > maxCy) {
                s.cy = maxCy;
                s.vy = -Math.abs(s.vy) * Math.abs(BOUNCE);
                s.rot += s.vx >= 0 ? 3 : -3;
              }

              moved = true;
            } else if (s.vx !== 0 || s.vy !== 0) {
              s.vx = 0;
              s.vy = 0;
            }

            const rotDiff = s.rot - s.visualRot;
            if (Math.abs(rotDiff) > 0.08) {
              s.visualRot += rotDiff * 0.18;
              moved = true;
            } else if (s.visualRot !== s.rot) {
              s.visualRot = s.rot;
            }
          }
        }

        if (moved || s.dragging) {
          renderSticker(i);
        }
        if (moved) anyActive = true;
      }

      if (anyActive) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }, [renderSticker]);

  // Initialize positions and clamp cleanly on container resize
  useEffect(() => {
    const tray = trayRef.current;
    if (!tray) return undefined;

    const initOrClamp = () => {
      const trayW = tray.clientWidth || 1000;
      const trayH = tray.clientHeight || 270;
      const nextScale = getBaseScale(trayW);
      baseScaleRef.current = nextScale;

      if (stateRef.current.length === 0) {
        const initial = computeScatteredPositions(trayW, trayH, nextScale, 0);
        stateRef.current = STICKERS.map((st, idx) => ({
          id: st.id,
          w: st.w,
          h: st.h,
          cx: initial[idx].cx,
          cy: initial[idx].cy,
          targetCx: initial[idx].cx,
          targetCy: initial[idx].cy,
          targetRot: initial[idx].rot,
          vx: 0,
          vy: 0,
          rot: initial[idx].rot,
          visualRot: initial[idx].rot,
          scale: 1,
          spinProgress: 0,
          springing: false,
          dragging: false,
          z: idx + 2,
        }));
      } else {
        for (let i = 0; i < stateRef.current.length; i += 1) {
          const s = stateRef.current[i];
          const halfW = (s.w * nextScale) / 2;
          const halfH = (s.h * nextScale) / 2;
          const minCx = PAD + halfW;
          const maxCx = Math.max(minCx, trayW - PAD - halfW);
          const minCy = PAD + halfH;
          const maxCy = Math.max(minCy, trayH - PAD - halfH);
          s.cx = clamp(s.cx, minCx, maxCx);
          s.cy = clamp(s.cy, minCy, maxCy);
          s.targetCx = clamp(s.targetCx, minCx, maxCx);
          s.targetCy = clamp(s.targetCy, minCy, maxCy);
        }
      }

      for (let i = 0; i < stateRef.current.length; i += 1) {
        renderSticker(i);
      }
    };

    initOrClamp();

    let observer;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(initOrClamp);
      observer.observe(tray);
    }
    window.addEventListener("resize", initOrClamp, { passive: true });

    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      observer?.disconnect();
      window.removeEventListener("resize", initOrClamp);
    };
  }, [renderSticker]);

  const elevateSticker = useCallback((idx) => {
    const states = stateRef.current;
    topZRef.current += 1;
    if (topZRef.current > 44) {
      // Rebase z-order cleanly so stickers always stay below the z-index: 50 action buttons
      const order = states.map((s, i) => ({ i, z: s.z })).sort((a, b) => a.z - b.z);
      order.forEach((entry, rank) => {
        states[entry.i].z = rank + 2;
      });
      topZRef.current = states.length + 3;
    }
    states[idx].z = topZRef.current;
  }, []);

  const handleStickerPointerDown = useCallback(
    (idx, event) => {
      if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") return;
      const s = stateRef.current[idx];
      if (!s) return;
      event.preventDefault();
      trayRef.current?.setAttribute("data-interacted", "true");
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic event capture errors
      }
      elevateSticker(idx);
      s.dragging = true;
      s.springing = false;
      s.vx = 0;
      s.vy = 0;
      s.scale = 1.09;
      dragMetaRef.current = { index: idx, pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
      elRefs.current[idx]?.setAttribute("data-dragging", "true");
      renderSticker(idx);
    },
    [elevateSticker, renderSticker]
  );

  const handleStickerPointerMove = useCallback(
    (idx, event) => {
      const meta = dragMetaRef.current;
      const s = stateRef.current[idx];
      const tray = trayRef.current;
      if (!s || !s.dragging || meta.index !== idx || meta.pointerId !== event.pointerId || !tray) return;

      const dx = event.clientX - meta.lastX;
      const dy = event.clientY - meta.lastY;
      meta.lastX = event.clientX;
      meta.lastY = event.clientY;

      const baseScale = baseScaleRef.current;
      const halfW = (s.w * baseScale) / 2;
      const halfH = (s.h * baseScale) / 2;
      const minCx = PAD + halfW;
      const maxCx = Math.max(minCx, tray.clientWidth - PAD - halfW);
      const minCy = PAD + halfH;
      const maxCy = Math.max(minCy, tray.clientHeight - PAD - halfH);

      s.cx = clamp(s.cx + dx, minCx, maxCx);
      s.cy = clamp(s.cy + dy, minCy, maxCy);
      s.vx = s.vx * 0.45 + dx * 0.55;
      s.vy = s.vy * 0.45 + dy * 0.55;
      s.visualRot = prefersReducedMotion() ? s.rot : s.rot + clamp(s.vx * 0.45, -14, 14);
      renderSticker(idx);
    },
    [renderSticker]
  );

  const endStickerDrag = useCallback(
    (idx, event) => {
      const meta = dragMetaRef.current;
      const s = stateRef.current[idx];
      if (!s || !s.dragging || meta.index !== idx) return;

      s.dragging = false;
      s.scale = 1;
      dragMetaRef.current = { index: -1, pointerId: null, lastX: 0, lastY: 0 };
      elRefs.current[idx]?.removeAttribute("data-dragging");

      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors
      }

      if (prefersReducedMotion()) {
        s.vx = 0;
        s.vy = 0;
        s.visualRot = s.rot;
        renderSticker(idx);
        return;
      }

      s.vx = clamp(s.vx, -MAX_THROW_SPEED, MAX_THROW_SPEED);
      s.vy = clamp(s.vy, -MAX_THROW_SPEED, MAX_THROW_SPEED);
      renderSticker(idx);
      startLoop();
    },
    [renderSticker, startLoop]
  );

  const triggerSpin = useCallback(
    (idx) => {
      const s = stateRef.current[idx];
      if (!s || prefersReducedMotion()) return;
      elevateSticker(idx);
      s.spinProgress = 0.01;
      renderSticker(idx);
      startLoop();
    },
    [elevateSticker, renderSticker, startLoop]
  );

  const rearrange = useCallback(
    (mode) => {
      const tray = trayRef.current;
      if (!tray) return;
      const trayW = tray.clientWidth || 1000;
      const trayH = tray.clientHeight || 270;
      const baseScale = baseScaleRef.current;
      const reduced = prefersReducedMotion();
      let targets;
      if (mode === "shuffle") {
        shuffleCountRef.current += 1;
        targets = computeScatteredPositions(trayW, trayH, baseScale, shuffleCountRef.current);
      } else {
        targets = computeTidyPositions(trayW, trayH, baseScale);
      }

      for (let i = 0; i < stateRef.current.length; i += 1) {
        const s = stateRef.current[i];
        s.vx = 0;
        s.vy = 0;
        s.targetCx = targets[i].cx;
        s.targetCy = targets[i].cy;
        s.targetRot = targets[i].rot;
        if (reduced) {
          s.cx = targets[i].cx;
          s.cy = targets[i].cy;
          s.rot = targets[i].rot;
          s.visualRot = targets[i].rot;
          s.springing = false;
          renderSticker(i);
        } else {
          s.springing = true;
        }
      }
      if (!reduced) startLoop();
    },
    [renderSticker, startLoop]
  );

  const handleAnchorClick = useCallback((event, targetId) => {
    event.preventDefault();
    const target = document.getElementById(targetId);
    if (!target) return;
    target.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  }, []);

  const handleBackToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, []);

  return (
    <footer className="landing-footer" aria-label="ZeroWaste footer">
      <div className="landing-footer__inner">
        {/* Part 1: Top Final Dual-CTA Band */}
        <div className="footer-cta">
          <div className="footer-cta__copy">
            <span className="footer-cta__eyebrow mono">READY FOR CLOSING TIME</span>
            <h2 className="footer-cta__title">Got untouched trays tonight?</h2>
            <p className="footer-cta__sub">
              List surplus in under 60 seconds or join nearby volunteers to rescue hot meals before the safety timer closes.
            </p>
          </div>
          <div className="footer-cta__actions">
            <button type="button" className="btn footer-btn-primary" onClick={() => onEnterApp("host")}>
              Open Host Portal
            </button>
            <button type="button" className="btn footer-btn-outline" onClick={() => onEnterApp("volunteer")}>
              View Volunteer Feed
            </button>
          </div>
        </div>

        {/* Part 2: Compact 3-Column Utility Grid */}
        <div className="footer-grid">
          <div className="footer-col footer-col--brand">
            <div className="footer-brand">
              <BrandMark />
            </div>
            <p className="footer-mission">
              Real-time surplus food dispatch connecting event kitchens with verified local volunteers and NGOs.
            </p>
            <span className="footer-status-pill mono">
              <span>Zero commission · Free to use</span>
            </span>
          </div>

          <nav className="footer-col" aria-label="Explore landing page sections">
            <h3 className="footer-col__title mono">Explore</h3>
            <ul className="footer-links">
              {EXPLORE_LINKS.map(([id, label]) => (
                <li key={id}>
                  <a href={`#${id}`} className="footer-link" onClick={(e) => handleAnchorClick(e, id)}>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <div className="footer-col">
            <h3 className="footer-col__title mono">Platform &amp; Architecture</h3>
            <ul className="footer-links">
              <li>
                <button type="button" className="footer-link" onClick={() => onEnterApp("host")}>
                  Host Portal
                </button>
              </li>
              <li>
                <button type="button" className="footer-link" onClick={() => onEnterApp("volunteer")}>
                  Volunteer Feed
                </button>
              </li>
              <li>
                <a
                  href="mailto:partners@zerowaste-rescue.org?subject=NGO%20Verification%20%26%20Onboarding"
                  className="footer-link"
                >
                  NGO Verification &amp; Contact
                </a>
              </li>
            </ul>
            <p className="footer-stack-note mono">
              Serverless stack · HTTP API, Lambda, DynamoDB, Step Functions &amp; SNS
            </p>
          </div>
        </div>

        {/* Part 3: Interactive Draggable Stickers Kitchen Tray */}
        <div ref={trayRef} className="sticker-tray" aria-label="Interactive draggable stickers playground">
          <span className="sticker-tray__hint mono" aria-hidden="true">
            KITCHEN STICKER TRAY · GRAB, DRAG &amp; TOSS
          </span>

          <div className="sticker-tray__controls">
            <button type="button" className="sticker-ctrl mono" onClick={() => rearrange("shuffle")}>
              Shuffle
            </button>
            <button type="button" className="sticker-ctrl mono" onClick={() => rearrange("tidy")}>
              Tidy Up
            </button>
          </div>

          {STICKERS.map((st, idx) => (
            <div
              key={st.id}
              ref={(node) => { elRefs.current[idx] = node; }}
              role="button"
              tabIndex={0}
              aria-label={`${st.label}. Drag to move or press Enter to spin.`}
              className="sticker-item"
              style={{ width: `${st.w}px`, height: `${st.h}px` }}
              onPointerDown={(e) => handleStickerPointerDown(idx, e)}
              onPointerMove={(e) => handleStickerPointerMove(idx, e)}
              onPointerUp={(e) => endStickerDrag(idx, e)}
              onPointerCancel={(e) => endStickerDrag(idx, e)}
              onDoubleClick={() => triggerSpin(idx)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  triggerSpin(idx);
                }
              }}
            >
              <StickerArt id={st.id} />
            </div>
          ))}
        </div>

        {/* Part 4: Minimal Bottom Utility Bar */}
        <div className="footer-bottom">
          <span>© 2026 · Built to rescue surplus food before midnight.</span>
          <button type="button" className="footer-top-btn" onClick={handleBackToTop}>
            <span>Back to top</span>
            <span className="footer-top-btn__arrow" aria-hidden="true">↑</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
