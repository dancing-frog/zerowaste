import { useEffect, useRef } from "react";
import { clamp01, easeInOutCubic, prefersReducedMotion } from "../utils/core.js";

const BOX_A = { width: 860, height: 508 };
const BOX_B = { x: 44 / 860, y: 314 / 508, width: 748 / 860, height: 190 / 508 };
const FALLBACK_DUR = 9.3, PLAY_END = 0.96, ZOOM_START = 0.62, ZOOM_END = 0.92;
const PERSP_RATIO = 1.45, TILT_DEG = 22, SCALE_Y = 1.34, LERP = 0.14, SNAP_EPS = 0.0005, SEEK_EPS = 0.016;

export default function SpatialDispatchShowcase() {
  const runwayRef = useRef(null), stickyRef = useRef(null), frameRef = useRef(null);
  const viewportRef = useRef(null), planeRef = useRef(null), videoRef = useRef(null);

  useEffect(() => {
    const runway = runwayRef.current, sticky = stickyRef.current, frame = frameRef.current;
    const viewport = viewportRef.current, plane = planeRef.current, video = videoRef.current;
    if (!runway || !sticky || !frame || !viewport || !plane || !video) return undefined;

    const reduced = prefersReducedMotion();
    let target = reduced ? 1 : 0, display = target, raf = 0;

    const apply = (progress, forceSeek = false) => {
      const p = clamp01(progress), baseW = frame.clientWidth;
      if (baseW > 0) {
        const baseH = baseW * (BOX_A.height / BOX_A.width);
        const z = easeInOutCubic(clamp01((p - ZOOM_START) / (ZOOM_END - ZOOM_START)));
        const curW = 1 - z * (1 - BOX_B.width), curH = 1 - z * (1 - BOX_B.height), scale = 1 / curW;
        const cropH = baseH * curH * scale, tiltDeg = TILT_DEG * z, sy = 1 + (SCALE_Y - 1) * z;
        viewport.style.height = `${(cropH * sy * Math.cos((tiltDeg * Math.PI) / 180)).toFixed(2)}px`;
        plane.style.height = `${cropH.toFixed(2)}px`;
        plane.style.transform = z > 0.0005 ? `translateY(-50%) perspective(${(PERSP_RATIO * baseW).toFixed(1)}px) rotateX(${(-tiltDeg).toFixed(2)}deg) scaleY(${sy.toFixed(4)})` : "translateY(-50%)";
        video.style.transform = `translate3d(${(-z * BOX_B.x * baseW * scale).toFixed(2)}px, ${(-z * BOX_B.y * baseH * scale).toFixed(2)}px, 0) scale(${scale.toFixed(5)})`;
      }
      if (video.readyState >= 2) {
        const dur = Math.max(0.1, (Number.isFinite(video.duration) && video.duration > 0 ? video.duration : FALLBACK_DUR) - 0.05);
        const t = clamp01(p / PLAY_END) * dur;
        if (forceSeek || Math.abs(video.currentTime - t) >= SEEK_EPS) video.currentTime = t;
      }
    };

    const read = () => {
      const rr = runway.getBoundingClientRect(), sr = sticky.getBoundingClientRect();
      return clamp01(((parseFloat(window.getComputedStyle(sticky).top) || 88) - rr.top) / Math.max(1, rr.height - sr.height));
    };
    const tick = () => {
      raf = 0;
      const diff = target - display;
      if (Math.abs(diff) < SNAP_EPS) { display = target; apply(display); return; }
      display += diff * LERP; apply(display); raf = requestAnimationFrame(tick);
    };
    const onScroll = () => { if (!reduced) { target = read(); if (!raf) raf = requestAnimationFrame(tick); } };
    const onResize = () => { if (!reduced) target = display = read(); apply(display); };
    const onReady = () => { video.pause(); apply(display, true); };

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => apply(display)) : null;
    ro?.observe(frame);
    onResize();
    if (video.readyState >= 2) onReady();
    video.addEventListener("loadeddata", onReady);
    video.addEventListener("loadedmetadata", onReady);
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      video.removeEventListener("loadeddata", onReady);
      video.removeEventListener("loadedmetadata", onReady);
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
                <video ref={videoRef} className="spatial-video" src="/media/spatial-dispatch.mp4" muted playsInline preload="auto" disablePictureInPicture aria-label="Scroll-driven animation showing nearest-first GPS distance calculation sorting Blue Location at 0.8 km and Green Location at 2.5 km" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
