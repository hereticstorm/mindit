"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastTone = "default" | "success" | "error";

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastApi {
  toast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const NOOP_TOAST: ToastApi = { toast: () => undefined };

/** Returns the app-wide toast API. Falls back to a no-op outside the provider. */
export function useToast(): ToastApi {
  return useContext(ToastContext) ?? NOOP_TOAST;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const idRef = useRef(0);
  const reduce = useReducedMotion();

  const toast = useCallback((message: string, tone: ToastTone = "default") => {
    const id = (idRef.current += 1);
    setToasts((previous) => [...previous.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((previous) => previous.filter((item) => item.id !== id));
    }, 2400);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-24 z-[90] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:items-end sm:px-0"
      >
        <AnimatePresence initial={false}>
          {toasts.map((item) => (
            <motion.div
              key={item.id}
              layout
              initial={reduce ? false : { opacity: 0, y: 12, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: 6, scale: 0.96 }}
              transition={{ type: "spring", stiffness: 480, damping: 34 }}
              className={cn(
                "pointer-events-auto flex max-w-[min(340px,calc(100vw-32px))] items-center gap-2 rounded-full border px-3.5 py-2 text-[11.5px] shadow-[0_18px_50px_-16px_rgba(0,0,0,0.9)] backdrop-blur-xl",
                item.tone === "error"
                  ? "border-red-400/25 bg-[#1a0d10]/90 text-red-200"
                  : item.tone === "success"
                    ? "border-mint/25 bg-[#0b1410]/90 text-foreground/90"
                    : "border-white/[0.1] bg-[#0d0d12]/90 text-foreground/85",
              )}
            >
              {item.tone === "success" ? (
                <Check className="size-3 shrink-0 text-mint" />
              ) : (
                <span
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    item.tone === "error" ? "bg-red-300" : "bg-brand",
                  )}
                />
              )}
              <span className="truncate">{item.message}</span>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
