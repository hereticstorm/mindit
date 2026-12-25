import { join } from "node:path";
import { Ledger, usdToMicros, type LedgerSnapshot, type LedgerTransaction, type SettlementBatch } from "@mindit/ledger";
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
  agentPolicyPda,
  agentTaskPda,
  attestationPda,
  batchPda,
  settlementHeadPda,
  type AnchorChainClient,
  type AnchorMirrorRecord,
  type AnchorSettlementBatch,
} from "./anchor-chain";
import { batchReceipts, verifyReceiptProof, type BatchReceipt, type MerkleProof, type UsageReceipt } from "./receipts";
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
import { anchorAddressFor, anchorClientFromEnv } from "./anchor-chain";
import { ActivityLog, type ActivityEvent } from "./activity";
import { AgentRuntime, type Agent, type AgentTask } from "./agents";
import { detectLoraRunner, type LoraRunnerConfig } from "./lora-runner";
import { LoraServeManager, type LoraServerInfo } from "./lora-serve";
import { newId, readJsonFile, sha256, writeJsonFile } from "./store";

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

/** on-chain settlement batch mirror record (anchor.json) */
export interface AnchorBatchRecord {
  batchId: string;
  batchHash: string;
  merkleRoot: string;
  receiptCount: number;
  usageMicros: number;
  creatorMicros: number;
  treasuryMicros: number;
  batchAddress?: string;
  headAddress?: string;
  signature?: string;
  sequence?: number;
  prevBatch?: string;
  onchainRoot?: string;
  onchainBatchHash?: string;
  verified: boolean;
  updatedAt: string;
  error?: string;
}

/** on-chain contribution attestation mirror record (anchor.json) */
export interface AnchorAttestationRecord {
  contributionId: string;
  kind: string;
  contentHash: string;
  datasetHash: string;
  rewardMicros: number;
  attester?: string;
  attestationAddress?: string;
  signature?: string;
  onchainContentHash?: string;
  verified: boolean;
  updatedAt: string;
  error?: string;
}

/** on-chain agent budget policy mirror record (anchor.json) */
export interface AnchorAgentRecord {
  agentId: string;
  budgetMicros: number;
  maxTaskMicros: number;
  policyAddress?: string;
  registerSignature?: string;
  statusSignature?: string;
  /** taskId -> transaction signature ("existing-account" for a replayed receipt) */
  taskSignatures: Record<string, string>;
  onchainSpentMicros?: number;
  onchainStatus?: "active" | "dormant";
  onchainTasksCompleted?: number;
  onchainTasksFailed?: number;
  verified: boolean;
  updatedAt: string;
  error?: string;
}

/** result of proving one usage receipt against the batch root and (when enabled) the cluster. */
export interface ReceiptProofResult {
  batchId: string;
  batchHash: string;
  txId: string;
  found: true;
  receipt: UsageReceipt;
  leaf: string;
  index: number;
  count: number;
  proof: string[];
  root: string;
  /** leaf + proof verify against the locally rebuilt root */
  verified: boolean;
  anchor: {
    enabled: boolean;
    batchAddress?: string;
    signature?: string;
    onchainRoot?: string | null;
    rootMatches?: boolean | null;
    onchainSequence?: number | null;
    onchainReceiptCount?: number | null;
  };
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
    /** settlement batches settled on-chain (Merkle root + totals) */
    batches: AnchorBatchRecord[];
    /** accepted contributions attested on-chain */
    attestations: AnchorAttestationRecord[];
    /** agent budget policies enforced on-chain */
    agents: AnchorAgentRecord[];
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
  private anchorBatches: AnchorBatchRecord[] = [];
  private anchorAttestations: AnchorAttestationRecord[] = [];
  private anchorAgents: AnchorAgentRecord[] = [];
  private anchorQueue: Promise<void> = Promise.resolve();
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
    const anchorFile = readJsonFile<{
      version?: number;
      mirror?: AnchorMirrorRecord[];
      batches?: AnchorBatchRecord[];
      attestations?: AnchorAttestationRecord[];
      agents?: AnchorAgentRecord[];
    }>(this.anchorMirrorPath, { version: 2, mirror: [] });
    this.anchorMirror = anchorFile.mirror ?? [];
    this.anchorBatches = anchorFile.batches ?? [];
    this.anchorAttestations = anchorFile.attestations ?? [];
    this.anchorAgents = anchorFile.agents ?? [];
  }

  private saveAnchorMirror(): void {
    writeJsonFile(this.anchorMirrorPath, {
      version: 2,
      mirror: this.anchorMirror,
      batches: this.anchorBatches,
      attestations: this.anchorAttestations,
      agents: this.anchorAgents,
    });
  }

  /**
   * Run an anchor task on a single sequential queue: settlement batches mutate a
   * shared on-chain head and agent tasks mutate a shared policy, so ordering
   * matters. Every task is tracked so `snapshot()` / `flushAnchor()` can wait.
   */
  private enqueueAnchor<T>(task: () => Promise<T>): Promise<T> {
    const result = this.anchorQueue.then(task);
    this.anchorQueue = result.then(
      () => undefined,
      () => undefined,
    );
    const tracked = result.then(
      () => undefined,
      () => undefined,
    );
    this.pendingAnchor.add(tracked);
    void tracked.finally(() => this.pendingAnchor.delete(tracked));
    return result;
  }

  /** wait until every queued on-chain mirror task has finished (or failed and been recorded). */
  async flushAnchor(): Promise<void> {
    while (this.pendingAnchor.size > 0) await Promise.allSettled([...this.pendingAnchor]);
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
    void this.enqueueAnchor(() => this.mirrorModelToAnchor(model)).catch(() => undefined);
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

  private anchorAlreadyExists(message: string): boolean {
    return /already in use|already been initialized|custom program error: 0x0/i.test(message);
  }

  /** commit a settled ledger batch on-chain: Merkle root over receipts + micro-USD totals. */
  private async mirrorBatchToAnchor(batch: SettlementBatch): Promise<void> {
    const client = this.anchor;
    if (!client) return;
    const index = this.anchorBatches.findIndex((item) => item.batchId === batch.batchId);
    const record: AnchorBatchRecord =
      index >= 0
        ? this.anchorBatches[index]!
        : {
            batchId: batch.batchId,
            batchHash: batch.hash,
            merkleRoot: "",
            receiptCount: 0,
            usageMicros: batch.usageMicros,
            creatorMicros: batch.creatorMicros,
            treasuryMicros: batch.treasuryMicros,
            verified: false,
            updatedAt: new Date().toISOString(),
          };
    try {
      const transactions = this.ledger.transactions();
      const receipts = batchReceipts(transactions, batch);
      const byId = new Map(transactions.map((tx) => [tx.id, tx]));
      const times = batch.txIds
        .map((id) => byId.get(id))
        .filter((tx): tx is LedgerTransaction => Boolean(tx))
        .map((tx) => Math.floor(new Date(tx.createdAt).getTime() / 1000));
      const settledAt = Math.floor(new Date(batch.createdAt).getTime() / 1000);
      const periodStart = times.length > 0 ? Math.min(...times) : settledAt;
      const periodEnd = times.length > 0 ? Math.max(...times) : settledAt;

      record.batchHash = batch.hash;
      record.merkleRoot = receipts.root;
      record.receiptCount = receipts.count;
      record.usageMicros = batch.usageMicros;
      record.creatorMicros = batch.creatorMicros;
      record.treasuryMicros = batch.treasuryMicros;

      await client.initializeSettlementHead();
      const address = batchPda(client.programId, batch.batchId).toBase58();
      record.batchAddress = address;
      record.headAddress = settlementHeadPda(client.programId).toBase58();

      if (!record.signature) {
        try {
          const settled = await client.settleBatch({
            batchId: batch.batchId,
            batchHash: batch.hash,
            merkleRoot: receipts.root,
            receiptCount: receipts.count,
            usageMicros: batch.usageMicros,
            creatorMicros: batch.creatorMicros,
            treasuryMicros: batch.treasuryMicros,
            periodStart,
            periodEnd,
          });
          record.signature = settled.signature;
          record.batchAddress = settled.batchAddress;
        } catch (error) {
          const message = error instanceof Error ? error.message : "settle_batch failed";
          const existing = await client.getBatch(address).catch(() => null);
          if (!existing || !this.anchorAlreadyExists(message)) throw error;
          record.signature = record.signature ?? "existing-account";
        }
      }

      const onchain = await client.getBatch(address);
      if (onchain) {
        record.onchainRoot = onchain.merkleRoot;
        record.onchainBatchHash = onchain.batchHash;
        record.sequence = onchain.sequence;
        record.prevBatch = onchain.prevBatch;
        record.verified =
          onchain.merkleRoot === receipts.root &&
          onchain.batchHash === batch.hash &&
          onchain.receiptCount === receipts.count;
        record.error = record.verified ? undefined : "on-chain batch does not match the local settlement batch";
      } else {
        record.verified = false;
        record.error = "batch account not found on-chain after settlement";
      }
    } catch (error) {
      record.verified = false;
      record.error = error instanceof Error ? error.message : "anchor settlement failed";
    }
    record.updatedAt = new Date().toISOString();
    if (index >= 0) this.anchorBatches[index] = record;
    else this.anchorBatches.push(record);
    this.saveAnchorMirror();
  }

  /** attest an accepted contribution on-chain (content hashes, reward, dataset manifest hash). */
  private async mirrorContributionToAnchor(contribution: Contribution): Promise<void> {
    const client = this.anchor;
    if (!client) return;
    const index = this.anchorAttestations.findIndex((item) => item.contributionId === contribution.id);
    const record: AnchorAttestationRecord =
      index >= 0
        ? this.anchorAttestations[index]!
        : {
            contributionId: contribution.id,
            kind: contribution.kind,
            contentHash: contribution.contentHash,
            datasetHash: "",
            rewardMicros: contribution.rewardMicros ?? 0,
            verified: false,
            updatedAt: new Date().toISOString(),
          };
    try {
      const manifestCid = contribution.includedIn?.manifestCid;
      if (!manifestCid) throw new Error("contribution has no accepted dataset manifest to attest");
      const datasetHash = sha256(manifestCid);
      const rewardMicros = contribution.rewardMicros ?? 0;
      record.kind = contribution.kind;
      record.contentHash = contribution.contentHash;
      record.datasetHash = datasetHash;
      record.rewardMicros = rewardMicros;

      const attester = client.payer.publicKey;
      const address = attestationPda(client.programId, contribution.id, attester).toBase58();
      record.attestationAddress = address;
      record.attester = attester.toBase58();

      if (!record.signature) {
        try {
          const attested = await client.attestContribution({
            contributionId: contribution.id,
            author: contribution.author,
            kind: contribution.kind,
            contentHash: contribution.contentHash,
            normalizedHash: contribution.normalizedHash,
            datasetHash,
            rewardMicros,
          });
          record.signature = attested.signature;
          record.attestationAddress = attested.attestationAddress;
          record.attester = attested.attester;
        } catch (error) {
          const message = error instanceof Error ? error.message : "attest_contribution failed";
          const existing = await client.getAttestation(address).catch(() => null);
          if (!existing || !this.anchorAlreadyExists(message)) throw error;
          record.signature = record.signature ?? "existing-account";
        }
      }

      const onchain = await client.getAttestation(address);
      if (onchain) {
        record.onchainContentHash = onchain.contentHash;
        record.verified =
          onchain.contentHash === contribution.contentHash &&
          onchain.normalizedHash === contribution.normalizedHash &&
          onchain.datasetHash === datasetHash &&
          onchain.rewardMicros === rewardMicros;
        record.error = record.verified ? undefined : "on-chain attestation does not match the local contribution";
      } else {
        record.verified = false;
        record.error = "attestation account not found on-chain";
      }
    } catch (error) {
      record.verified = false;
      record.error = error instanceof Error ? error.message : "anchor contribution attestation failed";
    }
    record.updatedAt = new Date().toISOString();
    if (index >= 0) this.anchorAttestations[index] = record;
    else this.anchorAttestations.push(record);
    this.saveAnchorMirror();
  }

  /** create (or read back) the on-chain budget policy for an agent. */
  private async mirrorAgentRegister(agent: Agent): Promise<void> {
    const client = this.anchor;
    if (!client) return;
    let index = this.anchorAgents.findIndex((item) => item.agentId === agent.id);
    if (index < 0) {
      this.anchorAgents.push({
        agentId: agent.id,
        budgetMicros: agent.budget.limitMicros,
        maxTaskMicros: agent.budget.limitMicros,
        taskSignatures: {},
        verified: false,
        updatedAt: new Date().toISOString(),
      });
      index = this.anchorAgents.length - 1;
    }
    const record = this.anchorAgents[index]!;
    record.budgetMicros = agent.budget.limitMicros;
    record.maxTaskMicros = agent.budget.limitMicros;
    try {
      const address = agentPolicyPda(client.programId, agent.id).toBase58();
      record.policyAddress = address;
      if (!record.registerSignature) {
        try {
          const registered = await client.registerAgentPolicy({
            agentId: agent.id,
            modelKey: agent.modelKey ?? null,
            budgetMicros: agent.budget.limitMicros,
            maxTaskMicros: agent.budget.limitMicros,
          });
          record.registerSignature = registered.signature;
          record.policyAddress = registered.policyAddress;
        } catch (error) {
          const message = error instanceof Error ? error.message : "register_agent failed";
          const existing = await client.getAgentPolicy(address).catch(() => null);
          if (!existing || !this.anchorAlreadyExists(message)) throw error;
          record.registerSignature = record.registerSignature ?? "existing-account";
        }
      }
      const onchain = await client.getAgentPolicy(address);
      if (onchain) {
        record.onchainSpentMicros = onchain.spentMicros;
        record.onchainStatus = onchain.status;
        record.onchainTasksCompleted = onchain.tasksCompleted;
        record.onchainTasksFailed = onchain.tasksFailed;
        record.verified = onchain.budgetMicros === agent.budget.limitMicros;
        record.error = record.verified ? undefined : "on-chain agent policy budget does not match the local budget";
      } else {
        record.verified = false;
        record.error = "agent policy account not found on-chain";
      }
    } catch (error) {
      record.verified = false;
      record.error = error instanceof Error ? error.message : "anchor agent registration failed";
    }
    record.updatedAt = new Date().toISOString();
    this.anchorAgents[index] = record;
    this.saveAnchorMirror();
  }

  /** record one sandbox task on-chain (the program enforces budget + per-task caps). */
  private async mirrorAgentTask(input: {
    agentId: string;
    taskId: string;
    costMicros: number;
    success: boolean;
    expectedSpentMicros: number;
  }): Promise<void> {
    const client = this.anchor;
    if (!client) return;
    if (!this.anchorAgents.some((item) => item.agentId === input.agentId && item.registerSignature)) {
      const agent = this.agents.list().find((item) => item.id === input.agentId);
      if (!agent) return;
      await this.mirrorAgentRegister(agent);
    }
    const index = this.anchorAgents.findIndex((item) => item.agentId === input.agentId);
    if (index < 0) return;
    const record = this.anchorAgents[index]!;
    try {
      const policyAddress = agentPolicyPda(client.programId, input.agentId).toBase58();
      record.policyAddress = policyAddress;
      if (!record.taskSignatures[input.taskId]) {
        try {
          const recorded = await client.recordAgentTask({
            agentId: input.agentId,
            taskId: input.taskId,
            costMicros: input.costMicros,
            success: input.success,
          });
          record.taskSignatures[input.taskId] = recorded.signature;
        } catch (error) {
          const message = error instanceof Error ? error.message : "record_agent_task failed";
          const existing = await client.getAgentTask(policyAddress, input.taskId).catch(() => null);
          if (!existing || !this.anchorAlreadyExists(message)) throw error;
          record.taskSignatures[input.taskId] = record.taskSignatures[input.taskId] ?? "existing-account";
        }
      }
      const onchain = await client.getAgentPolicy(policyAddress);
      if (onchain) {
        record.onchainSpentMicros = onchain.spentMicros;
        record.onchainStatus = onchain.status;
        record.onchainTasksCompleted = onchain.tasksCompleted;
        record.onchainTasksFailed = onchain.tasksFailed;
        const matches = onchain.spentMicros === input.expectedSpentMicros;
        record.verified = matches;
        record.error = matches
          ? undefined
          : `on-chain spent ${onchain.spentMicros} µ$ does not match local spent ${input.expectedSpentMicros} µ$`;
      } else {
        record.verified = false;
        record.error = "agent policy account not found on-chain";
      }
    } catch (error) {
      record.verified = false;
      record.error = error instanceof Error ? error.message : "anchor agent task mirror failed";
    }
    record.updatedAt = new Date().toISOString();
    this.anchorAgents[index] = record;
    this.saveAnchorMirror();
  }

  /** switch an agent policy between active and dormant on-chain. */
  private async mirrorAgentStatus(agentId: string, status: "active" | "dormant"): Promise<void> {
    const client = this.anchor;
    if (!client) return;
    if (!this.anchorAgents.some((item) => item.agentId === agentId && item.registerSignature)) {
      const agent = this.agents.list().find((item) => item.id === agentId);
      if (!agent) return;
      await this.mirrorAgentRegister(agent);
    }
    const index = this.anchorAgents.findIndex((item) => item.agentId === agentId);
    if (index < 0) return;
    const record = this.anchorAgents[index]!;
    try {
      const policyAddress = agentPolicyPda(client.programId, agentId).toBase58();
      const before = await client.getAgentPolicy(policyAddress);
      if (!before) throw new Error("agent policy account not found on-chain");
      if (before.status !== status) {
        const changed = await client.setAgentStatus({ agentId, status });
        record.statusSignature = changed.signature;
      }
      const onchain = (await client.getAgentPolicy(policyAddress)) ?? before;
      record.onchainSpentMicros = onchain.spentMicros;
      record.onchainStatus = onchain.status;
      record.onchainTasksCompleted = onchain.tasksCompleted;
      record.onchainTasksFailed = onchain.tasksFailed;
      const matches = onchain.status === status;
      record.verified = matches;
      record.error = matches ? undefined : `on-chain status ${onchain.status} does not match local status ${status}`;
    } catch (error) {
      record.verified = false;
      record.error = error instanceof Error ? error.message : "anchor agent status mirror failed";
    }
    record.updatedAt = new Date().toISOString();
    this.anchorAgents[index] = record;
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
    if (this.anchor) await this.enqueueAnchor(() => this.mirrorModelToAnchor(model));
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
    if (this.anchor) await this.enqueueAnchor(() => this.mirrorModelToAnchor(model));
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
      if (this.anchor) await this.enqueueAnchor(() => this.mirrorModelToAnchor(this.registry.get(key)));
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
    if (this.anchor) await this.enqueueAnchor(() => this.mirrorModelToAnchor(model));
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
    if (this.anchor) {
      const contribution = result.contribution;
      void this.enqueueAnchor(() => this.mirrorContributionToAnchor(contribution)).catch(() => undefined);
    }
    return result;
  }

  /** persistent sandbox agents (bounded compute budgets, simulated tasks) */
  registerAgent(input: Parameters<AgentRuntime["register"]>[0]): Agent {
    const agent = this.agents.register(input);
    if (this.anchor) {
      const snapshot = { ...agent, budget: { ...agent.budget } };
      void this.enqueueAnchor(() => this.mirrorAgentRegister(snapshot)).catch(() => undefined);
    }
    return agent;
  }

  runAgentTask(agentId: string, input: Parameters<AgentRuntime["runTask"]>[1]) {
    const result = this.agents.runTask(agentId, input);
    if (this.anchor) {
      const captured = {
        agentId,
        taskId: result.task.id,
        costMicros: result.task.costMicros,
        success: result.task.status === "completed",
        expectedSpentMicros: result.agent.budget.spentMicros,
        statusAfter: result.agent.status,
      };
      void this.enqueueAnchor(async () => {
        await this.mirrorAgentTask(captured);
        if (captured.statusAfter === "dormant") await this.mirrorAgentStatus(captured.agentId, "dormant");
      }).catch(() => undefined);
    }
    return result;
  }

  dormantAgent(agentId: string, reason = "manual"): Agent {
    const agent = this.agents.setDormant(agentId, reason);
    if (this.anchor) {
      const id = agent.id;
      void this.enqueueAnchor(() => this.mirrorAgentStatus(id, "dormant")).catch(() => undefined);
    }
    return agent;
  }

  reactivateAgent(agentId: string): Agent {
    const agent = this.agents.reactivate(agentId);
    if (this.anchor) {
      const id = agent.id;
      void this.enqueueAnchor(() => this.mirrorAgentStatus(id, "active")).catch(() => undefined);
    }
    return agent;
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
    if (this.anchor && (!result.replayed || !this.anchorBatches.some((item) => item.batchId === batchId))) {
      const batch = result.batch;
      void this.enqueueAnchor(() => this.mirrorBatchToAnchor(batch)).catch(() => undefined);
    }
    return result;
  }

  /**
   * Build a Merkle proof for one usage receipt of a settled batch and (when an
   * anchor cluster is configured) compare the local root with the on-chain
   * SettlementBatch account. This is what an independent verifier would do with
   * the receipt JSON + proof + chain account.
   */
  async receiptProof(batchId: string, txId?: string): Promise<ReceiptProofResult> {
    await this.flushAnchor();
    const batch = this.ledger.snapshot().batches.find((item) => item.batchId === batchId);
    if (!batch) throw new Error(`settlement batch not found: ${batchId}`);
    const built = batchReceipts(this.ledger.transactions(), batch);
    const selected: BatchReceipt | undefined = txId ? built.receipts.find((item) => item.txId === txId) : built.receipts[0];
    if (!selected) throw new Error(`transaction ${txId} is not a usage receipt in batch ${batchId}`);
    const proof: MerkleProof = {
      leaf: selected.leaf,
      index: selected.index,
      count: selected.count,
      proof: selected.proof,
      root: selected.root,
    };
    const verified = verifyReceiptProof(selected.receipt, proof);
    const record = this.anchorBatches.find((item) => item.batchId === batchId);
    let anchor: ReceiptProofResult["anchor"] = { enabled: this.anchor !== null };
    if (this.anchor) {
      const address = record?.batchAddress ?? batchPda(this.anchor.programId, batchId).toBase58();
      let onchain: AnchorSettlementBatch | null = null;
      try {
        onchain = await this.anchor.getBatch(address);
      } catch {
        onchain = null;
      }
      anchor = {
        enabled: true,
        batchAddress: address,
        signature: record?.signature,
        onchainRoot: onchain?.merkleRoot ?? null,
        rootMatches: onchain ? onchain.merkleRoot === built.root : null,
        onchainSequence: onchain?.sequence ?? null,
        onchainReceiptCount: onchain?.receiptCount ?? null,
      };
    }
    return {
      batchId,
      batchHash: batch.hash,
      txId: selected.txId,
      found: true,
      receipt: selected.receipt,
      leaf: selected.leaf,
      index: selected.index,
      count: selected.count,
      proof: selected.proof,
      root: built.root,
      verified,
      anchor,
    };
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
    await this.flushAnchor();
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
        batches: [...this.anchorBatches],
        attestations: [...this.anchorAttestations],
        agents: this.anchorAgents.map((item) => ({ ...item, taskSignatures: { ...item.taskSignatures } })),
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
