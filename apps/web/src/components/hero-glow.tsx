"use client";

import { useEffect, useRef } from "react";

/**
 * Hero backdrop with a gentle pointer parallax on fine pointers. The aurora and
 * floating blobs keep their own CSS animations; this only nudges the layer.
 */
export function HeroGlow() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    if (reduce || coarse) return;
    let raf = 0;
    let x = 0;
    let y = 0;
    const onMove = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      x = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
      y = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          element.style.setProperty("--px", x.toFixed(3));
          element.style.setProperty("--py", y.toFixed(3));
        });
      }
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div ref={ref} aria-hidden className="pointer-events-none absolute inset-0">
      <div className="hero-parallax absolute inset-0">
        <div className="absolute left-1/2 top-[-240px] h-[560px] w-[900px] -translate-x-1/2 animate-aurora rounded-full bg-brand/20 blur-[140px]" />
        <div className="absolute right-[8%] top-44 size-72 animate-float rounded-full bg-mint/[0.07] blur-[110px]" />
      </div>
      <div className="absolute inset-0 bg-grid opacity-70 [mask-image:radial-gradient(ellipse_62%_52%_at_50%_0%,black,transparent)]" />
      <div className="grain absolute inset-0" />
    </div>
  );
}
