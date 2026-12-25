import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@solana/web3.js";
import {
  AnchorChainClient,
  MinditNetwork,
  SOLANA_FIXTURE_JSONL,
  anchorHashesFor,
  artifactRootOf,
} from "../packages/network/src/index";

const USD = 1_000_000;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

function flag(name: string): string | undefined {
  const found = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.split("=").slice(1).join("=") : undefined;
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "..");
  const rpcUrl = flag("rpc") ?? process.env.MINDIT_ANCHOR_RPC_URL ?? "http://127.0.0.1:8899";
  const programId = process.env.MINDIT_ANCHOR_PROGRAM_ID ?? "wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2";
  const payerPath = process.env.MINDIT_ANCHOR_PAYER_KEYPAIR ?? flag("payer");
  if (!payerPath) throw new Error("set MINDIT_ANCHOR_PAYER_KEYPAIR (or --payer=) to a funded local keypair json");
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(payerPath, "utf8")) as number[]));
  const dataDir = resolve(flag("data-dir") ?? join(root, ".mindit-anchor"));
  const owner = payer.publicKey.toBase58();

  const client = new AnchorChainClient({ rpcUrl, programId, payer });
  console.log(`cluster ${rpcUrl} · program ${programId} · owner ${owner} · balance ${(await client.connection.getBalance(payer.publicKey)) / 1e9} SOL`);

  // 1. local registry + artifacts (the same pipeline as the lab, tiny-lm for speed)
  const { rmSync } = await import("node:fs");
  rmSync(dataDir, { recursive: true, force: true });
  // anchor: null on purpose — this script drives the AnchorChainClient manually below,
  // so it must not also auto-mirror through MINDIT_ANCHOR_* env configuration.
  const network = new MinditNetwork({ dataDir, loraRunner: null, anchor: null });
  const base = await network.registerBaseModel({
    id: "mindit-tiny",
    baseModel: "mindit/tiny-lm@base",
    architecture: { type: "tiny-lm", parameters: 3300, contextLength: 4 },
    license: "MIT",
    owner: "mindit",
    description: "tiny local demo model (not an LLM)",
  });
  await network.verifyModel(base.model.key);
  const collection = network.createCollection({ name: "solana-basics" });
  network.importKnowledge(collection.id, { format: "jsonl", content: SOLANA_FIXTURE_JSONL });
  const version = await network.createDatasetVersion(collection.id);
  const spec = network.createExperiment({
    name: "tiny-lm on solana-basics v1",
    baseModelKey: base.model.key,
    collectionId: collection.id,
    datasetVersionId: version.id,
    method: "tiny-lm",
    hyperparameters: { epochs: 20, learningRate: 0.025, hiddenDim: 48 },
    maxBudgetMicros: 10_000,
    seed: 7,
    createdBy: "anchor-e2e",
  });
  const run = await network.runExperiment(spec.id);
  if (run.status !== "completed" || !run.resultModelKey) throw new Error(`tiny-lm run failed: ${run.error}`);
  const child = network.registry.get(run.resultModelKey);
  const childVerified = await network.verifyModel(child.key);
  if (!childVerified.verification.ok) throw new Error("local child verification failed");
  console.log(`local registry: ${base.model.key} -> ${child.key} (${child.artifactCids.length} artifacts, local root ${artifactRootOf(child.artifactCids).slice(0, 16)}…)`);

  // 2. initialize the on-chain registry (idempotent)
  const registry = await client.initializeRegistry();
  console.log(`registry ${registry.address} · init ${registry.signature === "already-initialized" ? "already initialized" : `tx ${registry.signature}`}`);

  const baseInput = {
    modelKey: base.model.key,
    family: base.model.family,
    version: base.model.version,
    kind: base.model.kind,
    baseHash: base.model.baseHash,
    artifactCids: base.model.artifactCids,
    license: base.model.license,
    owner,
    publishedAt: base.model.publishedAt,
  };
  const childInput = {
    modelKey: child.key,
    family: child.family,
    version: child.version,
    kind: child.kind,
    parentKey: child.parentKey,
    baseModel: child.baseModel,
    baseHash: child.baseHash,
    adapterCid: child.adapterCid,
    datasetCid: child.datasetCid,
    evalCid: child.evalCid,
    artifactCids: child.artifactCids,
    license: child.license,
    owner,
    publishedAt: child.publishedAt,
  };

  // 3. register base + child (with parent address) on-chain
  console.log("sending register_model (base)…");
  const baseReg = await client.registerModel(baseInput);
  console.log(`  base account ${baseReg.modelAddress} · tx ${baseReg.signature}`);
  console.log("sending register_model (child with parent)…");
  const childReg = await client.registerModel({ ...childInput, parentAddress: baseReg.modelAddress });
  console.log(`  child account ${childReg.modelAddress} · tx ${childReg.signature}`);

  // 4. attest artifact verification on-chain (owner signer is admin + owner)
  const baseVerify = await client.verifyModel(anchorHashesFor(baseInput));
  const childVerify = await client.verifyModel(anchorHashesFor(childInput));
  console.log(`verified base tx ${baseVerify.signature}`);
  console.log(`verified child tx ${childVerify.signature}`);

  // 5. read the accounts back from the validator and compare with local commitments
  const onChainBase = await client.getModel(baseReg.modelAddress);
  const onChainChild = await client.getModel(childReg.modelAddress);
  const all = await client.listModels();
  if (!onChainBase || !onChainChild) throw new Error("could not read back model accounts");

  const checks = {
    baseVerified: onChainBase.verified,
    childVerified: onChainChild.verified,
    lineageParentMatches: onChainChild.parent === baseReg.modelAddress && onChainChild.parent !== null,
    childArtifactRootMatches: onChainChild.artifactRoot === artifactRootOf(child.artifactCids),
    baseArtifactRootMatches: onChainBase.artifactRoot === artifactRootOf(base.model.artifactCids),
    childKindIsAdapter: onChainChild.kind === child.kind,
    childAdapterHashMatches: onChainChild.adapterHash === sha256(child.adapterCid!),
    childDatasetHashMatches: onChainChild.datasetHash === sha256(child.datasetCid!),
    childEvalHashMatches: onChainChild.evalHash === sha256(child.evalCid!),
    licenseMatches: onChainChild.license === child.license,
    artifactCount: onChainChild.artifactCount === child.artifactCids.length,
    listModelsCount: all.length,
  };
  console.log("\nchecks", JSON.stringify(checks, null, 2));
  console.log("\non-chain child account", JSON.stringify({ ...onChainChild, address: onChainChild.address, modelIdHash: `${onChainChild.modelIdHash.slice(0, 16)}…`, versionHash: `${onChainChild.versionHash.slice(0, 16)}…` }, null, 2));

  const failed = Object.entries(checks).filter(([key, value]) => key !== "listModelsCount" && value !== true);
  if (failed.length > 0) {
    throw new Error(`anchor checks failed: ${failed.map(([key]) => key).join(", ")}`);
  }
  console.log("\nOK — model identities, parent lineage, artifact roots and verification attestations are live on the local validator.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
