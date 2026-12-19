import { useCallback, useEffect, useRef } from "react";
import { BrandMark } from "./TopBar.jsx";
import { clamp, easeInOutCubic, prefersReducedMotion } from "../utils/core.js";

const MIN_SPLIT = 2, MAX_SPLIT = 98, INITIAL_SPLIT = 92, INTRO_MS = 1250;
const computeIntroSplit = (t) =>
  t < 0.5 ? 92 - 16 * easeInOutCubic(t / 0.5) : t < 0.82 ? 76 + 18 * easeInOutCubic((t - 0.5) / 0.32) : 94 - 2 * easeInOutCubic((t - 0.82) / 0.18);

function HeroLayerContent({ variant, bgSrc, textSrc, showDemoEntry, demoLoading, onOpenAuth, onEnterDemo, onEnterApp, interactive = true }) {
  const isPhoto = variant === "photo", tabIndex = interactive ? undefined : -1;
  return (
    <div className={`ba-layer ba-layer--${variant}`} aria-hidden={interactive ? undefined : "true"}>
      <img className="ba-bg" src={bgSrc} alt={isPhoto ? "Catering trays brimming with surplus event food ready for rescue" : "Architectural sketch of empty catering trays once food is rescued"} draggable={false} />
      <div className={`ba-scrim ba-scrim--${variant}`} aria-hidden="true" />
      <header className={`ba-nav ba-nav--${variant}`}>
        <div className="ba-nav__inner">
          <div className="brand"><BrandMark /></div>
          <div className="ba-nav__actions">
            <button type="button" className={`btn ba-nav-cta ba-nav-cta--${variant}`} onClick={() => (onOpenAuth ? onOpenAuth("signin") : onEnterApp?.("volunteer"))} tabIndex={tabIndex}>
              Login
            </button>
            {showDemoEntry && (
              <button type="button" className={`btn ba-nav-demo ba-nav-demo--${variant}`} onClick={() => (onEnterDemo ? onEnterDemo("volunteer") : onEnterApp?.("volunteer"))} disabled={demoLoading} tabIndex={tabIndex}>
                {demoLoading ? "Starting..." : "Demo"}
              </button>
            )}
          </div>
        </div>
      </header>
      <div className="ba-wordmark-box">
        <img className={`ba-wordmark ba-wordmark--${variant}`} src={textSrc} alt={interactive ? "ZeroWaste" : ""} width={1766} height={738} draggable={false} />
      </div>
      <div className={`ba-bottom ba-bottom--${variant}`}>
        <div className="ba-bottom__inner">
          <div className="ba-bottom__copy">
            <span className="ba-state-kicker mono">{isPhoto ? "Surplus Ready · Live Dispatch" : "Zero Waste · Trays Cleared"}</span>
            <p className="ba-bottom__tagline">Route tonight&apos;s event surplus to nearby volunteers while it is still fresh.</p>
          </div>
          <div className="ba-bottom__actions">
            <button type="button" className={`btn ba-cta-primary ba-cta-primary--${variant}`} onClick={() => onEnterApp("host")} tabIndex={tabIndex}>List Surplus Food</button>
            <button type="button" className={`btn ba-cta-secondary ba-cta-secondary--${variant}`} onClick={() => onEnterApp("volunteer")} tabIndex={tabIndex}>Join as a Rescue Partner</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BeforeAfterHero({ showDemoEntry = false, demoToolsEnabled = false, demoLoading = false, onOpenAuth, onEnterDemo, onEnterApp }) {
  const showDemo = Boolean(showDemoEntry || demoToolsEnabled);
  const heroRef = useRef(null), handleRef = useRef(null), splitRef = useRef(INITIAL_SPLIT), dragRef = useRef({ active: false, id: null }), introRafRef = useRef(0);

  const applySplit = useCallback((raw) => {
    const pct = clamp(raw, MIN_SPLIT, MAX_SPLIT);
    splitRef.current = pct;
    heroRef.current?.style.setProperty("--split", `${pct.toFixed(3)}%`);
    handleRef.current?.setAttribute("aria-valuenow", String(Math.round(pct)));
  }, []);

  const cancelIntro = useCallback(() => { if (introRafRef.current) { cancelAnimationFrame(introRafRef.current); introRafRef.current = 0; } }, []);

  useEffect(() => {
    applySplit(INITIAL_SPLIT);
    if (prefersReducedMotion()) return undefined;
    let t0 = 0;
    const step = (ts) => {
      if (!t0) t0 = ts;
      const t = Math.min(1, (ts - t0) / INTRO_MS);
      applySplit(computeIntroSplit(t));
      if (t < 1) introRafRef.current = requestAnimationFrame(step);
      else { introRafRef.current = 0; applySplit(INITIAL_SPLIT); }
    };
    const id = window.setTimeout(() => { introRafRef.current = requestAnimationFrame(step); }, 320);
    return () => { window.clearTimeout(id); cancelIntro(); };
  }, [applySplit, cancelIntro]);

  const setFromX = useCallback((clientX) => {
    const r = heroRef.current?.getBoundingClientRect();
    if (r && r.width > 0) applySplit(((clientX - r.left) / r.width) * 100);
  }, [applySplit]);

  const startDrag = useCallback((e) => {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === "mouse") return;
    const isHandle = Boolean(e.target?.closest?.(".ba-divider-hit"));
    if ((!isHandle && e.target?.closest?.("button, a")) || (e.pointerType === "touch" && !isHandle)) return;
    cancelIntro();
    dragRef.current = { active: true, id: e.pointerId };
    heroRef.current?.setAttribute("data-dragging", "true");
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    setFromX(e.clientX);
  }, [cancelIntro, setFromX]);

  const moveDrag = useCallback((e) => { if (dragRef.current.active && dragRef.current.id === e.pointerId) setFromX(e.clientX); }, [setFromX]);
  const endDrag = useCallback((e) => {
    if (!dragRef.current.active || dragRef.current.id !== e.pointerId) return;
    dragRef.current = { active: false, id: null };
    heroRef.current?.removeAttribute("data-dragging");
    try { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  }, []);

  const handleKeyDown = useCallback((e) => {
    const step = e.shiftKey ? 10 : 2;
    const next = e.key === "ArrowLeft" ? splitRef.current - step : e.key === "ArrowRight" ? splitRef.current + step : e.key === "Home" ? MIN_SPLIT : e.key === "End" ? MAX_SPLIT : null;
    if (next !== null) { e.preventDefault(); cancelIntro(); applySplit(next); }
  }, [applySplit, cancelIntro]);

  return (
    <section ref={heroRef} className="ba-hero" aria-label="Interactive surplus food rescue comparison" onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}>
      <HeroLayerContent variant="photo" bgSrc="/assets/before-bg.jpg" textSrc="/assets/before-text-clean.png" showDemoEntry={showDemo} demoLoading={demoLoading} onOpenAuth={onOpenAuth} onEnterDemo={onEnterDemo} onEnterApp={onEnterApp} interactive={false} />
      <HeroLayerContent variant="sketch" bgSrc="/assets/after-bg.jpg" textSrc="/assets/after-text-clean.png" showDemoEntry={showDemo} demoLoading={demoLoading} onOpenAuth={onOpenAuth} onEnterDemo={onEnterDemo} onEnterApp={onEnterApp} interactive={true} />
      <div className="ba-divider-hit">
        <div className="ba-seam" aria-hidden="true" />
        <div className="ba-handle-wrap">
          <button ref={handleRef} type="button" role="slider" className="ba-handle" aria-label="Drag divider to reveal full surplus trays" aria-valuemin={0} aria-valuemax={100} aria-valuenow={INITIAL_SPLIT} onKeyDown={handleKeyDown}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M9 7l-5 5 5 5M15 7l5 5-5 5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </div>
    </section>
  );
}
