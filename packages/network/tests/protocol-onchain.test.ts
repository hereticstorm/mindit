import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_POLICY_SIZE,
  AGENT_TASK_RECEIPT_SIZE,
  CONTRIBUTION_ATTESTATION_SIZE,
  SETTLEMENT_BATCH_SIZE,
  SETTLEMENT_HEAD_SIZE,
  MinditNetwork,
  agentPolicyPda,
  agentTaskPda,
  anchorAddressFor,
  anchorDiscriminator,
  attestationPda,
  batchPda,
  batchReceipts,
  buildReceiptTree,
  decodeAgentPolicy,
  decodeAgentTaskReceipt,
  decodeContributionAttestation,
  decodeSettlementBatch,
  decodeSettlementHead,
  encodeAttestContributionArgs,
  encodeRecordAgentTaskArgs,
  encodeRegisterAgentArgs,
  encodeSetAgentStatusData,
  encodeSettleBatchArgs,
  merkleProofForLeaf,
  modelPda,
  receiptLeaf,
  registryPda,
  settlementHeadPda,
  sha256Bytes,
  usageReceiptFromTransaction,
  verifyMerkleProof,
  verifyReceiptProof,
  type AnchorAgentPolicy,
  type AnchorAgentTaskReceipt,
  type AnchorChainClient,
  type AnchorContributionAttestation,
  type AnchorModelAccount,
  type AnchorRegisterInput,
  type AnchorSettlementBatch,
  type AnchorSettlementHead,
  type ReceiptProofResult,
} from "../src";

const dirs: string[] = [];
async function freshDir() {
  const dir = await mkdtemp(join(tmpdir(), "mindit-protocol-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const sha256Hex = (value: string) => sha256Bytes(value).toString("hex");

function flipHex(value: string): string {
  return `${value[0] === "0" ? "1" : "0"}${value.slice(1)}`;
}

// ---------------------------------------------------------------------------
// Merkle receipt tree
// ---------------------------------------------------------------------------

describe("receipt Merkle tree", () => {
  it("produces valid inclusion proofs for every leaf across odd and even tree sizes", () => {
    for (let size = 1; size <= 12; size += 1) {
      const leaves = Array.from({ length: size }, (_, index) => sha256Hex(`receipt-${size}-${index}`));
      const tree = buildReceiptTree(leaves);
      expect(tree.count).toBe(size);
      expect(tree.root).toMatch(/^[0-9a-f]{64}$/);
      for (const leaf of leaves) {
        const proof = merkleProofForLeaf(tree, leaf);
        expect(proof).not.toBeNull();
        expect(verifyMerkleProof(proof!)).toBe(true);
        // tampered leaf, tampered root, tampered sibling and truncated proof must fail
        expect(verifyMerkleProof({ ...proof!, leaf: flipHex(leaf) })).toBe(false);
        expect(verifyMerkleProof({ ...proof!, root: flipHex(proof!.root) })).toBe(false);
        if (proof!.proof.length > 0) {
          expect(verifyMerkleProof({ ...proof!, proof: [flipHex(proof!.proof[0]!), ...proof!.proof.slice(1)] })).toBe(false);
          expect(verifyMerkleProof({ ...proof!, proof: proof!.proof.slice(0, -1) })).toBe(false);
        }
        expect(verifyMerkleProof({ ...proof!, proof: [...proof!.proof, sha256Hex("extra")] })).toBe(false);
      }
    }
  });

  it("is order independent and rejects empty trees, bad indexes and duplicate-free lookups", () => {
    const leaves = [sha256Hex("a"), sha256Hex("b"), sha256Hex("c")];
    expect(buildReceiptTree(leaves).root).toBe(buildReceiptTree([...leaves].reverse()).root);
    expect(buildReceiptTree([...leaves].reverse()).leaves).toEqual(buildReceiptTree(leaves).leaves);
    expect(() => buildReceiptTree([])).toThrow();
    const tree = buildReceiptTree(leaves);
    expect(merkleProofForLeaf(tree, sha256Hex("missing"))).toBeNull();
    expect(verifyMerkleProof({ leaf: leaves[0]!, index: 3, count: 3, proof: [], root: tree.root })).toBe(false);
    expect(verifyMerkleProof({ leaf: leaves[0]!, index: 0, count: 0, proof: [], root: tree.root })).toBe(false);
    expect(verifyMerkleProof({ leaf: "not-hex", index: 0, count: 1, proof: [], root: tree.root })).toBe(false);
    // single-leaf tree: root === leaf, empty proof
    expect(tree.count).toBe(3);
    const single = buildReceiptTree([leaves[0]!]);
    expect(single.root).toBe(leaves[0]);
    expect(merkleProofForLeaf(single, leaves[0]!)?.proof).toEqual([]);
  });

  it("builds canonical usage receipts from ledger transactions", () => {
    const receipt = {
      v: 1 as const,
      txHash: sha256Hex("tx"),
      idempotencyKey: "infer:1",
      userId: "demo-user",
      modelId: "mindit-tiny@0.1.0",
      chargeMicros: 10_000,
      creatorMicros: 2_000,
      treasuryMicros: 8_000,
      ref: "req-1",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const leaf = receiptLeaf(receipt);
    expect(leaf).toBe(receiptLeaf({ ...receipt }));
    expect(leaf).not.toBe(receiptLeaf({ ...receipt, chargeMicros: 1 }));
    expect(leaf).not.toBe(receiptLeaf({ ...receipt, modelId: null }));
    expect(() => receiptLeaf({ ...receipt, v: 2 as unknown as 1 })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Anchor encoders / decoders (layout must match programs/models/src/lib.rs)
// ---------------------------------------------------------------------------

function accountBytes(name: string, size: number, write: (buffer: Buffer, offset: number) => void): Buffer {
  const buffer = Buffer.alloc(8 + size);
  sha256Bytes(`account:${name}`).subarray(0, 8).copy(buffer, 0);
  write(buffer, 8);
  return buffer;
}

const PUBKEY = new PublicKey("wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2");

describe("anchor protocol v2 layout", () => {
  it("derives deterministic PDAs", () => {
    expect(settlementHeadPda(PUBKEY).toBase58()).toBe(settlementHeadPda(PUBKEY).toBase58());
    expect(batchPda(PUBKEY, "batch-1").toBase58()).toBe(batchPda(PUBKEY, "batch-1").toBase58());
    expect(batchPda(PUBKEY, "batch-1").toBase58()).not.toBe(batchPda(PUBKEY, "batch-2").toBase58());
    const attester = Keypair.generate().publicKey;
    const other = Keypair.generate().publicKey;
    expect(attestationPda(PUBKEY, "ctb_1", attester).toBase58()).not.toBe(attestationPda(PUBKEY, "ctb_1", other).toBase58());
    expect(agentPolicyPda(PUBKEY, "agt_1").toBase58()).toBe(agentPolicyPda(PUBKEY, "agt_1").toBase58());
    expect(agentTaskPda(PUBKEY, agentPolicyPda(PUBKEY, "agt_1"), "tsk_1").toBase58()).toBe(
      agentTaskPda(PUBKEY, agentPolicyPda(PUBKEY, "agt_1"), "tsk_1").toBase58(),
    );
  });

  it("encodes instruction args with the right discriminators and sizes", () => {
    const settle = encodeSettleBatchArgs({
      batchId: "batch-1",
      batchHash: sha256Hex("hash"),
      merkleRoot: sha256Hex("root"),
      receiptCount: 2,
      usageMicros: 35_000,
      creatorMicros: 7_000,
      treasuryMicros: 28_000,
      periodStart: 1_700_000_000,
      periodEnd: 1_700_000_060,
    });
    expect(settle.length).toBe(8 + 32 * 3 + 4 + 8 * 3 + 8 * 2);
    expect(settle.subarray(0, 8).equals(anchorDiscriminator("settle_batch"))).toBe(true);
    expect(settle.subarray(8, 40).toString("hex")).toBe(sha256Hex("batch-1"));
    expect(settle.readUInt32LE(8 + 96)).toBe(2);
    expect(settle.readBigUInt64LE(8 + 96 + 4)).toBe(35_000n);
    expect(settle.readBigInt64LE(8 + 96 + 4 + 24)).toBe(1_700_000_000n);

    const attest = encodeAttestContributionArgs({
      contributionId: "ctb_1",
      author: "alice",
      kind: "knowledge",
      contentHash: sha256Hex("content"),
      normalizedHash: sha256Hex("norm"),
      datasetHash: sha256Hex("dataset"),
      rewardMicros: 50_000,
    });
    expect(attest.length).toBe(8 + 32 * 5 + 8 + 1);
    expect(attest.subarray(0, 8).equals(anchorDiscriminator("attest_contribution"))).toBe(true);
    expect(attest.subarray(8, 40).toString("hex")).toBe(sha256Hex("ctb_1"));
    expect(attest.subarray(8 + 32, 8 + 64).toString("hex")).toBe(sha256Hex("alice"));
    expect(attest.readBigUInt64LE(8 + 32 * 5)).toBe(50_000n);
    expect(attest.readUInt8(8 + 32 * 5 + 8)).toBe(5);
    expect(() => encodeAttestContributionArgs({ contributionId: "x", author: "a", kind: "nope", contentHash: sha256Hex("a"), normalizedHash: sha256Hex("b"), datasetHash: sha256Hex("c"), rewardMicros: 0 })).toThrow();

    const withModel = encodeRegisterAgentArgs({ agentId: "agt_1", modelKey: "mindit-tiny@0.1.0", budgetMicros: 500_000, maxTaskMicros: 500_000 });
    const withoutModel = encodeRegisterAgentArgs({ agentId: "agt_1", modelKey: null, budgetMicros: 500_000, maxTaskMicros: 500_000 });
    expect(withModel.subarray(0, 8).equals(anchorDiscriminator("register_agent"))).toBe(true);
    expect(withModel.length - withoutModel.length).toBe(32);
    expect(withModel.readUInt8(8 + 32)).toBe(1);
    expect(withoutModel.readUInt8(8 + 32)).toBe(0);
    expect(withModel.subarray(8 + 33, 8 + 65).toString("hex")).toBe(sha256Hex("mindit-tiny@0.1.0"));

    const task = encodeRecordAgentTaskArgs({ taskId: "tsk_1", costMicros: 1_000, success: true });
    expect(task.length).toBe(8 + 32 + 8 + 1);
    expect(task.readBigUInt64LE(8 + 32)).toBe(1_000n);
    expect(task.readUInt8(8 + 40)).toBe(1);

    expect(encodeSetAgentStatusData("dormant").readUInt8(8)).toBe(1);
    expect(encodeSetAgentStatusData("active").readUInt8(8)).toBe(0);
    expect(() => encodeSetAgentStatusData("sleeping" as never)).toThrow();
    expect(() => encodeSettleBatchArgs({ batchId: "b", batchHash: "short", merkleRoot: sha256Hex("r"), receiptCount: 1, usageMicros: 0, creatorMicros: 0, treasuryMicros: 0, periodStart: 0, periodEnd: 0 })).toThrow();
  });

  it("decodes settlement head and batch accounts by layout", () => {
    const headBytes = accountBytes("SettlementHead", SETTLEMENT_HEAD_SIZE, (buffer, offset) => {
      buffer.writeUInt8(1, offset);
      buffer.writeUInt8(255, offset + 1);
      PUBKEY.toBuffer().copy(buffer, offset +2);
      buffer.writeBigUInt64LE(7n, offset + 34);
      Keypair.generate().publicKey.toBuffer().copy(buffer, offset + 42);
      buffer.writeBigUInt64LE(35_000n, offset + 74);
      buffer.writeBigUInt64LE(7_000n, offset + 82);
      buffer.writeBigUInt64LE(28_000n, offset + 90);
    });
    expect(headBytes.length).toBe(8 + 130);
    const head = decodeSettlementHead("head111", headBytes);
    expect(head).toMatchObject({ address: "head111", layoutVersion: 1, authority: PUBKEY.toBase58(), batchCount: 7, totalUsageMicros: 35_000, totalCreatorMicros: 7_000, totalTreasuryMicros: 28_000 });
    expect(head.lastBatch).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);

    const prev = Keypair.generate().publicKey;
    const batchBytes = accountBytes("SettlementBatch", SETTLEMENT_BATCH_SIZE, (buffer, offset) => {
      buffer.writeUInt8(1, offset);
      buffer.writeUInt8(254, offset + 1);
      PUBKEY.toBuffer().copy(buffer, offset + 2);
      Buffer.from(sha256Hex("batch-1"), "hex").copy(buffer, offset + 34);
      Buffer.from(sha256Hex("hash"), "hex").copy(buffer, offset + 66);
      Buffer.from(sha256Hex("root"), "hex").copy(buffer, offset + 98);
      buffer.writeUInt32LE(2, offset + 130);
      buffer.writeBigUInt64LE(35_000n, offset + 134);
      buffer.writeBigUInt64LE(7_000n, offset + 142);
      buffer.writeBigUInt64LE(28_000n, offset + 150);
      prev.toBuffer().copy(buffer, offset + 158);
      buffer.writeBigUInt64LE(3n, offset + 190);
      buffer.writeBigInt64LE(1_700_000_000n, offset + 198);
      buffer.writeBigInt64LE(1_700_000_060n, offset + 206);
      buffer.writeBigInt64LE(1_700_000_100n, offset + 214);
    });
    expect(batchBytes.length).toBe(8 + 254);
    const batch = decodeSettlementBatch("batch111", batchBytes);
    expect(batch).toMatchObject({
      address: "batch111",
      layoutVersion: 1,
      authority: PUBKEY.toBase58(),
      batchIdHash: sha256Hex("batch-1"),
      batchHash: sha256Hex("hash"),
      merkleRoot: sha256Hex("root"),
      receiptCount: 2,
      usageMicros: 35_000,
      creatorMicros: 7_000,
      treasuryMicros: 28_000,
      prevBatch: prev.toBase58(),
      sequence: 3,
      periodStart: 1_700_000_000,
      periodEnd: 1_700_000_060,
      settledAt: 1_700_000_100,
    });

    // wrong discriminator / short buffer / unknown layout version are rejected
    expect(() => decodeSettlementBatch("x", headBytes)).toThrow();
    expect(() => decodeSettlementHead("x", headBytes.subarray(0, 40))).toThrow();
    const future = Buffer.from(headBytes);
    future.writeUInt8(2, 8);
    expect(() => decodeSettlementHead("x", future)).toThrow(/layout version/);
  });

  it("decodes contribution attestations, agent policies and task receipts", () => {
    const attestationBytes = accountBytes("ContributionAttestation", CONTRIBUTION_ATTESTATION_SIZE, (buffer, offset) => {
      buffer.writeUInt8(1, offset);
      buffer.writeUInt8(253, offset + 1);
      PUBKEY.toBuffer().copy(buffer, offset + 2);
      Buffer.from(sha256Hex("ctb_1"), "hex").copy(buffer, offset + 34);
      Buffer.from(sha256Hex("author"), "hex").copy(buffer, offset + 66);
      Buffer.from(sha256Hex("content"), "hex").copy(buffer, offset + 98);
      Buffer.from(sha256Hex("norm"), "hex").copy(buffer, offset + 130);
      Buffer.from(sha256Hex("dataset"), "hex").copy(buffer, offset + 162);
      buffer.writeBigUInt64LE(50_000n, offset + 194);
      buffer.writeUInt8(5, offset + 202);
      buffer.writeBigInt64LE(1_700_000_000n, offset + 203);
    });
    expect(attestationBytes.length).toBe(8 + 243);
    const attestation = decodeContributionAttestation("att111", attestationBytes);
    expect(attestation).toMatchObject({ address: "att111", attester: PUBKEY.toBase58(), contributionIdHash: sha256Hex("ctb_1"), contentHash: sha256Hex("content"), normalizedHash: sha256Hex("norm"), datasetHash: sha256Hex("dataset"), rewardMicros: 50_000, kind: "knowledge", attestedAt: 1_700_000_000 });

    const policyBytes = accountBytes("AgentPolicy", AGENT_POLICY_SIZE, (buffer, offset) => {
      buffer.writeUInt8(1, offset);
      buffer.writeUInt8(254, offset + 1);
      PUBKEY.toBuffer().copy(buffer, offset + 2);
      Buffer.from(sha256Hex("agt_1"), "hex").copy(buffer, offset + 34);
      buffer.writeUInt8(1, offset + 66);
      Buffer.from(sha256Hex("model"), "hex").copy(buffer, offset + 67);
      buffer.writeBigUInt64LE(500_000n, offset + 99);
      buffer.writeBigUInt64LE(3_000n, offset + 107);
      buffer.writeBigUInt64LE(500_000n, offset + 115);
      buffer.writeUInt32LE(2, offset + 123);
      buffer.writeUInt32LE(1, offset + 127);
      buffer.writeUInt8(1, offset + 131);
      buffer.writeBigInt64LE(1_700_000_000n, offset + 132);
      buffer.writeBigInt64LE(1_700_000_500n, offset + 140);
    });
    expect(policyBytes.length).toBe(8 + 180);
    const policy = decodeAgentPolicy("pol111", policyBytes);
    expect(policy).toMatchObject({ address: "pol111", authority: PUBKEY.toBase58(), agentIdHash: sha256Hex("agt_1"), modelKeyHash: sha256Hex("model"), budgetMicros: 500_000, spentMicros: 3_000, maxTaskMicros: 500_000, tasksCompleted: 2, tasksFailed: 1, status: "dormant", createdAt: 1_700_000_000, updatedAt: 1_700_000_500 });
    // Option<[u8; 32]> = None drops the 32-byte payload, so later fields shift left
    const noModelBytes = accountBytes("AgentPolicy", AGENT_POLICY_SIZE, (buffer, offset) => {
      buffer.writeUInt8(1, offset);
      buffer.writeUInt8(254, offset + 1);
      PUBKEY.toBuffer().copy(buffer, offset + 2);
      Buffer.from(sha256Hex("agt_1"), "hex").copy(buffer, offset + 34);
      buffer.writeUInt8(0, offset + 66);
      buffer.writeBigUInt64LE(500_000n, offset + 67);
      buffer.writeBigUInt64LE(0n, offset + 75);
      buffer.writeBigUInt64LE(500_000n, offset + 83);
      buffer.writeUInt32LE(0, offset + 91);
      buffer.writeUInt32LE(0, offset + 95);
      buffer.writeUInt8(0, offset + 99);
      buffer.writeBigInt64LE(1_700_000_000n, offset + 100);
      buffer.writeBigInt64LE(1_700_000_000n, offset + 108);
    });
    expect(decodeAgentPolicy("pol111", noModelBytes)).toMatchObject({ modelKeyHash: null, budgetMicros: 500_000, spentMicros: 0, maxTaskMicros: 500_000, status: "active" });

    const taskBytes = accountBytes("AgentTaskReceipt", AGENT_TASK_RECEIPT_SIZE, (buffer, offset) => {
      buffer.writeUInt8(1, offset);
      buffer.writeUInt8(255, offset + 1);
      PUBKEY.toBuffer().copy(buffer, offset + 2);
      Buffer.from(sha256Hex("tsk_1"), "hex").copy(buffer, offset + 34);
      buffer.writeBigUInt64LE(1_000n, offset + 66);
      buffer.writeUInt8(0, offset + 74);
      buffer.writeBigInt64LE(1_700_000_100n, offset + 75);
    });
    expect(taskBytes.length).toBe(8 + 115);
    expect(decodeAgentTaskReceipt("tsk111", taskBytes)).toMatchObject({ address: "tsk111", agent: PUBKEY.toBase58(), taskIdHash: sha256Hex("tsk_1"), costMicros: 1_000, success: false, completedAt: 1_700_000_100 });
  });
});

// ---------------------------------------------------------------------------
// Offline (no anchor) settlement proofs
// ---------------------------------------------------------------------------

describe("receipt proofs without an anchor cluster", () => {
  it("builds proofs from local batches and reports anchor disabled", async () => {
    const dataDir = await freshDir();
    const network = new MinditNetwork({ dataDir, loraRunner: null, anchor: null });
    const base = await network.registerBaseModel({
      id: "mindit-tiny",
      baseModel: "mindit/tiny-lm@base",
      architecture: { type: "tiny-lm", parameters: 3300, contextLength: 4 },
      license: "MIT",
      owner: "unit-owner",
    });
    network.topUp("demo-user", 1_000_000, "unit:topup");
    const u1 = network.recordSimulatedUsage({ userId: "demo-user", modelKey: base.model.key, amountMicros: 10_000, idempotencyKey: "unit:usage:1" });
    const u2 = network.recordSimulatedUsage({ userId: "demo-user", modelKey: base.model.key, amountMicros: 20_000, idempotencyKey: "unit:usage:2" });
    const settled = network.settle("unit-batch-offline");

    const tree = batchReceipts(network.ledger.transactions(), settled.batch);
    expect(tree.count).toBe(2);
    // order of batch.txIds does not change the root
    expect(batchReceipts(network.ledger.transactions(), { ...settled.batch, txIds: [...settled.batch.txIds].reverse() }).root).toBe(tree.root);
    const usageTx = network.ledger.transactions().find((tx) => tx.id === u1.transaction.id)!;
    const receipt = usageReceiptFromTransaction(usageTx);
    expect(receipt).toMatchObject({ chargeMicros: 10_000, creatorMicros: 2_000, treasuryMicros: 8_000, modelId: base.model.key, userId: "demo-user", ref: null });
    expect(receipt.txHash).toBe(u1.transaction.hash);

    const proof = await network.receiptProof("unit-batch-offline", u1.transaction.id);
    expect(proof.verified).toBe(true);
    expect(proof.root).toBe(tree.root);
    expect(proof.count).toBe(2);
    expect(proof.index).toBe(tree.receipts.find((item) => item.txId === u1.transaction.id)!.index);
    expect(verifyReceiptProof(proof.receipt, { leaf: proof.leaf, index: proof.index, count: proof.count, proof: proof.proof, root: proof.root })).toBe(true);
    expect(verifyReceiptProof({ ...proof.receipt, chargeMicros: 1 }, { leaf: proof.leaf, index: proof.index, count: proof.count, proof: proof.proof, root: proof.root })).toBe(false);
    expect(proof.anchor).toEqual({ enabled: false });

    // default txId is the first receipt in tree order
    const defaultProof = await network.receiptProof("unit-batch-offline");
    expect([u1.transaction.id, u2.transaction.id]).toContain(defaultProof.txId);

    await expect(network.receiptProof("missing-batch")).rejects.toThrow(/not found/);
    await expect(network.receiptProof("unit-batch-offline", u2.transaction.id)).resolves.toMatchObject({ verified: true });
    await expect(network.receiptProof("unit-batch-offline", "missing-tx")).rejects.toThrow(/not a usage receipt/);

    const snapshot = await network.snapshot();
    expect(snapshot.anchor).toMatchObject({ enabled: false, batches: [], attestations: [], agents: [] });
  });
});

// ---------------------------------------------------------------------------
// In-process fake of the program: exercises the network mirror + queue logic
// ---------------------------------------------------------------------------

class FakeAnchorProgram {
  readonly programId = PUBKEY;
  readonly payer = Keypair.generate();
  readonly connection = { rpcEndpoint: "fake://local" };
  readonly models = new Map<string, AnchorModelAccount>();
  readonly batches = new Map<string, AnchorSettlementBatch>();
  readonly attestations = new Map<string, AnchorContributionAttestation>();
  readonly policies = new Map<string, AnchorAgentPolicy>();
  readonly tasks = new Map<string, AnchorAgentTaskReceipt>();
  head: AnchorSettlementHead | null = null;

  private now() {
    return Math.floor(Date.now() / 1000);
  }

  async initializeRegistry() {
    return { signature: "fake-registry", address: registryPda(this.programId).toBase58() };
  }

  async registerModel(input: AnchorRegisterInput) {
    const target = anchorAddressFor(this as unknown as AnchorChainClient, { key: input.modelKey, publishedAt: input.publishedAt, owner: input.owner });
    if (this.models.has(target.address)) throw new Error(`Allocate: account Address ${target.address} already in use`);
    const [modelId, version = "0.1.0"] = input.modelKey.split("@");
    this.models.set(target.address, {
      address: target.address,
      layoutVersion: 1,
      owner: input.owner,
      modelIdHash: target.modelIdHash.toString("hex"),
      familyHash: sha256Hex(input.family),
      versionHash: target.versionHash.toString("hex"),
      parent: input.parentAddress ?? null,
      kind: input.kind,
      artifactRoot: "0".repeat(64),
      artifactCount: input.artifactCids.length,
      baseHash: input.baseHash ? sha256Hex(input.baseHash) : null,
      adapterHash: input.adapterCid ? sha256Hex(input.adapterCid) : null,
      datasetHash: input.datasetCid ? sha256Hex(input.datasetCid) : null,
      evalHash: input.evalCid ? sha256Hex(input.evalCid) : null,
      publishedAt: Math.floor(new Date(input.publishedAt).getTime() / 1000),
      verified: false,
      verifiedAt: 0,
      verifiedBy: null,
      metadataUri: "",
      license: input.license ?? "unknown",
      endpoint: "",
      slot: 0,
    });
    void modelId;
    void version;
    return { signature: `fake-register-${this.models.size}`, modelAddress: target.address };
  }

  async verifyModel(input: { owner: string; modelIdHash: Buffer; versionHash: Buffer }) {
    const address = modelPda(this.programId, new PublicKey(input.owner), input.modelIdHash, input.versionHash).toBase58();
    const model = this.models.get(address);
    if (!model) throw new Error(`model account not found: ${address}`);
    this.models.set(address, { ...model, verified: true, verifiedAt: this.now(), verifiedBy: this.payer.publicKey.toBase58() });
    return { signature: `fake-verify-${address.slice(0, 4)}`, modelAddress: address };
  }

  async getModel(address: string) {
    return this.models.get(address) ?? null;
  }

  async initializeSettlementHead() {
    if (this.head) return { signature: "already-initialized", address: settlementHeadPda(this.programId).toBase58() };
    this.head = {
      address: settlementHeadPda(this.programId).toBase58(),
      layoutVersion: 1,
      authority: this.payer.publicKey.toBase58(),
      batchCount: 0,
      lastBatch: PublicKey.default.toBase58(),
      totalUsageMicros: 0,
      totalCreatorMicros: 0,
      totalTreasuryMicros: 0,
    };
    return { signature: "fake-init-settlement", address: this.head.address };
  }

  async settleBatch(input: Parameters<AnchorChainClient["settleBatch"]>[0]) {
    await this.initializeSettlementHead();
    const head = this.head!;
    const address = batchPda(this.programId, input.batchId).toBase58();
    if (this.batches.has(address)) throw new Error(`Allocate: account Address ${address} already in use`);
    const sequence = head.batchCount + 1;
    this.batches.set(address, {
      address,
      layoutVersion: 1,
      authority: this.payer.publicKey.toBase58(),
      batchIdHash: sha256Hex(input.batchId),
      batchHash: input.batchHash,
      merkleRoot: input.merkleRoot,
      receiptCount: input.receiptCount,
      usageMicros: input.usageMicros,
      creatorMicros: input.creatorMicros,
      treasuryMicros: input.treasuryMicros,
      prevBatch: head.lastBatch,
      sequence,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      settledAt: this.now(),
    });
    this.head = {
      ...head,
      batchCount: sequence,
      lastBatch: address,
      totalUsageMicros: head.totalUsageMicros + input.usageMicros,
      totalCreatorMicros: head.totalCreatorMicros + input.creatorMicros,
      totalTreasuryMicros: head.totalTreasuryMicros + input.treasuryMicros,
    };
    return { signature: `fake-settle-${sequence}`, batchAddress: address, headAddress: head.address };
  }

  async getBatch(address: string) {
    return this.batches.get(address) ?? null;
  }

  async attestContribution(input: Parameters<AnchorChainClient["attestContribution"]>[0]) {
    const attester = this.payer.publicKey;
    const address = attestationPda(this.programId, input.contributionId, attester).toBase58();
    if (this.attestations.has(address)) throw new Error(`Allocate: account Address ${address} already in use`);
    const kindIndex = ["research_note", "training_example", "agent_trajectory", "eval_example", "correction", "knowledge"].indexOf(input.kind);
    this.attestations.set(address, {
      address,
      layoutVersion: 1,
      attester: attester.toBase58(),
      contributionIdHash: sha256Hex(input.contributionId),
      authorHash: sha256Hex(input.author),
      contentHash: input.contentHash,
      normalizedHash: input.normalizedHash,
      datasetHash: input.datasetHash,
      rewardMicros: input.rewardMicros,
      kind: input.kind,
      attestedAt: this.now(),
    });
    void kindIndex;
    return { signature: `fake-attest-${this.attestations.size}`, attestationAddress: address, attester: attester.toBase58() };
  }

  async getAttestation(address: string) {
    return this.attestations.get(address) ?? null;
  }

  async registerAgentPolicy(input: Parameters<AnchorChainClient["registerAgentPolicy"]>[0]) {
    const address = agentPolicyPda(this.programId, input.agentId).toBase58();
    if (this.policies.has(address)) throw new Error(`Allocate: account Address ${address} already in use`);
    const now = this.now();
    this.policies.set(address, {
      address,
      layoutVersion: 1,
      authority: this.payer.publicKey.toBase58(),
      agentIdHash: sha256Hex(input.agentId),
      modelKeyHash: input.modelKey ? sha256Hex(input.modelKey) : null,
      budgetMicros: input.budgetMicros,
      spentMicros: 0,
      maxTaskMicros: input.maxTaskMicros,
      tasksCompleted: 0,
      tasksFailed: 0,
      status: "active",
      createdAt: now,
      updatedAt: now,
    });
    return { signature: `fake-agent-register-${this.policies.size}`, policyAddress: address };
  }

  async recordAgentTask(input: { agentId: string; taskId: string; costMicros: number; success: boolean }) {
    const policyAddress = agentPolicyPda(this.programId, input.agentId).toBase58();
    const policy = this.policies.get(policyAddress);
    if (!policy) throw new Error("agent policy not found");
    if (policy.status !== "active") throw new Error("AgentNotActive: policy is not active");
    if (input.costMicros > policy.maxTaskMicros) throw new Error("TaskExceedsMax: cost exceeds the per-task cap");
    if (policy.spentMicros + input.costMicros > policy.budgetMicros) throw new Error("BudgetExceeded: task would exceed the on-chain budget");
    const taskAddress = agentTaskPda(this.programId, new PublicKey(policyAddress), input.taskId).toBase58();
    if (this.tasks.has(taskAddress)) throw new Error(`Allocate: account Address ${taskAddress} already in use`);
    const now = this.now();
    this.tasks.set(taskAddress, {
      address: taskAddress,
      layoutVersion: 1,
      agent: policyAddress,
      taskIdHash: sha256Hex(input.taskId),
      costMicros: input.costMicros,
      success: input.success,
      completedAt: now,
    });
    this.policies.set(policyAddress, {
      ...policy,
      spentMicros: policy.spentMicros + input.costMicros,
      tasksCompleted: policy.tasksCompleted + (input.success ? 1 : 0),
      tasksFailed: policy.tasksFailed + (input.success ? 0 : 1),
      updatedAt: now,
    });
    return { signature: `fake-task-${this.tasks.size}`, policyAddress, taskAddress };
  }

  async setAgentStatus(input: { agentId: string; status: "active" | "dormant" }) {
    const policyAddress = agentPolicyPda(this.programId, input.agentId).toBase58();
    const policy = this.policies.get(policyAddress);
    if (!policy) throw new Error("agent policy not found");
    this.policies.set(policyAddress, { ...policy, status: input.status, updatedAt: this.now() });
    return { signature: `fake-status-${input.status}`, policyAddress };
  }

  async getAgentPolicy(policyAddress: string) {
    return this.policies.get(policyAddress) ?? null;
  }

  async getAgentTask(policyAddress: string, taskId: string) {
    return this.tasks.get(agentTaskPda(this.programId, new PublicKey(policyAddress), taskId).toBase58()) ?? null;
  }
}

describe("network ⇄ anchor mirror (protocol v2)", () => {
  it("mirrors settlements, contribution attestations and agent budgets in order", async () => {
    const dataDir = await freshDir();
    const fake = new FakeAnchorProgram();
    const network = new MinditNetwork({ dataDir, loraRunner: null, anchor: fake as unknown as AnchorChainClient });

    const base = await network.registerBaseModel({
      id: "mindit-tiny",
      baseModel: "mindit/tiny-lm@base",
      architecture: { type: "tiny-lm", parameters: 3300, contextLength: 4 },
      license: "MIT",
      owner: "unit-owner",
    });
    const verified = await network.verifyModel(base.model.key);
    expect(verified.verification.ok).toBe(true);
    expect(fake.models.get(anchorAddressFor(fake as unknown as AnchorChainClient, { key: base.model.key, publishedAt: base.model.publishedAt, owner: fake.payer.publicKey.toBase58() }).address)?.verified).toBe(true);

    // ---- settlements ----
    network.topUp("demo-user", 1_000_000, "fake:topup");
    const u1 = network.recordSimulatedUsage({ userId: "demo-user", modelKey: base.model.key, amountMicros: 10_000, idempotencyKey: "fake:usage:1" });
    network.recordSimulatedUsage({ userId: "demo-user", modelKey: base.model.key, amountMicros: 25_000, idempotencyKey: "fake:usage:2" });
    const settled1 = network.settle("fake-batch-1");
    // replay does not enqueue a second mirror
    network.settle("fake-batch-1");
    let snap = await network.snapshot();
    expect(snap.models.find((m) => m.key === base.model.key)?.commitment?.verified).toBe(true);
    expect(snap.anchor.enabled).toBe(true);
    expect(snap.anchor.mirror[0]).toMatchObject({ modelKey: base.model.key, verified: true });
    expect(snap.anchor.batches).toHaveLength(1);
    const batch1 = snap.anchor.batches[0]!;
    const tree1 = batchReceipts(network.ledger.transactions(), settled1.batch);
    expect(batch1).toMatchObject({
      batchId: "fake-batch-1",
      batchHash: settled1.batch.hash,
      merkleRoot: tree1.root,
      receiptCount: 2,
      usageMicros: 35_000,
      creatorMicros: 7_000,
      treasuryMicros: 28_000,
      signature: "fake-settle-1",
      sequence: 1,
      prevBatch: PublicKey.default.toBase58(),
      onchainRoot: tree1.root,
      verified: true,
    });
    expect(batch1.batchAddress).toBe(batchPda(PUBKEY, "fake-batch-1").toBase58());
    expect(fake.head).toMatchObject({ batchCount: 1, lastBatch: batch1.batchAddress, totalUsageMicros: 35_000 });

    const proof: ReceiptProofResult = await network.receiptProof("fake-batch-1", u1.transaction.id);
    expect(proof.verified).toBe(true);
    expect(proof.anchor).toMatchObject({ enabled: true, batchAddress: batch1.batchAddress, rootMatches: true, onchainRoot: tree1.root, onchainSequence: 1, onchainReceiptCount: 2 });

    network.recordSimulatedUsage({ userId: "demo-user", modelKey: base.model.key, amountMicros: 5_000, idempotencyKey: "fake:usage:3" });
    network.settle("fake-batch-2");
    snap = await network.snapshot();
    const batch2 = snap.anchor.batches.find((item) => item.batchId === "fake-batch-2")!;
    expect(batch2).toMatchObject({ verified: true, sequence: 2, prevBatch: batch1.batchAddress, receiptCount: 1, usageMicros: 5_000, onchainRoot: batch2.merkleRoot });
    expect(fake.head).toMatchObject({ batchCount: 2, lastBatch: batch2.batchAddress });

    // ---- contribution attestation ----
    const collection = network.createCollection({ name: "unit-knowledge" });
    const contribution = network.submitContribution({ kind: "knowledge", author: "unit-author", content: "A PDA is derived from seeds, a program id and a bump." });
    network.validateContribution(contribution.id);
    const accepted = await network.acceptContribution(contribution.id, { collectionId: collection.id, reviewer: "unit-reviewer" });
    snap = await network.snapshot();
    const attestation = snap.anchor.attestations.find((item) => item.contributionId === contribution.id)!;
    expect(attestation).toMatchObject({
      verified: true,
      contentHash: contribution.contentHash,
      datasetHash: sha256Hex(accepted.manifestCid),
      rewardMicros: 50_000,
      kind: "knowledge",
      attester: fake.payer.publicKey.toBase58(),
    });
    expect(attestation.signature).toMatch(/^fake-attest-/);
    const storedAttestation = fake.attestations.get(attestation.attestationAddress!)!;
    expect(storedAttestation).toMatchObject({ authorHash: sha256Hex("unit-author"), rewardMicros: 50_000, kind: "knowledge" });
    // a second accepted contribution gets its own attestation
    const second = network.submitContribution({ kind: "knowledge", author: "unit-author", content: "Account data is rent-exempt on Solana mainnet and devnet alike." });
    network.validateContribution(second.id);
    await network.acceptContribution(second.id, { collectionId: collection.id, reviewer: "unit-reviewer" });
    snap = await network.snapshot();
    expect(snap.anchor.attestations).toHaveLength(2);
    expect(snap.anchor.attestations.every((item) => item.verified)).toBe(true);

    // ---- agent budgets ----
    const agent = network.registerAgent({ name: "unit-agent", budgetUsd: 0.01, modelKey: base.model.key });
    const task1 = network.runAgentTask(agent.id, { kind: "inference", title: "unit inference", costMicros: 1_000 });
    snap = await network.snapshot();
    let agentRecord = snap.anchor.agents.find((item) => item.agentId === agent.id)!;
    expect(agentRecord).toMatchObject({ verified: true, budgetMicros: 10_000, maxTaskMicros: 10_000, onchainSpentMicros: 1_000, onchainStatus: "active", onchainTasksCompleted: 1, onchainTasksFailed: 0 });
    expect(agentRecord.taskSignatures[task1.task.id]).toMatch(/^fake-task-/);
    expect(fake.policies.get(agentRecord.policyAddress!)?.modelKeyHash).toBe(sha256Hex(base.model.key));

    // a task above the remaining budget fails locally → failed receipt + dormancy on-chain
    const failedTask = network.runAgentTask(agent.id, { kind: "inference", title: "too expensive", costMicros: 20_000 });
    expect(failedTask.task.status).toBe("failed");
    expect(failedTask.agent.status).toBe("dormant");
    snap = await network.snapshot();
    agentRecord = snap.anchor.agents.find((item) => item.agentId === agent.id)!;
    expect(agentRecord).toMatchObject({ verified: true, onchainSpentMicros: 1_000, onchainStatus: "dormant", onchainTasksCompleted: 1, onchainTasksFailed: 1 });
    expect(agentRecord.statusSignature).toBe("fake-status-dormant");
    expect(fake.tasks.get(agentTaskPda(PUBKEY, new PublicKey(agentRecord.policyAddress!), failedTask.task.id).toBase58())?.success).toBe(false);

    network.reactivateAgent(agent.id);
    snap = await network.snapshot();
    agentRecord = snap.anchor.agents.find((item) => item.agentId === agent.id)!;
    expect(agentRecord).toMatchObject({ verified: true, onchainStatus: "active" });
    expect(agentRecord.statusSignature).toBe("fake-status-active");

    // queue order: the second inference was mirrored too and totals stay consistent
    expect(Object.keys(agentRecord.taskSignatures)).toHaveLength(2);
    expect(fake.policies.get(agentRecord.policyAddress!)).toMatchObject({ spentMicros: 1_000, tasksCompleted: 1, tasksFailed: 1, status: "active" });

    // anchor.json persists everything in one file (version 2) and reloads
    const reloaded = new MinditNetwork({ dataDir, loraRunner: null, anchor: null });
    const reloadedSnap = await reloaded.snapshot();
    expect(reloadedSnap.anchor).toMatchObject({ enabled: false });
    expect(reloadedSnap.anchor.batches).toHaveLength(2);
    expect(reloadedSnap.anchor.attestations).toHaveLength(2);
    expect(reloadedSnap.anchor.agents).toHaveLength(1);
    expect(reloadedSnap.anchor.mirror).toHaveLength(1);

    // an in-process fake error is captured on the record instead of throwing
    fake.settleBatch = async () => {
      throw new Error("rpc unavailable");
    };
    network.recordSimulatedUsage({ userId: "demo-user", modelKey: base.model.key, amountMicros: 1_000, idempotencyKey: "fake:usage:4" });
    network.settle("fake-batch-3");
    snap = await network.snapshot();
    expect(snap.anchor.batches.find((item) => item.batchId === "fake-batch-3")).toMatchObject({ verified: false, error: "rpc unavailable" });
  });
});
