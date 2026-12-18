import { useCallback, useEffect, useRef } from "react";
import { BrandMark } from "./TopBar.jsx";

const MIN_SPLIT = 2;
const MAX_SPLIT = 98;
const INITIAL_SPLIT = 92;
const INTRO_DURATION_MS = 1250;

function clampSplit(value) {
  return Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, value));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

// Starts at 92% (far right), pulls left to 76% for a peek, jumps right to 94%, settles at 92%
function computeIntroSplit(t) {
  if (t < 0.5) {
    return 92 - 16 * easeInOutCubic(t / 0.5);
  }
  if (t < 0.82) {
    return 76 + 18 * easeInOutCubic((t - 0.5) / 0.32);
  }
  return 94 - 2 * easeInOutCubic((t - 0.82) / 0.18);
}

function HeroLayerContent({
  variant,
  bgSrc,
  textSrc,
  demoToolsEnabled,
  onEnterApp,
  interactive = true,
}) {
  const isPhoto = variant === "photo";
  const tabIndex = interactive ? undefined : -1;

  return (
    <div
      className={`ba-layer ba-layer--${variant}`}
      aria-hidden={interactive ? undefined : "true"}
    >
      <img
        className="ba-bg"
        src={bgSrc}
        alt={
          isPhoto
            ? "Catering trays brimming with surplus event food ready for rescue"
            : "Architectural sketch of empty catering trays once food is rescued"
        }
        draggable={false}
      />
      <div className={`ba-scrim ba-scrim--${variant}`} aria-hidden="true" />

      <header className={`ba-nav ba-nav--${variant}`}>
        <div className="ba-nav__inner">
          <div className="brand">
            <BrandMark />
          </div>
          <button
            type="button"
            className={`btn ba-nav-cta ba-nav-cta--${variant}`}
            onClick={() => onEnterApp("volunteer")}
            tabIndex={tabIndex}
          >
            {demoToolsEnabled ? "Login / Demo" : "Login"}
          </button>
        </div>
      </header>

      <div className="ba-wordmark-box">
        <img
          className={`ba-wordmark ba-wordmark--${variant}`}
          src={textSrc}
          alt={interactive ? "ZeroWaste" : ""}
          width={1766}
          height={738}
          draggable={false}
        />
      </div>

      <div className={`ba-bottom ba-bottom--${variant}`}>
        <div className="ba-bottom__inner">
          <div className="ba-bottom__copy">
            <span className="ba-state-kicker mono">
              {isPhoto ? "Surplus Ready · Live Dispatch" : "Zero Waste · Trays Cleared"}
            </span>
            <p className="ba-bottom__tagline">
              Route tonight&apos;s event surplus to nearby volunteers while it is still fresh.
            </p>
          </div>
          <div className="ba-bottom__actions">
            <button
              type="button"
              className={`btn ba-cta-primary ba-cta-primary--${variant}`}
              onClick={() => onEnterApp("host")}
              tabIndex={tabIndex}
            >
              List Surplus Food
            </button>
            <button
              type="button"
              className={`btn ba-cta-secondary ba-cta-secondary--${variant}`}
              onClick={() => onEnterApp("volunteer")}
              tabIndex={tabIndex}
            >
              Join as a Rescue Partner
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function BeforeAfterHero({ demoToolsEnabled, onEnterApp }) {
  const heroRef = useRef(null);
  const handleRef = useRef(null);
  const splitRef = useRef(INITIAL_SPLIT);
  const draggingRef = useRef(false);
  const activePointerIdRef = useRef(null);
  const introRafRef = useRef(0);

  const applySplit = useCallback((rawPct) => {
    const pct = clampSplit(rawPct);
    splitRef.current = pct;
    heroRef.current?.style.setProperty("--split", `${pct.toFixed(3)}%`);
    handleRef.current?.setAttribute("aria-valuenow", String(Math.round(pct)));
  }, []);

  const cancelIntro = useCallback(() => {
    if (introRafRef.current) {
      cancelAnimationFrame(introRafRef.current);
      introRafRef.current = 0;
    }
  }, []);

  useEffect(() => {
    applySplit(INITIAL_SPLIT);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      return undefined;
    }

    let startTs = 0;
    const step = (ts) => {
      if (!startTs) startTs = ts;
      const t = Math.min(1, (ts - startTs) / INTRO_DURATION_MS);
      applySplit(computeIntroSplit(t));
      if (t < 1) {
        introRafRef.current = requestAnimationFrame(step);
      } else {
        introRafRef.current = 0;
        applySplit(INITIAL_SPLIT);
      }
    };

    const delayId = window.setTimeout(() => {
      introRafRef.current = requestAnimationFrame(step);
    }, 320);

    return () => {
      window.clearTimeout(delayId);
      cancelIntro();
    };
  }, [applySplit, cancelIntro]);

  const updateFromClientX = useCallback(
    (clientX) => {
      const rect = heroRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      applySplit(((clientX - rect.left) / rect.width) * 100);
    },
    [applySplit]
  );

  const startDrag = useCallback(
    (event) => {
      if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") {
        return;
      }
      const target = event.target;
      const isHandle = Boolean(target?.closest?.(".ba-divider-hit"));
      if (!isHandle && target?.closest?.("button, a")) {
        return;
      }
      if (event.pointerType === "touch" && !isHandle) {
        return;
      }

      cancelIntro();
      draggingRef.current = true;
      activePointerIdRef.current = event.pointerId;
      heroRef.current?.setAttribute("data-dragging", "true");
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture errors on synthetic events.
      }
      updateFromClientX(event.clientX);
    },
    [cancelIntro, updateFromClientX]
  );

  const moveDrag = useCallback(
    (event) => {
      if (!draggingRef.current || activePointerIdRef.current !== event.pointerId) return;
      updateFromClientX(event.clientX);
    },
    [updateFromClientX]
  );

  const endDrag = useCallback((event) => {
    if (!draggingRef.current || activePointerIdRef.current !== event.pointerId) return;
    draggingRef.current = false;
    activePointerIdRef.current = null;
    heroRef.current?.removeAttribute("data-dragging");
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore release errors.
    }
  }, []);

  const handleKeyDown = useCallback(
    (event) => {
      const step = event.shiftKey ? 10 : 2;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        cancelIntro();
        applySplit(splitRef.current - step);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        cancelIntro();
        applySplit(splitRef.current + step);
      } else if (event.key === "Home") {
        event.preventDefault();
        cancelIntro();
        applySplit(MIN_SPLIT);
      } else if (event.key === "End") {
        event.preventDefault();
        cancelIntro();
        applySplit(MAX_SPLIT);
      }
    },
    [applySplit, cancelIntro]
  );

  return (
    <section
      ref={heroRef}
      className="ba-hero"
      aria-label="Interactive surplus food rescue comparison"
      onPointerDown={startDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* Layer 1 (Base / Right): Full-color food photo + Gold ZeroWaste */}
      <HeroLayerContent
        variant="photo"
        bgSrc="/assets/before-bg.jpg"
        textSrc="/assets/before-text-clean.png"
        demoToolsEnabled={demoToolsEnabled}
        onEnterApp={onEnterApp}
        interactive={false}
      />

      {/* Layer 2 (Top / Left): Architectural sketch + Sketch ZeroWaste, clipped by --split */}
      <HeroLayerContent
        variant="sketch"
        bgSrc="/assets/after-bg.jpg"
        textSrc="/assets/after-text-clean.png"
        demoToolsEnabled={demoToolsEnabled}
        onEnterApp={onEnterApp}
        interactive={true}
      />

      {/* Vertical Seam + Tactile Circular Handle */}
      <div className="ba-divider-hit">
        <div className="ba-seam" aria-hidden="true" />
        <div className="ba-handle-wrap">
          <button
            ref={handleRef}
            type="button"
            role="slider"
            className="ba-handle"
            aria-label="Drag divider to reveal full surplus trays"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={INITIAL_SPLIT}
            onKeyDown={handleKeyDown}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M9 7l-5 5 5 5M15 7l5 5-5 5"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
      </div>
    </section>
  );
}
