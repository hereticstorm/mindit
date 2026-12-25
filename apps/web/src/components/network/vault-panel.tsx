"use client";

import { useState } from "react";
import { motion } from "motion/react";
import { BadgeCheck, CircleX, HardDrive } from "lucide-react";
import type { NetworkSnapshot } from "@mindit/network";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type Category = "model cards" | "datasets" | "adapters" | "evaluations" | "manifests" | "other";

const CATEGORY_COLOR: Record<Category, string> = {
  "model cards": "bg-sky-400/70",
  datasets: "bg-brand/80",
  adapters: "bg-mint/70",
  evaluations: "bg-amber-300/70",
  manifests: "bg-pink-400/60",
  other: "bg-white/20",
};

function categoryOf(tags: string[]): Category {
  if (tags.includes("model-card")) return "model cards";
  if (tags.includes("dataset-manifest")) return "datasets";
  if (tags.includes("adapter")) return "adapters";
  if (tags.includes("eval-report")) return "evaluations";
  if (tags.includes("experiment-manifest")) return "manifests";
  return "other";
}

export function VaultPanel({
  snapshot,
  act,
  busy,
}: {
  snapshot: NetworkSnapshot;
  act: (url: string, body: Record<string, unknown>) => Promise<unknown>;
  busy: string | null;
}) {
  const { usage, artifacts } = snapshot.vault;
  const [results, setResults] = useState<Record<string, { ok: boolean; error?: string; chunksChecked: number }>>({});
  const [verifying, setVerifying] = useState<string | null>(null);

  const total = Math.max(1, artifacts.reduce((sum, artifact) => sum + artifact.size, 0));
  const byCategory = new Map<Category, { count: number; bytes: number }>();
  for (const artifact of artifacts) {
    const category = categoryOf(artifact.tags);
    const current = byCategory.get(category) ?? { count: 0, bytes: 0 };
    current.count += 1;
    current.bytes += artifact.size;
    byCategory.set(category, current);
  }
  const usedPct = Math.min(100, (usage.bytes / usage.quotaBytes) * 100);

  async function verify(cid: string) {
    setVerifying(cid);
    try {
      const response = (await act("/api/network/artifacts", { action: "verify", cid })) as {
        result?: { ok: boolean; error?: string; chunksChecked: number };
      };
      if (response.result) setResults((previous) => ({ ...previous, [cid]: response.result! }));
    } catch (error) {
      setResults((previous) => ({
        ...previous,
        [cid]: { ok: false, error: error instanceof Error ? error.message : "verify failed", chunksChecked: 0 },
      }));
    } finally {
      setVerifying(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
          <div className="flex items-center gap-2">
            <HardDrive className="size-4 text-brand" />
            <h2 className="text-[14px] font-medium">intelligence vault</h2>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-5 text-muted-foreground/70">
            local, content-addressed storage. every file is streamed, chunked and hashed with sha-256 — the
            cid is the address. nothing leaves this machine unless a remote adapter is configured.
          </p>

          <div className="mt-4 flex items-baseline justify-between font-mono text-[11px]">
            <span className="text-foreground/85">{formatBytes(usage.bytes)} used</span>
            <span className="text-muted-foreground/45">
              {formatBytes(usage.quotaBytes)} quota · {usedPct < 0.01 ? "<0.01" : usedPct.toFixed(2)}%
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
            <motion.div
              initial={{ width: 0 }}
              animate={{ width: `${Math.max(0.5, usedPct)}%` }}
              transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
              className="h-full rounded-full bg-gradient-to-r from-brand to-brand-soft"
            />
          </div>

          <p className="mt-5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">storage map</p>
          <div className="mt-2 flex h-8 gap-[2px] overflow-hidden rounded-lg">
            {artifacts.length === 0 && <div className="h-full w-full rounded-lg border border-dashed border-white/[0.08]" />}
            {[...artifacts]
              .sort((a, b) => b.size - a.size)
              .map((artifact, index) => (
                <motion.div
                  key={artifact.cid}
                  initial={{ width: 0, opacity: 0 }}
                  animate={{ width: `${Math.max(1.5, (artifact.size / total) * 100)}%`, opacity: 0.8 }}
                  transition={{ duration: 0.55, delay: 0.04 * Math.min(index, 10), ease: [0.16, 1, 0.3, 1] }}
                  title={`${artifact.name} · ${formatBytes(artifact.size)}`}
                  className={cn("h-full min-w-[4px] rounded-sm hover:opacity-100", CATEGORY_COLOR[categoryOf(artifact.tags)])}
                />
              ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 font-mono text-[9.5px] text-muted-foreground/55">
            {(Object.keys(CATEGORY_COLOR) as Category[])
              .filter((category) => (byCategory.get(category)?.count ?? 0) > 0)
              .map((category) => {
                const info = byCategory.get(category)!;
                return (
                  <span key={category} className="inline-flex items-center gap-1.5">
                    <span className={cn("size-2 rounded-sm", CATEGORY_COLOR[category])} />
                    {category} · {info.count} · {formatBytes(info.bytes)}
                  </span>
                );
              })}
          </div>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5 text-[11.5px] leading-5 text-muted-foreground/75">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">what this is not</p>
          <p className="mt-2">
            the vault is off-chain storage. commitments (hashes/roots) are recorded on the local chain
            registry; the bytes are not. a verified artifact means the bytes still hash to the cid that was
            committed — it says nothing about whether a model is good.
          </p>
          <p className="mt-2">
            chunk size <span className="font-mono text-foreground/70">{formatBytes(usage.chunkSize)}</span> · artifacts{" "}
            <span className="font-mono text-foreground/70">{usage.count}</span> · quota{" "}
            <span className="font-mono text-foreground/70">{formatBytes(usage.quotaBytes)}</span>
          </p>
          <p className="mt-2 text-muted-foreground/55">
            remote adapters (ipfs / s3-compatible) are optional publishers configured with env vars.
          </p>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.015]">
        <div className="grid grid-cols-[1fr_auto] gap-2 border-b border-white/[0.06] px-4 py-2.5 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/40 sm:grid-cols-[1.5fr_0.7fr_0.5fr_auto]">
          <span>artifact</span>
          <span className="hidden sm:block">category</span>
          <span className="hidden sm:block">size</span>
          <span>integrity</span>
        </div>
        {artifacts.length === 0 && (
          <p className="px-4 py-8 text-center text-[12px] text-muted-foreground/55">vault is empty.</p>
        )}
        {artifacts.map((artifact) => {
          const result = results[artifact.cid];
          const category = categoryOf(artifact.tags);
          return (
            <div key={artifact.cid} className="grid grid-cols-[1fr_auto] items-center gap-2 border-b border-white/[0.04] px-4 py-3 last:border-0 sm:grid-cols-[1.5fr_0.7fr_0.5fr_auto]">
              <div className="min-w-0">
                <p className="truncate text-[12px] text-foreground/85">{artifact.name}</p>
                <div className="flex items-center gap-1">
                  <p className="min-w-0 truncate font-mono text-[9.5px] text-muted-foreground/40" title={artifact.cid}>
                    {artifact.cid.slice(0, 30)}… · {new Date(artifact.createdAt).toLocaleString()}
                  </p>
                  <CopyButton value={artifact.cid} label="artifact cid" toastMessage="artifact cid copied" className="size-4" />
                </div>
              </div>
              <span className="hidden sm:block">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground/65">
                  <span className={cn("size-2 rounded-sm", CATEGORY_COLOR[category])} />
                  {category}
                </span>
              </span>
              <span className="hidden font-mono text-[10.5px] text-muted-foreground/60 sm:block">{formatBytes(artifact.size)}</span>
              <div className="flex items-center justify-end gap-2">
                {result && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
                      result.ok
                        ? "border-mint/25 bg-mint/10 text-mint"
                        : "border-red-400/25 bg-red-400/[0.07] text-red-300",
                    )}
                    title={result.error}
                  >
                    {result.ok ? <BadgeCheck className="size-2.5" /> : <CircleX className="size-2.5" />}
                    {result.ok ? `ok · ${result.chunksChecked} chunk${result.chunksChecked === 1 ? "" : "s"}` : "failed"}
                  </span>
                )}
                <button
                  type="button"
                  disabled={verifying !== null || busy !== null}
                  onClick={() => void verify(artifact.cid)}
                  className="h-7 rounded-full border border-white/[0.1] px-2.5 text-[10.5px] text-muted-foreground transition-all hover:border-brand/30 hover:text-foreground active:scale-95 disabled:opacity-40"
                >
                  {verifying === artifact.cid ? "hashing…" : "verify"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
