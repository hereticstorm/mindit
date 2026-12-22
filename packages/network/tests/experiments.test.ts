import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { usdToMicros } from "@mindit/ledger";
import { afterEach, describe, expect, it } from "vitest";
import { MinditNetwork, SOLANA_FIXTURE_JSONL, runTinyTraining, type TinyLmArtifact } from "../src";

const dirs: string[] = [];
async function freshNetwork() {
  const dir = await mkdtemp(join(tmpdir(), "mindit-network-"));
  dirs.push(dir);
  return new MinditNetwork({ dataDir: dir, loraRunner: null });
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setupDataset(network: MinditNetwork) {
  const collection = network.createCollection({ name: "solana-basics" });
  network.importKnowledge(collection.id, { format: "jsonl", content: SOLANA_FIXTURE_JSONL });
  const version = await network.createDatasetVersion(collection.id);
  const base = await network.registerBaseModel({
    id: "mindit-tiny",
    baseModel: "mindit/tiny-lm@base",
    architecture: { type: "tiny-lm", parameters: 3300, contextLength: 4 },
    license: "MIT",
  });
  return { collection, version, base };
}

describe("tiny local trainer", () => {
  const records = SOLANA_FIXTURE_JSONL.split("\n").map((line) => JSON.parse(line) as { kind: string; content: string });
  const trainTexts = records.filter((record) => record.kind !== "eval_example").map((record) => record.content);
  const evalTexts = records.filter((record) => record.kind === "eval_example").map((record) => record.content);

  it("genuinely trains: loss goes down on held-out examples and is reproducible", () => {
    const config = { epochs: 10, learningRate: 0.03, seed: 7, hiddenDim: 32 };
    const first = runTinyTraining({ trainTexts, evalTexts, config });
    const second = runTinyTraining({ trainTexts, evalTexts, config });

    expect(first.metrics.improved).toBe(true);
    expect(first.metrics.after.loss).toBeLessThan(first.metrics.before.loss);
    expect(first.metrics.after.accuracy).toBeGreaterThan(first.metrics.before.accuracy);
    expect(first.parameters).toBeGreaterThan(1000);
    expect(first.steps).toBeGreaterThan(100);
    expect(first.artifact.format).toBe("mindit-tiny-lm@1");
    expect(first.artifact).toEqual(second.artifact);
    expect(first.metrics).toEqual(second.metrics);
  });
});

describe("experiment lab", () => {
  it("runs a real tiny-lm training job, registers a child version and verifies artifacts", async () => {
    const network = await freshNetwork();
    const { collection, version, base } = await setupDataset(network);
    await network.verifyModel(base.model.key);

    const spec = network.createExperiment({
      name: "tiny-lm on solana-basics v1",
      baseModelKey: base.model.key,
      collectionId: collection.id,
      datasetVersionId: version.id,
      method: "tiny-lm",
      hyperparameters: { epochs: 20, learningRate: 0.03, hiddenDim: 48 },
      maxBudgetMicros: usdToMicros(0.01),
      seed: 7,
      createdBy: "tester",
    });

    const run = await network.runExperiment(spec.id);
    expect(run.status).toBe("completed");
    expect(run.simulated).toBe(false);
    expect(run.resultModelKey).toBe("mindit-tiny-tiny-ft@0.1.0");
    expect(run.metrics?.improved).toBe(true);
    expect(run.metrics?.simulated).toBe(false);
    expect(run.costMicros).toBe(2000);
    expect(run.artifactCids).toHaveLength(3);
    expect(run.logs.some((line) => line.includes("epoch 20/20"))).toBe(true);

    const adapted = network.registry.get(run.resultModelKey!);
    expect(adapted).toMatchObject({
      kind: "finetune",
      parentKey: base.model.key,
      adapterCid: run.adapterCid,
      datasetCid: version.manifestCid,
      evalCid: run.evalCid,
      simulatedTraining: false,
    });
    expect(adapted.evaluation?.improved).toBe(true);
    expect(network.registry.lineage(adapted.key).ancestors.map((item) => item.key)).toEqual([base.model.key]);

    const verify = await network.verifyModel(adapted.key);
    expect(verify.verification.ok).toBe(true);
    expect(verify.commitment?.verified).toBe(true);

    const manifest = await network.vault.readJson<{ format: string; simulated: boolean; datasetManifestCid: string }>(run.manifestCid!);
    expect(manifest).toMatchObject({ format: "mindit-experiment-manifest@1", simulated: false, datasetManifestCid: version.manifestCid });

    const adapter = await network.vault.readJson<TinyLmArtifact>(run.adapterCid!);
    expect(adapter.format).toBe("mindit-tiny-lm@1");
    expect(adapter.weights.W1.length).toBe(4 * 8);

    // provider cost booked through the ledger from the runner callback
    expect(network.ledger.snapshot().totals.providerCostMicros).toBe(2000);
  });

  it("refuses to run over budget", async () => {
    const network = await freshNetwork();
    const { collection, version, base } = await setupDataset(network);
    const spec = network.createExperiment({
      name: "too expensive",
      baseModelKey: base.model.key,
      collectionId: collection.id,
      datasetVersionId: version.id,
      method: "tiny-lm",
      hyperparameters: { epochs: 200, learningRate: 0.03 },
      maxBudgetMicros: 50,
    });
    const run = await network.runExperiment(spec.id);
    expect(run.status).toBe("failed");
    expect(run.error).toContain("exceeds maxBudgetMicros");
    expect(network.registry.list().some((model) => model.kind === "finetune")).toBe(false);
  });

  it("labels lora/qlora as simulated and never pretends they trained", async () => {
    const network = await freshNetwork();
    const { collection, version, base } = await setupDataset(network);
    const spec = network.createExperiment({
      name: "simulated lora",
      baseModelKey: base.model.key,
      collectionId: collection.id,
      datasetVersionId: version.id,
      method: "lora",
      hyperparameters: { rank: 8, alpha: 16 },
      maxBudgetMicros: 0,
      createdBy: "tester",
    });
    const run = await network.runExperiment(spec.id);
    expect(run.status).toBe("completed");
    expect(run.simulated).toBe(true);
    expect(run.costMicros).toBe(0);
    expect(run.metrics?.simulated).toBe(true);
    expect(run.logs.some((line) => line.includes("SIMULATED RUN"))).toBe(true);

    const model = network.registry.get(run.resultModelKey!);
    expect(model).toMatchObject({ kind: "adapter", parentKey: base.model.key, simulatedTraining: true });
    expect(model.trainingConfig?.simulated).toBe(true);

    const verify = await network.verifyModel(model.key);
    expect(verify.verification.ok).toBe(true);
  });

  it("rejects tiny-lm experiments on bases that are not tiny-lm", async () => {
    const network = await freshNetwork();
    const { collection, version } = await setupDataset(network);
    const llama = await network.registerBaseModel({ id: "qwen", baseModel: "Qwen/Qwen3-1.7B", architecture: { type: "transformer", parameters: 1_700_000_000 }, license: "Apache-2.0" });

    expect(() =>
      network.createExperiment({
        name: "wrong base",
        baseModelKey: llama.model.key,
        collectionId: collection.id,
        datasetVersionId: version.id,
        method: "tiny-lm",
        maxBudgetMicros: 1000,
      }),
    ).toThrow("tiny-lm");
  });
});
