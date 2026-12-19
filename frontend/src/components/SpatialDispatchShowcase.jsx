import { useEffect, useRef } from "react";

// Pixel-exact crop constants measured from 1280x720 raw video:
// Box A (encoded scrub-ready MP4): x=216, y=54, width=860, height=508 (excluding margins, watermark, 3rd skeleton bar)
// Box B (final 2-row sorted list): x=260, y=368, width=748, height=190 (raw coords; ~7-8px breathing padding)
const BOX_A = { width: 860, height: 508 };
const BOX_B_NORM = {
  x: 44 / 860,
  y: 314 / 508,
  width: 748 / 860,
  height: 190 / 508,
};

const FALLBACK_DURATION_SEC = 9.3;
const PLAY_END_PROGRESS = 0.96;
const ZOOM_START_PROGRESS = 0.62; // ~6.0s into the 9.3s clip as the green dot dives into the list
const ZOOM_END_PROGRESS = 0.92;   // ~8.9s as the 2-row list settles upright
const UPRIGHT_PERSPECTIVE_RATIO = 1.45;
const UPRIGHT_TILT_DEG = 22;      // Counter-tilts backward-leaning video card to face straight out
const UPRIGHT_SCALE_Y = 1.34;     // Restores vertical circle & pill proportions from camera pitch
const LERP_FACTOR = 0.14;
const SNAP_EPSILON = 0.0005;
const SEEK_EPSILON_SEC = 0.016;

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

export default function SpatialDispatchShowcase() {
  const runwayRef = useRef(null);
  const stickyRef = useRef(null);
  const frameRef = useRef(null);
  const viewportRef = useRef(null);
  const planeRef = useRef(null);
  const videoRef = useRef(null);

  useEffect(() => {
    const runway = runwayRef.current;
    const sticky = stickyRef.current;
    const frame = frameRef.current;
    const viewport = viewportRef.current;
    const plane = planeRef.current;
    const video = videoRef.current;
    if (!runway || !sticky || !frame || !viewport || !plane || !video) return undefined;

    const reducedMotion = prefersReducedMotion();
    let targetProgress = reducedMotion ? 1 : 0;
    let displayProgress = reducedMotion ? 1 : 0;
    let rafId = 0;

    const getSafeDuration = () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : FALLBACK_DURATION_SEC;
      return Math.max(0.1, dur - 0.05);
    };

    const applyVisualState = (progress, forceSeek = false) => {
      const p = clamp01(progress);
      const baseW = frame.clientWidth;
      if (baseW > 0) {
        const baseH = baseW * (BOX_A.height / BOX_A.width);
        const zoomLinear = clamp01((p - ZOOM_START_PROGRESS) / (ZOOM_END_PROGRESS - ZOOM_START_PROGRESS));
        const z = easeInOutCubic(zoomLinear);

        const curX = z * BOX_B_NORM.x;
        const curY = z * BOX_B_NORM.y;
        const curW = 1 - z * (1 - BOX_B_NORM.width);
        const curH = 1 - z * (1 - BOX_B_NORM.height);
        const scale = 1 / curW;

        const cropH = baseH * curH * scale;
        const tiltDeg = UPRIGHT_TILT_DEG * z;
        const tiltRad = (tiltDeg * Math.PI) / 180;
        const sy = 1 + (UPRIGHT_SCALE_Y - 1) * z;
        const perspectivePx = UPRIGHT_PERSPECTIVE_RATIO * baseW;
        const viewportH = cropH * sy * Math.cos(tiltRad);

        const tx = -curX * baseW * scale;
        const ty = -curY * baseH * scale;

        viewport.style.height = `${viewportH.toFixed(2)}px`;
        plane.style.height = `${cropH.toFixed(2)}px`;
        plane.style.transform =
          z > 0.0005
            ? `translateY(-50%) perspective(${perspectivePx.toFixed(1)}px) rotateX(${(-tiltDeg).toFixed(2)}deg) scaleY(${sy.toFixed(4)})`
            : "translateY(-50%)";
        video.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${scale.toFixed(5)})`;
      }

      if (video.readyState >= 2) {
        const playRatio = clamp01(p / PLAY_END_PROGRESS);
        const targetTime = playRatio * getSafeDuration();
        if (forceSeek || Math.abs(video.currentTime - targetTime) >= SEEK_EPSILON_SEC) {
          video.currentTime = targetTime;
        }
      }
    };

    const readScrollProgress = () => {
      const runwayRect = runway.getBoundingClientRect();
      const stickyRect = sticky.getBoundingClientRect();
      const stickyTop = parseFloat(window.getComputedStyle(sticky).top) || 88;
      const pinTravel = Math.max(1, runwayRect.height - stickyRect.height);
      return clamp01((stickyTop - runwayRect.top) / pinTravel);
    };

    const tick = () => {
      rafId = 0;
      const diff = targetProgress - displayProgress;
      if (Math.abs(diff) < SNAP_EPSILON) {
        displayProgress = targetProgress;
        applyVisualState(displayProgress);
        return;
      }
      displayProgress += diff * LERP_FACTOR;
      applyVisualState(displayProgress);
      rafId = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      if (reducedMotion) return;
      targetProgress = readScrollProgress();
      if (!rafId) rafId = requestAnimationFrame(tick);
    };

    const onResize = () => {
      if (!reducedMotion) {
        targetProgress = readScrollProgress();
        displayProgress = targetProgress;
      }
      applyVisualState(displayProgress);
    };

    const onVideoReady = () => {
      video.pause();
      applyVisualState(displayProgress, true);
    };

    let resizeObserver;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => applyVisualState(displayProgress));
      resizeObserver.observe(frame);
    }

    onResize();
    if (video.readyState >= 2) onVideoReady();

    video.addEventListener("loadeddata", onVideoReady);
    video.addEventListener("loadedmetadata", onVideoReady);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      video.removeEventListener("loadeddata", onVideoReady);
      video.removeEventListener("loadedmetadata", onVideoReady);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <section ref={runwayRef} className="spatial-runway" aria-label="Spatial dispatch routing showcase">
      <div ref={stickyRef} className="spatial-sticky">
        <div className="spatial-card">
          <div className="spatial-copy">
            <span className="landing-eyebrow">Spatial Dispatch</span>
            <h2 className="landing-section__title">Map-first pickup routing</h2>
            <p className="spatial-copy__text">
              Every batch stores 6-decimal GPS coordinates, renders on a live Leaflet dispatch map with nearest-first sorting,
              and generates one-tap Google Maps Directions links inside email alerts.
            </p>
          </div>

          <div ref={frameRef} className="spatial-stage-frame">
            <div ref={viewportRef} className="spatial-viewport">
              <div ref={planeRef} className="spatial-plane">
                <video
                  ref={videoRef}
                  className="spatial-video"
                  src="/media/spatial-dispatch.mp4"
                  muted
                  playsInline
                  preload="auto"
                  disablePictureInPicture
                  aria-label="Scroll-driven animation showing nearest-first GPS distance calculation sorting Blue Location at 0.8 km and Green Location at 2.5 km"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
