"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "./toast";

/** Copies text with a graceful fallback for browsers without the async clipboard. */
export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  value,
  label,
  toastMessage,
  showLabel = false,
  className,
  iconClassName,
}: {
  value: string;
  /** short noun used for aria-label, e.g. "artifact cid" */
  label?: string;
  toastMessage?: string;
  /** renders "copy" / "copied" next to the icon */
  showLabel?: boolean;
  className?: string;
  iconClassName?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduce = useReducedMotion();
  const { toast } = useToast();

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  async function onCopy(event: React.MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    const ok = await copyText(value);
    if (!ok) {
      toast("clipboard unavailable in this browser", "error");
      return;
    }
    setCopied(true);
    toast(toastMessage ?? `${label ?? "value"} copied`, "success");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  }

  return (
    <button
      type="button"
      onClick={(event) => void onCopy(event)}
      aria-label={`copy ${label ?? "value"}`}
      title={copied ? "copied" : "copy"}
      className={cn(
        "relative inline-flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground/40 transition-colors hover:bg-white/[0.06] hover:text-foreground focus-visible:bg-white/[0.06] focus-visible:text-foreground",
        showLabel && "h-5 w-auto justify-start gap-1 rounded-sm px-0 text-[10px]",
        copied && "text-mint hover:text-mint",
        className,
      )}
    >
      <span className="relative flex size-3 items-center justify-center">
        <AnimatePresence mode="popLayout" initial={false}>
          {copied ? (
            <motion.span
              key="check"
              initial={reduce ? false : { scale: 0.3, opacity: 0, rotate: -25 }}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={{ type: "spring", stiffness: 620, damping: 22 }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <Check className={cn("size-3 text-mint", iconClassName)} />
            </motion.span>
          ) : (
            <motion.span
              key="copy"
              initial={reduce ? false : { scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="absolute inset-0 flex items-center justify-center"
            >
              <Copy className={cn("size-3", iconClassName)} />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      {showLabel && <span>{copied ? "copied" : "copy"}</span>}
    </button>
  );
}
