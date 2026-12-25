"use client";

import { useRef } from "react";
import { cn } from "@/lib/utils";

/**
 * Card wrapper that feeds the pointer position into CSS vars for the
 * `.spotlight::after` glow (globals.css). No layout or visual change at rest.
 */
export function SpotlightCard({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={ref}
      {...props}
      onPointerMove={(event) => {
        if (event.pointerType === "touch") return;
        const element = ref.current;
        if (!element) return;
        const rect = element.getBoundingClientRect();
        element.style.setProperty("--mx", `${Math.round(event.clientX - rect.left)}px`);
        element.style.setProperty("--my", `${Math.round(event.clientY - rect.top)}px`);
      }}
      className={cn("spotlight", className)}
    >
      {children}
    </div>
  );
}
