import { useCallback, useEffect, useRef } from "react";
import { BrandMark } from "./TopBar.jsx";
import { clamp, prefersReducedMotion } from "../utils/core.js";

const EXPLORE_LINKS = [["live-snapshot", "Live Snapshot"], ["how-it-works", "How It Works"], ["surplus-estimator", "Surplus Estimator"], ["safety-controls", "Safety Controls"], ["night-walkthrough", "Night Walkthrough"], ["common-questions", "Common Questions"]];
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
const STICKER_ART = {
  tray: <><path d="M40 16c0-7 6-12 13-12h32c7 0 13 5 13 12v8h18c9 0 16 7 16 16v30c0 9-7 16-16 16H22c-9 0-16-7-16-16V40c0-9 7-16 16-16h18v-8Z" fill="#FAF8F5" /><path d="M51 22c0-4 3-7 3-11M69 21c0-4 3-7 3-11M87 22c0-4 3-7 3-11" stroke="#D96B43" strokeWidth="2.6" strokeLinecap="round" /><rect x="16" y="30" width="106" height="9" rx="4.5" fill="#163A2B" /><path d="M22 39h94l-7 22c-1 4-5 7-9 7H38c-4 0-8-3-9-7l-7-22Z" fill="#E7E2DA" stroke="#163A2B" strokeWidth="2.4" strokeLinejoin="round" /><rect x="26" y="64" width="86" height="17" rx="8.5" fill="#D96B43" /><text x="69" y="76" textAnchor="middle" fill="#FAF8F5" fontSize="8.8" fontWeight="800" fontFamily="JetBrains Mono, monospace">HOT &amp; UNTOUCHED</text></>,
  "pin-ticket": <><path d="M12 4h110a8 8 0 0 1 8 8v19a9 9 0 0 0 0 18v19a8 8 0 0 1-8 8H12a8 8 0 0 1-8-8V49a9 9 0 0 0 0-18V12a8 8 0 0 1 8-8Z" fill="#FAF8F5" /><path d="M14 9h106a4 4 0 0 1 4 4v14H10V13a4 4 0 0 1 4-4Z" fill="#D96B43" /><text x="67" y="21.5" textAnchor="middle" fill="#FAF8F5" fontSize="8.5" fontWeight="800" letterSpacing="0.8" fontFamily="JetBrains Mono, monospace">HOST GATE PIN</text><line x1="16" y1="33" x2="118" y2="33" stroke="#D3CBC0" strokeWidth="1.5" strokeDasharray="3 3" />{[4, 8, 2, 9].map((d, i) => <g key={d} transform={`translate(${17 + i * 26}, 39)`}><rect width="22" height="26" rx="5" fill="#EFEAE1" stroke="#163A2B" strokeWidth="1.6" /><text x="11" y="18" textAnchor="middle" fill="#163A2B" fontSize="14" fontWeight="800" fontFamily="JetBrains Mono, monospace">{d}</text></g>)}</>,
  "ttl-stamp": <><circle cx="51" cy="51" r="48" fill="#FAF8F5" /><circle cx="51" cy="51" r="43" fill="#D96B43" /><circle cx="51" cy="51" r="39" stroke="#FAF8F5" strokeWidth="1.3" strokeDasharray="3 3" /><defs><path id="zw-ttl-arc-top" d="M 18,51 A 33,33 0 1,1 84,51" /><path id="zw-ttl-arc-bot" d="M 84,51 A 33,33 0 1,1 18,51" /></defs><text fill="#FAF8F5" fontSize="6.7" fontWeight="800" letterSpacing="1.1" fontFamily="JetBrains Mono, monospace"><textPath href="#zw-ttl-arc-top" startOffset="50%" textAnchor="middle">AUTO-EXPIRING</textPath></text><text fill="#FAF8F5" fontSize="6.5" fontWeight="800" letterSpacing="1" fontFamily="JetBrains Mono, monospace"><textPath href="#zw-ttl-arc-bot" startOffset="50%" textAnchor="middle">SAFETY WINDOW</textPath></text><circle cx="51" cy="51" r="24" fill="#FAF8F5" /><text x="51" y="49" textAnchor="middle" fill="#163A2B" fontSize="12.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">90 MIN</text><text x="51" y="61" textAnchor="middle" fill="#D96B43" fontSize="9.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">TTL</text></>,
  "zero-waste-seal": <><path d="M53 3l8 6 10-2 5 9 10 2 1 10 9 5-2 10 6 8-6 8 2 10-9 5-1 10-10 2-5 9-10-2-8 6-8-6-10 2-5-9-10-2-1-10-9-5 2-10-6-8 6-8-2-10 9-5 1-10 10-2 5-9 10 2 8-6Z" fill="#FAF8F5" /><path d="M53 8l7 5.2 8.7-1.7 4.4 7.8 8.7 1.7.9 8.7 7.8 4.4-1.7 8.7L94 53l-5.2 7 1.7 8.7-7.8 4.4-.9 8.7-8.7 1.7-4.4 7.8-8.7-1.7L53 98l-7-5.2-8.7 1.7-4.4-7.8-8.7-1.7-.9-8.7-7.8-4.4 1.7-8.7L12 53l5.2-7-1.7-8.7 7.8-4.4.9-8.7 8.7-1.7 4.4-7.8 8.7 1.7L53 8Z" fill="#E8A838" /><circle cx="53" cy="53" r="32" fill="#163A2B" stroke="#FAF8F5" strokeWidth="1.6" /><text x="53" y="45" textAnchor="middle" fill="#E8A838" fontSize="10.5" fontWeight="800" fontFamily="Plus Jakarta Sans, sans-serif">ZERO</text><text x="53" y="57" textAnchor="middle" fill="#FAF8F5" fontSize="10.5" fontWeight="800" fontFamily="Plus Jakarta Sans, sans-serif">WASTE</text><text x="53" y="69" textAnchor="middle" fill="#E8A838" fontSize="7.4" fontWeight="800" letterSpacing="1" fontFamily="JetBrains Mono, monospace">RESCUE</text></>,
  "gps-pin": <><rect x="3" y="4" width="126" height="66" rx="33" fill="#FAF8F5" /><rect x="8" y="9" width="116" height="56" rx="28" fill="#F3EFE8" stroke="#163A2B" strokeWidth="2.2" /><path d="M35 48 C48 48, 52 24, 68 28" stroke="#0F766E" strokeWidth="2.2" strokeDasharray="3.5 3.5" strokeLinecap="round" /><path d="M35 20c-6.5 0-11.5 5-11.5 11.4 0 8.2 11.5 19.6 11.5 19.6s11.5-11.4 11.5-19.6C46.5 25 41.5 20 35 20Z" fill="#D96B43" /><circle cx="35" cy="31" r="4.2" fill="#FAF8F5" /><text x="88" y="36" textAnchor="middle" fill="#163A2B" fontSize="11" fontWeight="800" fontFamily="JetBrains Mono, monospace">6-DEC</text><text x="88" y="49" textAnchor="middle" fill="#D96B43" fontSize="11" fontWeight="800" fontFamily="JetBrains Mono, monospace">GPS</text></>,
  "meals-chit": <><path d="M12 4h108a8 8 0 0 1 8 8v64l-10-6-10 6-10-6-10 6-10-6-10 6-10-6-10 6-10-6-10 6-10-6-10 6-10-6V12a8 8 0 0 1 8-8Z" fill="#FAF8F5" /><rect x="10" y="9" width="112" height="19" rx="4" fill="#163A2B" /><text x="66" y="21.5" textAnchor="middle" fill="#FAF8F5" fontSize="8.2" fontWeight="700" letterSpacing="0.8" fontFamily="JetBrains Mono, monospace">KITCHEN CHIT</text><text x="66" y="47" textAnchor="middle" fill="#163A2B" fontSize="14.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">~15 MEALS</text><text x="66" y="61" textAnchor="middle" fill="#D96B43" fontSize="9.5" fontWeight="800" letterSpacing="0.6" fontFamily="JetBrains Mono, monospace">/ TRAY AVG</text></>,
  "zero-fees": <><rect x="3" y="4" width="130" height="64" rx="14" fill="#FAF8F5" /><rect x="9" y="10" width="118" height="52" rx="10" stroke="#D96B43" strokeWidth="3" /><rect x="14" y="15" width="108" height="42" rx="6" stroke="#D96B43" strokeWidth="1.4" strokeDasharray="4 3" /><text x="68" y="34" textAnchor="middle" fill="#D96B43" fontSize="13.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">0% FEES</text><text x="68" y="49" textAnchor="middle" fill="#163A2B" fontSize="9.5" fontWeight="800" letterSpacing="1.2" fontFamily="JetBrains Mono, monospace">OPEN DISPATCH</text></>,
  "atomic-split": <><rect x="3" y="4" width="140" height="60" rx="30" fill="#FAF8F5" /><path d="M33 9h45l-8 50H33a25 25 0 0 1 0-50Z" fill="#163A2B" /><path d="M78 9h35a25 25 0 0 1 0 50H70l8-50Z" fill="#D96B43" /><text x="41" y="31" textAnchor="middle" fill="#FAF8F5" fontSize="8.8" fontWeight="800" fontFamily="JetBrains Mono, monospace">ATOMIC</text><text x="41" y="43" textAnchor="middle" fill="#F6D28B" fontSize="8.8" fontWeight="800" fontFamily="JetBrains Mono, monospace">SPLIT</text><text x="105" y="31" textAnchor="middle" fill="#FAF8F5" fontSize="9.5" fontWeight="800" fontFamily="JetBrains Mono, monospace">0</text><text x="105" y="43" textAnchor="middle" fill="#FAF8F5" fontSize="7.6" fontWeight="800" fontFamily="JetBrains Mono, monospace">CONFLICTS</text></>,
};

const PAD = 12, TOP_CLEAR = 52, FRICTION = 0.91, BOUNCE = 0.42, STOP_SPEED = 0.15, MAX_THROW = 34;
const getBaseScale = (w) => (w < 500 ? 0.7 : w < 820 ? 0.84 : 1);
const stickerBounds = (st, tw, th, sc, topPad = PAD) => {
  const hw = (st.w * sc) / 2, hh = (st.h * sc) / 2, minX = PAD + hw, minY = topPad + hh;
  return { minX, maxX: Math.max(minX, tw - PAD - hw), minY, maxY: Math.max(minY, th - PAD - hh) };
};

function computeLayout(tw, th, sc, mode = "tidy", seed = 0) {
  const compact = tw < 820, cols = compact ? 4 : 8, cellW = Math.max(40, (tw - PAD * 2) / cols);
  const topY = Math.min(TOP_CLEAR, th * 0.24), usableH = Math.max(60, th - topY - PAD);
  return STICKERS.map((st, idx) => {
    const b = stickerBounds(st, tw, th, sc, topY);
    if (mode === "shuffle" && seed > 0) {
      const col = (idx + seed) % cols;
      return { cx: clamp(PAD + col * cellW + cellW * (0.2 + Math.random() * 0.6), b.minX, b.maxX), cy: clamp(b.minY + Math.random() * Math.max(1, b.maxY - b.minY), b.minY, b.maxY), rot: -11 + Math.random() * 22 };
    }
    const baseCx = PAD + (idx % cols) * cellW + cellW / 2;
    const baseCy = compact ? topY + Math.floor(idx / cols) * (usableH / 2) + usableH / 4 : topY + (idx % 2 === 0 ? 0.34 : 0.68) * usableH;
    return { cx: clamp(baseCx + (mode === "tidy" ? 0 : ((idx % 3) - 1) * 10), b.minX, b.maxX), cy: clamp(baseCy + (mode === "tidy" ? 0 : (idx % 2 === 0 ? -8 : 10)), b.minY, b.maxY), rot: st.tidyRot };
  });
}

export default function LandingFooter({ onEnterApp }) {
  const trayRef = useRef(null), elRefs = useRef([]), stateRef = useRef([]), topZRef = useRef(STICKERS.length + 2);
  const scaleRef = useRef(1), seedRef = useRef(0), rafRef = useRef(0), dragRef = useRef({ index: -1, pointerId: null, lastX: 0, lastY: 0 });

  const paint = useCallback((idx) => {
    const el = elRefs.current[idx], s = stateRef.current[idx]; if (!el || !s) return;
    const hop = s.spin > 0 ? Math.sin(s.spin * Math.PI) * -14 : 0, sc = (s.scale + (s.spin > 0 ? Math.sin(s.spin * Math.PI) * 0.1 : 0)) * scaleRef.current;
    el.style.transform = `translate3d(${(s.cx - s.w / 2).toFixed(2)}px, ${(s.cy - s.h / 2 + hop).toFixed(2)}px, 0) rotate(${(s.vRot + (s.spin > 0 ? (1 - (1 - s.spin) ** 3) * 360 : 0)).toFixed(2)}deg) scale(${sc.toFixed(4)})`;
    el.style.zIndex = String(s.z);
  }, []);

  const elevate = useCallback((idx) => {
    const st = stateRef.current;
    if (++topZRef.current > 44) { st.map((s, i) => ({ i, z: s.z })).sort((a, b) => a.z - b.z).forEach((e, r) => { st[e.i].z = r + 2; }); topZRef.current = st.length + 3; }
    st[idx].z = topZRef.current;
  }, []);

  const startLoop = useCallback(() => {
    if (rafRef.current) return;
    const step = () => {
      rafRef.current = 0; const tray = trayRef.current; if (!tray) return;
      const tw = tray.clientWidth || 1000, th = tray.clientHeight || 270;
      let active = false;
      stateRef.current.forEach((s, i) => {
        const b = stickerBounds(s, tw, th, scaleRef.current);
        let moved = false;
        if (s.spin > 0) { s.spin = s.spin + 0.042 >= 1 ? 0 : s.spin + 0.042; moved = true; }
        if (!s.dragging) {
          if (s.springing) {
            const dx = s.tx - s.cx, dy = s.ty - s.cy, dr = s.tRot - s.rot;
            s.cx += dx * 0.18; s.cy += dy * 0.18; s.vRot = (s.rot += dr * 0.18);
            if (Math.abs(dx) < 0.35 && Math.abs(dy) < 0.35 && Math.abs(dr) < 0.2) { s.cx = s.tx; s.cy = s.ty; s.vRot = s.rot = s.tRot; s.springing = false; } else moved = true;
          } else {
            if (Math.hypot(s.vx, s.vy) >= STOP_SPEED) {
              s.cx += s.vx; s.cy += s.vy; s.vx *= FRICTION; s.vy *= FRICTION;
              if (s.cx < b.minX || s.cx > b.maxX) { const l = s.cx < b.minX; s.cx = l ? b.minX : b.maxX; s.vx = (l ? 1 : -1) * Math.abs(s.vx) * BOUNCE; s.rot += l === (s.vy >= 0) ? 3 : -3; }
              if (s.cy < b.minY || s.cy > b.maxY) { const t = s.cy < b.minY; s.cy = t ? b.minY : b.maxY; s.vy = (t ? 1 : -1) * Math.abs(s.vy) * BOUNCE; s.rot += t === (s.vx >= 0) ? -3 : 3; }
              moved = true;
            } else s.vx = s.vy = 0;
            if (Math.abs(s.rot - s.vRot) > 0.08) { s.vRot += (s.rot - s.vRot) * 0.18; moved = true; } else s.vRot = s.rot;
          }
        }
        if (moved || s.dragging) paint(i);
        if (moved) active = true;
      });
      if (active) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, [paint]);

  useEffect(() => {
    const tray = trayRef.current; if (!tray) return undefined;
    const sync = () => {
      const tw = tray.clientWidth || 1000, th = tray.clientHeight || 270, sc = (scaleRef.current = getBaseScale(tw));
      if (!stateRef.current.length) {
        const init = computeLayout(tw, th, sc, "scatter", 0);
        stateRef.current = STICKERS.map((st, i) => ({ id: st.id, w: st.w, h: st.h, cx: init[i].cx, cy: init[i].cy, tx: init[i].cx, ty: init[i].cy, tRot: init[i].rot, vx: 0, vy: 0, rot: init[i].rot, vRot: init[i].rot, scale: 1, spin: 0, springing: false, dragging: false, z: i + 2 }));
      } else stateRef.current.forEach((s) => { const b = stickerBounds(s, tw, th, sc); s.cx = clamp(s.cx, b.minX, b.maxX); s.cy = clamp(s.cy, b.minY, b.maxY); s.tx = clamp(s.tx, b.minX, b.maxX); s.ty = clamp(s.ty, b.minY, b.maxY); });
      stateRef.current.forEach((_, i) => paint(i));
    };
    sync();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    ro?.observe(tray); window.addEventListener("resize", sync, { passive: true });
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); ro?.disconnect(); window.removeEventListener("resize", sync); };
  }, [paint]);

  const onDown = (idx, e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    const s = stateRef.current[idx]; if (!s) return;
    e.preventDefault(); trayRef.current?.setAttribute("data-interacted", "true");
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    elevate(idx); Object.assign(s, { dragging: true, springing: false, vx: 0, vy: 0, scale: 1.09 });
    dragRef.current = { index: idx, pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
    elRefs.current[idx]?.setAttribute("data-dragging", "true"); paint(idx);
  };
  const onMove = (idx, e) => {
    const m = dragRef.current, s = stateRef.current[idx], tray = trayRef.current;
    if (!s?.dragging || m.index !== idx || m.pointerId !== e.pointerId || !tray) return;
    const dx = e.clientX - m.lastX, dy = e.clientY - m.lastY; m.lastX = e.clientX; m.lastY = e.clientY;
    const b = stickerBounds(s, tray.clientWidth, tray.clientHeight, scaleRef.current);
    s.cx = clamp(s.cx + dx, b.minX, b.maxX); s.cy = clamp(s.cy + dy, b.minY, b.maxY);
    s.vx = s.vx * 0.45 + dx * 0.55; s.vy = s.vy * 0.45 + dy * 0.55;
    s.vRot = prefersReducedMotion() ? s.rot : s.rot + clamp(s.vx * 0.45, -14, 14);
    paint(idx);
  };
  const onUp = (idx, e) => {
    const s = stateRef.current[idx]; if (!s?.dragging || dragRef.current.index !== idx) return;
    s.dragging = false; s.scale = 1; dragRef.current = { index: -1, pointerId: null, lastX: 0, lastY: 0 };
    elRefs.current[idx]?.removeAttribute("data-dragging");
    try { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (prefersReducedMotion()) { s.vx = s.vy = 0; s.vRot = s.rot; paint(idx); return; }
    s.vx = clamp(s.vx, -MAX_THROW, MAX_THROW); s.vy = clamp(s.vy, -MAX_THROW, MAX_THROW);
    paint(idx); startLoop();
  };
  const spin = (idx) => { const s = stateRef.current[idx]; if (!s || prefersReducedMotion()) return; elevate(idx); s.spin = 0.01; paint(idx); startLoop(); };
  const rearrange = (mode) => {
    const tray = trayRef.current; if (!tray) return;
    const reduced = prefersReducedMotion(), targets = computeLayout(tray.clientWidth || 1000, tray.clientHeight || 270, scaleRef.current, mode, mode === "shuffle" ? ++seedRef.current : 0);
    stateRef.current.forEach((s, i) => {
      s.vx = s.vy = 0; s.tx = targets[i].cx; s.ty = targets[i].cy; s.tRot = targets[i].rot;
      if (reduced) { s.cx = s.tx; s.cy = s.ty; s.vRot = s.rot = s.tRot; s.springing = false; paint(i); } else s.springing = true;
    });
    if (!reduced) startLoop();
  };

  return (
    <footer className="landing-footer" aria-label="ZeroWaste footer">
      <div className="landing-footer__inner">
        <div className="footer-cta">
          <div className="footer-cta__copy">
            <span className="footer-cta__eyebrow mono">READY FOR CLOSING TIME</span>
            <h2 className="footer-cta__title">Got untouched trays tonight?</h2>
            <p className="footer-cta__sub">List surplus in under 60 seconds or join nearby volunteers to rescue hot meals before the safety timer closes.</p>
          </div>
          <div className="footer-cta__actions">
            <button type="button" className="btn footer-btn-primary" onClick={() => onEnterApp("host")}>Open Host Portal</button>
            <button type="button" className="btn footer-btn-outline" onClick={() => onEnterApp("volunteer")}>View Volunteer Feed</button>
          </div>
        </div>
        <div className="footer-grid">
          <div className="footer-col footer-col--brand">
            <div className="footer-brand"><BrandMark /></div>
            <p className="footer-mission">Real-time surplus food dispatch connecting event kitchens with verified local volunteers and NGOs.</p>
            <span className="footer-status-pill mono"><span>Zero commission · Free to use</span></span>
          </div>
          <nav className="footer-col" aria-label="Explore landing page sections">
            <h3 className="footer-col__title mono">Explore</h3>
            <ul className="footer-links">{EXPLORE_LINKS.map(([id, lbl]) => <li key={id}><a href={`#${id}`} className="footer-link" onClick={(e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" }); }}>{lbl}</a></li>)}</ul>
          </nav>
          <div className="footer-col">
            <h3 className="footer-col__title mono">Platform &amp; Architecture</h3>
            <ul className="footer-links">
              <li><button type="button" className="footer-link" onClick={() => onEnterApp("host")}>Host Portal</button></li>
              <li><button type="button" className="footer-link" onClick={() => onEnterApp("volunteer")}>Volunteer Feed</button></li>
              <li><a href="mailto:partners@zerowaste-rescue.org?subject=NGO%20Verification%20%26%20Onboarding" className="footer-link">NGO Verification &amp; Contact</a></li>
            </ul>
            <p className="footer-stack-note mono">Serverless stack · HTTP API, Lambda, DynamoDB, Step Functions &amp; SNS</p>
          </div>
        </div>
        <div ref={trayRef} className="sticker-tray" aria-label="Interactive draggable stickers playground">
          <span className="sticker-tray__hint mono" aria-hidden="true">KITCHEN STICKER TRAY · GRAB, DRAG &amp; TOSS</span>
          <div className="sticker-tray__controls">
            <button type="button" className="sticker-ctrl mono" onClick={() => rearrange("shuffle")}>Shuffle</button>
            <button type="button" className="sticker-ctrl mono" onClick={() => rearrange("tidy")}>Tidy Up</button>
          </div>
          {STICKERS.map((st, idx) => (
            <div key={st.id} ref={(n) => { elRefs.current[idx] = n; }} role="button" tabIndex={0} aria-label={`${st.label}. Drag to move or press Enter to spin.`} className="sticker-item" style={{ width: `${st.w}px`, height: `${st.h}px` }} onPointerDown={(e) => onDown(idx, e)} onPointerMove={(e) => onMove(idx, e)} onPointerUp={(e) => onUp(idx, e)} onPointerCancel={(e) => onUp(idx, e)} onDoubleClick={() => spin(idx)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); spin(idx); } }}>
              <svg width={st.w} height={st.h} viewBox={`0 0 ${st.w} ${st.h}`} fill="none" aria-hidden="true">{STICKER_ART[st.id]}</svg>
            </div>
          ))}
        </div>
        <div className="footer-bottom">
          <span>© 2026 · Built to rescue surplus food before midnight.</span>
          <button type="button" className="footer-top-btn" onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" })}><span>Back to top</span><span className="footer-top-btn__arrow" aria-hidden="true">↑</span></button>
        </div>
      </div>
    </footer>
  );
}
