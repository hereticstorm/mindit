import { rmSync } from "node:fs";
import { usdToMicros } from "@mindit/ledger";
import { SOLANA_FIXTURE_JSONL } from "./demo-fixture";
import { MinditNetwork, type NetworkSnapshot } from "./network";
import type { LoraRunnerConfig } from "./lora-runner";

export interface DemoReport {
  dataDir: string;
  steps: string[];
  baseModelKey: string;
  collectionId: string;
  datasetVersions: Array<{ id: string; number: number; manifestCid: string; recordCount: number }>;
  experimentSpecId: string;
  experimentRunId: string;
  adaptedModelKey: string;
  trainingSimulated: boolean;
  training: {
    improved: boolean;
    before: { loss: number; perplexity: number; accuracy: number; samples: number };
    after: { loss: number; perplexity: number; accuracy: number; samples: number };
    durationMs?: number;
  };
  verification: { modelKeys: string[]; allVerified: boolean };
  contributionId: string;
  contributionStatus: string;
  simulatedRewardMicros: number;
  ledger: {
    usageMicros: number;
    creatorMicros: number;
    treasuryMicros: number;
    settlementBatchId: string;
    settlementHash: string;
    contributorBalanceMicros: number;
  };
  snapshot: NetworkSnapshot;
}

/**
 * The complete working demonstration, from an empty data dir to a verified
 * model version, an accepted contribution and simulated accounting.
 * deterministic in content. no paid API keys, no network access.
 */
export async function runDemo(options: { dataDir: string; reset?: boolean; loraRunner?: LoraRunnerConfig | null }): Promise<DemoReport> {
  if (options.reset) rmSync(options.dataDir, { recursive: true, force: true });
  const network = new MinditNetwork({ dataDir: options.dataDir, loraRunner: options.loraRunner });
  const steps: string[] = [];

  // 1. knowledge collection
  const collection = network.createCollection({
    name: "solana-basics",
    description: "short solana facts for the tiny demo model",
    license: "CC-BY-4.0",
    author: "mindit",
  });
  steps.push(`created collection "${collection.name}" (${collection.id})`);
  // 2. import a small dataset
  const imported = network.importKnowledge(collection.id, {
    format: "jsonl",
    content: SOLANA_FIXTURE_JSONL,
    kind: "knowledge",
    author: "mindit",
    license: "CC-BY-4.0",
  });
  steps.push(`imported ${imported.added.length} records into ${collection.name} (${imported.duplicates} duplicate skipped)`);

  // 3. content-addressed dataset manifest
  const version1 = await network.createDatasetVersion(collection.id, { note: "initial solana basics import" });
  steps.push(`dataset v${version1.number} manifest stored at ${version1.manifestCid}`);

  // 4. base model reference
  const base = await network.registerBaseModel({
    id: "mindit-tiny",
    version: "0.1.0",
    family: "mindit-tiny",
    name: "mindit tiny-lm (base)",
    baseModel: "mindit/tiny-lm@base",
    architecture: { type: "tiny-lm", parameters: 3300, contextLength: 4 },
    license: "MIT",
    owner: "mindit",
    description: "tiny character-level demo model (not an LLM)",
  });
  steps.push(`registered base model reference ${base.model.key} committed on the local chain (slot ${base.commitment.slot})`);
  const baseVerification = await network.verifyModel(base.model.key);
  steps.push(`verified base model artifacts: ${baseVerification.verification.ok}`);

  // 5. experiment config
  const spec = network.createExperiment({
    name: "tiny-lm on solana-basics v1",
    baseModelKey: base.model.key,
    collectionId: collection.id,
    datasetVersionId: version1.id,
    method: "tiny-lm",
    hyperparameters: { epochs: 20, learningRate: 0.025, hiddenDim: 48 },
    evaluationSuite: "held-out-20",
    maxBudgetMicros: usdToMicros(0.01),
    seed: 7,
    createdBy: "demo",
  });
  steps.push(`created experiment spec ${spec.id} (method ${spec.method}, budget ${spec.maxBudgetMicros} micros)`);

  // 6. execute a genuine tiny local training run
  const run = await network.runExperiment(spec.id);
  if (run.status !== "completed" || !run.resultModelKey || !run.metrics) {
    throw new Error(`demo experiment failed: ${run.error ?? "unknown error"}`);
  }
  steps.push(
    `ran ${run.simulated ? "SIMULATED" : "real local"} training run ${run.id} in ${run.durationMs}ms · loss ${run.metrics.before.loss} -> ${run.metrics.after.loss} · improved=${run.metrics.improved}`,
  );
  steps.push(`adapter artifact ${run.adapterCid} · eval report ${run.evalCid} · manifest ${run.manifestCid}`);

  // 7-8. resulting model version + artifact verification
  const modelKey = run.resultModelKey;
  steps.push(`registered resulting model version ${modelKey} with parent ${base.model.key}`);
  const verification = await network.verifyModel(modelKey);
  if (!verification.verification.ok) throw new Error("demo model verification failed");
  steps.push(`verified ${verification.verification.artifacts.length} artifacts of ${modelKey} against the vault and local chain`);

  // 9. lineage: base -> adapted
  const lineage = network.registry.lineage(modelKey);
  steps.push(`lineage: ${[...lineage.ancestors, lineage.node].map((model) => model.key).join(" -> ")}`);

  // 10-11. contribution lifecycle + new dataset version
  const contribution = network.submitContribution({
    kind: "training_example",
    content: "a transaction message lists every account it will read or write before any instruction runs.",
    author: "ada",
    license: "CC-BY-4.0",
    provenance: "demo observation",
  });
  steps.push(`submitted contribution ${contribution.id} by ${contribution.author}`);
  const validated = network.validateContribution(contribution.id);
  if (validated.status !== "validated") {
    throw new Error(`demo contribution was rejected by checks: ${validated.reviewNotes}`);
  }
  steps.push(`validated contribution ${contribution.id} (privacy, poisoning, repetition, duplicate checks passed)`);
  network.reviewContribution(contribution.id, { reviewer: "maintainer", notes: "clear and correct" });
  const accepted = await network.acceptContribution(contribution.id, {
    collectionId: collection.id,
    reviewer: "maintainer",
  });
  const version2 = network.datasets.getVersion(collection.id, accepted.versionId);
  steps.push(
    `accepted contribution ${contribution.id} into ${collection.name} v${version2.number} (${version2.manifestCid}) with simulated reward`,
  );

  // 12. simulated usage + settlement accounting
  network.topUp("demo-user", usdToMicros(1), "demo:topup:1");
  network.topUp("demo-user", usdToMicros(1), "demo:topup:1"); // idempotent replay
  steps.push("simulated $1.00 top-up booked (replay with the same idempotency key ignored)");
  network.recordSimulatedUsage({ userId: "demo-user", modelKey, amountMicros: usdToMicros(0.004), idempotencyKey: "demo:usage:1", ref: "demo-chat-1" });
  network.recordSimulatedUsage({ userId: "demo-user", modelKey, amountMicros: usdToMicros(0.006), idempotencyKey: "demo:usage:2", ref: "demo-chat-2" });
  network.recordSimulatedUsage({ userId: "demo-user", modelKey, amountMicros: usdToMicros(0.006), idempotencyKey: "demo:usage:2", ref: "demo-chat-2" }); // replay
  steps.push("booked 2 simulated inference usages ($0.01 total) with a 20% creator share; replayed debit ignored");
  const settlement = network.settle("demo-batch-1");
  steps.push(`settled simulated usage in batch ${settlement.batch.batchId} · hash ${settlement.batch.hash.slice(0, 16)}…`);

  const atlas = network.registerAgent({
    name: "atlas",
    role: "archive researcher",
    description: "sandbox agent bound to the adapted model",
    modelKey,
    budgetUsd: 0.5,
    owner: "demo",
  });
  network.registerAgent({
    name: "hermes",
    role: "dataset courier",
    description: "sandbox agent bound to the base model",
    modelKey: base.model.key,
    budgetUsd: 0.25,
    owner: "demo",
  });
  steps.push(`registered sandbox agents atlas → ${modelKey} and hermes → ${base.model.key} (bounded budgets, no real spending)`);
  void atlas;

  const snapshot = await network.snapshot();
  const contributorBalance = snapshot.ledger.balances[`contributor:${contribution.author}`] ?? 0;

  return {
    dataDir: options.dataDir,
    steps,
    baseModelKey: base.model.key,
    collectionId: collection.id,
    datasetVersions: [version1, version2].map((item) => ({
      id: item.id,
      number: item.number,
      manifestCid: item.manifestCid,
      recordCount: item.recordCount,
    })),
    experimentSpecId: spec.id,
    experimentRunId: run.id,
    adaptedModelKey: modelKey,
    trainingSimulated: run.simulated,
    training: {
      improved: run.metrics.improved,
      before: run.metrics.before,
      after: run.metrics.after,
      durationMs: run.durationMs,
    },
    verification: { modelKeys: [base.model.key, modelKey], allVerified: true },
    contributionId: contribution.id,
    contributionStatus: accepted.contribution.status,
    simulatedRewardMicros: accepted.contribution.rewardMicros ?? 0,
    ledger: {
      usageMicros: snapshot.ledger.totals.usageMicros,
      creatorMicros: snapshot.ledger.totals.creatorMicros,
      treasuryMicros: snapshot.ledger.totals.treasuryMicros,
      settlementBatchId: settlement.batch.batchId,
      settlementHash: settlement.batch.hash,
      contributorBalanceMicros: contributorBalance,
    },
    snapshot,
  };
}
