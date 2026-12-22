import { writeFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MinditNetwork, fetchHuggingFaceModel, hfFilesRoot } from "../src";

const dirs: string[] = [];
async function freshDir() {
  const dir = await mkdtemp(join(tmpdir(), "mindit-hub-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const HF_PAYLOAD = {
  id: "HuggingFaceTB/SmolLM2-135M-Instruct",
  author: "HuggingFaceTB",
  sha: "abcdef1234567890abcdef1234567890abcdef12",
  tags: ["transformers", "license:apache-2.0"],
  pipeline_tag: "text-generation",
  library_name: "transformers",
  safetensors: { total: 134_515_008 },
  config: { architectures: ["LlamaForCausalLM"], model_type: "llama" },
  cardData: { license: "apache-2.0" },
  downloads: 12345,
  likes: 321,
  siblings: [
    { rfilename: "config.json", size: 700 },
    { rfilename: "model.safetensors", size: 100, lfs: { sha256: "a".repeat(64), size: 100 } },
    { rfilename: ".gitattributes", size: 10 },
  ],
};

function hfFetchMock() {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("https://huggingface.co/api/models/HuggingFaceTB/SmolLM2-135M-Instruct")) {
      return new Response(JSON.stringify(HF_PAYLOAD), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("not found", { status: 404 });
  });
}

describe("hugging face import", () => {
  it("fetches public metadata and commits the file list with LFS digests", async () => {
    const info = await fetchHuggingFaceModel("HuggingFaceTB/SmolLM2-135M-Instruct", hfFetchMock() as unknown as typeof fetch);
    expect(info).toMatchObject({
      repoId: "HuggingFaceTB/SmolLM2-135M-Instruct",
      commitSha: HF_PAYLOAD.sha,
      license: "apache-2.0",
      pipelineTag: "text-generation",
      architecture: "LlamaForCausalLM",
      totalParameters: 134_515_008,
    });
    expect(info.files).toHaveLength(3);
    expect(info.files.find((file) => file.path === "model.safetensors")?.sha256).toBe("a".repeat(64));
    expect(info.filesRoot).toBe(hfFilesRoot(info.files));
    await expect(fetchHuggingFaceModel("not a repo id")).rejects.toThrow("owner/model");
  });

  it("registers a base model reference whose card commits to the HF commit + files", async () => {
    const dir = await freshDir();
    const network = new MinditNetwork({ dataDir: dir, loraRunner: null });
    const fetchImpl = hfFetchMock() as unknown as typeof fetch;
    const result = await network.importHuggingFaceModel({ repoId: "HuggingFaceTB/SmolLM2-135M-Instruct", fetchImpl });

    expect(result.model.key).toBe("huggingfacetb-smollm2-135m-instruct@0.1.0");
    expect(result.model).toMatchObject({
      kind: "base",
      baseModel: `HuggingFaceTB/SmolLM2-135M-Instruct@${HF_PAYLOAD.sha}`,
      license: "apache-2.0",
      architecture: { type: "LlamaForCausalLM", parameters: 134_515_008 },
      hub: {
        provider: "huggingface",
        repoId: "HuggingFaceTB/SmolLM2-135M-Instruct",
        commitSha: HF_PAYLOAD.sha,
        files: 3,
        filesRoot: result.info.filesRoot,
      },
    });
    expect(result.commitment.metadataCid).toBeUndefined();
    expect(result.commitment.owner).toBe("HuggingFaceTB");

    const card = await network.vault.readJson<{ format: string; commitSha: string; filesRoot: string; note: string }>(
      result.model.baseHash!,
    );
    expect(card).toMatchObject({ format: "mindit-hf-model-card@1", commitSha: HF_PAYLOAD.sha, filesRoot: result.info.filesRoot });
    expect(card.note).toContain("weights stay on the Hugging Face Hub");

    const verification = await network.verifyModel(result.model.key);
    expect(verification.verification.ok).toBe(true);
    expect(verification.commitment?.verified).toBe(true);

    await expect(network.importHuggingFaceModel({ repoId: "HuggingFaceTB/SmolLM2-135M-Instruct", fetchImpl })).rejects.toThrow("already exists");
    await expect(
      network.importHuggingFaceModel({ repoId: "HuggingFaceTB/Missing-Model", fetchImpl }),
    ).rejects.toThrow("not found");
  });
});

describe("hugging face export", () => {
  it("creates the repo and uploads vault artifacts with a bearer token", async () => {
    const dir = await freshDir();
    const network = new MinditNetwork({ dataDir: dir, loraRunner: null });
    const stored = await network.vault.putText("adapter-bytes", { name: "adapter_model.safetensors", mime: "application/octet-stream" });

    const calls: Array<{ url: string; method: string; auth?: string; body?: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, method: init?.method ?? "GET", auth: headers.authorization, body: init?.body });
      if (url.endsWith("/api/repos/create")) return new Response(JSON.stringify({ url }), { status: 200 });
      if (url.includes("/upload/main/")) return new Response(JSON.stringify({ commitOid: "commit-123" }), { status: 200 });
      return new Response("nope", { status: 404 });
    });

    const result = await network.exportArtifactsToHuggingFace({
      repoId: "mindit/smollm2-135m-solana-lora",
      files: [{ path: "adapter/adapter_model.safetensors", cid: stored.cid }],
      token: "hf_test_token",
      message: "test export",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result).toMatchObject({
      repoId: "mindit/smollm2-135m-solana-lora",
      url: "https://huggingface.co/mindit/smollm2-135m-solana-lora",
      commitOid: "commit-123",
      files: [{ path: "adapter/adapter_model.safetensors", cid: stored.cid, bytes: 13 }],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ url: "https://huggingface.co/api/repos/create", method: "POST", auth: "Bearer hf_test_token" });
    expect(JSON.parse(String(calls[0]?.body))).toMatchObject({ name: "smollm2-135m-solana-lora", organization: "mindit", type: "model" });
    expect(calls[1]).toMatchObject({
      url: "https://huggingface.co/api/models/mindit/smollm2-135m-solana-lora/upload/main/adapter/adapter_model.safetensors",
      method: "PUT",
      auth: "Bearer hf_test_token",
    });

    await expect(
      network.exportArtifactsToHuggingFace({
        repoId: "mindit/x",
        files: [{ path: "a.bin", cid: stored.cid }],
        token: "",
        fetchImpl: fetchMock as unknown as typeof fetch,
      }),
    ).rejects.toThrow("needs a token");
  });
});

// A tiny fake trainer script to test the real-LoRA orchestration contract
// without invoking torch in unit tests. The real runner is python/lora_runner.py.
const FAKE_LORA_SCRIPT = `
import json, os, sys
job = json.load(open(sys.argv[sys.argv.index("--job") + 1]))
out = job["outputDir"]
os.makedirs(os.path.join(out, "adapter"), exist_ok=True)
open(os.path.join(out, "adapter", "adapter_model.safetensors"), "wb").write(b"fake-adapter-weights")
open(os.path.join(out, "adapter", "adapter_config.json"), "w").write(json.dumps({"r": job["hyperparameters"].get("rank", 8)}))
train = [l for l in open(job["trainFile"], encoding="utf-8") if l.strip()]
ev = [l for l in open(job["evalFile"], encoding="utf-8") if l.strip()]
print("[lora] step 1/2 epoch 1 loss 3.0000")
print("[lora] step 2/2 epoch 1 loss 2.5000")
result = {
  "format": "mindit-lora-run@1", "engine": "fake-runner-for-tests", "baseModel": job["baseModel"], "seed": job["seed"],
  "hyperparameters": job["hyperparameters"], "trainSamples": len(train), "evalSamples": len(ev), "steps": 2,
  "trainableParameters": 128, "totalParameters": 1024,
  "metrics": {"before": {"loss": 3.0, "perplexity": 20.085, "accuracy": 0.1, "samples": len(ev)},
              "after": {"loss": 2.5, "perplexity": 12.182, "accuracy": 0.2, "samples": len(ev)}, "improved": True},
  "history": [{"step": 1, "loss": 3.0}, {"step": 2, "loss": 2.5}], "durationMs": 12,
}
json.dump(result, open(os.path.join(out, "result.json"), "w"))
`;

describe("real LoRA orchestration (contract test with a fake trainer script)", () => {
  it("runs the runner, stores the adapter in the vault and registers a verified child adapter", async () => {
    const dir = await freshDir();
    const scriptPath = join(dir, "fake_lora.py");
    await writeFile(scriptPath, FAKE_LORA_SCRIPT);
    const network = new MinditNetwork({
      dataDir: join(dir, "data"),
      loraRunner: { pythonPath: "python3", scriptPath, timeoutMs: 20_000 },
    });
    expect(network.lab.hasRealLoraRunner()).toBe(true);

    const base = await network.registerBaseModel({
      id: "smol",
      baseModel: "HuggingFaceTB/SmolLM2-135M-Instruct@abcdef1234567890",
      architecture: { type: "LlamaForCausalLM", parameters: 134_515_008 },
      license: "apache-2.0",
      owner: "HuggingFaceTB",
    });
    const collection = network.createCollection({ name: "lora-data" });
    network.importKnowledge(collection.id, {
      format: "json",
      kind: "training_example",
      content: JSON.stringify([
        "a lamport is the smallest unit of sol on solana.",
        "a program derived address has no private key.",
        "rent keeps an account's data on chain.",
        "priority fees let a transaction be scheduled sooner.",
        { text: "a blockhash makes a transaction valid for a short window.", kind: "eval_example" },
      ]),
    });
    const version = await network.createDatasetVersion(collection.id);
    const spec = network.createExperiment({
      name: "real lora contract",
      baseModelKey: base.model.key,
      collectionId: collection.id,
      datasetVersionId: version.id,
      method: "lora",
      hyperparameters: { rank: 8, alpha: 16, learningRate: 0.0005, epochs: 2 },
      maxBudgetMicros: 10_000,
      seed: 7,
      createdBy: "tester",
    });

    const run = await network.runExperiment(spec.id);
    expect(run.status).toBe("completed");
    expect(run.simulated).toBe(false);
    expect(run.error).toBeUndefined();
    expect(run.logs.some((line) => line.includes("[lora] step 2/2"))).toBe(true);
    expect(run.metrics).toMatchObject({ simulated: false, improved: true });
    expect(run.costMicros).toBe(1000);
    expect(run.artifactCids).toHaveLength(4);
    expect(run.resultModelKey).toBe("smol-lora@0.1.0");

    const adapter = await network.vault.readAll(run.adapterCid!);
    expect(adapter.toString("utf8")).toBe("fake-adapter-weights");

    const child = network.registry.get(run.resultModelKey!);
    expect(child).toMatchObject({
      kind: "adapter",
      parentKey: base.model.key,
      baseModel: "HuggingFaceTB/SmolLM2-135M-Instruct@abcdef1234567890",
      baseHash: base.model.baseHash,
      adapterCid: run.adapterCid,
      datasetCid: version.manifestCid,
      evalCid: run.evalCid,
      simulatedTraining: false,
    });
    expect(child.evaluation).toMatchObject({ improved: true, simulated: false, evaluator: "lora-eval@1" });
    expect(child.trainingConfig).toMatchObject({ method: "lora", simulated: false, engine: "fake-runner-for-tests", steps: 2 });

    const verification = await network.verifyModel(child.key);
    expect(verification.verification.ok).toBe(true);
    expect(network.registry.lineage(child.key).ancestors.map((item) => item.key)).toEqual([base.model.key]);
    expect(network.ledger.snapshot().totals.providerCostMicros).toBe(1000);
  });

  it("fails honestly when the runner fails or the budget is too low", async () => {
    const dir = await freshDir();
    const broken = join(dir, "broken.py");
    await writeFile(broken, "import sys\nsys.stderr.write('boom: out of memory\\n')\nsys.exit(3)\n");
    const network = new MinditNetwork({ dataDir: join(dir, "data"), loraRunner: { pythonPath: "python3", scriptPath: broken, timeoutMs: 20_000 } });
    const base = await network.registerBaseModel({ id: "smol", baseModel: "HuggingFaceTB/SmolLM2-135M-Instruct", architecture: { type: "LlamaForCausalLM", parameters: 1 } });
    const collection = network.createCollection({ name: "data" });
    network.importKnowledge(collection.id, { format: "text", content: "one training record for the test suite." });
    const version = await network.createDatasetVersion(collection.id);

    const spec = network.createExperiment({
      name: "broken",
      baseModelKey: base.model.key,
      collectionId: collection.id,
      datasetVersionId: version.id,
      method: "lora",
      maxBudgetMicros: 10_000,
    });
    const run = await network.runExperiment(spec.id);
    expect(run.status).toBe("failed");
    expect(run.simulated).toBe(false);
    expect(run.error).toContain("lora runner exited with 3");
    expect(run.error).toContain("out of memory");
    expect(network.registry.list().some((model) => model.kind === "adapter")).toBe(false);

    const lowBudget = network.createExperiment({
      name: "cheap",
      baseModelKey: base.model.key,
      collectionId: collection.id,
      datasetVersionId: version.id,
      method: "lora",
      maxBudgetMicros: 50,
    });
    const lowRun = await network.runExperiment(lowBudget.id);
    expect(lowRun.status).toBe("failed");
    expect(lowRun.error).toContain("exceeds maxBudgetMicros");
  });

  it("keeps lora explicitly simulated when no runner is configured", async () => {
    const dir = await freshDir();
    const network = new MinditNetwork({ dataDir: dir, loraRunner: null });
    const base = await network.registerBaseModel({ id: "smol", baseModel: "x", architecture: { type: "x", parameters: 1 } });
    const collection = network.createCollection({ name: "data" });
    network.importKnowledge(collection.id, { format: "text", content: "one training record for the simulated fallback." });
    const version = await network.createDatasetVersion(collection.id);
    const spec = network.createExperiment({ name: "sim", baseModelKey: base.model.key, collectionId: collection.id, datasetVersionId: version.id, method: "lora", maxBudgetMicros: 0 });
    const run = await network.runExperiment(spec.id);
    expect(run.status).toBe("completed");
    expect(run.simulated).toBe(true);
    expect(run.logs.some((line) => line.includes("falling back to the labeled simulated runner"))).toBe(true);
    expect(network.registry.get(run.resultModelKey!)).toMatchObject({ simulatedTraining: true });
  });
});
