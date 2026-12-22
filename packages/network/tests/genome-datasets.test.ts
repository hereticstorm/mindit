import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { usdToMicros } from "@mindit/ledger";
import { afterEach, describe, expect, it } from "vitest";
import { MinditNetwork, SOLANA_FIXTURE_JSONL } from "../src";

const dirs: string[] = [];
async function freshNetwork() {
  const dir = await mkdtemp(join(tmpdir(), "mindit-network-"));
  dirs.push(dir);
  return new MinditNetwork({ dataDir: dir, loraRunner: null });
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("genome registry + local chain commitments", () => {
  it("registers a base model reference, commits it, verifies it and rejects duplicates", async () => {
    const network = await freshNetwork();
    const { model, commitment } = await network.registerBaseModel({
      id: "tiny",
      baseModel: "mindit/tiny-lm@base",
      architecture: { type: "tiny-lm", parameters: 1000 },
      license: "MIT",
    });

    expect(model.key).toBe("tiny@0.1.0");
    expect(model.verification.status).toBe("unverified");
    expect(commitment.verified).toBe(false);
    expect(commitment.artifactRoot).toMatch(/^[a-f0-9]{64}$/);
    expect(commitment.address.length).toBeGreaterThan(20);

    const verification = await network.verifyModel(model.key);
    expect(verification.verification.ok).toBe(true);
    expect(network.registry.get(model.key).verification.status).toBe("verified");
    expect(network.chain.modelCommitment(model.key)?.verified).toBe(true);
    expect(network.chain.verifyLog().ok).toBe(true);

    await expect(
      network.registerBaseModel({ id: "tiny", baseModel: "x", architecture: { type: "tiny-lm", parameters: 1 } }),
    ).rejects.toThrow("already exists");
  });

  it("tracks branching lineage from base to adapted versions", async () => {
    const network = await freshNetwork();
    await network.registerBaseModel({ id: "tiny", baseModel: "mindit/tiny-lm@base", architecture: { type: "tiny-lm", parameters: 10 } });
    await network.registerBaseModel({ id: "tiny", version: "0.2.0", baseModel: "mindit/tiny-lm@base", architecture: { type: "tiny-lm", parameters: 10 } });
    network.registerModelVersion({ id: "tiny-ft", kind: "finetune", parentKey: "tiny@0.1.0", architecture: { type: "tiny-lm", parameters: 10 } });
    network.registerModelVersion({ id: "tiny-ft", version: "0.1.1", kind: "finetune", parentKey: "tiny@0.2.0", architecture: { type: "tiny-lm", parameters: 10 } });
    network.registerModelVersion({ id: "tiny-ft-q4", kind: "quantized", parentKey: "tiny-ft@0.1.0", quantization: "q4_0", architecture: { type: "tiny-lm", parameters: 10 } });

    const lineage = network.registry.lineage("tiny-ft-q4@0.1.0");
    expect(lineage.ancestors.map((item) => item.key)).toEqual(["tiny@0.1.0", "tiny-ft@0.1.0"]);
    expect(lineage.depth).toBe(2);
    expect(network.registry.descendants("tiny@0.1.0").map((item) => item.key)).toEqual(["tiny-ft@0.1.0", "tiny-ft-q4@0.1.0"]);
    expect(network.registry.list().filter((item) => item.family === "tiny")).toHaveLength(5);

    expect(() => network.registerModelVersion({ id: "orphan", kind: "adapter", parentKey: "nope@0.1.0", architecture: { type: "x", parameters: 1 } })).toThrow("parent model version not found");
    expect(() => network.registry.register({ id: "bad", version: "v1", kind: "base", architecture: { type: "x", parameters: 1 } })).toThrow("version");
  });

  it("fails verification when a committed artifact is missing or tampered", async () => {
    const network = await freshNetwork();
    const { model } = await network.registerBaseModel({ id: "tiny", baseModel: "ref", architecture: { type: "tiny-lm", parameters: 1 } });
    const baseHash = model.baseHash!;
    const path = network.vault.blobPath(baseHash);
    const fs = await import("node:fs/promises");
    const bytes = await fs.readFile(path);
    bytes[0] = 0x20;
    await fs.writeFile(path, bytes);

    const verification = await network.verifyModel(model.key);
    expect(verification.verification.ok).toBe(false);
    expect(network.registry.get(model.key).verification.status).toBe("failed");
    expect(network.chain.modelCommitment(model.key)?.verified).toBe(false);
  });
});

describe("dataset studio", () => {
  it("imports jsonl with dedupe, versions, exports and compares", async () => {
    const network = await freshNetwork();
    const collection = network.createCollection({ name: "solana-basics" });
    const imported = network.importKnowledge(collection.id, { format: "jsonl", content: SOLANA_FIXTURE_JSONL, kind: "knowledge" });
    expect(imported.added).toHaveLength(18);
    expect(imported.duplicates).toBe(1);
    expect(imported.errors).toEqual([]);

    const v1 = await network.createDatasetVersion(collection.id);
    expect(v1.number).toBe(1);
    expect(v1.recordCount).toBe(18);
    expect(v1.manifestCid).toMatch(/^sha256:/);
    expect((await network.vault.verify(v1.manifestCid)).ok).toBe(true);
    const manifest = await network.vault.readJson<{ recordCount: number; recordsHash: string; format: string }>(v1.manifestCid);
    expect(manifest).toMatchObject({ recordCount: 18, recordsHash: v1.recordsHash, format: "mindit-dataset-manifest@1" });

    const jsonl = network.datasets.exportJsonl(collection.id, { kinds: ["eval_example"] });
    const lines = jsonl.split("\n").map((line) => JSON.parse(line) as { kind: string; text: string });
    expect(lines).toHaveLength(4);
    expect(lines.every((line) => line.kind === "eval_example")).toBe(true);

    const extra = network.importKnowledge(collection.id, { format: "json", content: JSON.stringify(["solana has a clock sysvar for on-chain time.", { text: "priority fees are measured in micro-lamports per compute unit.", kind: "training_example" }]) });
    expect(extra.added).toHaveLength(2);
    const first = network.datasets.get(collection.id).records.find((record) => record.kind === "knowledge")!;
    network.datasets.updateRecord(collection.id, first.id, { content: "edited content for the version comparison test" });

    const v2 = await network.createDatasetVersion(collection.id);
    const comparison = network.compareDatasetVersions(collection.id, v1.id, v2.id);
    expect(comparison.added).toHaveLength(2);
    expect(comparison.changed).toHaveLength(1);
    expect(comparison.removed).toHaveLength(0);
  });

  it("parses text, json and reports malformed jsonl lines", async () => {
    const network = await freshNetwork();
    const collection = network.createCollection({ name: "mixed" });
    const text = network.importKnowledge(collection.id, { format: "markdown", content: " # notes\n\n a pda has no private key. ", kind: "knowledge" });
    expect(text.added).toHaveLength(1);
    expect(text.added[0]?.content.startsWith("# notes")).toBe(true);

    const jsonl = network.importKnowledge(collection.id, { format: "jsonl", content: '{"content":"valid record one here"}\nnot json\n{"nope":true}' });
    expect(jsonl.added).toHaveLength(1);
    expect(jsonl.errors).toHaveLength(2);

    const bad = network.importKnowledge(collection.id, { format: "json", content: "{oops" });
    expect(bad.errors[0]).toContain("invalid json");
  });
});
