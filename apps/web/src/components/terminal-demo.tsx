"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type Line = {
  kind: "command" | "output" | "chat" | "meta" | "space";
  text: string;
  tone?: "mint" | "brand" | "muted";
  pause?: number;
};

const SCRIPT: Line[] = [
  { kind: "command", text: "docker compose up" },
  { kind: "output", text: "✔ postgres   ready", tone: "mint", pause: 90 },
  { kind: "output", text: "✔ redis      ready", tone: "mint", pause: 90 },
  { kind: "output", text: "✔ ollama     ready", tone: "mint", pause: 90 },
  { kind: "output", text: "✔ mindit     http://localhost:3000", tone: "mint", pause: 600 },
  { kind: "space", text: "" },
  { kind: "chat", text: "you › chat · explain solana PDAs in one line", tone: "brand" },
  {
    kind: "output",
    text: "mindit › an address a program can sign for, derived from seeds.",
    pause: 320,
  },
  { kind: "meta", text: "done · 38 tokens · $0.000011", tone: "mint", pause: 900 },
  { kind: "space", text: "" },
  { kind: "chat", text: "you › image · a neon koi fish swimming through clouds", tone: "brand" },
  { kind: "output", text: "mindit › painting … image ready in 1.2s", pause: 320 },
  { kind: "meta", text: "done · 1024×1024 · $0.0030", tone: "mint", pause: 900 },
  { kind: "space", text: "" },
  { kind: "chat", text: "you › research · what changed in solana token extensions?", tone: "brand" },
  { kind: "output", text: "mindit › read 5 sources · writing a cited answer", pause: 320 },
  { kind: "meta", text: "done · 5 sources · $0.0009", tone: "mint", pause: 2800 },
];

export function TerminalDemo() {
  const [completed, setCompleted] = useState<Line[]>([]);
  const [active, setActive] = useState<Line | null>(null);
  const [typed, setTyped] = useState("");

  useEffect(() => {
    let cancelled = false;
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      });

    async function run() {
      while (!cancelled) {
        setCompleted([]);
        setActive(null);
        setTyped("");
        await sleep(400);

        for (const line of SCRIPT) {
          if (cancelled) return;

          if (line.kind === "command" || line.kind === "chat") {
            if (reduce) {
              setCompleted((previous) => [...previous, line]);
              continue;
            }
            setActive(line);
            for (let index = 1; index <= line.text.length; index += 1) {
              if (cancelled) return;
              setTyped(line.text.slice(0, index));
              await sleep(line.kind === "command" ? 22 : 14);
            }
            await sleep(200);
            setCompleted((previous) => [...previous, line]);
            setActive(null);
            setTyped("");
          } else if (line.kind === "space") {
            setCompleted((previous) => [...previous, line]);
          } else {
            await sleep(reduce ? 0 : (line.pause ?? 140));
            setCompleted((previous) => [...previous, line]);
          }
        }

        if (reduce) return;
        await sleep(3000);
      }
    }

    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="group relative">
      <div
        aria-hidden
        className="absolute -inset-6 rounded-[32px] bg-brand/10 opacity-50 blur-3xl transition-opacity duration-700 group-hover:opacity-80"
      />
      <div className="relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0a0a0d]/90 shadow-[0_40px_120px_-50px_rgba(0,0,0,1)] backdrop-blur">
        <div className="flex items-center gap-2 border-b border-white/[0.06] bg-white/[0.015] px-4 py-3">
          <span className="size-2.5 rounded-full bg-[#ff5f57]/80" />
          <span className="size-2.5 rounded-full bg-[#febc2e]/80" />
          <span className="size-2.5 rounded-full bg-[#28c840]/80" />
          <span className="ml-2 font-mono text-[11px] text-muted-foreground/70">
            mindit · localhost:3000
          </span>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-white/[0.06] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-muted-foreground/60">
            <span className="size-1 animate-pulse-soft rounded-full bg-mint" />
            local
          </span>
        </div>

        <div className="flex h-[312px] flex-col justify-center overflow-hidden p-5 font-mono text-[12px] leading-6 sm:text-[12.5px]">
          {completed.map((line, index) => (
            <TerminalLine key={`${line.kind}-${index}`} line={line} />
          ))}
          {active ? (
            <TerminalLine line={{ ...active, text: typed }} typing />
          ) : (
            <span className="mt-0.5 inline-flex h-4 items-center">
              <span className="inline-block h-3.5 w-1.5 animate-caret bg-brand/80" />
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

function TerminalLine({ line, typing }: { line: Line; typing?: boolean }) {
  if (line.kind === "space") return <div className="h-2.5" />;

  const tone =
    line.tone === "mint"
      ? "text-mint/90"
      : line.tone === "brand"
        ? "text-brand-soft"
        : line.kind === "command"
          ? "text-foreground/90"
          : "text-muted-foreground/80";

  return (
    <div className={cn("animate-line-in whitespace-pre-wrap", tone)}>
      {line.kind === "command" && <span className="mr-2 text-mint">$</span>}
      {line.text}
      {typing && (
        <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-caret bg-brand align-middle" />
      )}
    </div>
  );
}
