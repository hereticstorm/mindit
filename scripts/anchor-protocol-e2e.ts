import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  AnchorChainClient,
  MinditNetwork,
  SOLANA_FIXTURE_JSONL,
  agentPolicyPda,
  agentTaskPda,
  artifactRootOf,
  attestationPda,
  batchPda,
  batchReceipts,
  settlementHeadPda,
  sha256Bytes,
  verifyMerkleProof,
  verifyReceiptProof,
} from "../packages/network/src/index";

/**
 * Protocol v2 end-to-end check against a local `solana-test-validator`:
 *
 *   1. models: register + verify base and child (existing path)
 *   2. settlements: two ledger batches committed on-chain as Merkle roots,
 *      linked through SettlementHead; receipts proven against the on-chain root
 *   3. contributions: an accepted contribution attested on-chain
 *   4. agents: on-chain budget policy; the program rejects overspend, oversized
 *      tasks and replayed task ids; dormancy is mirrored
 *
 * Run against a validator with the current .so deployed (see docs/network.md).
 * Uses a per-run nonce so it can be re-run against the same validator.
 */

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const SYSTEM_PROGRAM = "11111111111111111111111111111111";

function flag(name: string): string | undefined {
  const found = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.split("=").slice(1).join("=") : undefined;
}

function flip(hexValue: string): string {
  const first = hexValue[0] === "0" ? "1" : "0";
  return `${first}${hexValue.slice(1)}`;
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "..");
  const rpcUrl = flag("rpc") ?? process.env.MINDIT_ANCHOR_RPC_URL ?? "http://127.0.0.1:8899";
  const programId = process.env.MINDIT_ANCHOR_PROGRAM_ID ?? "wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2";
  const payerPath = process.env.MINDIT_ANCHOR_PAYER_KEYPAIR ?? flag("payer");
  if (!payerPath) throw new Error("set MINDIT_ANCHOR_PAYER_KEYPAIR (or --payer=) to a funded local keypair json");
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(payerPath, "utf8")) as number[]));
  const dataDir = resolve(flag("data-dir") ?? join(root, ".mindit-protocol"));
  const owner = payer.publicKey.toBase58();
  const nonce = Date.now().toString(36);
  const client = new AnchorChainClient({ rpcUrl, programId, payer });
  console.log(`cluster ${rpcUrl} · program ${programId} · payer ${owner} · nonce ${nonce}`);

  const { rmSync } = await import("node:fs");
  rmSync(dataDir, { recursive: true, force: true });
  const network = new MinditNetwork({ dataDir, loraRunner: null, anchor: client });

  const checks: Record<string, boolean> = {};
  const fail = (message: string) => {
    console.error(`\nFAILED: ${message}`);
    process.exit(1);
  };
  const assert = (name: string, value: boolean, detail?: unknown) => {
    checks[name] = value;
    console.log(`${value ? "PASS" : "FAIL"} ${name}${value || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  };

  // ---------- 1. models (existing register + verify path) ----------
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
    createdBy: "protocol-e2e",
  });
  const run = await network.runExperiment(spec.id);
  if (run.status !== "completed" || !run.resultModelKey) fail(`tiny-lm run failed: ${run.error}`);
  const child = network.registry.get(run.resultModelKey);
  const childVerified = await network.verifyModel(child.key);
  if (!childVerified.verification.ok) fail("local child verification failed");
  const modelSnap = await network.snapshot();
  const childMirror = modelSnap.anchor.mirror.find((item) => item.modelKey === child.key);
  assert("models: base + child mirrored on-chain and attested", Boolean(modelSnap.anchor.mirror.find((m) => m.modelKey === base.model.key && m.verified && !m.error) && childMirror?.verified && !childMirror.error), modelSnap.anchor.mirror);

  // ---------- 2. settlements: Merkle-committed batches on-chain ----------
  network.topUp("demo-user", 1_000_000, "protocol:topup:1");
  const usage1 = network.recordSimulatedUsage({ userId: "demo-user", modelKey: child.key, amountMicros: 10_000, idempotencyKey: "protocol:usage:1", ref: "protocol-e2e" });
  const usage2 = network.recordSimulatedUsage({ userId: "demo-user", modelKey: child.key, amountMicros: 25_000, idempotencyKey: "protocol:usage:2", ref: "protocol-e2e" });
  const headBefore = await client.getSettlementHead();
  const batch1Id = `protocol-${nonce}-batch-1`;
  const settled1 = network.settle(batch1Id);
  const snap1 = await network.snapshot();
  const record1 = snap1.anchor.batches.find((item) => item.batchId === batch1Id);
  const onchain1 = record1?.batchAddress ? await client.getBatch(record1.batchAddress) : null;
  const localTree1 = batchReceipts(network.ledger.transactions(), settled1.batch);
  assert("settlement: batch 1 mirrored and verified on-chain", Boolean(record1 && record1.verified && !record1.error && record1.signature && record1.signature !== "existing-account"), record1);
  assert("settlement: on-chain merkle root equals locally rebuilt root", Boolean(onchain1 && record1 && onchain1.merkleRoot === localTree1.root && onchain1.merkleRoot === record1.merkleRoot), { onchain: onchain1?.merkleRoot, local: localTree1.root });
  assert(
    "settlement: on-chain batch matches ledger totals and hashes",
    Boolean(
      onchain1 &&
        record1 &&
        onchain1.batchHash === settled1.batch.hash &&
        onchain1.batchIdHash === sha256Bytes(batch1Id).toString("hex") &&
        onchain1.receiptCount === 2 &&
        onchain1.usageMicros === 35_000 &&
        onchain1.creatorMicros === 7_000 &&
        onchain1.treasuryMicros === 28_000 &&
        onchain1.authority === owner,
    ),
    onchain1,
  );
  assert(
    "settlement: batch 1 links to previous head",
    Boolean(
      onchain1 &&
        onchain1.prevBatch === (headBefore?.lastBatch ?? SYSTEM_PROGRAM) &&
        onchain1.sequence === (headBefore?.batchCount ?? 0) + 1,
    ),
    { prev: onchain1?.prevBatch, expectedPrev: headBefore?.lastBatch ?? SYSTEM_PROGRAM, sequence: onchain1?.sequence },
  );
  const headAfter1 = await client.getSettlementHead();
  assert(
    "settlement: head advances (count, last batch, cumulative totals)",
    Boolean(
      headAfter1 &&
        onchain1 &&
        headAfter1.batchCount === onchain1.sequence &&
        headAfter1.lastBatch === onchain1.address &&
        headAfter1.totalUsageMicros === (headBefore?.totalUsageMicros ?? 0) + 35_000 &&
        headAfter1.totalCreatorMicros === (headBefore?.totalCreatorMicros ?? 0) + 7_000 &&
        headAfter1.totalTreasuryMicros === (headBefore?.totalTreasuryMicros ?? 0) + 28_000,
    ),
    headAfter1,
  );

  // receipts: inclusion proofs for both usage transactions
  const proof1 = await network.receiptProof(batch1Id, usage1.transaction.id);
  const proof2 = await network.receiptProof(batch1Id, usage2.transaction.id);
  assert(
    "receipt: proof verifies locally and against the on-chain root",
    proof1.verified && proof1.anchor.rootMatches === true && proof1.anchor.onchainRoot === onchain1?.merkleRoot && proof2.verified && proof2.root === proof1.root && proof1.count === 2,
    { proof1: { verified: proof1.verified, rootMatches: proof1.anchor.rootMatches, count: proof1.count }, proof2: proof2.verified },
  );
  assert(
    "receipt: leaf commits to the charged amount and creator share",
    proof1.receipt.chargeMicros === 10_000 && proof1.receipt.creatorMicros === 2_000 && proof1.receipt.treasuryMicros === 8_000 && proof1.receipt.modelId === child.key && proof1.receipt.txHash === usage1.transaction.hash,
    proof1.receipt,
  );
  assert(
    "receipt: tampered receipt falls out of the tree",
    !verifyReceiptProof({ ...proof1.receipt, chargeMicros: 1 }, { leaf: proof1.leaf, index: proof1.index, count: proof1.count, proof: proof1.proof, root: proof1.root }) &&
      !verifyMerkleProof({ leaf: proof1.leaf, index: proof1.index, count: proof1.count, proof: proof1.proof.map(flip), root: proof1.root }) &&
      !verifyMerkleProof({ leaf: flip(proof1.leaf), index: proof1.index, count: proof1.count, proof: proof1.proof, root: proof1.root }),
  );

  // second batch: a 1-receipt tree; links to batch 1
  network.recordSimulatedUsage({ userId: "demo-user", modelKey: child.key, amountMicros: 5_000, idempotencyKey: "protocol:usage:3", ref: "protocol-e2e" });
  const batch2Id = `protocol-${nonce}-batch-2`;
  network.settle(batch2Id);
  const snap2 = await network.snapshot();
  const record2 = snap2.anchor.batches.find((item) => item.batchId === batch2Id);
  const onchain2 = record2?.batchAddress ? await client.getBatch(record2.batchAddress) : null;
  assert("settlement: batch 2 (single receipt) mirrored and linked to batch 1", Boolean(record2?.verified && onchain2 && onchain2.prevBatch === onchain1?.address && onchain2.sequence === (onchain1?.sequence ?? 0) + 1 && onchain2.receiptCount === 1 && onchain2.usageMicros === 5_000), onchain2);
  const proofBatch2 = await network.receiptProof(batch2Id);
  assert("receipt: single-leaf tree root equals the leaf", proofBatch2.verified && proofBatch2.proof.length === 0 && proofBatch2.root === proofBatch2.leaf && proofBatch2.anchor.rootMatches === true, { count: proofBatch2.count, proof: proofBatch2.proof.length });

  // ---------- 3. contribution attestation ----------
  const contribution = network.submitContribution({
    kind: "knowledge",
    author: `protocol-tester-${nonce}`,
    content: `A PDA on Solana is derived from optional seeds, a program id and a bump (protocol check ${nonce}).`,
  });
  network.validateContribution(contribution.id);
  const accepted = await network.acceptContribution(contribution.id, { collectionId: collection.id, reviewer: "protocol-e2e", note: "protocol v2 e2e" });
  const snap3 = await network.snapshot();
  const attestationRecord = snap3.anchor.attestations.find((item) => item.contributionId === contribution.id);
  const expectedAttestation = attestationPda(client.programId, contribution.id, payer.publicKey).toBase58();
  const onchainAttestation = attestationRecord?.attestationAddress ? await client.getAttestation(attestationRecord.attestationAddress) : null;
  const datasetHash = sha256(accepted.manifestCid);
  assert("contribution: accepted contribution attested on-chain", Boolean(attestationRecord?.verified && !attestationRecord.error && attestationRecord.attestationAddress === expectedAttestation && attestationRecord.signature && attestationRecord.signature !== "existing-account"), attestationRecord);
  assert(
    "contribution: on-chain attestation binds content, author, dataset and reward",
    Boolean(
      onchainAttestation &&
        onchainAttestation.contributionIdHash === sha256Bytes(contribution.id).toString("hex") &&
        onchainAttestation.authorHash === sha256Bytes(`protocol-tester-${nonce}`).toString("hex") &&
        onchainAttestation.contentHash === accepted.contribution.contentHash &&
        onchainAttestation.normalizedHash === accepted.contribution.normalizedHash &&
        onchainAttestation.datasetHash === datasetHash &&
        onchainAttestation.rewardMicros === 50_000 &&
        onchainAttestation.kind === "knowledge" &&
        onchainAttestation.attester === owner,
    ),
    onchainAttestation,
  );
  const attestations = await client.listAttestations();
  assert("contribution: attestation listed from the program", attestations.some((item) => item.address === expectedAttestation && item.contentHash === accepted.contribution.contentHash));

  // ---------- 4. agent budget policies ----------
  const agent = network.registerAgent({
    name: `atlas-e2e-${nonce}`,
    role: "dataset courier",
    modelKey: child.key,
    budgetUsd: 0.5,
    owner: "protocol-tester",
  });
  const snap4 = await network.snapshot();
  const agentRecord0 = snap4.anchor.agents.find((item) => item.agentId === agent.id);
  const expectedPolicy = agentPolicyPda(client.programId, agent.id).toBase58();
  const policy0 = agentRecord0?.policyAddress ? await client.getAgentPolicy(agentRecord0.policyAddress) : null;
  assert("agent: policy registered on-chain", Boolean(agentRecord0?.verified && !agentRecord0.error && agentRecord0.policyAddress === expectedPolicy && agentRecord0.registerSignature && agentRecord0.registerSignature !== "existing-account"), agentRecord0);
  assert(
    "agent: policy stores authority, budget, per-task cap and model binding",
    Boolean(
      policy0 &&
        policy0.authority === owner &&
        policy0.agentIdHash === sha256Bytes(agent.id).toString("hex") &&
        policy0.modelKeyHash === sha256Bytes(child.key).toString("hex") &&
        policy0.budgetMicros === 500_000 &&
        policy0.maxTaskMicros === 500_000 &&
        policy0.spentMicros === 0 &&
        policy0.status === "active",
    ),
    policy0,
  );

  const task1 = network.runAgentTask(agent.id, { kind: "inference", title: "summarise dataset v2", costMicros: 1_000 });
  const snap5 = await network.snapshot();
  const agentRecord1 = snap5.anchor.agents.find((item) => item.agentId === agent.id);
  const task1Receipt = await client.getAgentTask(expectedPolicy, task1.task.id);
  assert(
    "agent: task recorded on-chain and budget debited",
    Boolean(agentRecord1?.verified && agentRecord1.onchainSpentMicros === 1_000 && agentRecord1.onchainTasksCompleted === 1 && task1Receipt && task1Receipt.costMicros === 1_000 && task1Receipt.success === true && task1Receipt.agent === expectedPolicy && task1Receipt.address === agentTaskPda(client.programId, new PublicKey(expectedPolicy), task1.task.id).toBase58() && agentRecord1.taskSignatures[task1.task.id]),
    { record: agentRecord1, receipt: task1Receipt },
  );

  network.runAgentTask(agent.id, { kind: "inference", title: "tag eval examples", costMicros: 2_000 });
  const snap6 = await network.snapshot();
  const agentRecord2 = snap6.anchor.agents.find((item) => item.agentId === agent.id);
  assert("agent: second task debits to 3000 µ$ on-chain", Boolean(agentRecord2?.verified && agentRecord2.onchainSpentMicros === 3_000 && agentRecord2.onchainTasksCompleted === 2), agentRecord2);

  async function expectProgramRejection(label: string, run: () => Promise<unknown>, pattern: RegExp) {
    try {
      await run();
      assert(label, false, "transaction unexpectedly succeeded");
      return;
    } catch (error) {
      const err = error as { message?: string; logs?: string[]; transactionError?: unknown; transactionMessage?: string };
      const text = [err.message ?? String(error), err.transactionMessage ?? "", ...(err.logs ?? [])].join("\n");
      assert(label, pattern.test(text), text.slice(0, 400));
    }
  }

  // program-enforced negative checks: a compromised coordinator cannot overspend
  await expectProgramRejection(
    "agent: program rejects a task that would exceed the total budget",
    () => client.recordAgentTask({ agentId: agent.id, taskId: `overspend-total-${nonce}`, costMicros: 497_001, success: true }),
    /BudgetExceeded|would exceed the on-chain budget/i,
  );
  await expectProgramRejection(
    "agent: program rejects a task above the per-task cap",
    () => client.recordAgentTask({ agentId: agent.id, taskId: `overspend-task-${nonce}`, costMicros: 500_001, success: true }),
    /TaskExceedsMax|exceeds the per-task cap/i,
  );
  await expectProgramRejection(
    "agent: program rejects replaying an already recorded task id",
    () => client.recordAgentTask({ agentId: agent.id, taskId: task1.task.id, costMicros: 1_000, success: true }),
    /already in use|already been initialized|custom program error/i,
  );
  const policyAfterRejections = await client.getAgentPolicy(expectedPolicy);
  assert(
    "agent: rejected attempts left on-chain spend untouched",
    Boolean(policyAfterRejections && policyAfterRejections.spentMicros === 3_000 && policyAfterRejections.tasksCompleted === 2 && policyAfterRejections.tasksFailed === 0),
    policyAfterRejections,
  );

  // a task the local sandbox refuses (cost > remaining) → failed on-chain receipt, then dormancy
  const failedTask = network.runAgentTask(agent.id, { kind: "inference", title: "too expensive", costMicros: 600_000 });
  const snap7 = await network.snapshot();
  const agentRecord3 = snap7.anchor.agents.find((item) => item.agentId === agent.id);
  const policyDormant = await client.getAgentPolicy(expectedPolicy);
  const failedReceipt = await client.getAgentTask(expectedPolicy, failedTask.task.id);
  assert(
    "agent: failed task + dormancy mirrored on-chain",
    Boolean(
      agentRecord3?.verified &&
        agentRecord3.onchainSpentMicros === 3_000 &&
        agentRecord3.onchainTasksCompleted === 2 &&
        agentRecord3.onchainTasksFailed === 1 &&
        agentRecord3.onchainStatus === "dormant" &&
        agentRecord3.statusSignature &&
        policyDormant?.status === "dormant" &&
        failedReceipt &&
        failedReceipt.success === false &&
        failedReceipt.costMicros === 0,
    ),
    { record: agentRecord3, policy: policyDormant },
  );
  await expectProgramRejection(
    "agent: dormant policy rejects further tasks on-chain",
    () => client.recordAgentTask({ agentId: agent.id, taskId: `while-dormant-${nonce}`, costMicros: 1, success: true }),
    /AgentNotActive|not active/i,
  );

  network.reactivateAgent(agent.id);
  const snap8 = await network.snapshot();
  const agentRecord4 = snap8.anchor.agents.find((item) => item.agentId === agent.id);
  assert("agent: reactivation mirrored on-chain", Boolean(agentRecord4?.verified && agentRecord4.onchainStatus === "active"), agentRecord4);
  network.runAgentTask(agent.id, { kind: "maintenance", title: "refresh local indexes" });
  const snap9 = await network.snapshot();
  const agentRecord5 = snap9.anchor.agents.find((item) => item.agentId === agent.id);
  assert("agent: maintenance task (0 µ$) completes and is recorded", Boolean(agentRecord5?.verified && agentRecord5.onchainSpentMicros === 3_000 && agentRecord5.onchainTasksCompleted === 3), agentRecord5);

  // ---------- program account listings + explorer summary ----------
  const allBatches = await client.listBatches();
  const allPolicies = await client.listAgentPolicies();
  const allTasks = await client.listAgentTasks();
  assert("index: program lists include both batches, the policy and its task receipts", Boolean(allBatches.some((b) => b.address === onchain1?.address) && allBatches.some((b) => b.address === onchain2?.address) && allPolicies.some((p) => p.address === expectedPolicy) && allTasks.filter((t) => t.agent === expectedPolicy).length === 4), { batches: allBatches.length, policies: allPolicies.length, tasks: allTasks.length });
  const headFinal = await client.getSettlementHead();
  assert("index: settlement head remains consistent", Boolean(headFinal && headFinal.lastBatch === onchain2?.address && headFinal.batchCount === onchain2?.sequence), headFinal);

  const failed = Object.entries(checks).filter(([, value]) => !value);
  console.log(`\nsummary: ${Object.keys(checks).length - failed.length}/${Object.keys(checks).length} checks passed`);
  console.log(JSON.stringify({
    models: { base: base.model.key, child: child.key, childArtifactRoot: artifactRootOf(child.artifactCids).slice(0, 16) },
    settlement: {
      head: settlementHeadPda(client.programId).toBase58(),
      batches: [record1, record2].map((r) => ({ batchId: r?.batchId, address: r?.batchAddress, signature: r?.signature, root: r?.merkleRoot?.slice(0, 16), sequence: r?.sequence })),
    },
    attestation: { address: attestationRecord?.attestationAddress, signature: attestationRecord?.signature },
    agent: { policy: expectedPolicy, registerSignature: agentRecord0?.registerSignature, statusSignature: agentRecord3?.statusSignature, spentMicros: agentRecord5?.onchainSpentMicros },
  }, null, 2));
  if (failed.length > 0) fail(`checks failed: ${failed.map(([name]) => name).join(", ")}`);
  console.log("\nOK — settlements, receipts, contribution attestations and agent budgets are live on the local validator.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
