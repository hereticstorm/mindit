"use client";

import { useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";

/**
 * Animates a number toward `value` once it becomes visible (and again whenever
 * `value` changes). Respects prefers-reduced-motion.
 */
export function CountUp({
  value,
  decimals = 0,
  duration = 750,
  delay = 0,
  format,
  className,
}: {
  value: number;
  decimals?: number;
  duration?: number;
  delay?: number;
  format?: (value: number) => string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const currentRef = useRef(0);
  const [display, setDisplay] = useState(0);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    const from = currentRef.current;
    const to = value;
    if (from === to) return;

    if (reduce) {
      currentRef.current = to;
      setDisplay(to);
      return;
    }

    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let start = 0;

    const tick = (now: number) => {
      if (!start) start = now;
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (to - from) * eased;
      currentRef.current = next;
      setDisplay(next);
      if (progress < 1) raf = requestAnimationFrame(tick);
      else {
        currentRef.current = to;
        setDisplay(to);
      }
    };

    const begin = () => {
      raf = requestAnimationFrame(tick);
    };

    if (delay > 0) timer = setTimeout(begin, delay);
    else begin();

    return () => {
      cancelAnimationFrame(raf);
      if (timer) clearTimeout(timer);
    };
  }, [value, visible, reduce, duration, delay]);

  const text = format
    ? format(display)
    : display.toLocaleString("en-US", {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });

  return (
    <span ref={ref} className={className}>
      {text}
    </span>
  );
}
