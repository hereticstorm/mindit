"use client";

import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { Coins, Github, Network, Plus, Sparkles, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { modeConfig } from "./modes";
import type { BillingState, Conversation } from "./types";

const GITHUB_URL = "https://github.com/hereticstorm/mindit";

function formatCredit(micros: number): string {
  // whole dollars read as $5.00; partial balances keep 4 decimals so small charges are visible
  if (micros === 0 || micros % 1_000_000 === 0) return `$${(micros / 1_000_000).toFixed(2)}`;
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

function SidebarContent({
  conversations,
  activeId,
  onSelect,
  onNew,
  onDelete,
  onClose,
  accentLayoutId,
  billing,
  onAddCredit,
}: {
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onClose?: () => void;
  accentLayoutId: string;
  billing: BillingState | null;
  onAddCredit: () => void;
}) {
  return (
    <div className="flex h-full w-[272px] shrink-0 flex-col bg-[#0a0a0c]">
      <div className="flex h-14 items-center justify-between px-3">
        <Link href="/" className="group flex items-center gap-2 px-1 text-[15px] font-semibold tracking-tight">
          <span className="flex size-6 items-center justify-center rounded-md border border-brand/25 bg-brand/10">
            <Sparkles className="size-3 text-brand transition-transform duration-500 group-hover:rotate-12" />
          </span>
          mindit<span className="text-brand">.</span>
        </Link>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="close sidebar"
            className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground md:hidden"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={onNew}
          className="group flex h-9 w-full items-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 text-[12px] text-foreground/85 transition-all hover:border-white/[0.14] hover:bg-white/[0.05] active:scale-[0.99]"
        >
          <Plus className="size-3.5 text-brand transition-transform duration-300 group-hover:rotate-90" />
          new chat
          <span className="ml-auto hidden font-mono text-[9px] text-muted-foreground/40 sm:inline">
            ⌘ K
          </span>
        </button>
      </div>

      <div className="mt-2 flex-1 overflow-y-auto px-2 pb-2">
        <p className="px-2 pb-1.5 pt-2 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/35">
          history
        </p>

        {conversations.length === 0 && (
          <p className="px-2 py-3 text-[11px] text-muted-foreground/40">no chats yet.</p>
        )}

        <div className="space-y-0.5">
          {conversations.map((conversation) => {
            const config = modeConfig(conversation.mode);
            const active = conversation.id === activeId;
            return (
              <div key={conversation.id} className="group/item relative">
                {active && (
                  <motion.span
                    layoutId={accentLayoutId}
                    className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-full bg-brand"
                    transition={{ type: "spring", stiffness: 520, damping: 38 }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => onSelect(conversation.id)}
                  className={cn(
                    "flex h-8 w-full items-center gap-2 rounded-lg px-2 pr-7 text-left text-[12px] transition-colors",
                    active
                      ? "bg-white/[0.06] text-foreground"
                      : "text-muted-foreground hover:bg-white/[0.035] hover:text-foreground/90",
                  )}
                >
                  <config.icon
                    className={cn(
                      "size-3.5 shrink-0 transition-transform duration-200 group-hover/item:scale-110",
                      active ? "text-brand" : "text-muted-foreground/50",
                    )}
                  />
                  <span className="truncate">{conversation.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(conversation.id)}
                  aria-label={`delete ${conversation.title}`}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground/40 opacity-0 transition-all hover:bg-white/[0.06] hover:text-red-300 focus-visible:opacity-100 group-hover/item:opacity-100"
                >
                  <Trash2 className="size-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="border-t border-white/[0.06] p-3">
        <button
          type="button"
          onClick={onAddCredit}
          title="credit balance · add USDC credit"
          className="group flex w-full items-center gap-2 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-left transition-colors hover:border-brand/25 hover:bg-white/[0.04]"
        >
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full transition-colors duration-300",
              billing === null ? "bg-white/20" : billing.balanceMicros > 0 ? "bg-mint" : "bg-amber-300",
            )}
          />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-foreground/80 tabular-nums">
              {billing ? `${formatCredit(billing.balanceMicros)} credit` : "…"}
            </p>
            <p className="truncate text-[10px] text-muted-foreground/50">
              {billing === null
                ? "loading balance"
                : billing.payments.enabled
                  ? `USDC on ${billing.payments.cluster ?? "solana"} · add credit`
                  : "trial credit · simulated"}
            </p>
          </div>
          {billing?.payments.enabled ? (
            <span className="rounded-full border border-mint/25 bg-mint/[0.06] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider text-mint/85">
              usdc
            </span>
          ) : (
            <span className="rounded-full border border-white/[0.06] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-wider text-muted-foreground/50">
              trial
            </span>
          )}
          <Coins className="size-3.5 text-muted-foreground/45 transition-all duration-300 group-hover:scale-110 group-hover:text-brand" />
        </button>
        <div className="mt-2 flex items-center justify-between px-1 text-[10px] text-muted-foreground/45">
          <Link
            href="/network"
            className="flex items-center gap-1.5 whitespace-nowrap text-brand-soft/80 transition-colors hover:text-foreground"
          >
            <Network className="size-3" /> network lab
          </Link>
          <Link
            href="/world"
            className="whitespace-nowrap text-brand-soft/80 transition-colors hover:text-foreground"
          >
            rookery
          </Link>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 transition-colors hover:text-foreground"
          >
            <Github className="size-3" /> github
          </a>
          <span>MIT</span>
        </div>
      </div>
    </div>
  );
}

export function Sidebar({
  open,
  mobileOpen,
  onMobileClose,
  ...content
}: {
  open: boolean;
  mobileOpen: boolean;
  onMobileClose: () => void;
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  billing: BillingState | null;
  onAddCredit: () => void;
}) {
  const shared = {
    conversations: content.conversations,
    activeId: content.activeId,
    onSelect: content.onSelect,
    onNew: content.onNew,
    onDelete: content.onDelete,
    billing: content.billing,
    onAddCredit: content.onAddCredit,
  };

  return (
    <>
      {/* desktop: collapses to zero width */}
      <motion.aside
        initial={false}
        animate={{ width: open ? 272 : 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 36 }}
        className="hidden shrink-0 overflow-hidden border-r border-white/[0.06] md:block"
      >
        <SidebarContent {...shared} accentLayoutId="sidebar-accent-desktop" />
      </motion.aside>

      {/* mobile: drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onMobileClose}
              className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm md:hidden"
            />
            <motion.aside
              initial={{ x: -290 }}
              animate={{ x: 0 }}
              exit={{ x: -290 }}
              transition={{ type: "spring", stiffness: 420, damping: 38 }}
              className="fixed inset-y-0 left-0 z-50 border-r border-white/[0.07] shadow-2xl md:hidden"
            >
              <SidebarContent {...shared} onClose={onMobileClose} accentLayoutId="sidebar-accent-mobile" />
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
