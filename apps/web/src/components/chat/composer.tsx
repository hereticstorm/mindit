"use client";

import { useEffect, useRef } from "react";
import { ArrowUp, CircleStop, CornerDownLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ModelPicker } from "./model-picker";
import type { Provider } from "./types";

export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  providers,
  selection,
  onSelectionChange,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  streaming: boolean;
  providers: Provider[];
  selection: string;
  onSelectionChange: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [value]);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  return (
    <div className="group relative rounded-[22px] border border-white/[0.08] bg-[#0b0b0e]/90 p-2 shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset,0_24px_80px_-32px_rgba(0,0,0,1)] backdrop-blur-xl transition-all duration-300 focus-within:border-brand/30 focus-within:shadow-[0_0_0_1px_rgba(139,124,255,0.14),0_0_60px_-24px_rgba(139,124,255,0.4),0_24px_80px_-32px_rgba(0,0,0,1)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-10 -top-px h-px bg-gradient-to-r from-transparent via-brand/50 to-transparent opacity-0 transition-opacity duration-500 group-focus-within:opacity-100"
      />

      <Textarea
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onSend();
          }
        }}
        rows={1}
        placeholder="ask anything…"
        aria-label="message"
        className="max-h-[168px] min-h-[52px] px-3 pt-2.5 text-[15px]"
      />

      <div className="flex items-center justify-between gap-2 px-1 pb-0.5">
        <ModelPicker providers={providers} value={selection} onChange={onSelectionChange} />

        <div className="flex items-center gap-2">
          <span className="hidden items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-muted-foreground/40 sm:flex">
            <CornerDownLeft className="size-2.5" /> enter
          </span>
          {streaming ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={onStop}
              aria-label="stop generating"
              className="size-8 rounded-full"
            >
              <CircleStop className="size-4" />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon"
              variant="brand"
              onClick={onSend}
              disabled={value.trim().length === 0}
              aria-label="send message"
              className="size-8 rounded-full"
            >
              <ArrowUp className="size-4" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
