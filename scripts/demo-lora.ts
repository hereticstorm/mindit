import { existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MinditNetwork, SOLANA_FIXTURE_JSONL, detectLoraRunner } from "../packages/network/src/index";

const USD = 1_000_000;
const args = process.argv.slice(2);
const flag = (name: string) => {
  const found = args.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.split("=").slice(1).join("=") : undefined;
};

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "..");
  const dataDir = flag("data-dir")
    ? resolve(flag("data-dir")!)
    : join(root, ".mindit-lora");
  const repoId = flag("model") ?? "HuggingFaceTB/SmolLM2-135M-Instruct";
  const exportRepo = flag("export-repo");
  const keep = args.includes("--keep");

  const runner = detectLoraRunner();
  if (!runner) {
    console.error(
      [
        "no local LoRA runner found.",
        "set it up once (about 800 MB of Python deps + the model):",
        "  uv venv .venv --python 3.13",
        "  uv pip install --python .venv/bin/python -r python/requirements.txt",
        "then re-run `pnpm demo:lora`.",
      ].join("\n"),
    );
    process.exit(1);
  }

  if (!keep && existsSync(dataDir)) rmSync(dataDir, { recursive: true, force: true });
  const network = new MinditNetwork({ dataDir, loraRunner: runner });
  console.log(`mindit · real open-weight model lifecycle\n`);
  console.log(`data dir: ${dataDir}`);

  // 1. import an open-weight model reference from Hugging Face
  const imported = await network.importHuggingFaceModel({ repoId });
  const base = imported.model;
  console.log(`01. imported ${base.key} — ${base.baseModel} · ${base.architecture.type} · ${base.architecture.parameters.toLocaleString()} params · license ${base.license}`);
  console.log(`    card ${base.baseHash} (commits to HF commit ${imported.info.commitSha.slice(0, 12)} + ${imported.info.files.length} files, filesRoot ${imported.info.filesRoot.slice(0, 16)}…)`);
  const baseVerified = await network.verifyModel(base.key);
  console.log(`02. verified base commitment: ${baseVerified.verification.ok} · chain slot ${baseVerified.commitment?.slot}`);

  // 2. dataset
  const collection = network.createCollection({
    name: "solana-basics-lora",
    description: "held-out solana facts for a real LoRA run",
    license: "CC-BY-4.0",
    author: "mindit",
  });
  const importedData = network.importKnowledge(collection.id, {
    format: "jsonl",
    content: SOLANA_FIXTURE_JSONL,
    kind: "knowledge",
    author: "mindit",
    license: "CC-BY-4.0",
  });
  const version = await network.createDatasetVersion(collection.id, { note: "lora training + eval split" });
  console.log(`03. dataset ${collection.name} v${version.number}: ${importedData.added.length} records (${importedData.duplicates} duplicate skipped) → manifest ${version.manifestCid.slice(0, 24)}…`);

  // 3. real LoRA experiment
  const spec = network.createExperiment({
    name: `lora · ${repoId.split("/")[1]} on solana-basics v${version.number}`,
    baseModelKey: base.key,
    collectionId: collection.id,
    datasetVersionId: version.id,
    method: "lora",
    hyperparameters: { rank: 8, alpha: 16, learningRate: 0.0005, epochs: 3, maxLength: 96, maxSteps: 42, targetModules: ["q_proj", "v_proj"] },
    evaluationSuite: "eval_example split",
    maxBudgetMicros: 10_000,
    seed: 7,
    createdBy: "demo",
  });
  console.log(`04. experiment spec ${spec.id} · method lora · budget $${(spec.maxBudgetMicros / USD).toFixed(4)} · seed ${spec.seed}`);
  console.log("05. running real local LoRA training (Python + PyTorch + PEFT)…");
  const run = await network.runExperiment(spec.id);
  if (run.status !== "completed" || !run.metrics || !run.resultModelKey) {
    console.error(`training failed: ${run.error ?? "unknown error"}`);
    for (const line of run.logs.slice(-8)) console.error("   ", line);
    process.exit(1);
  }
  console.log(`06. run ${run.id} completed in ${run.durationMs} ms (${run.simulated ? "SIMULATED" : "real"}) · logs: ${run.logs.length} lines`);
  console.log(`    held-out eval before: loss ${run.metrics.before.loss} · ppl ${run.metrics.before.perplexity} · acc ${(run.metrics.before.accuracy * 100).toFixed(1)}% (${run.metrics.before.samples} samples)`);
  console.log(`    held-out eval after:  loss ${run.metrics.after.loss} · ppl ${run.metrics.after.perplexity} · acc ${(run.metrics.after.accuracy * 100).toFixed(1)}%`);
  console.log(`    improved=${run.metrics.improved}${run.metrics.improved ? " (lower held-out loss — evidence for this small dataset only)" : " (no improvement claimed)"}`);

  // 4. registered child + verification
  const childKey = run.resultModelKey;
  const model = network.registry.get(childKey);
  if (model.parentKey !== base.key) throw new Error("lineage mismatch");
  const verification = await network.verifyModel(childKey);
  const adapterMeta = await network.vault.stat(model.adapterCid!);
  console.log(`07. registered ${childKey} (${model.kind}, parent ${model.parentKey})`);
  console.log(`    adapter ${model.adapterCid} · ${adapterMeta.size.toLocaleString()} bytes · eval ${model.evalCid?.slice(0, 24)}…`);
  console.log(`08. verified ${verification.verification.artifacts.length} artifacts: ${verification.verification.ok} · chain verified=${verification.commitment?.verified}`);
  const lineage = network.registry.lineage(childKey);
  console.log(`09. lineage: ${[...lineage.ancestors, lineage.node].map((item) => item.key).join(" -> ")}`);

  // 5. simulated inference accounting for the child model
  network.topUp("demo-user", 1 * USD, "lora-demo:topup:1");
  network.recordSimulatedUsage({ userId: "demo-user", modelKey: childKey, amountMicros: Math.round(0.01 * USD), idempotencyKey: "lora-demo:usage:1", ref: "demo-chat-1" });
  const settlement = network.settle("lora-demo-batch-1");
  const snapshot = await network.snapshot();
  console.log(`10. simulated usage $0.01 on ${childKey} → creator ${(snapshot.ledger.totals.creatorMicros / USD).toFixed(6)} · treasury ${(snapshot.ledger.totals.treasuryMicros / USD).toFixed(6)} · batch ${settlement.batch.batchId} (${settlement.batch.hash.slice(0, 16)}…)`);

  // 6. optional Hugging Face export
  if (exportRepo) {
    if (!process.env.HF_TOKEN) {
      console.log("11. export skipped: set HF_TOKEN to upload the adapter to Hugging Face");
    } else {
      const exported = await network.exportArtifactsToHuggingFace({
        repoId: exportRepo,
        message: "mindit: export LoRA adapter + eval report",
        files: [
          { path: "adapter/adapter_model.safetensors", cid: model.adapterCid! },
          { path: "eval/eval_report.json", cid: model.evalCid! },
          { path: "mindit/experiment_manifest.json", cid: run.manifestCid! },
        ],
        onProgress: (line) => console.log(`    [hub] ${line}`),
      });
      console.log(`11. exported to ${exported.url} (${exported.files.length} files)`);
    }
  } else {
    console.log("11. export: pass --export-repo=you/model-name with HF_TOKEN set to upload adapter + eval report");
  }

  console.log(
    "\nsummary " +
      JSON.stringify(
        {
          base: base.key,
          child: childKey,
          simulated: run.simulated,
          improved: run.metrics.improved,
          before: run.metrics.before,
          after: run.metrics.after,
          durationMs: run.durationMs,
          artifacts: verification.verification.artifacts.length,
          adapterBytes: adapterMeta.size,
          vaultBytes: snapshot.vault.usage.bytes,
        },
        null,
        2,
      ),
  );
  console.log("\nopen /network in the web app to inspect this state (set the same MINDIT_DATA_DIR).");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
