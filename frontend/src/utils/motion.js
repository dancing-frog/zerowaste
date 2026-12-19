import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { clamp01, prefersReducedMotion } from "./core.js";

export function useInViewOnce(ref, threshold = 0.25) {
  const [inView, setInView] = useState(() => prefersReducedMotion() || typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (inView || !ref.current) return undefined;
    const obs = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setInView(true); obs.disconnect(); } }, { threshold });
    obs.observe(ref.current);
    return () => obs.disconnect();
  }, [inView, ref, threshold]);
  return inView;
}

export function useScrollRaf(syncFn, onReduced) {
  useEffect(() => {
    if (prefersReducedMotion()) { onReduced?.(); return undefined; }
    let raf = 0;
    const run = () => { raf = 0; syncFn(); };
    const onEvt = () => { if (!raf) raf = requestAnimationFrame(run); };
    run();
    window.addEventListener("scroll", onEvt, { passive: true });
    window.addEventListener("resize", onEvt, { passive: true });
    return () => { if (raf) cancelAnimationFrame(raf); window.removeEventListener("scroll", onEvt); window.removeEventListener("resize", onEvt); };
  }, [onReduced, syncFn]);
}

export function useSlidingPill(groupRef, itemRefs, pillRef, activeKey, edgeIds) {
  const [ready, setReady] = useState(false);
  const sync = useCallback(() => {
    const group = groupRef.current, pill = pillRef.current, btn = itemRefs.current[activeKey];
    if (!group || !pill || !btn) return;
    if (edgeIds) {
      const first = itemRefs.current[edgeIds[0]], last = itemRefs.current[edgeIds[1]];
      if (first && last && Math.abs(last.offsetTop - first.offsetTop) > 4) { group.setAttribute("data-wrapped", "true"); return; }
      group.removeAttribute("data-wrapped");
    }
    pill.style.width = `${btn.offsetWidth}px`;
    pill.style.transform = `translate3d(${btn.offsetLeft}px, 0, 0)`;
  }, [activeKey, edgeIds, groupRef, itemRefs, pillRef]);

  useLayoutEffect(() => { sync(); }, [sync]);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setReady(true));
    window.addEventListener("resize", sync);
    const ro = typeof ResizeObserver !== "undefined" && groupRef.current ? new ResizeObserver(sync) : null;
    ro?.observe(groupRef.current);
    let alive = true;
    document.fonts?.ready?.then(() => { if (alive) sync(); });
    return () => { alive = false; cancelAnimationFrame(raf); window.removeEventListener("resize", sync); ro?.disconnect(); };
  }, [groupRef, sync]);
  return ready;
}

export function useSpotlight(containerRef, { enableTilt = false, useGlowVar = false } = {}) {
  const onPointerMove = useCallback((e) => {
    if (e.pointerType === "touch" || prefersReducedMotion() || !containerRef.current) return;
    const box = containerRef.current;
    if (!useGlowVar) box.setAttribute("data-glow", "true");
    for (const el of box.children) {
      const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      el.style.setProperty("--mouse-x", `${x}px`); el.style.setProperty("--mouse-y", `${y}px`);
      if (useGlowVar) el.style.setProperty("--glow-opacity", "1");
      if (enableTilt) {
        if (x >= 0 && x <= r.width && y >= 0 && y <= r.height && r.width > 0 && r.height > 0) {
          el.style.setProperty("--tilt-x", `${(-(y / r.height - 0.5) * 9).toFixed(2)}deg`);
          el.style.setProperty("--tilt-y", `${((x / r.width - 0.5) * 9).toFixed(2)}deg`);
          el.setAttribute("data-hovered", "true");
        } else { el.style.setProperty("--tilt-x", "0deg"); el.style.setProperty("--tilt-y", "0deg"); el.removeAttribute("data-hovered"); }
      }
    }
  }, [containerRef, enableTilt, useGlowVar]);

  const onPointerLeave = useCallback(() => {
    const box = containerRef.current; if (!box) return;
    if (!useGlowVar) box.removeAttribute("data-glow");
    for (const el of box.children) {
      if (useGlowVar) el.style.setProperty("--glow-opacity", "0");
      if (enableTilt) { el.style.setProperty("--tilt-x", "0deg"); el.style.setProperty("--tilt-y", "0deg"); el.removeAttribute("data-hovered"); }
    }
  }, [containerRef, enableTilt, useGlowVar]);
  return { onPointerMove, onPointerLeave };
}

export function useRunwayLerp(runwayRef, mapRaw, renderRef, clearRef, setupExtraRef) {
  useEffect(() => {
    const runway = runwayRef.current; if (!runway) return undefined;
    const isDesktop = () => window.innerWidth >= 900 && !prefersReducedMotion();
    let near = true, target = 0, current = 0, raf = 0;
    const read = () => { const r = runway.getBoundingClientRect(); return mapRaw(clamp01(-r.top / Math.max(1, r.height - window.innerHeight))); };
    const tick = () => {
      raf = 0; if (!isDesktop()) { clearRef.current(); return; }
      const diff = target - current;
      if (Math.abs(diff) < 0.0004) { current = target; renderRef.current(target); return; }
      current += diff * 0.12; renderRef.current(current);
      if (near) raf = requestAnimationFrame(tick);
    };
    const schedule = () => { if (!isDesktop()) { clearRef.current(); return; } target = read(); if (!raf && near) raf = requestAnimationFrame(tick); };
    const onResize = () => { if (!isDesktop()) { if (raf) { cancelAnimationFrame(raf); raf = 0; } clearRef.current(); return; } target = current = read(); renderRef.current(target); };
    const obs = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((es) => {
      near = es.some((e) => e.isIntersecting); if (near) schedule(); else if (raf) { cancelAnimationFrame(raf); raf = 0; }
    }, { rootMargin: "220px 0px" }) : null;
    obs?.observe(runway);
    const cleanupExtra = setupExtraRef?.current?.();
    onResize();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    return () => { if (raf) cancelAnimationFrame(raf); obs?.disconnect(); cleanupExtra?.(); window.removeEventListener("scroll", schedule); window.removeEventListener("resize", onResize); };
  }, [clearRef, mapRaw, renderRef, runwayRef, setupExtraRef]);
}
