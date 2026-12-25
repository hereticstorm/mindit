"use client";

import Link from "next/link";

import { useMemo, useState } from "react";
import { motion } from "motion/react";
import { BadgeCheck, FlaskConical, GitBranch, ShieldAlert, ShieldQuestion } from "lucide-react";
import type { NetworkSnapshot } from "@mindit/network";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";

type Models = NetworkSnapshot["models"];
type Model = Models[number];

const NODE_W = 228;
const NODE_H = 68;
const GAP_X = 300;
const GAP_Y = 92;

const KIND_LABEL: Record<string, string> = {
  base: "base",
  finetune: "finetune",
  adapter: "adapter",
  quantized: "quantized",
  rag: "rag",
};

function computeLayout(models: Models) {
  const byKey = new Map(models.map((model) => [model.key, model]));
  const depthOf = (model: Model): number => {
    let depth = 0;
    let current = model;
    const seen = new Set<string>();
    while (current.parentKey && byKey.has(current.parentKey) && !seen.has(current.key)) {
      seen.add(current.key);
      current = byKey.get(current.parentKey)!;
      depth += 1;
    }
    return depth;
  };

  const children = new Map<string, Model[]>();
  const roots: Model[] = [];
  for (const model of models) {
    if (model.parentKey && byKey.has(model.parentKey)) {
      const list = children.get(model.parentKey) ?? [];
      list.push(model);
      children.set(model.parentKey, list);
    } else {
      roots.push(model);
    }
  }
  // oldest first within each family so the tree reads left to right, top to bottom
  const sortByTime = (list: Model[]) => list.sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  sortByTime(roots);
  for (const list of children.values()) sortByTime(list);

  const order: Model[] = [];
  const walk = (model: Model) => {
    order.push(model);
    for (const child of children.get(model.key) ?? []) walk(child);
  };
  for (const root of roots) walk(root);
  // safety: any model not reached (cycles / missing parent) still gets rendered
  for (const model of models) if (!order.some((item) => item.key === model.key)) order.push(model);

  const maxDepth = Math.max(0, ...order.map(depthOf));
  const positions = new Map<string, { x: number; y: number; depth: number; order: number }>();
  order.forEach((model, index) => {
    positions.set(model.key, { x: 28 + depthOf(model) * GAP_X, y: 24 + index * GAP_Y, depth: depthOf(model), order: index });
  });

  return {
    positions,
    width: 28 + (maxDepth + 1) * GAP_X + 40,
    height: 24 + order.length * GAP_Y + 30,
    children,
    byKey,
  };
}

function short(value: string | undefined, head = 16): string {
  if (!value) return "—";
  const clean = value.replace(/^sha256:/, "");
  return clean.length > head ? `${clean.slice(0, head)}…` : clean;
}

function formatUsdMicros(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(6)}`;
}

export function LineagePanel({
  snapshot,
  act,
  busy,
}: {
  snapshot: NetworkSnapshot;
  act: (url: string, body: Record<string, unknown>) => Promise<unknown>;
  busy: string | null;
}) {
  const models = snapshot.models;
  const [selectedKey, setSelectedKey] = useState<string | null>(models[0]?.key ?? null);
  const selected = models.find((model) => model.key === selectedKey) ?? models[0] ?? null;
  const [repoId, setRepoId] = useState("");

  const layout = useMemo(() => computeLayout(models), [models]);
  const anchorOn = snapshot.anchor?.enabled ?? false;
  const anchorRecord = selected ? snapshot.anchor?.mirror.find((item) => item.modelKey === selected.key) : undefined;
  const selectedServer = selected ? snapshot.servers?.find((item) => item.modelKey === selected.key) : undefined;

  const ancestorKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!selected) return keys;
    let current: Model | undefined = selected;
    while (current) {
      keys.add(current.key);
      current = current.parentKey ? layout.byKey.get(current.parentKey) : undefined;
    }
    return keys;
  }, [selected, layout.byKey]);

  if (models.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-white/[0.08] p-10 text-center text-sm text-muted-foreground">
        no model versions yet. run the demo or register a base model reference to see the lineage tree.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">model lineage</h2>
          <p className="mt-1 text-[12px] text-muted-foreground">
            every version descends from a parent through its commitments. click a node to inspect it.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[9px] uppercase tracking-wider text-muted-foreground/60">
          {Object.entries(KIND_LABEL).map(([kind, label]) => (
            <span key={kind} className="rounded-full border border-white/[0.07] px-2 py-1">
              {label}
            </span>
          ))}
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!repoId.trim()) return;
          void act("/api/network/hub", { action: "import", repoId: repoId.trim() })
            .then(() => setRepoId(""))
            .catch(() => undefined);
        }}
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-white/[0.015] px-4 py-3"
      >
        <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/45">import from hugging face</span>
        <input
          value={repoId}
          onChange={(event) => setRepoId(event.target.value)}
          placeholder="HuggingFaceTB/SmolLM2-135M-Instruct"
          aria-label="hugging face repo id"
          className="h-8 min-w-[220px] flex-1 rounded-lg border border-white/[0.08] bg-black/30 px-2.5 font-mono text-[11.5px] outline-none placeholder:text-muted-foreground/35 focus:border-brand/40"
        />
        <button
          type="submit"
          disabled={busy !== null || repoId.trim().length < 3}
          className="h-8 rounded-full border border-white/[0.1] bg-white/[0.03] px-3.5 text-[11px] text-foreground/85 transition-colors hover:border-brand/30 hover:bg-brand/10 disabled:opacity-40"
        >
          {busy === "import" ? "importing…" : "import model reference"}
        </button>
        <span className="w-full font-mono text-[9.5px] text-muted-foreground/40 sm:w-auto">
          commit sha + file hashes only · weights stay on the hub
        </span>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[#0a0a0d]/70">
        <div className="relative" style={{ width: layout.width, height: layout.height, minWidth: "100%" }}>
          <svg width={layout.width} height={layout.height} className="absolute inset-0 overflow-visible">
            {models.map((model) => {
              if (!model.parentKey) return null;
              const parent = layout.positions.get(model.parentKey);
              const child = layout.positions.get(model.key);
              if (!parent || !child) return null;
              const x1 = parent.x + NODE_W;
              const y1 = parent.y + NODE_H / 2;
              const x2 = child.x;
              const y2 = child.y + NODE_H / 2;
              const mid = (x1 + x2) / 2;
              const highlighted = ancestorKeys.has(model.key) && ancestorKeys.has(model.parentKey);
              return (
                <path
                  key={`${model.parentKey}->${model.key}`}
                  d={`M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={highlighted ? "#8b7cff" : "rgba(255,255,255,0.12)"}
                  strokeWidth={highlighted ? 1.6 : 1.2}
                  strokeDasharray={model.simulatedTraining ? "4 4" : undefined}
                />
              );
            })}
          </svg>

          {models.map((model) => {
            const position = layout.positions.get(model.key);
            if (!position) return null;
            const isSelected = selected?.key === model.key;
            const onPath = ancestorKeys.has(model.key);
            const verification = model.verification.status;
            return (
              <motion.button
                key={model.key}
                type="button"
                onClick={() => setSelectedKey(model.key)}
                whileHover={{ y: -1 }}
                className={cn(
                  "absolute flex flex-col justify-center rounded-xl border px-3 text-left transition-colors",
                  isSelected
                    ? "border-brand/50 bg-brand/[0.08]"
                    : onPath
                      ? "border-brand/20 bg-[#101017]"
                      : "border-white/[0.08] bg-[#0e0e13] hover:border-white/[0.16]",
                )}
                style={{ left: position.x, top: position.y, width: NODE_W, height: NODE_H }}
              >
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "size-1.5 rounded-full",
                      verification === "verified"
                        ? "bg-mint"
                        : verification === "failed"
                          ? "bg-red-400"
                          : "bg-amber-300/70",
                    )}
                  />
                  <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/60">
                    {model.kind}
                  </span>
                  {model.simulatedTraining && (
                    <span className="ml-auto rounded-full border border-amber-300/25 px-1.5 py-px font-mono text-[8px] uppercase tracking-wider text-amber-300/70">
                      simulated
                    </span>
                  )}
                </div>
                <span className="mt-1 truncate text-[12.5px] font-medium text-foreground/90">{model.name}</span>
                <span className="truncate font-mono text-[9.5px] text-muted-foreground/45">{model.key}</span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {selected && (
        <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-brand-soft/70">
                  {selected.kind} · {selected.family}
                </p>
                <h3 className="mt-1 flex items-center gap-1.5 truncate text-base font-semibold tracking-tight">
                  <span className="truncate">{selected.name}</span>
                  <CopyButton
                    value={selected.key}
                    label="model key"
                    toastMessage="model key copied"
                    className="size-4"
                  />
                </h3>
                <p className="font-mono text-[10.5px] text-muted-foreground/50">{selected.key}</p>
              </div>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[9px] uppercase tracking-wider",
                  selected.verification.status === "verified"
                    ? "border-mint/25 bg-mint/10 text-mint"
                    : selected.verification.status === "failed"
                      ? "border-red-400/25 bg-red-400/10 text-red-300"
                      : "border-amber-300/20 bg-amber-300/[0.06] text-amber-200/80",
                )}
              >
                {selected.verification.status === "verified" ? (
                  <BadgeCheck className="size-3" />
                ) : selected.verification.status === "failed" ? (
                  <ShieldAlert className="size-3" />
                ) : (
                  <ShieldQuestion className="size-3" />
                )}
                {selected.verification.status}
              </span>
            </div>

            {selected.description && (
              <p className="mt-3 text-[12.5px] leading-5 text-muted-foreground">{selected.description}</p>
            )}

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[11.5px]">
              <Detail label="license" value={selected.license} />
              <Detail label="quantization" value={selected.quantization} />
              <Detail label="architecture" value={`${selected.architecture.type} · ${selected.architecture.parameters.toLocaleString()} params`} />
              <Detail
                label="published"
                value={new Date(selected.publishedAt).toLocaleString()}
              />
              <Detail label="owner" value={selected.owner} mono />
              <Detail
                label="parent"
                value={selected.parentKey ?? "— (root)"}
                mono
                onClick={selected.parentKey ? () => setSelectedKey(selected.parentKey!) : undefined}
              />
            </dl>

            {selected.evaluation ? (
              <div className="mt-4 rounded-xl border border-white/[0.06] bg-black/20 p-3.5">
                <div className="flex items-center justify-between">
                  <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
                    evaluation · {selected.evaluation.evaluator ?? "eval"}
                  </p>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider",
                      selected.evaluation.improved ? "bg-mint/10 text-mint" : "bg-red-400/10 text-red-300",
                    )}
                  >
                    {selected.evaluation.improved ? "loss improved" : "no improvement shown"}
                  </span>
                </div>
                {selected.evaluation.simulated && (
                  <p className="mt-1.5 text-[10.5px] text-amber-300/70">
                    simulated metrics from the offline runner — not evidence of model quality.
                  </p>
                )}
                <div className="mt-3 grid grid-cols-2 gap-4">
                  {(["before", "after"] as const).map((phase) => {
                    const metrics = selected.evaluation![phase];
                    const max = Math.max(selected.evaluation!.before.loss, selected.evaluation!.after.loss, 0.001);
                    return (
                      <div key={phase}>
                        <p className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground/45">
                          {phase}
                        </p>
                        <p className="mt-1 font-mono text-lg text-foreground/90">{metrics.loss}</p>
                        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                        <motion.div
                          key={`${selected.key}-${phase}`}
                          initial={{ width: 0 }}
                          animate={{ width: `${Math.min(100, (metrics.loss / max) * 100)}%` }}
                          transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
                          className={cn("h-full rounded-full", phase === "after" && selected.evaluation!.improved ? "bg-mint/80" : "bg-brand/60")}
                        />
                        </div>
                        <p className="mt-1.5 font-mono text-[10px] text-muted-foreground/50">
                          ppl {metrics.perplexity} · acc {(metrics.accuracy * 100).toFixed(1)}% · n={metrics.samples}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="mt-4 rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-2.5 text-[11.5px] text-muted-foreground">
                {selected.kind === "base"
                  ? "base model reference. no evaluation attached — it has not been adapted."
                  : "no evaluation report attached to this version."}
              </p>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void act("/api/network/models", { action: "verify", key: selected.key })}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.1] bg-white/[0.03] px-3.5 text-[11px] text-foreground transition-colors hover:border-brand/30 hover:bg-brand/10 disabled:opacity-40"
              >
                <BadgeCheck className="size-3.5 text-brand" />
                {busy === "verify" ? "re-hashing…" : "re-verify artifacts"}
              </button>
              {selected.adapterCid && selected.baseModel && (
                <>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void act("/api/network/serve", {
                        action: selectedServer?.status === "running" ? "stop" : "start",
                        modelKey: selected.key,
                      }).catch(() => undefined)
                    }
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-[11px] transition-colors disabled:opacity-40",
                      selectedServer?.status === "running"
                        ? "border-mint/30 bg-mint/10 text-mint hover:bg-mint/20"
                        : "border-brand/30 bg-brand/10 text-brand-soft hover:bg-brand/20",
                    )}
                  >
                    {busy === "start" || busy === "stop"
                      ? "starting model server…"
                      : selectedServer?.status === "running"
                        ? "stop serving"
                        : "serve for chat"}
                  </button>
                  {selectedServer?.status === "running" && (
                    <Link href="/chat" className="text-[11px] text-mint/85 underline-offset-2 hover:underline">
                      pick it in /chat →
                    </Link>
                  )}
                  {selectedServer?.status === "failed" && selectedServer.lastError && (
                    <span className="max-w-[260px] truncate font-mono text-[10px] text-red-300/80" title={selectedServer.lastError}>
                      {selectedServer.lastError}
                    </span>
                  )}
                </>
              )}
              {selected.simulatedTraining && (
                <span className="inline-flex items-center gap-1.5 text-[10.5px] text-amber-300/70">
                  <FlaskConical className="size-3" /> came from a simulated run
                </span>
              )}
              {selected.verification.details && (
                <span className="font-mono text-[10px] text-muted-foreground/45">{selected.verification.details}</span>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
            <p className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
              <GitBranch className="size-3" /> commitments
            </p>
            <div className="mt-3 space-y-2.5">
              <Commitment label="registry account" value={selected.commitment?.address} mono />
              <Commitment label="chain signature" value={selected.commitment?.signature} mono />
              {anchorRecord && (
                <>
                  <Commitment label="on-chain account" value={anchorRecord.modelAddress} mono />
                  <Commitment label="on-chain register tx" value={anchorRecord.registerSignature} mono />
                  <Commitment
                    label="on-chain attestation"
                    value={anchorRecord.error ? `error: ${anchorRecord.error}` : anchorRecord.verifySignature}
                    mono
                  />
                </>
              )}
              <Commitment label="artifact root" value={selected.commitment?.artifactRoot} mono />
              <Commitment label="base model" value={selected.baseModel} />
              <Commitment label="base hash" value={selected.baseHash} mono />
              <Commitment label="adapter" value={selected.adapterCid} mono />
              <Commitment label="dataset manifest" value={selected.datasetCid} mono />
              <Commitment label="evaluation report" value={selected.evalCid} mono />
            </div>
            {selected.hub && (
              <div className="mt-3 rounded-xl border border-sky-300/15 bg-sky-300/[0.03] px-3 py-2.5">
                <a
                  href={selected.hub.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11.5px] text-sky-200/90 underline-offset-2 hover:underline"
                >
                  huggingface.co/{selected.hub.repoId}
                </a>
                <p className="mt-1 font-mono text-[9.5px] text-muted-foreground/50">
                  commit {selected.hub.commitSha.slice(0, 12)} · {selected.hub.files} files · filesRoot {selected.hub.filesRoot.slice(0, 16)}…
                </p>
              </div>
            )}
            {anchorOn && (
              <p
                className={cn(
                  "mt-3 rounded-lg border px-3 py-2 font-mono text-[9.5px] leading-4",
                  anchorRecord?.verified
                    ? "border-mint/20 bg-mint/[0.04] text-mint/85"
                    : anchorRecord?.error
                      ? "border-red-400/20 bg-red-400/[0.05] text-red-300/85"
                      : "border-amber-300/20 bg-amber-300/[0.04] text-amber-200/80",
                )}
              >
                {anchorRecord?.verified
                  ? "verified on the mindit_models anchor program"
                  : anchorRecord?.error
                    ? `anchor mirror error: ${anchorRecord.error}`
                    : "mirrored to anchor · attestation pending"}
              </p>
            )}
            <p className="mt-4 font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">
              artifacts · {selected.artifactCids.length}
            </p>
            <ul className="mt-2 space-y-1.5">
              {selected.artifactCids.map((cid) => (
                <li key={cid} className="flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground/60">
                  <span className="min-w-0 truncate" title={cid}>
                    {short(cid, 30)}
                  </span>
                  <CopyButton value={cid} label="artifact cid" toastMessage="artifact cid copied" className="size-4" />
                </li>
              ))}
            </ul>
            {selected.trainingConfig && (
              <details className="mt-4">
                <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45 hover:text-foreground">
                  training manifest
                </summary>
                <pre className="mt-2 max-h-52 overflow-auto rounded-xl border border-white/[0.06] bg-black/40 p-3 font-mono text-[10px] leading-5 text-muted-foreground/80">
                  {JSON.stringify(selected.trainingConfig, null, 2)}
                </pre>
              </details>
            )}
            {selected.evaluation && (
              <p className="mt-3 font-mono text-[10px] text-muted-foreground/40">
                simulated usage cost so far: {formatUsdMicros(snapshot.ledger.totals.usageMicros)}
              </p>
            )}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-white/[0.06] bg-white/[0.01] px-4 py-3 text-[11px] leading-5 text-muted-foreground/70">
        <span className="text-foreground/70">what a verified badge means:</span> the vault re-hashed each
        artifact and it matched its sha-256 commitment. it does <span className="text-foreground/70">not</span> mean the
        model was honestly trained or performs better — that is what the evaluation report is for.
      </div>
    </div>
  );
}

function Detail({
  label,
  value,
  mono,
  onClick,
}: {
  label: string;
  value: string;
  mono?: boolean;
  onClick?: () => void;
}) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/40">{label}</dt>
      <dd className={cn("mt-0.5 truncate text-foreground/80", mono && "font-mono text-[10.5px]")} title={value}>
        {onClick ? (
          <button type="button" onClick={onClick} className="truncate text-brand-soft underline-offset-2 hover:underline">
            {value}
          </button>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

function Commitment({ label, value, mono }: { label: string; value?: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-white/[0.04] pb-2 last:border-0">
      <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/40">{label}</span>
      <span className="flex min-w-0 items-center justify-end gap-1">
        <span
          className={cn("min-w-0 truncate text-right text-[11px] text-foreground/75", mono && "font-mono text-[10px]")}
          title={value ?? "—"}
        >
          {value ? (mono ? short(value, 26) : value) : "—"}
        </span>
        {value && (
          <CopyButton value={value} label={label} toastMessage={`${label} copied`} className="size-4" />
        )}
      </span>
    </div>
  );
}
