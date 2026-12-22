import { join } from "node:path";
import { Ledger, usdToMicros, type LedgerSnapshot } from "@mindit/ledger";
import { Vault, remoteAdaptersFromEnv, type ArtifactMeta, type RemoteVaultAdapter, type VaultUsage } from "@mindit/vault";
import {
  LocalChainRegistry,
  type ChainEvent,
  type ModelCommitment,
} from "./chain";
import {
  ContributionNetwork,
  type Contribution,
  type SubmitContributionInput,
} from "./contributions";
import {
  DatasetStudio,
  type Collection,
  type DatasetComparison,
  type DatasetVersion,
  type ImportInput,
  type ImportResult,
  type RecordKind,
} from "./datasets";
import {
  ExperimentLab,
  type ExperimentRun,
  type ExperimentSpec,
  type TrainingMethod,
} from "./experiments";
import {
  ModelRegistry,
  makeKey,
  type ModelKind,
  type ModelVerification,
  type ModelVersion,
  type RegisterModelInput,
} from "./genome";
import { fetchHuggingFaceModel, hfCreateRepo, hfUploadFile, type HfModelInfo } from "./huggingface";
import { anchorAddressFor, anchorClientFromEnv, type AnchorChainClient, type AnchorMirrorRecord } from "./anchor-chain";
import { ActivityLog, type ActivityEvent } from "./activity";
import { AgentRuntime, type Agent, type AgentTask } from "./agents";
import { detectLoraRunner, type LoraRunnerConfig } from "./lora-runner";
import { LoraServeManager, type LoraServerInfo } from "./lora-serve";
import { newId, readJsonFile, writeJsonFile } from "./store";

export interface NetworkPaths {
  root: string;
  vault: string;
  ledger: string;
  chain: string;
  models: string;
  datasets: string;
  experiments: string;
  contributions: string;
}

export interface NetworkSnapshot {
  generatedAt: string;
  stats: {
    models: number;
    verifiedModels: number;
    collections: number;
    records: number;
    datasetVersions: number;
    experimentSpecs: number;
    experimentRuns: number;
    contributions: number;
    artifacts: number;
    vaultBytes: number;
    quotaBytes: number;
    chainEvents: number;
    ledgerTransactions: number;
  };
  models: Array<ModelVersion & { commitment: ModelCommitment | null }>;
  collections: Collection[];
  experiments: { specs: ExperimentSpec[]; runs: ExperimentRun[] };
  contributions: Contribution[];
  vault: { usage: VaultUsage; artifacts: ArtifactMeta[] };
  chain: { events: ChainEvent[]; accounts: ModelCommitment[]; log: { ok: boolean; events: number; brokenAt?: number } };
  ledger: LedgerSnapshot;
  capabilities: {
    /** true when the local Python/PEFT runner is available for real LoRA training */
    loraRunner: boolean;
    /** true when HF_TOKEN is present so adapters can be exported to the Hub */
    huggingFaceExport: boolean;
  };
  /** optional on-chain mirror (mindit_models Anchor program). disabled when env is unset. */
  anchor: {
    enabled: boolean;
    rpcUrl?: string;
    programId?: string;
    mirror: AnchorMirrorRecord[];
  };
  /** persistent sandbox agents and their tasks */
  agents: Agent[];
  agentTasks: AgentTask[];
  /** replayable, hash-linked activity stream (newest first) */
  activity: ActivityEvent[];
  activityIntegrity: { ok: boolean; events: number; brokenAt?: number };
  /** local LoRA inference servers (python/lora_server.py) */
  servers: LoraServerInfo[];
}

export interface RegisterBaseModelInput {
  id: string;
  version?: string;
  family?: string;
  name?: string;
  baseModel: string;
  license?: string;
  quantization?: string;
  architecture: { type: string; parameters: number; contextLength?: number };
  owner?: string;
  contributors?: Array<{ name: string; role: string }>;
  endpoint?: string;
  description?: string;
}

export interface CreateExperimentInput {
  name: string;
  baseModelKey: string;
  collectionId: string;
  datasetVersionId: string;
  method: TrainingMethod;
  hyperparameters?: ExperimentSpec["hyperparameters"];
  evaluationSuite?: string;
  computeProvider?: ExperimentSpec["computeProvider"];
  maxBudgetMicros?: number;
  seed?: number;
  createdBy?: string;
}

export function networkPaths(dataDir: string): NetworkPaths {
  return {
    root: dataDir,
    vault: join(dataDir, "vault"),
    ledger: join(dataDir, "ledger.json"),
    chain: join(dataDir, "chain", "events.jsonl"),
    models: join(dataDir, "models.json"),
    datasets: join(dataDir, "datasets.json"),
    experiments: join(dataDir, "experiments.json"),
    contributions: join(dataDir, "contributions.json"),
  };
}

/** compute the creator share used for simulated usage of registry models (20%). */
export const CREATOR_SHARE_BPS = 2000;

/**
 * MinditNetwork composes the whole living-model-network vertical slice:
 * vault (artifacts) + model registry (genome) + dataset studio + experiment lab
 * + contribution network + local chain registry + ledger.
 */
export class MinditNetwork {
  readonly paths: NetworkPaths;
  readonly vault: Vault;
  readonly ledger: Ledger;
  readonly chain: LocalChainRegistry;
  readonly registry: ModelRegistry;
  readonly datasets: DatasetStudio;
  readonly lab: ExperimentLab;
  readonly contributions: ContributionNetwork;
  readonly remoteAdapters: RemoteVaultAdapter[];
  readonly activity: ActivityLog;
  readonly agents: AgentRuntime;
  readonly servers: LoraServeManager;
  readonly anchor: AnchorChainClient | null;
  private readonly anchorMirrorPath: string;
  private anchorMirror: AnchorMirrorRecord[] = [];
  private readonly pendingAnchor = new Set<Promise<void>>();

  constructor(options: {
    dataDir: string;
    vaultQuotaBytes?: number;
    chunkSize?: number;
    remoteAdapters?: RemoteVaultAdapter[];
    /** undefined = auto-detect the local Python runner; null = force simulated fallback */
    loraRunner?: LoraRunnerConfig | null;
    /** undefined = build from MINDIT_ANCHOR_* env when present; null = disabled */
    anchor?: AnchorChainClient | null;
  }) {
    this.paths = networkPaths(options.dataDir);
    this.vault = new Vault({
      root: this.paths.vault,
      quotaBytes: options.vaultQuotaBytes,
      chunkSize: options.chunkSize,
    });
    this.ledger = new Ledger(this.paths.ledger);
    this.chain = new LocalChainRegistry(this.paths.chain);
    this.registry = new ModelRegistry(this.paths.models);
    this.datasets = new DatasetStudio(this.paths.datasets, this.vault);
    this.lab = new ExperimentLab(this.paths.experiments, this.vault, this.registry, this.datasets, {
      onLedgerCost: ({ runId, costMicros, provider }) => {
        if (costMicros <= 0) return;
        this.ledger.chargeProviderCost({
          provider,
          amountMicros: costMicros,
          idempotencyKey: `experiment:${runId}:compute`,
          ref: runId,
          description: `compute cost for experiment run ${runId}`,
        });
      },
      loraRunner: options.loraRunner,
    });
    this.contributions = new ContributionNetwork(this.paths.contributions, {
      datasets: this.datasets,
      ledger: this.ledger,
      chain: this.chain,
    });
    this.remoteAdapters = options.remoteAdapters ?? remoteAdaptersFromEnv();
    this.activity = new ActivityLog(join(options.dataDir, "activity.jsonl"));
    this.agents = new AgentRuntime(join(options.dataDir, "agents.json"), {
      activity: this.activity,
      ledger: this.ledger,
      registry: this.registry,
      submitContribution: (content, author) => this.contributions.submit({ kind: "knowledge", content, author }),
      validateContribution: (id) => this.contributions.validate(id),
    });
    const loraRunner = options.loraRunner === undefined ? detectLoraRunner() : options.loraRunner;
    this.servers = new LoraServeManager({
      vault: this.vault,
      registry: this.registry,
      dataDir: options.dataDir,
      runner: loraRunner,
    });
    this.anchor = options.anchor === undefined ? anchorClientFromEnv() : options.anchor;
    this.anchorMirrorPath = join(options.dataDir, "anchor.json");
    this.anchorMirror = readJsonFile<{ version: 1; mirror: AnchorMirrorRecord[] }>(this.anchorMirrorPath, {
      version: 1,
      mirror: [],
    }).mirror;
  }

  private saveAnchorMirror(): void {
    writeJsonFile(this.anchorMirrorPath, { version: 1, mirror: this.anchorMirror });
  }

  private anchorParentAddress(parentKey: string): string | undefined {
    if (!this.anchor || !this.registry.has(parentKey)) return undefined;
    const parent = this.registry.get(parentKey);
    return anchorAddressFor(this.anchor, {
      key: parent.key,
      publishedAt: parent.publishedAt,
      owner: this.anchor.payer.publicKey.toBase58(),
    }).address;
  }

  private queueAnchorMirror(model: ModelVersion): void {
    if (!this.anchor) return;
    const task = this.mirrorModelToAnchor(model)
      .catch(() => undefined)
      .finally(() => {
        this.pendingAnchor.delete(task);
      });
    this.pendingAnchor.add(task);
  }

  /**
   * register a model version + attest verification on the mindit_models Anchor
   * program (when configured). never throws — on-chain problems are recorded in
   * anchor.json and do not block the local registry.
   */
  private async mirrorModelToAnchor(model: ModelVersion): Promise<void> {
    const client = this.anchor;
    if (!client) return;
    const ownerKey = client.payer.publicKey;
    const owner = ownerKey.toBase58();
    const existing = this.anchorMirror.find((item) => item.modelKey === model.key);
    const record: AnchorMirrorRecord = existing ?? {
      modelKey: model.key,
      modelAddress: "",
      verified: false,
      updatedAt: new Date().toISOString(),
    };
    try {
      const target = anchorAddressFor(client, { key: model.key, publishedAt: model.publishedAt, owner });
      record.modelAddress = target.address;
      await client.initializeRegistry();

      if (!record.registerSignature) {
        try {
          const registered = await client.registerModel({
            modelKey: model.key,
            family: model.family,
            version: model.version,
            kind: model.kind,
            parentKey: model.parentKey,
            parentAddress: model.parentKey ? this.anchorParentAddress(model.parentKey) : undefined,
            baseModel: model.baseModel,
            baseHash: model.baseHash,
            adapterCid: model.adapterCid,
            datasetCid: model.datasetCid,
            evalCid: model.evalCid,
            artifactCids: model.artifactCids,
            license: model.license,
            owner,
            publishedAt: model.publishedAt,
            endpoint: model.endpoint,
          });
          record.registerSignature = registered.signature;
          record.modelAddress = registered.modelAddress;
        } catch (error) {
          const message = error instanceof Error ? error.message : "register_model failed";
          if (!/already in use|custom program error: 0x0/i.test(message)) throw error;
          // the account already exists (same model key + publish time): treat as registered
          const info = await client.getModel(target.address);
          if (!info) throw error;
          record.registerSignature = record.registerSignature ?? "existing-account";
          record.artifactRoot = info.artifactRoot;
        }
      }

      if (!record.verifySignature) {
        const verified = await client.verifyModel({
          owner,
          modelIdHash: target.modelIdHash,
          versionHash: target.versionHash,
        });
        record.verifySignature = verified.signature;
      }

      const info = await client.getModel(record.modelAddress);
      if (info) {
        record.verified = info.verified;
        record.artifactRoot = info.artifactRoot;
      }
      record.error = undefined;
    } catch (error) {
      record.error = error instanceof Error ? error.message : "anchor mirror failed";
    }
    record.updatedAt = new Date().toISOString();
    const index = this.anchorMirror.findIndex((item) => item.modelKey === model.key);
    if (index >= 0) this.anchorMirror[index] = record;
    else this.anchorMirror.push(record);
    this.saveAnchorMirror();
  }

  private chainRegister(model: ModelVersion): void {
    this.chain.registerModel({
      modelKey: model.key,
      family: model.family,
      version: model.version,
      kind: model.kind,
      parentKey: model.parentKey,
      baseModel: model.baseModel,
      baseHash: model.baseHash,
      adapterCid: model.adapterCid,
      datasetCid: model.datasetCid,
      evalCid: model.evalCid,
      artifactCids: model.artifactCids,
      license: model.license,
      owner: model.owner,
      endpoint: model.endpoint,
      publishedAt: model.publishedAt,
    });
  }

  /**
   * register a base model reference. the vault artifact is a small model card
   * that points at the external open weights — we do not store multi-GB files.
   */
  async registerBaseModel(input: RegisterBaseModelInput): Promise<{ model: ModelVersion; commitment: ModelCommitment }> {
    const version = input.version ?? "0.1.0";
    const key = makeKey({ id: input.id, version });
    if (this.registry.has(key)) throw new Error(`model version already exists: ${key}`);
    const card = {
      format: "mindit-model-reference@1",
      id: input.id,
      version,
      reference: input.baseModel,
      architecture: input.architecture,
      license: input.license ?? "Apache-2.0",
      note: "reference card. external weights are not stored in the vault; only this commitment is verified.",
      createdAt: new Date().toISOString(),
    };
    const stored = await this.vault.putJson(card, {
      name: `${input.id}-${version}.model-card.json`,
      tags: ["model-card", "base-model"],
      source: "model-registry",
    });
    const model = this.registry.register({
      id: input.id,
      version,
      family: input.family ?? input.id,
      name: input.name ?? input.id,
      kind: "base",
      baseModel: input.baseModel,
      baseHash: stored.cid,
      artifactCids: [stored.cid],
      architecture: input.architecture,
      quantization: input.quantization ?? "none",
      license: input.license ?? "Apache-2.0",
      owner: input.owner ?? "mindit",
      contributors: input.contributors ?? [{ name: input.owner ?? "mindit", role: "publisher" }],
      endpoint: input.endpoint,
      description: input.description ?? `base model reference for ${input.baseModel}`,
    });
    const commitment = this.chain.modelCommitment(model.key);
    if (!commitment) this.chainRegister(model);
    if (this.anchor) await this.mirrorModelToAnchor(model);
    this.activity.append({
      type: "model.registered",
      origin: "live",
      actor: { kind: "human", id: model.owner, label: model.owner },
      target: { kind: "model", id: model.key },
      summary: `base model reference ${model.key} registered (${model.baseModel ?? model.id})`,
      data: { family: model.family, license: model.license, kind: model.kind },
    });
    return { model, commitment: this.chain.modelCommitment(model.key)! };
  }

  /** register an arbitrary version (finetune, adapter, quantized, rag) from a parent. */
  registerModelVersion(input: RegisterModelInput): { model: ModelVersion; commitment: ModelCommitment } {
    const model = this.registry.register(input);
    this.chainRegister(model);
    this.queueAnchorMirror(model);
    this.activity.append({
      type: "model.registered",
      origin: "live",
      actor: { kind: "human", id: model.owner, label: model.owner },
      target: { kind: "model", id: model.key },
      summary: `${model.kind} version ${model.key} registered${model.parentKey ? ` (parent ${model.parentKey})` : ""}`,
      data: { family: model.family, parentKey: model.parentKey ?? null, kind: model.kind },
    });
    return { model, commitment: this.chain.modelCommitment(model.key)! };
  }

  /**
   * import an open-weight model reference from Hugging Face. public metadata and
   * the file list with LFS sha-256 digests are fetched from the Hub API and
   * committed in a model-card artifact — weights are not downloaded or copied.
   */
  async importHuggingFaceModel(input: {
    repoId: string;
    id?: string;
    version?: string;
    fetchImpl?: typeof fetch;
  }): Promise<{ model: ModelVersion; commitment: ModelCommitment; info: HfModelInfo }> {
    const info = await fetchHuggingFaceModel(input.repoId, input.fetchImpl);
    const owner_hint = "huggingface";
    const slug = (
      input.id ??
      info.repoId
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
    ).slice(0, 48);
    if (!slug) throw new Error("could not derive a model id from the repo");
    const version = input.version ?? "0.1.0";
    const key = makeKey({ id: slug, version });
    if (this.registry.has(key)) throw new Error(`model version already exists: ${key}`);

    const card = {
      format: "mindit-hf-model-card@1",
      importedAt: new Date().toISOString(),
      ...info,
      note: "reference + file commitment only. weights stay on the Hugging Face Hub; nothing is downloaded or uploaded here.",
    };
    const stored = await this.vault.putJson(card, {
      name: `${slug}-${version}.hf-card.json`,
      tags: ["model-card", "base-model", "huggingface"],
      source: "huggingface",
    });

    const model = this.registry.register({
      id: slug,
      version,
      family: info.repoId.split("/")[0]!.toLowerCase(),
      name: info.repoId,
      kind: "base",
      baseModel: `${info.repoId}@${info.commitSha}`,
      baseHash: stored.cid,
      artifactCids: [stored.cid],
      architecture: {
        type: info.architecture ?? info.libraryName ?? "transformer",
        parameters: info.totalParameters ?? 0,
      },
      quantization: "none",
      license: info.license ?? "unknown",
      owner: info.author ?? "huggingface",
      contributors: [{ name: info.author ?? "huggingface", role: "publisher" }],
      description: `imported from huggingface.co/${info.repoId} @ ${info.commitSha.slice(0, 12)} · ${info.files.length} files · ${info.license ?? "license unknown"}`,
      hub: {
        provider: "huggingface",
        repoId: info.repoId,
        commitSha: info.commitSha,
        files: info.files.length,
        filesRoot: info.filesRoot,
        url: `https://huggingface.co/${info.repoId}`,
        license: info.license,
      },
    });
    this.chainRegister(model);
    this.activity.append({
      type: "model.registered",
      origin: "live",
      actor: { kind: "human", id: owner_hint, label: "hugging face import" },
      target: { kind: "model", id: model.key },
      summary: `imported ${info.repoId} from Hugging Face (${info.files.length} files, commit ${info.commitSha.slice(0, 10)})`,
      data: { source: "huggingface", repoId: info.repoId, commitSha: info.commitSha, license: info.license ?? null },
    });
    if (this.anchor) await this.mirrorModelToAnchor(model);
    return { model, commitment: this.chain.modelCommitment(model.key)!, info };
  }

  /**
   * export vault artifacts to a Hugging Face model repo. requires a token with
   * write access (HF_TOKEN or an explicit token). creates the repo if missing.
   */
  async exportArtifactsToHuggingFace(input: {
    repoId: string;
    files: Array<{ path: string; cid: string }>;
    token?: string;
    private?: boolean;
    message?: string;
    fetchImpl?: typeof fetch;
    onProgress?: (line: string) => void;
  }): Promise<{ repoId: string; url: string; files: Array<{ path: string; cid: string; bytes: number }>; commitOid?: string }> {
    const token = input.token ?? process.env.HF_TOKEN;
    if (!token) throw new Error("exporting to Hugging Face needs a token: set HF_TOKEN or pass token");
    if (input.files.length === 0) throw new Error("no files to export");
    const repo = await hfCreateRepo(input.repoId, { token, private: input.private, fetchImpl: input.fetchImpl });
    input.onProgress?.(repo.created ? `created repo ${repo.repoId}` : `using existing repo ${repo.repoId}`);
    const uploaded: Array<{ path: string; cid: string; bytes: number }> = [];
    let commitOid: string | undefined;
    for (const file of input.files) {
      const meta = await this.vault.stat(file.cid);
      const data = await this.vault.readAll(file.cid);
      const upload = await hfUploadFile(input.repoId, file.path, data, {
        token,
        message: input.message ?? "mindit: export adapter artifacts",
        fetchImpl: input.fetchImpl,
      });
      if (upload.commitOid) commitOid = upload.commitOid;
      input.onProgress?.(`uploaded ${file.path} (${meta.size} bytes)`);
      uploaded.push({ path: file.path, cid: file.cid, bytes: meta.size });
    }
    return { repoId: input.repoId, url: repo.url, files: uploaded, commitOid };
  }

  /** verify every artifact of a version against the vault and record it on the local chain. */
  async verifyModel(key: string): Promise<{ verification: ModelVerification; commitment: ModelCommitment | null }> {
    const verification = await this.registry.verify(key, this.vault);
    if (verification.ok) {
      this.chain.markVerified(key);
      if (this.anchor) await this.mirrorModelToAnchor(this.registry.get(key));
      this.activity.append({
        type: "model.verified",
        origin: "live",
        actor: { kind: "system", id: "vault", label: "vault" },
        target: { kind: "model", id: key },
        summary: `${verification.artifacts.length} artifacts of ${key} re-hashed and verified`,
        data: { artifacts: verification.artifacts.length, anchor: Boolean(this.anchor) },
      });
    }
    return { verification, commitment: this.chain.modelCommitment(key) };
  }

  createCollection(input: { name: string; description?: string; license?: string; author?: string }): Collection {
    return this.datasets.createCollection(input);
  }

  importKnowledge(collectionId: string, input: ImportInput): ImportResult {
    return this.datasets.importRecords(collectionId, input);
  }

  async createDatasetVersion(collectionId: string, options: { note?: string } = {}): Promise<DatasetVersion> {
    return this.datasets.createVersion(collectionId, options);
  }

  compareDatasetVersions(collectionId: string, fromVersionId: string, toVersionId: string): DatasetComparison {
    return this.datasets.compareVersions(collectionId, fromVersionId, toVersionId);
  }

  createExperiment(input: CreateExperimentInput): ExperimentSpec {
    return this.lab.createSpec({
      name: input.name,
      baseModelKey: input.baseModelKey,
      collectionId: input.collectionId,
      datasetVersionId: input.datasetVersionId,
      method: input.method,
      hyperparameters: input.hyperparameters ?? {},
      evaluationSuite: input.evaluationSuite ?? "held-out-20",
      computeProvider: input.computeProvider ?? (input.method === "tiny-lm" ? "local-cpu" : "simulated"),
      maxBudgetMicros: input.maxBudgetMicros ?? usdToMicros(0.01),
      seed: input.seed ?? 42,
      createdBy: input.createdBy ?? "mindit",
    });
  }

  /**
   * run an experiment. when the runner produced a model draft, register it as a
   * new version (with parent, adapter/dataset/eval commitments) on the registry
   * and local chain. registration does not imply verification — call verifyModel.
   */
  async runExperiment(specId: string): Promise<ExperimentRun> {
    const run = await this.lab.runSpec(specId);
    if (run.status !== "completed" || !run.modelDraft || run.resultModelKey) {
      return this.lab.getRun(run.id);
    }

    const draft = run.modelDraft;
    const model = this.registry.register({
      id: draft.id,
      version: draft.version,
      family: draft.family,
      name: draft.name,
      kind: draft.kind,
      parentKey: draft.parentKey,
      baseModel: draft.baseModel,
      baseHash: draft.baseHash,
      adapterCid: draft.adapterCid,
      datasetCid: draft.datasetCid,
      evalCid: draft.evalCid,
      artifactCids: draft.artifactCids,
      architecture: draft.architecture,
      quantization: draft.quantization,
      license: draft.license,
      contributors: draft.contributors,
      owner: draft.owner,
      trainingConfig: draft.trainingConfig,
      evaluation: draft.evaluation,
      endpoint: draft.endpoint,
      description: draft.description,
      simulatedTraining: draft.simulatedTraining,
    });
    this.chainRegister(model);
    if (this.anchor) await this.mirrorModelToAnchor(model);
    this.lab.setResultModel(run.id, model.key);
    const finished = this.lab.getRun(run.id);
    const spec = this.lab.getSpec(run.specId);
    if (finished.metrics) {
      this.activity.append({
        type: "training.completed",
        origin: finished.simulated ? "simulated" : "live",
        actor: { kind: "human", id: spec.createdBy, label: spec.createdBy },
        target: { kind: "model", id: model.key },
        summary: `${finished.simulated ? "simulated" : "real"} ${spec.method} run ${run.id}: held-out loss ${finished.metrics.before.loss} → ${finished.metrics.after.loss}${finished.metrics.improved ? " (improved)" : ""}`,
        data: { runId: run.id, specId: spec.id, method: spec.method, improved: finished.metrics.improved, simulated: finished.simulated, durationMs: finished.durationMs ?? null },
      });
    }
    return finished;
  }

  submitContribution(input: SubmitContributionInput): Contribution {
    const contribution = this.contributions.submit(input);
    this.activity.append({
      type: "contribution.submitted",
      origin: "live",
      actor: { kind: "human", id: contribution.author, label: contribution.author },
      target: { kind: "contribution", id: contribution.id },
      summary: `contribution ${contribution.id} submitted by ${contribution.author} (${contribution.kind})`,
      data: { kind: contribution.kind, contentHash: contribution.contentHash },
    });
    return contribution;
  }

  validateContribution(id: string): Contribution {
    return this.contributions.validate(id);
  }

  reviewContribution(id: string, input: { reviewer: string; notes?: string }): Contribution {
    return this.contributions.review(id, input);
  }

  rejectContribution(id: string, input: { reviewer: string; reason: string }): Contribution {
    return this.contributions.reject(id, input);
  }

  async acceptContribution(id: string, input: { collectionId: string; reviewer: string; note?: string }) {
    const result = await this.contributions.accept(id, input);
    this.activity.append({
      type: "contribution.accepted",
      origin: "live",
      actor: { kind: "human", id: input.reviewer, label: input.reviewer },
      target: { kind: "contribution", id },
      summary: `contribution ${id} accepted into ${input.collectionId} v${result.contribution.includedIn?.versionNumber} with a simulated reward`,
      data: { rewardMicros: result.contribution.rewardMicros ?? 0, versionId: result.versionId, simulated: true },
    });
    return result;
  }

  /** persistent sandbox agents (bounded compute budgets, simulated tasks) */
  registerAgent(input: Parameters<AgentRuntime["register"]>[0]): Agent {
    return this.agents.register(input);
  }

  runAgentTask(agentId: string, input: Parameters<AgentRuntime["runTask"]>[1]) {
    return this.agents.runTask(agentId, input);
  }

  dormantAgent(agentId: string, reason = "manual"): Agent {
    return this.agents.setDormant(agentId, reason);
  }

  reactivateAgent(agentId: string): Agent {
    return this.agents.reactivate(agentId);
  }

  /** local LoRA inference servers (python/lora_server.py) for registered adapters */
  startInferenceServer(modelKey: string): Promise<LoraServerInfo> {
    return this.servers.start(modelKey);
  }

  stopInferenceServer(modelKey: string): Promise<LoraServerInfo | null> {
    return this.servers.stop(modelKey);
  }

  inferenceServers(): LoraServerInfo[] {
    return this.servers.list();
  }

  findInferenceServer(modelKey: string): LoraServerInfo | undefined {
    return this.servers.findRunning(modelKey);
  }

  /** simulated inference usage booked through the idempotent ledger. */
  recordSimulatedUsage(input: { userId: string; modelKey?: string; amountMicros: number; idempotencyKey: string; ref?: string }) {
    const model = input.modelKey ? this.registry.list().find((item) => item.key === input.modelKey) : undefined;
    if (input.modelKey && !model) throw new Error(`unknown model version: ${input.modelKey}`);
    const creatorShareBps = model && model.owner !== "mindit" ? CREATOR_SHARE_BPS : model?.kind === "base" ? 0 : CREATOR_SHARE_BPS;
    return this.ledger.recordUsage({
      userId: input.userId,
      amountMicros: input.amountMicros,
      idempotencyKey: input.idempotencyKey,
      modelId: model && creatorShareBps > 0 ? model.key : undefined,
      creatorShareBps: model && creatorShareBps > 0 ? creatorShareBps : undefined,
      ref: input.ref,
    });
  }

  topUp(userId: string, amountMicros: number, idempotencyKey: string) {
    return this.ledger.topUp({ userId, amountMicros, idempotencyKey });
  }

  settle(batchId: string) {
    const result = this.ledger.settle(batchId);
    if (!result.replayed) {
      this.activity.append({
        type: "ledger.settlement",
        origin: "live",
        actor: { kind: "system", id: "ledger", label: "ledger" },
        summary: `simulated settlement batch ${batchId} over ${result.batch.txIds.length} usage tx (${result.batch.usageMicros} µ$)`,
        data: { batchId, hash: result.batch.hash, creatorMicros: result.batch.creatorMicros, treasuryMicros: result.batch.treasuryMicros, simulated: true },
      });
    }
    return result;
  }

  /** push an artifact to configured remote adapters (ipfs / s3). optional. */
  async publishArtifact(cid: string): Promise<Array<{ adapter: string; uri: string; gatewayUrl?: string }>> {
    const results = [];
    for (const adapter of this.remoteAdapters) {
      const result = await adapter.publish(this.vault, cid);
      results.push({ adapter: result.adapter, uri: result.uri, gatewayUrl: result.gatewayUrl });
    }
    return results;
  }

  async snapshot(): Promise<NetworkSnapshot> {
    if (this.pendingAnchor.size > 0) await Promise.allSettled([...this.pendingAnchor]);
    const models = this.registry.list().map((model) => ({
      ...model,
      commitment: this.chain.modelCommitment(model.key),
    }));
    const collections = this.datasets.list();
    const specs = this.lab.listSpecs();
    const runs = this.lab.listRuns();
    const contributions = this.contributions.list();
    const usage = await this.vault.usage();
    const artifacts = await this.vault.list();
    const chainEvents = this.chain.eventsList();

    return {
      generatedAt: new Date().toISOString(),
      stats: {
        models: models.length,
        verifiedModels: models.filter((model) => model.verification.status === "verified").length,
        collections: collections.length,
        records: collections.reduce((sum, collection) => sum + collection.records.length, 0),
        datasetVersions: collections.reduce((sum, collection) => sum + collection.versions.length, 0),
        experimentSpecs: specs.length,
        experimentRuns: runs.length,
        contributions: contributions.length,
        artifacts: usage.count,
        vaultBytes: usage.bytes,
        quotaBytes: usage.quotaBytes,
        chainEvents: chainEvents.length,
        ledgerTransactions: this.ledger.transactions().length,
      },
      models,
      collections,
      experiments: { specs, runs },
      contributions,
      vault: { usage, artifacts },
      chain: { events: chainEvents, accounts: this.chain.accounts(), log: this.chain.verifyLog() },
      ledger: this.ledger.snapshot(),
      capabilities: {
        loraRunner: this.lab.hasRealLoraRunner(),
        huggingFaceExport: Boolean(process.env.HF_TOKEN),
      },
      anchor: {
        enabled: this.anchor !== null,
        rpcUrl: this.anchor?.connection.rpcEndpoint,
        programId: this.anchor?.programId.toBase58(),
        mirror: [...this.anchorMirror],
      },
      agents: this.agents.list(),
      agentTasks: this.agents.tasks().slice(0, 100),
      activity: this.activity.list({ limit: 200 }),
      activityIntegrity: this.activity.verify(),
      servers: this.servers.list(),
    };
  }
}

/** network ids that are useful to keep stable for docs and tests. */
export const DEMO_IDS = {
  baseModelId: "mindit-tiny",
  collectionName: "solana-basics",
  userId: "demo-user",
} as const;

export { readJsonFile, writeJsonFile, newId };
export type { RecordKind };
