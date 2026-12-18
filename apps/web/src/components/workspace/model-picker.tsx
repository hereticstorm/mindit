"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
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
          "flex h-7 items-center gap-1.5 rounded-full px-2 text-[11px] text-muted-foreground transition-colors hover:bg-white/[0.04] hover:text-foreground",
          open && "bg-white/[0.05] text-foreground",
        )}
      >
        <Cpu className="size-3.5 text-brand/80" />
        <span className="max-w-[110px] truncate">{activeProvider?.name ?? "model"}</span>
        {activeModel && (
          <span className="hidden max-w-[120px] truncate text-muted-foreground/50 sm:inline">
            {activeModel.label ?? activeModel.id}
          </span>
        )}
        <ChevronsUpDown className="size-3 opacity-40" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            className="absolute bottom-full left-0 z-50 mb-2 w-72 origin-bottom-left overflow-hidden rounded-xl border border-white/[0.08] bg-[#0e0e12]/95 p-1.5 shadow-[0_24px_80px_-20px_rgba(0,0,0,1)] backdrop-blur-xl"
          >
            <p className="px-2.5 py-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/40">
              model
            </p>
            {providers.length === 0 && (
              <p className="px-2.5 py-3 text-xs text-muted-foreground">no models configured</p>
            )}
            {providers.map((provider) => (
              <div key={provider.id}>
                <p className="px-2.5 pb-1 pt-2 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/30">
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
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
