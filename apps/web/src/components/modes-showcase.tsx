"use client";

import { useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, Check, Globe, Play, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { ASPECT_RATIOS, MODES } from "@/components/workspace/modes";
import type { Mode } from "@/components/workspace/types";

const BLURBS: Record<Mode, string> = {
  chat: "open models, streamed token by token.",
  image: "text to pictures. pick a shape, keep it.",
  audio: "scripts to speech, in the voice you pick.",
  research: "searches the web, reads the sources, cites them.",
};

const ease = [0.16, 1, 0.3, 1] as const;

export function ModesShowcase() {
  const [mode, setMode] = useState<Mode>("chat");
  const reduce = useReducedMotion();
  const active = MODES.find((item) => item.id === mode) ?? MODES[0]!;

  return (
    <SpotlightCard className="relative overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.015]">
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-brand/10 blur-[100px]"
      />
      <div className="relative grid md:grid-cols-[290px_1fr]">
        <div className="flex flex-col gap-1 p-3 sm:p-4">
          {MODES.map((item) => {
            const selected = item.id === mode;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMode(item.id)}
                className={cn(
                  "relative flex items-start gap-3 rounded-xl p-3 text-left transition-colors",
                  selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {selected && (
                  <motion.span
                    layoutId="showcase-pill"
                    className="absolute inset-0 rounded-xl border border-white/[0.07] bg-white/[0.045]"
                    transition={{ type: "spring", stiffness: 480, damping: 38 }}
                  />
                )}
                <span
                  className={cn(
                    "relative mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border transition-all duration-300",
                    selected
                      ? "scale-105 border-brand/25 bg-brand/10 text-brand"
                      : "border-white/[0.06] bg-white/[0.02] text-muted-foreground/60",
                  )}
                >
                  <item.icon className="size-4" />
                </span>
                <span className="relative min-w-0 flex-1">
                  <span className="block text-[13px] font-medium">{item.label}</span>
                  <span className="mt-0.5 block text-[11.5px] leading-4 text-muted-foreground/70">
                    {BLURBS[item.id]}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative flex min-h-[360px] flex-col border-t border-white/[0.06] md:border-l md:border-t-0">
          <div className="flex-1 p-5 sm:p-7">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={mode}
                initial={reduce ? false : { opacity: 0, y: 12, filter: "blur(6px)" }}
                animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
                exit={reduce ? undefined : { opacity: 0, y: -8, filter: "blur(6px)" }}
                transition={{ duration: 0.3, ease }}
              >
                {mode === "chat" && <ChatPreview />}
                {mode === "image" && <ImagePreview />}
                {mode === "audio" && <AudioPreview />}
                {mode === "research" && <ResearchPreview />}
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-4 sm:px-7">
            <p className="min-w-0 truncate text-[11px] text-muted-foreground/60">
              {active.placeholder}
            </p>
            <Link
              href={`/chat?mode=${mode}`}
              className="group/try inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.03] px-3.5 text-[11px] font-medium text-foreground transition-colors hover:border-brand/30 hover:bg-brand/10"
            >
              try {active.label}
              <ArrowRight className="size-3 transition-transform duration-200 group-hover/try:translate-x-0.5" />
            </Link>
          </div>
        </div>
      </div>
    </SpotlightCard>
  );
}

function ChatPreview() {
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center gap-5">
      <div className="flex justify-end">
        <p className="rounded-2xl rounded-br-md border border-white/[0.07] bg-white/[0.05] px-4 py-2 text-[13px] text-foreground/85">
          explain solana PDAs in one line
        </p>
      </div>
      <div className="flex gap-3">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-brand/20 bg-brand/10">
          <Sparkles className="size-3.5 text-brand" />
        </span>
        <div className="space-y-2.5">
          <p className="text-[14px] leading-6 text-foreground/85">
            an address a program can sign for, derived from seeds and the program id.
          </p>
          <div className="flex flex-wrap gap-1.5">
            {["plain words", "no fluff", "markdown when it helps"].map((chip, index) => (
              <motion.span
                key={chip}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.12 + index * 0.07 }}
                className="rounded-full border border-white/[0.06] bg-white/[0.02] px-2 py-0.5 font-mono text-[9.5px] text-muted-foreground/60"
              >
                {chip}
              </motion.span>
            ))}
          </div>
          <p className="flex items-center gap-2 font-mono text-[10px] text-muted-foreground/40">
            <span className="inline-block h-3.5 w-1.5 animate-caret rounded-sm bg-brand/80" />
            deepseek-flash · 38 tokens · <span className="text-mint/60">$0.000011</span>
          </p>
        </div>
      </div>
    </div>
  );
}

function ImagePreview() {
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center gap-3">
      <div className="flex items-center justify-between">
        <p className="truncate text-[13px] text-foreground/80">
          “a neon koi fish swimming through clouds”
        </p>
        <span className="hidden shrink-0 rounded-full border border-white/[0.06] px-2 py-0.5 font-mono text-[9.5px] text-muted-foreground/50 sm:inline">
          16:9
        </span>
      </div>

      <div className="relative aspect-[16/8] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#170b2e]">
        <div className="absolute -left-10 -top-14 size-64 animate-float rounded-full bg-[#8b7cff] opacity-70 blur-[64px]" />
        <div className="absolute -bottom-16 right-0 size-72 rounded-full bg-[#22d3ee] opacity-60 blur-[72px]" />
        <div className="absolute left-1/2 top-1/2 size-40 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ff7ab6] opacity-60 blur-[52px]" />
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
        <div
          aria-hidden
          className="absolute inset-0 animate-shimmer bg-[length:200%_100%] bg-gradient-to-r from-transparent via-white/[0.07] to-transparent"
        />
        <div className="absolute inset-x-4 bottom-3 flex items-center justify-between font-mono text-[10px] text-white/70">
          <span>mindit demo · 1024 × 576</span>
          <span className="rounded-full border border-white/15 bg-black/40 px-2 py-0.5 backdrop-blur">
            ready in 1.2s
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between font-mono text-[10px] text-muted-foreground/45">
        <div className="flex gap-1.5">
          {ASPECT_RATIOS.map((ratio) => (
            <span
              key={ratio}
              className={cn(
                "rounded-full border px-2 py-0.5",
                ratio === "16:9"
                  ? "border-brand/25 bg-brand/10 text-brand-soft"
                  : "border-white/[0.06]",
              )}
            >
              {ratio}
            </span>
          ))}
        </div>
        <span className="hidden sm:inline">$0.0030 / image</span>
      </div>
    </div>
  );
}

const WAVE = [
  30, 55, 42, 78, 48, 88, 64, 96, 72, 58, 84, 46, 68, 92, 54, 76, 38, 62, 86, 50, 70, 44, 82,
  60, 94, 52, 74, 40, 66, 88, 56, 78, 34, 64, 90, 48,
];

function AudioPreview() {
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center gap-4">
      <div className="flex justify-end">
        <p className="rounded-2xl rounded-br-md border border-white/[0.07] bg-white/[0.05] px-4 py-2 text-[13px] text-foreground/85">
          welcome to mindit. the first ten messages are on us.
        </p>
      </div>

      <div className="flex items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3 pr-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#9b8dff] to-[#7c5cff] text-white shadow-[0_8px_24px_-8px_rgba(124,92,255,0.8)]">
          <Play className="size-4 translate-x-px" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex h-9 items-center gap-[2px]">
            {WAVE.map((height, index) => (
              <span
                key={index}
                style={{
                  height: `${height}%`,
                  animationDelay: `${(index % 7) * 110}ms`,
                }}
                className={cn(
                  "w-full flex-1 rounded-full",
                  index < 14
                    ? "animate-typing bg-brand-soft"
                    : "bg-white/15",
                )}
              />
            ))}
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted-foreground/55">
            <span>nova · speech</span>
            <span className="tabular-nums">0:03 / 0:06</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {["alloy", "echo", "fable", "nova", "onyx", "shimmer"].map((voice) => (
          <span
            key={voice}
            className={cn(
              "rounded-full border px-2.5 py-1 font-mono text-[10px]",
              voice === "nova"
                ? "border-brand/25 bg-brand/10 text-brand-soft"
                : "border-white/[0.06] text-muted-foreground/45",
            )}
          >
            {voice}
          </span>
        ))}
        <span className="ml-auto hidden font-mono text-[10px] text-muted-foreground/45 sm:inline">
          $0.0002 / line
        </span>
      </div>
    </div>
  );
}

const SOURCES = [
  { title: "Token Extensions", host: "solana.com" },
  { title: "Token-2022 overview", host: "docs.solana.com" },
  { title: "What changed in 2026", host: "github.com" },
];

function ResearchPreview() {
  return (
    <div className="mx-auto flex h-full max-w-lg flex-col justify-center gap-4">
      <div className="flex justify-end">
        <p className="rounded-2xl rounded-br-md border border-white/[0.07] bg-white/[0.05] px-4 py-2 text-[13px] text-foreground/85">
          what changed in solana token extensions this year?
        </p>
      </div>

      <div className="flex gap-3">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border border-brand/20 bg-brand/10">
          <Globe className="size-3.5 text-brand" />
        </span>
        <div className="min-w-0 flex-1 space-y-3">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/40">
            sources
          </p>
          <div className="grid gap-1.5 sm:grid-cols-3">
            {SOURCES.map((source, index) => (
              <motion.div
                key={source.title}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.08 + index * 0.06, duration: 0.35, ease }}
                className="flex items-start gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-2.5 py-2"
              >
                <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-brand/10 font-mono text-[9px] text-brand-soft">
                  {index + 1}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[11px] text-foreground/80">
                    {source.title}
                  </span>
                  <span className="block truncate font-mono text-[9px] text-muted-foreground/45">
                    {source.host}
                  </span>
                </span>
              </motion.div>
            ))}
          </div>

          <div className="space-y-2">
            {[
              "Token-2022 extensions ship with every new mint.",
              "transfer fees and confidential transfers are stable [1].",
              "new hooks land behind feature gates [2][3].",
            ].map((line, index) => (
              <motion.p
                key={line}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.3 + index * 0.1, duration: 0.35, ease }}
                className="flex items-start gap-2 text-[13px] leading-5 text-foreground/80"
              >
                <Check className="mt-1 size-3 shrink-0 text-mint" />
                {line}
              </motion.p>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
