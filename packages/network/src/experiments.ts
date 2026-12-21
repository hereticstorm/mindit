import type { Vault } from "@mindit/vault";
import { usdToMicros } from "@mindit/ledger";
import type { DatasetRecord, DatasetStudio } from "./datasets";
import type { EvalMetrics, ModelRegistry, ModelVersion } from "./genome";
import { newId, readJsonFile, writeJsonFile } from "./store";
import { DEFAULT_TINY_CONFIG, runTinyTraining } from "./trainer";

export type TrainingMethod = "tiny-lm" | "lora" | "qlora" | "simulated";
export const TRAINING_METHODS: TrainingMethod[] = ["tiny-lm", "lora", "qlora", "simulated"];

export type ComputeProvider = "local-cpu" | "simulated";

export interface ExperimentSpec {
  id: string;
  name: string;
  baseModelKey: string;
  collectionId: string;
  datasetVersionId: string;
  method: TrainingMethod;
  hyperparameters: {
    epochs?: number;
    learningRate?: number;
    rank?: number;
    alpha?: number;
    context?: number;
    embedDim?: number;
    hiddenDim?: number;
  };
  evaluationSuite: string;
  computeProvider: ComputeProvider;
  maxBudgetMicros: number;
  outputDestination: "vault";
  seed: number;
  createdAt: string;
  createdBy: string;
}

export interface ExperimentRun {
  id: string;
  specId: string;
  status: "queued" | "running" | "completed" | "failed";
  /** true means no real training happened (offline demonstration runner) */
  simulated: boolean;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  logs: string[];
  progress: number;
  costMicros: number;
  artifactCids: string[];
  adapterCid?: string;
  evalCid?: string;
  manifestCid?: string;
  metrics?: { before: EvalMetrics; after: EvalMetrics; improved: boolean; simulated: boolean };
  modelDraft?: ModelVersion;
  resultModelKey?: string;
  error?: string;
}

interface ExperimentsFile {
  version: 1;
  specs: ExperimentSpec[];
  runs: ExperimentRun[];
}

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Model laboratory. turns a spec + dataset version into a run, an adapter
 * artifact, an evaluation report and a model draft ready for registration.
 *
 * "tiny-lm" runs real gradient descent on a tiny local model. "lora", "qlora"
 * and "simulated" are OFFLINE DEMONSTRATIONS: they produce deterministic
 * placeholder artifacts and are always marked simulated. nothing here pretends
 * a simulated run trained a real model.
 */
export class ExperimentLab {
  private data: ExperimentsFile;

  constructor(
    private readonly filePath: string,
    private readonly vault: Vault,
    private readonly registry: ModelRegistry,
    private readonly datasets: DatasetStudio,
    private readonly options: { onLedgerCost?: (input: { runId: string; costMicros: number; provider: string }) => void } = {},
  ) {
    this.data = readJsonFile<ExperimentsFile>(filePath, { version: 1, specs: [], runs: [] });
  }

  private save(): void {
    writeJsonFile(this.filePath, this.data);
  }

  listSpecs(): ExperimentSpec[] {
    return [...this.data.specs].reverse();
  }

  getSpec(id: string): ExperimentSpec {
    const spec = this.data.specs.find((item) => item.id === id);
    if (!spec) throw new Error(`experiment spec not found: ${id}`);
    return spec;
  }

  listRuns(): ExperimentRun[] {
    return [...this.data.runs].reverse();
  }

  getRun(id: string): ExperimentRun {
    const run = this.data.runs.find((item) => item.id === id);
    if (!run) throw new Error(`experiment run not found: ${id}`);
    return run;
  }

  createSpec(input: Omit<ExperimentSpec, "id" | "createdAt" | "outputDestination" | "seed" | "computeProvider"> & { computeProvider?: ComputeProvider; outputDestination?: "vault"; seed?: number }): ExperimentSpec {
    const name = input.name.trim();
    if (name.length < 2) throw new Error("experiment name is too short");
    if (!TRAINING_METHODS.includes(input.method)) throw new Error(`unknown training method: ${input.method}`);
    const base = this.registry.get(input.baseModelKey);
    if (input.method === "tiny-lm" && base.architecture.type !== "tiny-lm") {
      throw new Error("method tiny-lm requires a base model with architecture.type = tiny-lm");
    }
    this.datasets.getVersion(input.collectionId, input.datasetVersionId);
    const budget = Math.round(input.maxBudgetMicros);
    if (!Number.isFinite(budget) || budget < 0) throw new Error("maxBudgetMicros must be a positive integer");

    const spec: ExperimentSpec = {
      id: newId("exp"),
      name,
      baseModelKey: input.baseModelKey,
      collectionId: input.collectionId,
      datasetVersionId: input.datasetVersionId,
      method: input.method,
      hyperparameters: input.hyperparameters ?? {},
      evaluationSuite: input.evaluationSuite?.trim() || "held-out-20",
      computeProvider: input.method === "tiny-lm" ? "local-cpu" : (input.computeProvider ?? "simulated"),
      maxBudgetMicros: budget,
      outputDestination: input.outputDestination ?? "vault",
      seed: input.seed ?? 42,
      createdAt: new Date().toISOString(),
      createdBy: input.createdBy?.trim() || "mindit",
    };
    this.data.specs.push(spec);
    this.save();
    return spec;
  }

  private splitRecords(records: DatasetRecord[]): { train: DatasetRecord[]; eval: DatasetRecord[]; split: "explicit" | "held-out-20" } {
    const evalRecords = records.filter((record) => record.kind === "eval_example");
    const trainPool = records.filter((record) => record.kind !== "eval_example");
    if (evalRecords.length > 0) return { train: trainPool, eval: evalRecords, split: "explicit" };

    const sorted = [...trainPool].sort((a, b) => a.contentHash.localeCompare(b.contentHash));
    if (sorted.length < 2) return { train: sorted, eval: sorted, split: "held-out-20" };
    const evalCount = Math.max(1, Math.floor(sorted.length / 5));
    return {
      train: sorted.slice(0, sorted.length - evalCount),
      eval: sorted.slice(sorted.length - evalCount),
      split: "held-out-20",
    };
  }

  private nextDraftVersion(baseId: string, method: TrainingMethod): string {
    const id = `${baseId}-${method === "tiny-lm" ? "tiny-ft" : method}`;
    const existing = this.registry.list().filter((model) => model.id === id).length;
    return `0.1.${existing}`;
  }

  async runSpec(specId: string): Promise<ExperimentRun> {
    const spec = this.getSpec(specId);
    const base = this.registry.get(spec.baseModelKey);
    const collection = this.datasets.get(spec.collectionId);
    const version = this.datasets.getVersion(spec.collectionId, spec.datasetVersionId);

    const run: ExperimentRun = {
      id: newId("run"),
      specId,
      status: "running",
      simulated: spec.method !== "tiny-lm",
      startedAt: new Date().toISOString(),
      logs: [],
      progress: 0,
      costMicros: 0,
      artifactCids: [],
    };
    this.data.runs.push(run);
    this.save();

    const startedAt = Date.now();
    const log = (message: string) => {
      run.logs.push(`${new Date().toISOString()} ${message}`);
    };

    try {
      const allowed = new Set(version.entries.map((entry) => `${entry.recordId}:${entry.contentHash}`));
      const records = collection.records.filter((record) => allowed.has(`${record.id}:${record.contentHash}`));
      if (records.length === 0) throw new Error("dataset version has no resolvable records");
      const { train, eval: evalRecords, split } = this.splitRecords(records);
      log(`dataset ${collection.id} v${version.number} · manifest ${version.manifestCid.slice(0, 22)}…`);
      log(`split: ${train.length} train / ${evalRecords.length} eval (${split})`);

      if (spec.method === "tiny-lm") {
        const config = {
          ...DEFAULT_TINY_CONFIG,
          seed: spec.seed,
          ...(spec.hyperparameters.epochs !== undefined ? { epochs: spec.hyperparameters.epochs } : {}),
          ...(spec.hyperparameters.learningRate !== undefined ? { learningRate: spec.hyperparameters.learningRate } : {}),
          ...(spec.hyperparameters.context !== undefined ? { context: spec.hyperparameters.context } : {}),
          ...(spec.hyperparameters.embedDim !== undefined ? { embedDim: spec.hyperparameters.embedDim } : {}),
          ...(spec.hyperparameters.hiddenDim !== undefined ? { hiddenDim: spec.hyperparameters.hiddenDim } : {}),
        };
        const estimatedCost = Math.max(1, config.epochs * 100);
        if (estimatedCost > spec.maxBudgetMicros) {
          throw new Error(`estimated cost ${estimatedCost} micros exceeds maxBudgetMicros ${spec.maxBudgetMicros}`);
        }
        log(`running REAL local training: tiny-lm · epochs=${config.epochs} lr=${config.learningRate} seed=${config.seed}`);
        const result = runTinyTraining({
          trainTexts: train.map((record) => record.content),
          evalTexts: evalRecords.map((record) => record.content),
          config,
          onEpoch: (epoch, loss) => {
            log(`epoch ${epoch}/${config.epochs} · train loss ${loss}`);
            run.progress = Math.round((epoch / config.epochs) * 90);
          },
        });

        const adapterStored = await this.vault.putJson(result.artifact, {
          name: `${spec.id}.tiny-lm.adapter.json`,
          tags: ["adapter", "tiny-lm"],
          source: "experiment-runner",
        });
        log(`adapter stored · ${adapterStored.cid} · ${result.parameters} parameters`);

        const evalReport = {
          format: "mindit-eval-report@1",
          evaluator: "tiny-lm-eval@1",
          simulated: false,
          baseModelKey: spec.baseModelKey,
          datasetCid: version.manifestCid,
          datasetVersionId: version.id,
          metrics: result.metrics,
          history: result.history,
          parameters: result.parameters,
          steps: result.steps,
          config,
        };
        const evalStored = await this.vault.putJson(evalReport, {
          name: `${spec.id}.eval.json`,
          tags: ["eval-report"],
          source: "experiment-runner",
        });

        const manifest = {
          format: "mindit-experiment-manifest@1",
          simulated: false,
          spec,
          runId: run.id,
          datasetVersionId: version.id,
          datasetManifestCid: version.manifestCid,
          adapterCid: adapterStored.cid,
          evalCid: evalStored.cid,
          config,
          seed: config.seed,
          createdAt: new Date().toISOString(),
        };
        const manifestStored = await this.vault.putJson(manifest, {
          name: `${spec.id}.manifest.json`,
          tags: ["experiment-manifest"],
          source: "experiment-runner",
        });

        run.simulated = false;
        run.costMicros = estimatedCost;
        run.adapterCid = adapterStored.cid;
        run.evalCid = evalStored.cid;
        run.manifestCid = manifestStored.cid;
        run.artifactCids = [adapterStored.cid, evalStored.cid, manifestStored.cid];
        run.metrics = { ...result.metrics, simulated: false };
        run.progress = 95;
        log(`eval before: loss ${result.metrics.before.loss} ppl ${result.metrics.before.perplexity} acc ${result.metrics.before.accuracy}`);
        log(`eval after:  loss ${result.metrics.after.loss} ppl ${result.metrics.after.perplexity} acc ${result.metrics.after.accuracy}`);
        log(result.metrics.improved ? "evaluation shows lower loss after training" : "evaluation does NOT show improvement; not claiming an improvement");

        this.options.onLedgerCost?.({ runId: run.id, costMicros: run.costMicros, provider: spec.computeProvider });

        const draftId = `${base.id}-${spec.method === "tiny-lm" ? "tiny-ft" : spec.method}`;
        const draftVersion = this.nextDraftVersion(base.id, spec.method);
        run.modelDraft = {
          key: `${draftId}@${draftVersion}`,
          id: draftId,
          version: draftVersion,
          family: base.family,
          name: `${base.name} · ${spec.method} ft`,
          kind: "finetune",
          parentKey: base.key,
          baseModel: base.baseModel ?? base.id,
          baseHash: base.baseHash,
          adapterCid: adapterStored.cid,
          datasetCid: version.manifestCid,
          evalCid: evalStored.cid,
          artifactCids: run.artifactCids,
          architecture: {
            type: base.architecture.type,
            parameters: result.parameters,
            contextLength: config.context,
          },
          quantization: base.quantization,
          license: base.license,
          contributors: [{ name: spec.createdBy, role: "trainer" }],
          owner: spec.createdBy,
          trainingConfig: {
            method: spec.method,
            hyperparameters: config,
            seed: config.seed,
            specId: spec.id,
            runId: run.id,
            datasetVersionId: version.id,
            evaluatedWith: "tiny-lm-eval@1",
            simulated: false,
          },
          evaluation: { ...result.metrics, simulated: false, evaluator: "tiny-lm-eval@1" },
          publishedAt: new Date().toISOString(),
          verification: { status: "unverified" },
          description: `tiny local demo model fine-tuned on ${collection.name} v${version.number}`,
          simulatedTraining: false,
        };
      } else {
        // OFFLINE DEMONSTRATION RUNNER — clearly labeled, no gradients computed.
        const simulated = true;
        const rand = mulberry32(spec.seed + records.length);
        const samples = Math.max(1, evalRecords.length);
        const beforeLoss = Number((2.6 + rand() * 1.1).toFixed(4));
        const afterLoss = Number((beforeLoss * (0.78 + rand() * 0.12)).toFixed(4));
        const before: EvalMetrics = {
          loss: beforeLoss,
          perplexity: Number(Math.exp(beforeLoss).toFixed(3)),
          accuracy: Number((0.08 + rand() * 0.08).toFixed(4)),
          samples,
        };
        const after: EvalMetrics = {
          loss: afterLoss,
          perplexity: Number(Math.exp(afterLoss).toFixed(3)),
          accuracy: Number((before.accuracy + 0.04 + rand() * 0.06).toFixed(4)),
          samples,
        };
        log(`SIMULATED RUN (${spec.method}): no weights were trained; this is an offline demonstration artifact`);
        log("a real LoRA/QLoRA run needs a GPU runner; wire one through the compute registry");

        const adapterStored = await this.vault.putJson(
          {
            format: "mindit-simulated-adapter@1",
            simulated: true,
            method: spec.method,
            baseModelKey: spec.baseModelKey,
            hyperparameters: spec.hyperparameters,
            seed: spec.seed,
            note: "placeholder artifact. no weights were trained.",
          },
          { name: `${spec.id}.simulated-adapter.json`, tags: ["adapter", "simulated"], source: "experiment-runner" },
        );
        const evalReport = {
          format: "mindit-eval-report@1",
          evaluator: "simulated-eval@0",
          simulated: true,
          baseModelKey: spec.baseModelKey,
          datasetCid: version.manifestCid,
          datasetVersionId: version.id,
          metrics: { before, after, improved: after.loss < before.loss },
          note: "deterministic placeholder metrics for pipeline tests. not evidence of model quality.",
          createdAt: new Date().toISOString(),
        };
        const evalStored = await this.vault.putJson(evalReport, {
          name: `${spec.id}.eval.json`,
          tags: ["eval-report", "simulated"],
          source: "experiment-runner",
        });
        const manifest = {
          format: "mindit-experiment-manifest@1",
          simulated: true,
          spec,
          runId: run.id,
          datasetVersionId: version.id,
          datasetManifestCid: version.manifestCid,
          adapterCid: adapterStored.cid,
          evalCid: evalStored.cid,
          seed: spec.seed,
          createdAt: new Date().toISOString(),
        };
        const manifestStored = await this.vault.putJson(manifest, {
          name: `${spec.id}.manifest.json`,
          tags: ["experiment-manifest", "simulated"],
          source: "experiment-runner",
        });

        run.simulated = simulated;
        run.costMicros = 0;
        run.adapterCid = adapterStored.cid;
        run.evalCid = evalStored.cid;
        run.manifestCid = manifestStored.cid;
        run.artifactCids = [adapterStored.cid, evalStored.cid, manifestStored.cid];
        run.metrics = { before, after, improved: after.loss < before.loss, simulated: true };
        run.progress = 95;

        const draftId = `${base.id}-${spec.method}`;
        const draftVersion = this.nextDraftVersion(base.id, spec.method);
        run.modelDraft = {
          key: `${draftId}@${draftVersion}`,
          id: draftId,
          version: draftVersion,
          family: base.family,
          name: `${base.name} · ${spec.method} (simulated)`,
          kind: "adapter",
          parentKey: base.key,
          baseModel: base.baseModel ?? base.id,
          baseHash: base.baseHash,
          adapterCid: adapterStored.cid,
          datasetCid: version.manifestCid,
          evalCid: evalStored.cid,
          artifactCids: run.artifactCids,
          architecture: base.architecture,
          quantization: base.quantization,
          license: base.license,
          contributors: [{ name: spec.createdBy, role: "trainer" }],
          owner: spec.createdBy,
          trainingConfig: {
            method: spec.method,
            hyperparameters: spec.hyperparameters,
            seed: spec.seed,
            specId: spec.id,
            runId: run.id,
            datasetVersionId: version.id,
            simulated: true,
          },
          evaluation: { before, after, improved: after.loss < before.loss, simulated: true, evaluator: "simulated-eval@0" },
          publishedAt: new Date().toISOString(),
          verification: { status: "unverified" },
          description: `simulated ${spec.method} adaptation of ${base.name}. no weights were trained.`,
          simulatedTraining: true,
        };
      }

      run.status = "completed";
      run.completedAt = new Date().toISOString();
      run.durationMs = Date.now() - startedAt;
      run.progress = 100;
      this.save();
      return run;
    } catch (error) {
      run.status = "failed";
      run.error = error instanceof Error ? error.message : "experiment failed";
      run.completedAt = new Date().toISOString();
      run.durationMs = Date.now() - startedAt;
      log(`FAILED: ${run.error}`);
      this.save();
      return run;
    }
  }

  /** record which registered model version came out of a run. */
  setResultModel(runId: string, modelKey: string): ExperimentRun {
    const run = this.getRun(runId);
    run.resultModelKey = modelKey;
    run.modelDraft = undefined; // no need to keep a stale duplicate in the run
    this.save();
    return run;
  }
}

export { usdToMicros };
