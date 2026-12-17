"use client";

import { ArrowUpRight, Bug, Code2, MessageSquare, PenLine, Sparkles } from "lucide-react";

const SUGGESTIONS = [
  {
    icon: MessageSquare,
    label: "explain",
    prompt: "explain solana accounts like i'm five",
  },
  {
    icon: PenLine,
    label: "write",
    prompt: "write a haiku about micropayments",
  },
  {
    icon: Code2,
    label: "build",
    prompt: "draft a readme for my side project",
  },
  {
    icon: Bug,
    label: "debug",
    prompt: "debug this typescript error",
  },
];

export function EmptyState({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-2 py-16 text-center">
      <div className="relative mb-6 animate-scale-in">
        <div className="absolute inset-0 rounded-2xl bg-brand/30 blur-2xl" />
        <div className="relative flex size-14 items-center justify-center rounded-2xl border border-brand/25 bg-gradient-to-b from-brand/20 to-brand/[0.04]">
          <Sparkles className="size-6 text-brand" />
        </div>
      </div>

      <h1 className="animate-fade-up text-3xl font-semibold tracking-[-0.035em] sm:text-4xl">
        what are we making?
      </h1>
      <p className="mt-3 max-w-md animate-fade-up text-pretty text-sm leading-6 text-muted-foreground [animation-delay:80ms]">
        chat with open models. pay only for what you use, in USDC on solana. the first
        messages are on us.
      </p>

      <div className="mt-8 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((suggestion, index) => (
          <button
            key={suggestion.prompt}
            type="button"
            onClick={() => onPick(suggestion.prompt)}
            style={{ animationDelay: `${120 + index * 55}ms` }}
            className="group flex animate-fade-up items-start gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 text-left transition-all duration-300 hover:border-brand/25 hover:bg-white/[0.04]"
          >
            <suggestion.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-brand" />
            <span className="min-w-0 flex-1">
              <span className="block font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/40">
                {suggestion.label}
              </span>
              <span className="mt-1 block truncate text-[13px] text-foreground/75">
                {suggestion.prompt}
              </span>
            </span>
            <ArrowUpRight className="size-3.5 shrink-0 text-transparent transition-colors group-hover:text-brand" />
          </button>
        ))}
      </div>
    </div>
  );
}
