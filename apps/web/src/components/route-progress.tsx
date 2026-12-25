"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

type Phase = "idle" | "loading" | "done";

/**
 * Thin gradient bar at the very top of the viewport shown while client-side
 * navigations are in flight. Purely a navigation affordance — it does not
 * claim or measure real loading progress.
 */
export function RouteProgress() {
  const pathname = usePathname();
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<Phase>("idle");
  const firstPath = useRef(true);
  const failsafe = useRef<number | null>(null);

  useEffect(() => {
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    if (reduce) {
      setPhase("idle");
      return;
    }
    if (failsafe.current) window.clearTimeout(failsafe.current);
    setPhase("done");
    const timer = window.setTimeout(() => setPhase("idle"), 360);
    return () => window.clearTimeout(timer);
  }, [pathname, reduce]);

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target as Element | null;
      const anchor = target?.closest?.("a");
      if (!anchor) return;
      if (anchor.target === "_blank" || anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("http") || href.startsWith("mailto:")) {
        return;
      }
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) {
        return;
      }
      if (reduce) return;
      setPhase("loading");
      if (failsafe.current) window.clearTimeout(failsafe.current);
      failsafe.current = window.setTimeout(() => setPhase("idle"), 8000);
    };
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      if (failsafe.current) window.clearTimeout(failsafe.current);
    };
  }, [reduce]);

  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-[2px]">
      <div
        className={cn(
          "h-full origin-left bg-gradient-to-r from-brand via-brand-soft to-mint shadow-[0_0_12px_rgba(139,124,255,0.8)] transition-all ease-out",
          phase === "loading"
            ? "scale-x-[0.72] opacity-100 duration-[4000ms]"
            : phase === "done"
              ? "scale-x-100 opacity-0 duration-200"
              : "scale-x-0 opacity-0 duration-150",
        )}
      />
    </div>
  );
}
