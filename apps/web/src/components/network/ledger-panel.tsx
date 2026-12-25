"use client";

import { useState } from "react";
import { BadgeCheck, Coins, Info, Loader2, Scale, ShieldCheck, TriangleAlert } from "lucide-react";
import type { NetworkSnapshot } from "@mindit/network";
import { CopyButton } from "@/components/ui/copy-button";
import { CountUp } from "@/components/ui/count-up";
import { cn } from "@/lib/utils";

function usd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(6)}`;
}

/** shape returned by GET /api/network/receipts */
interface ReceiptProofView {
  txId: string;
  leaf: string;
  index: number;
  count: number;
  root: string;
  proof: string[];
  verified: boolean;
  receipt: {
    chargeMicros: number;
    creatorMicros: number;
    treasuryMicros: number;
    modelId: string | null;
    idempotencyKey: string;
  };
  anchor: {
    enabled: boolean;
    batchAddress?: string;
    signature?: string;
    onchainRoot?: string | null;
    rootMatches?: boolean | null;
    onchainSequence?: number | null;
  };
}

const KIND_TONE: Record<string, string> = {
  topup: "text-sky-200/85",
  usage: "text-brand-soft",
  provider_cost: "text-amber-200/80",
  contribution_reward: "text-amber-200/80",
  creator_share: "text-mint",
  adjustment: "text-muted-foreground",
};

export function LedgerPanel({
  snapshot,
  act,
  busy,
}: {
  snapshot: NetworkSnapshot;
  act: (url: string, body: Record<string, unknown>) => Promise<unknown>;
  busy: string | null;
}) {
  const ledger = snapshot.ledger;
  const [userId, setUserId] = useState("demo-user");
  const [modelKey, setModelKey] = useState(snapshot.models.find((model) => model.kind !== "base")?.key ?? snapshot.models[0]?.key ?? "");
  const [amountUsd, setAmountUsd] = useState("0.01");
  const [batchId, setBatchId] = useState(`ui-batch-${ledger.batches.length + 1}`);
  const [notice, setNotice] = useState<string | null>(null);
  const [proofs, setProofs] = useState<Record<string, { loading?: boolean; result?: ReceiptProofView; error?: string }>>({});
  const anchorOn = snapshot.anchor?.enabled ?? false;
  const anchorBatches = snapshot.anchor?.batches ?? [];

  async function proveReceipt(forBatch: string, txId: string) {
    setProofs((previous) => ({ ...previous, [forBatch]: { loading: true } }));
    try {
      const response = await fetch(
        `/api/network/receipts?batchId=${encodeURIComponent(forBatch)}&txId=${encodeURIComponent(txId)}`,
        { cache: "no-store" },
      );
      const payload = (await response.json()) as ReceiptProofView & { ok?: boolean; error?: string };
      if (!response.ok || payload.ok === false) throw new Error(payload.error ?? `request failed (${response.status})`);
      setProofs((previous) => ({ ...previous, [forBatch]: { result: payload } }));
    } catch (error) {
      setProofs((previous) => ({
        ...previous,
        [forBatch]: { error: error instanceof Error ? error.message : "proof failed" },
      }));
    }
  }

  const balances = Object.entries(ledger.balances).sort((a, b) => b[1] - a[1]);
  const totals: Array<{ label: string; value: number; tone?: string }> = [
    { label: "user top-ups", value: ledger.totals.topUpMicros },
    { label: "usage charged", value: ledger.totals.usageMicros, tone: "text-brand-soft" },
    { label: "creator share", value: ledger.totals.creatorMicros, tone: "text-mint" },
    { label: "treasury share", value: ledger.totals.treasuryMicros },
    { label: "provider cost", value: ledger.totals.providerCostMicros, tone: "text-amber-200/80" },
    { label: "contributor rewards (simulated)", value: ledger.totals.contributionRewardMicros, tone: "text-amber-200/80" },
  ];

  async function run(body: Record<string, unknown>, label: string) {
    setNotice(null);
    try {
      const result = (await act("/api/network/ledger", body)) as { replayed?: boolean };
      setNotice(result.replayed !== undefined ? `${label}${result.replayed ? " (idempotent replay)" : ""}` : label);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "action failed");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Scale className="size-4 text-brand" /> simulated accounting
          </h2>
          <p className="mt-1 max-w-2xl text-[12px] leading-5 text-muted-foreground/70">
            idempotent double-entry ledger in integer micro-USD. usage debits the user and splits a creator
            share from the treasury; settlement batches are deterministic and replay-safe. each batch commits a
            merkle root of its usage receipts on solana, so any single receipt can be proven against the chain.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/20 bg-amber-300/[0.05] px-3 py-1.5 font-mono text-[9px] uppercase tracking-wider text-amber-200/80">
          <Info className="size-3" /> simulated · no real funds move
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {totals.map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-white/[0.07] bg-white/[0.015] p-3.5 transition-colors duration-300 hover:border-white/[0.13]"
          >
            <p className="font-mono text-[8.5px] uppercase tracking-[0.14em] text-muted-foreground/45">{item.label}</p>
            <p className={cn("mt-1.5 font-mono text-[15px] tracking-tight text-foreground/90 tabular-nums", item.tone)}>
              <CountUp value={item.value} format={usd} />
            </p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_1fr]">
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
          <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
            <Coins className="size-3" /> simulate activity
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">user</span>
              <input value={userId} onChange={(event) => setUserId(event.target.value)} className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">model (creator share 20%)</span>
              <select value={modelKey} onChange={(event) => setModelKey(event.target.value)} className={inputClass}>
                {snapshot.models.length === 0 && <option value="">no models</option>}
                {snapshot.models.map((model) => (
                  <option key={model.key} value={model.key} className="bg-[#0e0e12]">
                    {model.key}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">usage amount (usd)</span>
              <input value={amountUsd} onChange={(event) => setAmountUsd(event.target.value)} inputMode="decimal" className={inputClass} />
            </label>
            <label className="block">
              <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">settlement batch id</span>
              <input value={batchId} onChange={(event) => setBatchId(event.target.value)} className={inputClass} />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy !== null || !userId}
              onClick={() => void run({ action: "topup", userId, amountUsd: 1 }, "top-up booked")}
              className={actionClass}
            >
              top up $1.00
            </button>
            <button
              type="button"
              disabled={busy !== null || !userId || Number(amountUsd) <= 0}
              onClick={() => void run({ action: "usage", userId, modelKey: modelKey || undefined, amountUsd: Number(amountUsd) }, "usage booked")}
              className={actionClass}
            >
              record simulated usage
            </button>
            <button
              type="button"
              disabled={busy !== null || !batchId}
              onClick={() => void run({ action: "settle", batchId }, `batch ${batchId} settled`)}
              className={actionClass}
            >
              settle pending
            </button>
          </div>
          {notice && <p className="mt-3 animate-fade-in text-[11px] text-muted-foreground/70">{notice}</p>}
          <p className="mt-3 font-mono text-[10px] text-muted-foreground/45">
            pending: {ledger.pending.unsettledUsageCount} usage tx · {usd(ledger.pending.unsettledUsageMicros)} · keeper limits:
            top-up max {usd(ledger.limits.maxTopUpMicros)} · daily cap {usd(ledger.limits.dailySpendCapMicros)} · max charge {usd(ledger.limits.maxChargeMicros)}
          </p>
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">account balances</p>
          <div className="mt-3 space-y-1.5">
            {balances.length === 0 && <p className="text-[12px] text-muted-foreground/55">no accounts yet.</p>}
            {balances.map(([account, balance]) => (
              <div key={account} className="flex items-center justify-between gap-3 border-b border-white/[0.04] pb-1.5 font-mono text-[11px] last:border-0">
                <span className="min-w-0 truncate text-muted-foreground/70">
                  {account}
                  {account.startsWith("contributor:") && <span className="ml-2 text-amber-200/70">simulated</span>}
                </span>
                <span className={cn("shrink-0 tabular-nums", balance < 0 ? "text-red-300/80" : "text-foreground/85")}>{usd(balance)}</span>
              </div>
            ))}
          </div>

          <p className="mt-5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">settlement batches</p>
          <p className="mt-1 font-mono text-[9.5px] leading-4 text-muted-foreground/45">
            {anchorOn
              ? "each batch commits a merkle root of its usage receipts on solana · prove any receipt against the root"
              : "not anchored: set MINDIT_ANCHOR_* to commit receipt roots to solana. proofs still verify locally."}
          </p>
          <div className="mt-2 space-y-2">
            {ledger.batches.length === 0 && <p className="text-[12px] text-muted-foreground/55">nothing settled yet.</p>}
            {ledger.batches.map((batch) => {
              const record = anchorBatches.find((item) => item.batchId === batch.batchId);
              const proof = proofs[batch.batchId];
              return (
                <div key={batch.batchId} className="rounded-xl border border-white/[0.05] bg-black/20 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10.5px]">
                    <span className="text-foreground/85">{batch.batchId}</span>
                    <span className="text-muted-foreground/45">{batch.txIds.length} tx</span>
                    <span className="rounded-full border border-amber-300/20 px-1.5 py-px text-[8.5px] uppercase tracking-wider text-amber-200/75">{batch.status}</span>
                    <span className="ml-auto text-muted-foreground/50">{usd(batch.usageMicros)}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 font-mono text-[9.5px] text-muted-foreground/40">
                    <span className="min-w-0 truncate" title={batch.hash}>
                      hash {batch.hash.slice(0, 24)}…
                    </span>
                    <CopyButton value={batch.hash} label="batch hash" toastMessage="batch hash copied" className="size-4" />
                    <span>
                      · creator {usd(batch.creatorMicros)} · treasury {usd(batch.treasuryMicros)}
                    </span>
                  </div>

                  {anchorOn &&
                    (record?.verified && !record.error ? (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg border border-mint/15 bg-mint/[0.04] px-2 py-1.5 font-mono text-[9.5px] text-mint/85">
                        <ShieldCheck className="size-3 shrink-0" />
                        <span>on-chain · seq {record.sequence ?? "?"}</span>
                        {record.batchAddress && (
                          <span className="inline-flex min-w-0 items-center gap-0.5 text-muted-foreground/55" title={record.batchAddress}>
                            batch {record.batchAddress.slice(0, 8)}…
                            <CopyButton value={record.batchAddress} label="batch account" toastMessage="batch account copied" className="size-4" />
                          </span>
                        )}
                        {record.signature && record.signature !== "existing-account" && (
                          <span className="inline-flex min-w-0 items-center gap-0.5 text-muted-foreground/55" title={record.signature}>
                            tx {record.signature.slice(0, 8)}…
                            <CopyButton value={record.signature} label="settlement transaction" toastMessage="transaction signature copied" className="size-4" />
                          </span>
                        )}
                        <span className="inline-flex min-w-0 items-center gap-0.5 text-muted-foreground/55" title={record.merkleRoot}>
                          root {record.merkleRoot.slice(0, 12)}…
                          <CopyButton value={record.merkleRoot} label="receipt merkle root" toastMessage="merkle root copied" className="size-4" />
                        </span>
                      </div>
                    ) : record?.error ? (
                      <p className="mt-1.5 flex items-start gap-1.5 font-mono text-[9.5px] leading-4 text-red-300/80">
                        <TriangleAlert className="mt-px size-3 shrink-0" /> anchor error: {record.error}
                      </p>
                    ) : (
                      <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[9.5px] text-muted-foreground/45">
                        <Loader2 className="size-3 animate-spin" /> committing receipt root to solana…
                      </p>
                    ))}

                  {batch.txIds.length > 0 && (
                    <div className="mt-2">
                      <button
                        type="button"
                        disabled={proof?.loading}
                        onClick={() => void proveReceipt(batch.batchId, batch.txIds[0]!)}
                        className="inline-flex h-6 items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.02] px-2.5 font-mono text-[9.5px] text-muted-foreground/70 transition-all hover:border-brand/30 hover:text-foreground active:scale-[0.97] disabled:opacity-40"
                      >
                        {proof?.loading ? <Loader2 className="size-2.5 animate-spin" /> : <BadgeCheck className="size-3" />}
                        {proof?.result ? "re-verify receipt proof" : "prove a receipt"}
                      </button>
                      {proof?.error && <p className="mt-1.5 font-mono text-[9.5px] text-red-300/85">{proof.error}</p>}
                      {proof?.result && (
                        <div className="mt-1.5 animate-fade-in rounded-lg border border-white/[0.06] bg-black/30 px-2.5 py-2 font-mono text-[9.5px] leading-4 text-muted-foreground/60">
                          <p className={proof.result.verified ? "text-mint/90" : "text-red-300/90"}>
                            {proof.result.verified ? "✓" : "✗"} receipt {proof.result.txId.slice(0, 8)}… · leaf{" "}
                            {proof.result.leaf.slice(0, 10)}… · {proof.result.index + 1}/{proof.result.count} · proof{" "}
                            {proof.result.proof.length} hashes
                          </p>
                          <p className="mt-0.5 break-words text-muted-foreground/45">
                            charge ${(proof.result.receipt.chargeMicros / 1_000_000).toFixed(6)} · creator $
                            {(proof.result.receipt.creatorMicros / 1_000_000).toFixed(6)} · model{" "}
                            {proof.result.receipt.modelId ?? "none"}
                          </p>
                          <p
                            className={cn(
                              "mt-0.5",
                              proof.result.anchor.enabled
                                ? proof.result.anchor.rootMatches === true
                                  ? "text-mint/80"
                                  : proof.result.anchor.rootMatches === false
                                    ? "text-red-300/85"
                                    : "text-amber-200/75"
                                : "text-muted-foreground/45",
                            )}
                          >
                            {proof.result.anchor.enabled
                              ? proof.result.anchor.rootMatches === true
                                ? `root matches solana batch ${proof.result.anchor.batchAddress?.slice(0, 8)}… (seq ${proof.result.anchor.onchainSequence ?? "?"})`
                                : proof.result.anchor.rootMatches === false
                                  ? "root mismatch: the on-chain batch has a different merkle root"
                                  : "on-chain batch not found yet"
                              : "local proof only · no solana cluster configured"}
                          </p>
                          <div className="mt-1 flex items-center gap-1 text-muted-foreground/40">
                            <span className="min-w-0 truncate">root {proof.result.root.slice(0, 16)}…</span>
                            <CopyButton
                              value={JSON.stringify(
                                {
                                  receipt: proof.result.receipt,
                                  proof: {
                                    leaf: proof.result.leaf,
                                    index: proof.result.index,
                                    count: proof.result.count,
                                    proof: proof.result.proof,
                                    root: proof.result.root,
                                  },
                                },
                                null,
                                2,
                              )}
                              label="receipt proof json"
                              toastMessage="receipt proof copied"
                              className="size-4"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.015]">
        <div className="border-b border-white/[0.06] px-4 py-2.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
          journal · {ledger.transactions.length} transactions
        </div>
        {ledger.transactions.length === 0 && (
          <p className="px-4 py-8 text-center text-[12px] text-muted-foreground/55">no ledger entries yet.</p>
        )}
        {ledger.transactions.slice(0, 16).map((tx) => (
          <div key={tx.id} className="border-b border-white/[0.04] px-4 py-3 last:border-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn("rounded-full border border-white/[0.08] px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider", KIND_TONE[tx.kind] ?? "text-muted-foreground")}>
                {tx.kind}
              </span>
              <span className="text-[11.5px] text-foreground/80">{tx.description}</span>
              {tx.simulated && (
                <span className="rounded-full border border-amber-300/20 px-1.5 py-px font-mono text-[8.5px] uppercase tracking-wider text-amber-200/70">simulated</span>
              )}
              <span className="ml-auto font-mono text-[9.5px] text-muted-foreground/35">{new Date(tx.createdAt).toLocaleTimeString()}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px] text-muted-foreground/55">
              {tx.postings.map((posting, index) => (
                <span key={`${posting.account}-${index}`}>
                  <span className={posting.direction === "credit" ? "text-mint/70" : "text-red-300/60"}>{posting.direction}</span>{" "}
                  {posting.account} {usd(posting.amountMicros)}
                </span>
              ))}
              <span className="inline-flex items-center gap-1 text-muted-foreground/35">
                key {tx.idempotencyKey}
                <CopyButton value={tx.idempotencyKey} label="idempotency key" toastMessage="idempotency key copied" className="size-4" />
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const inputClass =
  "h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none focus:border-brand/40";
const actionClass =
  "inline-flex h-8 items-center rounded-full border border-white/[0.1] bg-white/[0.03] px-3.5 text-[11px] text-foreground/85 transition-all hover:border-brand/30 hover:bg-brand/10 active:scale-[0.97] disabled:opacity-40";
