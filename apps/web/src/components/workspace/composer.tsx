"use client";

import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import { ArrowUp, ChevronDown, CircleStop, CornerDownLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ASPECT_RATIOS, type AspectRatio } from "./modes";
import { ModelPicker } from "./model-picker";
import type { AudioVoice, Mode, Provider } from "./types";

export interface ComposerProps {
  mode: Mode;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onStop: () => void;
  busy: boolean;
  placeholder: string;
  sendLabel: string;
  providers: Provider[];
  selection: string;
  onSelectionChange: (value: string) => void;
  aspectRatio: AspectRatio;
  onAspectRatioChange: (value: AspectRatio) => void;
  voices: AudioVoice[];
  voice: string;
  onVoiceChange: (value: string) => void;
  demoHint?: boolean;
}

export function Composer(props: ComposerProps) {
  const {
    mode,
    value,
    onChange,
    onSend,
    onStop,
    busy,
    placeholder,
    sendLabel,
    providers,
    selection,
    onSelectionChange,
    aspectRatio,
    onAspectRatioChange,
    voices,
    voice,
    onVoiceChange,
    demoHint,
  } = props;

  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 168)}px`;
  }, [value]);

  useEffect(() => {
    if (mode !== "image" && mode !== "audio") ref.current?.focus();
  }, [mode]);

  return (
    <div className="group relative rounded-[22px] border border-white/[0.08] bg-[#0d0d11]/90 p-2 shadow-[0_1px_0_0_rgba(255,255,255,0.03)_inset,0_24px_80px_-32px_rgba(0,0,0,1)] backdrop-blur-xl transition-all duration-300 focus-within:border-white/[0.14] focus-within:shadow-[0_0_0_1px_rgba(139,124,255,0.12),0_0_60px_-28px_rgba(139,124,255,0.5),0_24px_80px_-32px_rgba(0,0,0,1)]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-12 -top-px h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent opacity-0 transition-opacity duration-500 group-focus-within:opacity-100"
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
        placeholder={placeholder}
        aria-label={placeholder}
        className="max-h-[168px] min-h-[52px] px-3 pt-2.5 text-[15px]"
      />

      <div className="flex items-center justify-between gap-2 px-1 pb-0.5">
        <div className="flex min-w-0 items-center gap-1">
          <div key={mode} className="flex min-w-0 animate-fade-in items-center gap-1">
            {(mode === "chat" || mode === "research") && (
              <ModelPicker
                providers={providers}
                value={selection}
                onChange={onSelectionChange}
              />
            )}

            {mode === "image" && (
              <div
                role="radiogroup"
                aria-label="aspect ratio"
                className="flex items-center gap-0.5 rounded-full bg-white/[0.04] p-0.5"
              >
                {ASPECT_RATIOS.map((ratio) => {
                  const active = aspectRatio === ratio;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => onAspectRatioChange(ratio)}
                      className={cn(
                        "relative h-6 rounded-full px-2 font-mono text-[10px] transition-colors active:scale-95",
                        active ? "text-foreground" : "text-muted-foreground/60 hover:text-foreground",
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="composer-aspect-pill"
                          className="absolute inset-0 rounded-full bg-white/[0.12]"
                          transition={{ type: "spring", stiffness: 520, damping: 38 }}
                        />
                      )}
                      <span className="relative">{ratio}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {mode === "audio" && (
              <div className="relative flex items-center">
                <select
                  aria-label="voice"
                  value={voice}
                  onChange={(event) => onVoiceChange(event.target.value)}
                  className="h-7 cursor-pointer appearance-none rounded-full bg-white/[0.04] pl-3 pr-7 text-[11px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-brand/50"
                >
                  {voices.length === 0 && <option value="">voice</option>}
                  {voices.map((item) => (
                    <option key={item.id} value={item.id} className="bg-[#0e0e12] text-foreground">
                      {item.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2 size-3 text-muted-foreground/50" />
              </div>
            )}
          </div>

          {demoHint && (mode === "image" || mode === "audio") && (
            <span className="hidden truncate font-mono text-[9px] uppercase tracking-wider text-amber-300/45 sm:inline">
              offline demo
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span
            className={cn(
              "hidden items-center gap-1 font-mono text-[9px] uppercase tracking-wider transition-colors duration-200 sm:flex",
              value.trim() ? "text-brand-soft/70" : "text-muted-foreground/35",
            )}
          >
            <CornerDownLeft
              className={cn(
                "size-2.5 transition-transform duration-200",
                value.trim() && "-translate-y-px",
              )}
            />{" "}
            enter
          </span>
          {busy ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={onStop}
              aria-label="stop"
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
              aria-label={sendLabel}
              className="group/send size-8 rounded-full active:scale-90"
            >
              <ArrowUp className="size-4 transition-transform duration-200 group-hover/send:-translate-y-0.5 group-active/send:translate-y-0" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
