"use client";

import { useEffect, useMemo, useState } from "react";
import { BadgeCheck, CirclePlay, FlaskConical, Info, TriangleAlert } from "lucide-react";
import type { ExperimentRun, NetworkSnapshot } from "@mindit/network";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";

const METHODS = ["tiny-lm", "lora", "qlora", "simulated"] as const;

function usd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(6)}`;
}

export function LabPanel({
  snapshot,
  act,
  busy,
}: {
  snapshot: NetworkSnapshot;
  act: (url: string, body: Record<string, unknown>) => Promise<unknown>;
  busy: string | null;
}) {
  const models = snapshot.models;
  const datasetOptions = useMemo(
    () =>
      snapshot.collections.flatMap((collection) =>
        collection.versions.map((version) => ({
          value: `${collection.id}::${version.id}`,
          label: `${collection.name} · v${version.number} (${version.recordCount} records)`,
          collectionId: collection.id,
          versionId: version.id,
        })),
      ),
    [snapshot.collections],
  );

  const [name, setName] = useState("solana-basics adaptation");
  const [baseModelKey, setBaseModelKey] = useState("");
  const [datasetValue, setDatasetValue] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]>("tiny-lm");
  const [epochs, setEpochs] = useState("20");
  const [learningRate, setLearningRate] = useState("0.025");
  const [hiddenDim, setHiddenDim] = useState("48");
  const [rank, setRank] = useState("8");
  const [maxBudgetUsd, setMaxBudgetUsd] = useState("0.01");
  const [seed, setSeed] = useState("7");
  const [notice, setNotice] = useState<string | null>(null);
  const realLora = snapshot.capabilities?.loraRunner ?? false;

  useEffect(() => {
    if (!baseModelKey && models[0]) {
      const tiny =
        models.find((model) => model.kind === "base" && model.architecture.type === "tiny-lm") ??
        models.find((model) => model.architecture.type === "tiny-lm") ??
        models.find((model) => model.kind === "base") ??
        models[0];
      setBaseModelKey(tiny.key);
      if (tiny.architecture.type !== "tiny-lm" && method === "tiny-lm") setMethod("lora");
    }
  }, [models, baseModelKey]);

  useEffect(() => {
    if (!datasetValue && datasetOptions[0]) setDatasetValue(datasetOptions[0].value);
  }, [datasetOptions, datasetValue]);

  const specs = snapshot.experiments.specs;
  const runs = snapshot.experiments.runs;
  const modelByKey = new Map(models.map((model) => [model.key, model]));
  const specById = new Map(specs.map((spec) => [spec.id, spec]));
  const selectedBase = modelByKey.get(baseModelKey);
  const tinyCompatible = selectedBase?.architecture.type === "tiny-lm";

  const [collectionId, datasetVersionId] = datasetValue.split("::");

  async function createAndRun() {
    setNotice(null);
    try {
      const created = (await act("/api/network/experiments", {
        action: "create",
        name,
        baseModelKey,
        collectionId,
        datasetVersionId,
        method,
        hyperparameters:
          method === "tiny-lm"
            ? { epochs: Number(epochs), learningRate: Number(learningRate), hiddenDim: Number(hiddenDim) }
            : method === "simulated"
              ? {}
              : { rank: Number(rank), alpha: Number(rank) * 2 },
        maxBudgetUsd: Number(maxBudgetUsd),
        seed: Number(seed),
        createdBy: "you",
      })) as { spec?: { id: string } };
      if (!created.spec) throw new Error("experiment spec was not created");
      const run = (await act("/api/network/experiments", { action: "run", specId: created.spec.id })) as { run?: ExperimentRun };
      if (run.run?.status === "completed") {
        setNotice(
          `${run.run.simulated ? "Simulated" : "Real local"} run finished in ${run.run.durationMs} ms · loss ${run.run.metrics?.before.loss} → ${run.run.metrics?.after.loss}`,
        );
      } else {
        setNotice(`Run failed: ${run.run?.error ?? "unknown error"}`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "experiment failed");
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
          <div className="flex items-center gap-2">
            <FlaskConical className="size-4 text-brand" />
            <h2 className="text-[14px] font-medium">new experiment</h2>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-5 text-muted-foreground/70">
            a reproducible manifest: base model, dataset version, method, hyperparameters, seed and budget.
          </p>

          <form
            className="mt-4 space-y-2.5"
            onSubmit={(event) => {
              event.preventDefault();
              void createAndRun();
            }}
          >
            <Field label="name">
              <input value={name} onChange={(event) => setName(event.target.value)} className={inputClass} />
            </Field>

            <Field label="base model">
              <select
                value={baseModelKey}
                onChange={(event) => {
                  const nextKey = event.target.value;
                  setBaseModelKey(nextKey);
                  const next = models.find((model) => model.key === nextKey);
                  if (next && next.architecture.type !== "tiny-lm" && method === "tiny-lm") setMethod("lora");
                  if (next && next.architecture.type === "tiny-lm" && method === "lora") setMethod("tiny-lm");
                }}
                className={inputClass}
              >
                {models.length === 0 && <option value="">no models registered</option>}
                {models.map((model) => (
                  <option key={model.key} value={model.key} className="bg-[#0e0e12]">
                    {model.key} · {model.kind} · {model.architecture.type}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="dataset version">
              <select value={datasetValue} onChange={(event) => setDatasetValue(event.target.value)} className={inputClass}>
                {datasetOptions.length === 0 && <option value="">freeze a dataset version first</option>}
                {datasetOptions.map((option) => (
                  <option key={option.value} value={option.value} className="bg-[#0e0e12]">
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>

            <Field label="method">
              <div className="grid grid-cols-4 gap-1 rounded-lg border border-white/[0.07] bg-black/20 p-1">
                {METHODS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setMethod(item)}
                    className={cn(
                      "h-7 rounded-md font-mono text-[10.5px] transition-colors",
                      method === item ? "bg-brand/15 text-brand-soft" : "text-muted-foreground/60 hover:text-foreground",
                    )}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </Field>

            {method === "tiny-lm" ? (
              <div className="grid grid-cols-3 gap-2">
                <Field label="epochs">
                  <input value={epochs} onChange={(event) => setEpochs(event.target.value)} inputMode="numeric" className={inputClass} />
                </Field>
                <Field label="learning rate">
                  <input value={learningRate} onChange={(event) => setLearningRate(event.target.value)} inputMode="decimal" className={inputClass} />
                </Field>
                <Field label="hidden dim">
                  <input value={hiddenDim} onChange={(event) => setHiddenDim(event.target.value)} inputMode="numeric" className={inputClass} />
                </Field>
              </div>
            ) : method !== "simulated" ? (
              <div className="grid grid-cols-2 gap-2">
                <Field label="rank">
                  <input value={rank} onChange={(event) => setRank(event.target.value)} inputMode="numeric" className={inputClass} />
                </Field>
                <Field label="alpha">
                  <input value={String(Number(rank) * 2)} readOnly className={cn(inputClass, "opacity-60")} />
                </Field>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2">
              <Field label="max budget usd">
                <input value={maxBudgetUsd} onChange={(event) => setMaxBudgetUsd(event.target.value)} inputMode="decimal" className={inputClass} />
              </Field>
              <Field label="seed">
                <input value={seed} onChange={(event) => setSeed(event.target.value)} inputMode="numeric" className={inputClass} />
              </Field>
            </div>

            {method !== "tiny-lm" && (
              method === "lora" && realLora ? (
                <p className="flex items-start gap-1.5 rounded-lg border border-mint/20 bg-mint/[0.04] px-2.5 py-2 text-[10.5px] leading-4 text-mint/85">
                  <Info className="mt-0.5 size-3 shrink-0" />
                  real LoRA: PyTorch + PEFT fine-tune of the base model on this machine (~10–60 s, needs the local
                  python runner — it is installed). held-out loss is measured before and after.
                </p>
              ) : (
                <p className="flex items-start gap-1.5 rounded-lg border border-amber-300/15 bg-amber-300/[0.04] px-2.5 py-2 text-[10.5px] leading-4 text-amber-200/75">
                  <Info className="mt-0.5 size-3 shrink-0" />
                  {method === "simulated"
                    ? "simulated method: produces clearly labeled placeholder metrics. no gradients are computed."
                    : method === "lora"
                      ? "real LoRA runner not installed (see python/requirements.txt + .venv). this run falls back to the clearly labeled simulated runner: placeholder adapter, simulated metrics."
                      : "qlora is an offline demonstration runner here (4-bit needs CUDA/bitsandbytes): simulated adapter and simulated metrics, always marked simulated."}
                </p>
              )
            )}

            {method === "tiny-lm" && !tinyCompatible && (
              <p className="flex items-start gap-1.5 rounded-lg border border-red-400/20 bg-red-400/[0.05] px-2.5 py-2 text-[10.5px] leading-4 text-red-300/80">
                <TriangleAlert className="mt-0.5 size-3 shrink-0" />
                tiny-lm needs a base model with architecture type tiny-lm. pick a tiny-lm base or another method.
              </p>
            )}

            <button
              type="submit"
              disabled={busy !== null || models.length === 0 || datasetOptions.length === 0}
              className="mt-1 inline-flex h-9 w-full items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#9b8dff] to-[#7c5cff] text-[12px] font-medium text-white shadow-[0_8px_30px_-8px_rgba(124,92,255,0.7)] transition hover:brightness-110 disabled:opacity-40"
            >
              <CirclePlay className="size-3.5" />
              {busy === "experiment" ? "running…" : method === "tiny-lm" ? "create spec & train locally" : method === "lora" && realLora ? "create spec & train LoRA locally" : "create spec & run demo"}
            </button>
          </form>

          {notice && (
            <p className="mt-3 rounded-lg border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-[11px] leading-5 text-muted-foreground">
              {notice}
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-white/[0.06] bg-white/[0.01] p-4 text-[11px] leading-5 text-muted-foreground/70">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground/45">what is real here</p>
          <p className="mt-2">
            <span className="text-mint/90">tiny-lm</span> is a genuine local training run: a small
            neural net (≈3k parameters) trained with SGD on this machine. it is a demo model, not an LLM.
          </p>
          <p className="mt-1.5">
            <span className={realLora ? "text-mint/90" : "text-amber-200/80"}>lora</span>{" "}
            {realLora
              ? "is a real local PEFT run (PyTorch) when the python runner is installed — it is available here."
              : "falls back to a labeled simulated run until the python runner is installed (python/requirements.txt)."}
          </p>
          <p className="mt-1.5">
            <span className="text-amber-200/80">qlora · simulated</span> are offline demonstration runners.
            nothing there claims to have trained a real model.
          </p>
        </div>
      </div>

      <div className="min-w-0 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight">runs</h2>
          <span className="font-mono text-[10px] text-muted-foreground/45">
            {specs.length} spec{specs.length === 1 ? "" : "s"} · {runs.length} run{runs.length === 1 ? "" : "s"}
          </span>
        </div>

        {runs.length === 0 && (
          <div className="rounded-2xl border border-dashed border-white/[0.08] p-10 text-center text-sm text-muted-foreground">
            no experiments yet. configure one on the left, or run the demo.
          </div>
        )}

        {runs.map((run) => {
          const spec = specById.get(run.specId);
          const model = run.resultModelKey ? modelByKey.get(run.resultModelKey) : undefined;
          const max = run.metrics ? Math.max(run.metrics.before.loss, run.metrics.after.loss, 0.001) : 1;
          return (
            <div key={run.id} className="rounded-2xl border border-white/[0.07] bg-white/[0.015] p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-[14px] font-medium">{spec?.name ?? run.specId}</h3>
                  <p className="mt-0.5 font-mono text-[10px] text-muted-foreground/45">
                    {run.id} · {spec?.method} · {spec?.seed !== undefined ? `seed ${spec.seed}` : ""} · {run.durationMs ?? 0} ms
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {run.status === "failed" ? (
                    <Badge tone="red">failed</Badge>
                  ) : run.simulated ? (
                    <Badge tone="amber">simulated run</Badge>
                  ) : (
                    <Badge tone="mint">real local training</Badge>
                  )}
                </div>
              </div>

              {run.error && (
                <p className="mt-3 rounded-lg border border-red-400/20 bg-red-400/[0.05] px-3 py-2 text-[11.5px] text-red-300/90">
                  {run.error}
                </p>
              )}

              {run.metrics && (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {(["before", "after"] as const).map((phase) => {
                    const metrics = run.metrics![phase];
                    return (
                      <div key={phase} className="rounded-xl border border-white/[0.06] bg-black/20 p-3.5">
                        <div className="flex items-center justify-between">
                          <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/45">
                            eval · {phase}
                          </p>
                          <span className="font-mono text-[9.5px] text-muted-foreground/40">{metrics.samples} samples</span>
                        </div>
                        <p className="mt-1.5 font-mono text-2xl tracking-tight text-foreground/90">{metrics.loss}</p>
                        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            className={cn(
                              "h-full rounded-full",
                              phase === "after" && run.metrics!.improved ? "bg-mint/80" : "bg-brand/60",
                            )}
                            style={{ width: `${Math.min(100, (metrics.loss / max) * 100)}%` }}
                          />
                        </div>
                        <p className="mt-2 font-mono text-[10px] text-muted-foreground/50">
                          perplexity {metrics.perplexity} · accuracy {(metrics.accuracy * 100).toFixed(1)}%
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}

              {run.metrics && (
                <p className="mt-2.5 text-[11px] text-muted-foreground/65">
                  {run.metrics.simulated
                    ? "placeholder metrics from the simulated runner — not evidence of model quality or improvement."
                    : run.metrics.improved
                      ? `held-out loss fell from ${run.metrics.before.loss} to ${run.metrics.after.loss}. evidence of fitting this small dataset — nothing more.`
                      : `held-out loss did not improve (${run.metrics.before.loss} → ${run.metrics.after.loss}). no improvement is claimed.`}
                </p>
              )}

              {model && (
                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.06] bg-black/20 px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1 font-mono text-[11px] text-foreground/80">
                      <span className="min-w-0 truncate">{model.key}</span>
                      <CopyButton value={model.key} label="model key" toastMessage="model key copied" className="size-4" />
                    </p>
                    <p className="mt-0.5 text-[10.5px] text-muted-foreground/50">
                      child of {model.parentKey} · {model.verification.status}
                      {model.evaluation?.improved ? " · eval improved" : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void act("/api/network/models", { action: "verify", key: model.key }).catch(() => undefined)}
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-white/[0.1] px-3 text-[10.5px] text-muted-foreground transition-colors hover:border-brand/30 hover:text-foreground"
                  >
                    <BadgeCheck className="size-3 text-brand" />
                    {model.verification.status === "verified" ? "verified" : "verify artifacts"}
                  </button>
                </div>
              )}

              {run.modelDraft && !run.resultModelKey && (
                <p className="mt-3 font-mono text-[10px] text-amber-200/70">model draft was not registered: {run.modelDraft.key}</p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9.5px] text-muted-foreground/40">
                <span>cost {usd(run.costMicros)}</span>
                <span>{run.artifactCids.length} artifacts</span>
                {run.manifestCid && (
                  <span className="inline-flex items-center gap-1" title={run.manifestCid}>
                    manifest {run.manifestCid.slice(7, 23)}…
                    <CopyButton value={run.manifestCid} label="manifest cid" toastMessage="manifest cid copied" className="size-4" />
                  </span>
                )}
              </div>

              <details className="mt-3">
                <summary className="cursor-pointer font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/45 hover:text-foreground">
                  run log
                </summary>
                <pre className="mt-2 max-h-56 overflow-auto rounded-xl border border-white/[0.06] bg-black/40 p-3 font-mono text-[10px] leading-5 text-muted-foreground/80">
                  {run.logs.join("\n")}
                </pre>
              </details>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const inputClass =
  "h-8 w-full rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[12px] outline-none placeholder:text-muted-foreground/40 focus:border-brand/40";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">{label}</span>
      {children}
    </label>
  );
}

function Badge({ tone, children }: { tone: "mint" | "amber" | "red"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-full border px-2.5 py-1 font-mono text-[9px] uppercase tracking-wider",
        tone === "mint"
          ? "border-mint/25 bg-mint/10 text-mint"
          : tone === "amber"
            ? "border-amber-300/20 bg-amber-300/[0.06] text-amber-200/80"
            : "border-red-400/20 bg-red-400/[0.06] text-red-300/85",
      )}
    >
      {children}
    </span>
  );
}

// keep the type import referenced for docs/typing consumers
export type { ExperimentRun };
