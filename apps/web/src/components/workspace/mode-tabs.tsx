"use client";

import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { MODES } from "./modes";
import type { Mode } from "./types";

export function ModeTabs({
  mode,
  onChange,
}: {
  mode: Mode;
  onChange: (mode: Mode) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="mode"
      className="flex items-center gap-0.5 rounded-full border border-white/[0.06] bg-white/[0.02] p-0.5"
    >
      {MODES.map((item) => {
        const active = item.id === mode;
        return (
          <motion.button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={item.label}
            whileTap={{ scale: 0.94 }}
            onClick={() => onChange(item.id)}
            className={cn(
              "relative flex h-7 items-center gap-1.5 rounded-full px-2 text-[11px] font-medium transition-colors sm:px-3",
              active ? "text-foreground" : "text-muted-foreground/60 hover:text-foreground",
            )}
          >
            {active && (
              <motion.span
                layoutId="mode-pill"
                className="absolute inset-0 rounded-full bg-white/[0.08] shadow-[0_1px_0_0_rgba(255,255,255,0.06)_inset]"
                transition={{ type: "spring", stiffness: 520, damping: 38 }}
              />
            )}
            <item.icon
              className={cn(
                "relative size-3.5 transition-all duration-200",
                active && "scale-110 text-brand",
              )}
            />
            <span className="relative hidden sm:inline">{item.label}</span>
          </motion.button>
        );
      })}
    </div>
  );
}
