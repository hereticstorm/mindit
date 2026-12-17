"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronsUpDown, Cpu } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Provider } from "./types";

export function ModelPicker({
  providers,
  value,
  onChange,
}: {
  providers: Provider[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const [providerId, modelId] = value.split("::");
  const activeProvider = providers.find((provider) => provider.id === providerId);
  const activeModel = activeProvider?.models.find((model) => model.id === modelId);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((previous) => !previous)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={cn(
          "flex h-8 items-center gap-1.5 rounded-full border border-white/[0.07] bg-white/[0.025] px-2.5 text-[11px] text-muted-foreground transition-colors hover:border-white/[0.14] hover:text-foreground",
          open && "border-brand/30 text-foreground",
        )}
      >
        <Cpu className="size-3.5 text-brand/80" />
        <span className="max-w-[110px] truncate">{activeProvider?.name ?? "model"}</span>
        {activeModel && (
          <span className="hidden max-w-[110px] truncate text-muted-foreground/55 sm:inline">
            {activeModel.label ?? activeModel.id}
          </span>
        )}
        <ChevronsUpDown className="size-3 opacity-40" />
      </button>

      {open && (
        <div
          role="listbox"
          className="absolute bottom-full left-0 z-50 mb-2 w-72 origin-bottom-left animate-scale-in overflow-hidden rounded-xl border border-white/[0.09] bg-[#0b0b0f]/95 p-1.5 shadow-[0_24px_80px_-20px_rgba(0,0,0,1)] backdrop-blur-xl"
        >
          <p className="px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
            model
          </p>
          {providers.length === 0 && (
            <p className="px-2.5 py-3 text-xs text-muted-foreground">no models configured</p>
          )}
          {providers.map((provider) => (
            <div key={provider.id}>
              <p className="px-2.5 pb-1 pt-2 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/35">
                {provider.name}
              </p>
              {provider.models.map((model) => {
                const selected = provider.id === providerId && model.id === modelId;
                return (
                  <button
                    key={`${provider.id}::${model.id}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onChange(`${provider.id}::${model.id}`);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                      selected
                        ? "bg-brand/10 text-foreground"
                        : "text-muted-foreground hover:bg-white/[0.05] hover:text-foreground",
                    )}
                  >
                    <span className="flex-1 truncate">{model.label ?? model.id}</span>
                    {selected && <Check className="size-3.5 text-brand" />}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
