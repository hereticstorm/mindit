"use client";

import { motion } from "motion/react";
import { ArrowUpRight } from "lucide-react";
import { modeConfig } from "./modes";
import type { Mode } from "./types";

export function EmptyState({
  mode,
  onPick,
}: {
  mode: Mode;
  onPick: (prompt: string) => void;
}) {
  const config = modeConfig(mode);

  return (
    <div className="flex min-h-full flex-col items-center justify-center px-1 py-14 text-center">
      <motion.div
        key={`icon-${mode}`}
        initial={{ opacity: 0, scale: 0.9, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 320, damping: 26 }}
        className="relative mb-6"
      >
        <div className="absolute inset-0 animate-pulse-soft rounded-2xl bg-brand/30 blur-2xl" />
        <div className="relative flex size-14 items-center justify-center rounded-2xl border border-brand/25 bg-gradient-to-b from-brand/20 to-brand/[0.04]">
          <config.icon className="size-6 text-brand" />
        </div>
      </motion.div>

      <motion.h1
        key={`heading-${mode}`}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.04, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="text-balance text-3xl font-semibold tracking-[-0.035em] sm:text-4xl"
      >
        {config.heading}
      </motion.h1>
      <motion.p
        key={`blurb-${mode}`}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="mt-3 max-w-md text-pretty text-sm leading-6 text-muted-foreground"
      >
        {config.blurb}
      </motion.p>

      <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {config.suggestions.map((suggestion, index) => (
          <motion.button
            key={`${mode}-${suggestion}`}
            type="button"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.12 + index * 0.05, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.99 }}
            onClick={() => onPick(suggestion)}
            className="group flex items-start gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-left transition-colors hover:border-brand/25 hover:bg-white/[0.04]"
          >
            <span className="mt-0.5 font-mono text-[10px] text-muted-foreground/35 transition-colors group-hover:text-brand">
              0{index + 1}
            </span>
            <span className="min-w-0 flex-1 text-[13px] leading-5 text-foreground/75 group-hover:text-foreground">
              {suggestion}
            </span>
            <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-transparent transition-all duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-brand" />
          </motion.button>
        ))}
      </div>
    </div>
  );
}
