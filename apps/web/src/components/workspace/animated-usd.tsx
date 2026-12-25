"use client";

import { useEffect, useRef, useState } from "react";
import { formatUsd } from "@/lib/utils";

export function AnimatedUsd({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const displayRef = useRef(value);
  const [bump, setBump] = useState(0);

  useEffect(() => {
    const from = displayRef.current;
    const to = value;
    if (from === to) return;

    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      displayRef.current = to;
      setDisplay(to);
      return;
    }

    setBump((count) => count + 1);
    const start = performance.now();
    const duration = 600;
    let frame = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (to - from) * eased;
      displayRef.current = next;
      setDisplay(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
      else displayRef.current = to;
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return (
    <span
      key={bump}
      className={`inline-block tabular-nums ${bump > 0 ? "animate-cost-pop" : ""}`}
    >
      {formatUsd(display)}
    </span>
  );
}
