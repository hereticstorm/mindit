"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  Boxes,
  Database,
  FlaskConical,
  GitBranch,
  HeartHandshake,
  Loader2,
  Play,
  RefreshCw,
  Scale,
  ShieldCheck,
  TriangleAlert,
  X,
} from "lucide-react";
import type { NetworkSnapshot } from "@mindit/network";
import { CountUp } from "@/components/ui/count-up";
import { SpotlightCard } from "@/components/ui/spotlight-card";
import { cn } from "@/lib/utils";
import { ContributionsPanel } from "./contributions-panel";
import { KnowledgePanel } from "./knowledge-panel";
import { LabPanel } from "./lab-panel";
import { LedgerPanel } from "./ledger-panel";
import { LineagePanel } from "./lineage-panel";
import { VaultPanel } from "./vault-panel";

type Tab = "lineage" | "knowledge" | "lab" | "contribute" | "vault" | "ledger";

const TABS: Array<{ id: Tab; label: string; icon: typeof GitBranch }> = [
  { id: "lineage", label: "lineage", icon: GitBranch },
  { id: "knowledge", label: "knowledge", icon: Database },
  { id: "lab", label: "lab", icon: FlaskConical },
  { id: "contribute", label: "contribute", icon: HeartHandshake },
  { id: "vault", label: "vault", icon: Boxes },
  { id: "ledger", label: "ledger", icon: Scale },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function busyLabel(url: string, body: Record<string, unknown>): string {
  if (url.includes("/experiments")) return "experiment";
  return String(body.action ?? "");
}

export function NetworkLab() {
  const [snapshot, setSnapshot] = useState<NetworkSnapshot | null>(null);
  const [tab, setTab] = useState<Tab>("lineage");
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<string[] | null>(null);

  const refresh = useCallback(async () => {
    const response = await fetch("/api/network/state", { cache: "no-store" });
    if (!response.ok) throw new Error(`could not load network state (${response.status})`);
    setSnapshot((await response.json()) as NetworkSnapshot);
  }, []);

  const manualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await refresh();
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "refresh failed");
    } finally {
      setRefreshing(false);
    }
  }, [refresh]);

  useEffect(() => {
    refresh().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "could not load network state"));
  }, [refresh]);

  const act = useCallback(
    async (url: string, body: Record<string, unknown>) => {
      setError(null);
      setBusy(busyLabel(url, body));
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = (await response.json().catch(() => null)) as
          | ({ ok?: boolean; error?: string } & Record<string, unknown>)
          | null;
        if (!response.ok || !payload || payload.ok === false) {
          throw new Error(payload?.error ?? `request failed (${response.status})`);
        }
        await refresh();
        return payload;
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : "request failed";
        setError(message);
        throw cause;
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  async function runDemo() {
    setError(null);
    setBusy("demo");
    try {
      const response = await fetch("/api/network/demo", { method: "POST" });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; error?: string; steps?: string[] }
        | null;
      if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "demo failed");
      setSteps(payload.steps ?? []);
      await refresh();
      setTab("lineage");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "demo failed");
    } finally {
      setBusy(null);
    }
  }

  const empty = snapshot !== null && snapshot.stats.models === 0 && snapshot.stats.collections === 0;
  const stats = snapshot?.stats;

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-background/75 backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-[1500px] items-center gap-3 px-4">
          <Link href="/" className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            mindit<span className="text-brand">.</span>
          </Link>
          <span className="hidden items-center gap-1.5 rounded-full border border-brand/25 bg-brand/[0.07] px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.18em] text-brand-soft sm:inline-flex">
            <span className="size-1 rounded-full bg-brand" />
            living model network
          </span>

          <div className="ml-auto flex items-center gap-1.5">
            <Link
              href="/world"
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] text-brand-soft transition-colors hover:bg-white/[0.05] hover:text-foreground"
            >
              rookery ↗
            </Link>
            <Link
              href="/chat"
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11px] text-muted-foreground transition-colors hover:bg-white/[0.05] hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" /> chat
            </Link>
            <button
              type="button"
              aria-label="refresh"
              title="refresh state"
              disabled={refreshing}
              onClick={() => void manualRefresh()}
              className="group flex size-8 items-center justify-center rounded-full border border-white/[0.07] text-muted-foreground transition-colors hover:border-white/[0.14] hover:text-foreground disabled:opacity-60"
            >
              <RefreshCw
                className={cn(
                  "size-3.5 transition-transform duration-300",
                  refreshing ? "animate-spin" : "group-hover:rotate-90",
                )}
              />
            </button>
            <button
              type="button"
              onClick={() => void runDemo()}
              disabled={busy !== null}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-gradient-to-b from-[#9b8dff] to-[#7c5cff] px-3.5 text-[11px] font-medium text-white shadow-[0_8px_28px_-8px_rgba(124,92,255,0.7)] transition hover:brightness-110 disabled:opacity-50"
            >
              {busy === "demo" ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              {busy === "demo" ? "running journey…" : snapshot?.stats.experimentRuns ? "re-run demo" : "run 12-step demo"}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-[1500px] px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-4 border-b border-white/[0.06] pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-[-0.035em] sm:text-3xl">
              intelligence with inspectable history.
            </h1>
            <p className="mt-1.5 max-w-2xl text-[13px] leading-6 text-muted-foreground">
              knowledge collections, versioned datasets, real tiny-model experiments, content-addressed
              artifacts and hash-linked commitments — one local, reproducible pipeline.
            </p>
          </div>
          {stats && (
            <div className="flex flex-wrap gap-x-5 gap-y-2 font-mono text-[10px] text-muted-foreground/60">
              <Stat
                label="models"
                value={
                  <>
                    <CountUp value={stats.verifiedModels} />/{stats.models} verified
                  </>
                }
              />
              <Stat
                label="knowledge"
                value={
                  <>
                    <CountUp value={stats.collections} /> col · <CountUp value={stats.records} /> rec ·{" "}
                    <CountUp value={stats.datasetVersions} /> ver
                  </>
                }
              />
              <Stat
                label="runs"
                value={
                  <>
                    <CountUp value={stats.experimentRuns} /> · {stats.experimentSpecs} specs
                  </>
                }
              />
              <Stat label="contributions" value={<CountUp value={stats.contributions} />} />
              <Stat
                label="vault"
                value={
                  <>
                    <CountUp value={stats.artifacts} /> art · {formatBytes(stats.vaultBytes)}
                  </>
                }
              />
              <Stat
                label="chain"
                value={
                  <span className={snapshot?.chain.log.ok ? "text-mint/85" : "text-red-300"}>
                    <CountUp value={stats.chainEvents} /> ev ·{" "}
                    {snapshot?.chain.log.ok ? "log ok" : "log broken"}
                  </span>
                }
              />
              <Stat
                label="ledger"
                value={
                  <>
                    <CountUp value={stats.ledgerTransactions} /> tx · simulated
                  </>
                }
              />
              <Stat
                label="real lora"
                value={
                  snapshot?.capabilities?.loraRunner ? (
                    <span className="text-mint/85">runner ready</span>
                  ) : (
                    "simulated fallback"
                  )
                }
              />
              <Stat
                label="anchor"
                value={
                  snapshot?.anchor?.enabled ? (
                    <span className="text-mint/85">
                      on-chain · {snapshot.anchor.mirror.filter((item) => item.verified).length}/{stats.models} attested
                    </span>
                  ) : (
                    "local mirror"
                  )
                }
              />
            </div>
          )}
        </div>

        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-500/20 bg-red-500/[0.06] px-3.5 py-2.5 text-[12px] leading-5 text-red-300"
            >
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <p className="flex-1">{error}</p>
              <button type="button" onClick={() => setError(null)} aria-label="dismiss error" className="opacity-60 hover:opacity-100">
                <X className="size-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {steps && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden"
            >
              <div className="mt-4 rounded-2xl border border-mint/15 bg-mint/[0.025] p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-mint/80">
                    <ShieldCheck className="size-3" /> demo journey completed · {steps.length} steps
                  </p>
                  <button type="button" onClick={() => setSteps(null)} className="text-muted-foreground/50 hover:text-foreground" aria-label="dismiss demo steps">
                    <X className="size-3.5" />
                  </button>
                </div>
                <ol className="mt-3 grid gap-x-6 gap-y-1.5 text-[11.5px] leading-5 text-muted-foreground/80 sm:grid-cols-2">
                  {steps.map((step, index) => (
                    <motion.li
                      key={index}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.04 * index, duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
                      className="flex gap-2"
                    >
                      <span className="mt-px shrink-0 font-mono text-[10px] text-muted-foreground/40">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <span className="min-w-0 break-words">{step}</span>
                    </motion.li>
                  ))}
                </ol>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {empty && (
          <SpotlightCard className="mt-6 flex flex-col items-start gap-3 rounded-2xl border border-brand/20 bg-gradient-to-b from-brand/[0.08] to-transparent p-6 transition-colors hover:border-brand/35 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-medium">nothing here yet — start with the full journey.</p>
              <p className="mt-1 text-[12.5px] leading-5 text-muted-foreground">
                one click runs the 12 steps locally: create a collection → import jsonl → freeze a manifest →
                register a base model → configure &amp; run real tiny-model training → register &amp; verify the
                adapted version → inspect lineage → accept a contribution → simulated accounting &amp; settlement.
                no API keys, no network, a few hundred milliseconds.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void runDemo()}
              disabled={busy !== null}
              className="btn-sheen inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-gradient-to-b from-[#9b8dff] to-[#7c5cff] px-5 text-[12px] font-medium text-white shadow-[0_8px_30px_-8px_rgba(124,92,255,0.7)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
            >
              {busy === "demo" ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
              run the 12-step demo
            </button>
          </SpotlightCard>
        )}

        <div className="mt-5 flex items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="network sections"
            className="scrollbar-thin flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-white/[0.06] bg-white/[0.02] p-0.5"
          >
            {TABS.map((item) => {
              const active = item.id === tab;
              return (
                <motion.button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  whileTap={{ scale: 0.95 }}
                  onClick={() => setTab(item.id)}
                  className={cn(
                    "relative flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium transition-colors sm:px-3.5",
                    active ? "text-foreground" : "text-muted-foreground/60 hover:text-foreground",
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="network-tab-pill"
                      className="absolute inset-0 rounded-full bg-white/[0.08] shadow-[0_1px_0_0_rgba(255,255,255,0.06)_inset]"
                      transition={{ type: "spring", stiffness: 520, damping: 38 }}
                    />
                  )}
                  <item.icon
                    className={cn(
                      "relative size-3.5 transition-transform duration-200",
                      active && "scale-110 text-brand",
                    )}
                  />
                  <span className="relative">{item.label}</span>
                </motion.button>
              );
            })}
          </div>
          {busy && busy !== "demo" && (
            <span className="hidden items-center gap-1.5 font-mono text-[10px] text-muted-foreground/50 sm:flex">
              <Loader2 className="size-3 animate-spin" /> {busy}…
            </span>
          )}
        </div>

        <div className="mt-5">
          {!snapshot ? (
            <div className="space-y-4" aria-busy="true" aria-label="loading network state">
              <div className="flex flex-wrap gap-2">
                {[132, 196, 168, 118, 154, 166, 148].map((width, index) => (
                  <div
                    key={index}
                    className="skeleton h-6 rounded-full"
                    style={{ width, animationDelay: `${index * 90}ms` }}
                  />
                ))}
              </div>
              <div className="grid gap-4 lg:grid-cols-[1.15fr_1fr]">
                <div className="skeleton h-72 rounded-2xl" style={{ animationDelay: "120ms" }} />
                <div className="skeleton h-72 rounded-2xl" style={{ animationDelay: "220ms" }} />
              </div>
              <div className="skeleton h-36 rounded-2xl" style={{ animationDelay: "320ms" }} />
              <span className="sr-only">loading network state…</span>
            </div>
          ) : (
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={tab}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                {tab === "lineage" && <LineagePanel snapshot={snapshot} act={act} busy={busy} />}
                {tab === "knowledge" && <KnowledgePanel snapshot={snapshot} act={act} busy={busy} />}
                {tab === "lab" && <LabPanel snapshot={snapshot} act={act} busy={busy} />}
                {tab === "contribute" && <ContributionsPanel snapshot={snapshot} act={act} busy={busy} />}
                {tab === "vault" && <VaultPanel snapshot={snapshot} act={act} busy={busy} />}
                {tab === "ledger" && <LedgerPanel snapshot={snapshot} act={act} busy={busy} />}
              </motion.div>
            </AnimatePresence>
          )}
        </div>

        <footer className="mt-10 flex flex-col items-center justify-between gap-2 border-t border-white/[0.06] pt-5 text-[10.5px] text-muted-foreground/45 sm:flex-row">
          <p>
            local vault · local chain mirror · simulated ledger. no mainnet, no token, no real funds, no paid APIs.
          </p>
          <p className="font-mono">
            <Link href="/" className="hover:text-foreground">home</Link> · <Link href="/chat" className="hover:text-foreground">workspace</Link>
          </p>
        </footer>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="uppercase tracking-[0.16em] text-muted-foreground/35">{label}</span>
      <span className="text-foreground/75">{value}</span>
    </span>
  );
}
