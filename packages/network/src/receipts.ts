import { createHash } from "node:crypto";
import { TREASURY, type LedgerTransaction, type SettlementBatch } from "@mindit/ledger";

/**
 * Verifiable per-usage receipts.
 *
 * Every usage transaction in the double-entry ledger can be turned into a
 * canonical receipt. A settlement batch commits to all of its receipts through
 * a Merkle root, and that root is recorded on-chain by `settle_batch` in the
 * mindit_models Anchor program. Anyone holding a receipt + its Merkle proof can
 * recompute the root and compare it with the on-chain SettlementBatch account —
 * without trusting the Mindit server.
 *
 * What a proof shows: this receipt (hash, amounts, model, timestamp) is one of
 * the receipts that the settlement root commits to. What it does not show: that
 * the amounts correspond to real money moved — the ledger is simulated
 * accounting. The on-chain root makes the accounting auditable, not payable.
 */

export const RECEIPT_DOMAIN = "mindit:receipt:v1";
const ONE = Buffer.from([0x01]);

export interface UsageReceipt {
  v: 1;
  /** deterministic ledger content hash of the usage transaction */
  txHash: string;
  idempotencyKey: string;
  userId: string | null;
  modelId: string | null;
  /** total debited from the user (micro-USD) */
  chargeMicros: number;
  /** share credited to creator:<modelId> (micro-USD) */
  creatorMicros: number;
  /** remainder credited to the treasury (micro-USD) */
  treasuryMicros: number;
  ref: string | null;
  createdAt: string;
}

export interface MerkleProof {
  leaf: string;
  index: number;
  count: number;
  proof: string[];
  root: string;
}

export interface ReceiptTree {
  root: string;
  count: number;
  /** leaves sorted ascending (the tree's leaf order) */
  leaves: string[];
  /** levels[0] = leaves, levels[last] = [root] */
  levels: string[][];
}

export interface BatchReceipt extends MerkleProof {
  txId: string;
  receipt: UsageReceipt;
}

export interface BatchReceipts {
  root: string;
  count: number;
  receipts: BatchReceipt[];
  tree: ReceiptTree;
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function bytes(hexValue: string, label: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(hexValue)) throw new Error(`${label} must be a 32-byte hex string`);
  return Buffer.from(hexValue, "hex");
}

function sha256Bytes(value: Buffer): Buffer {
  return createHash("sha256").update(value).digest();
}

/** build a canonical UsageReceipt from a ledger usage transaction. */
export function usageReceiptFromTransaction(tx: LedgerTransaction): UsageReceipt {
  if (tx.kind !== "usage") throw new Error(`cannot build a usage receipt from a ${tx.kind} transaction`);
  let chargeMicros = 0;
  let creatorMicros = 0;
  let treasuryMicros = 0;
  for (const posting of tx.postings) {
    if (posting.direction === "debit") {
      chargeMicros += posting.amountMicros;
    } else if (posting.account.startsWith("creator:")) {
      creatorMicros += posting.amountMicros;
    } else if (posting.account === TREASURY) {
      treasuryMicros += posting.amountMicros;
    }
  }
  const meta = tx.meta ?? {};
  const modelId = typeof meta.modelId === "string" ? meta.modelId : null;
  const userId = typeof meta.userId === "string" ? meta.userId : null;
  return {
    v: 1,
    txHash: tx.hash,
    idempotencyKey: tx.idempotencyKey,
    userId,
    modelId,
    chargeMicros,
    creatorMicros,
    treasuryMicros,
    ref: tx.ref ?? null,
    createdAt: tx.createdAt,
  };
}

/** fixed-order JSON array so the bytes are canonical across runtimes. */
export function canonicalReceipt(receipt: UsageReceipt): string {
  return JSON.stringify([
    receipt.v,
    receipt.txHash,
    receipt.idempotencyKey,
    receipt.userId,
    receipt.modelId,
    receipt.chargeMicros,
    receipt.creatorMicros,
    receipt.treasuryMicros,
    receipt.ref,
    receipt.createdAt,
  ]);
}

export function receiptLeaf(receipt: UsageReceipt): string {
  if (receipt.v !== 1) throw new Error(`unsupported receipt version: ${receipt.v}`);
  return sha256Hex(`${RECEIPT_DOMAIN}\n${canonicalReceipt(receipt)}`);
}

/** internal node hash: domain-separated so leaves can never be replayed as nodes. */
export function hashReceiptPair(leftHex: string, rightHex: string): string {
  return sha256Bytes(Buffer.concat([ONE, bytes(leftHex, "left"), bytes(rightHex, "right")])).toString("hex");
}

/**
 * Binary Merkle tree over sorted leaves. Odd nodes are promoted unchanged (no
 * duplication), which keeps proofs unambiguous: the verifier walks the level
 * sizes using `count` and knows when a node was promoted because it was the
 * last unpaired index.
 */
export function buildReceiptTree(leaves: string[]): ReceiptTree {
  if (leaves.length === 0) throw new Error("a receipt tree needs at least one leaf");
  const sorted = leaves.map((leaf) => bytes(leaf, "leaf").toString("hex")).sort();
  const levels: string[][] = [sorted];
  while (levels[levels.length - 1]!.length > 1) {
    const current = levels[levels.length - 1]!;
    const next: string[] = [];
    for (let index = 0; index < current.length; index += 2) {
      const left = current[index]!;
      const right = current[index + 1];
      next.push(right === undefined ? left : hashReceiptPair(left, right));
    }
    levels.push(next);
  }
  return { root: levels[levels.length - 1]![0]!, count: sorted.length, leaves: sorted, levels };
}

/** Merkle proof for the leaf at `index` in the tree's sorted order. */
export function merkleProofAt(tree: ReceiptTree, index: number): string[] {
  if (!Number.isInteger(index) || index < 0 || index >= tree.count) throw new Error("leaf index out of range");
  const proof: string[] = [];
  let position = index;
  let level = 0;
  while (tree.levels[level]!.length > 1) {
    const nodes = tree.levels[level]!;
    const promoted = nodes.length % 2 === 1 && position === nodes.length - 1;
    if (!promoted) proof.push(nodes[position % 2 === 0 ? position + 1 : position - 1]!);
    position = Math.floor(position / 2);
    level += 1;
  }
  return proof;
}

export function merkleProofForLeaf(tree: ReceiptTree, leaf: string): MerkleProof | null {
  const normalized = leaf.toLowerCase();
  const index = tree.leaves.indexOf(normalized);
  if (index < 0) return null;
  return { leaf: normalized, index, count: tree.count, proof: merkleProofAt(tree, index), root: tree.root };
}

/** recompute the root from a leaf + proof and compare. */
export function verifyMerkleProof(input: MerkleProof): boolean {
  try {
    if (!Number.isInteger(input.count) || input.count < 1) return false;
    if (!Number.isInteger(input.index) || input.index < 0 || input.index >= input.count) return false;
    let node = bytes(input.leaf, "leaf").toString("hex");
    let position = input.index;
    let size = input.count;
    let cursor = 0;
    while (size > 1) {
      const promoted = size % 2 === 1 && position === size - 1;
      if (!promoted) {
        const sibling = input.proof[cursor];
        if (!sibling) return false;
        cursor += 1;
        node = position % 2 === 0 ? hashReceiptPair(node, sibling) : hashReceiptPair(sibling, node);
      }
      position = Math.floor(position / 2);
      size = Math.ceil(size / 2);
    }
    return cursor === input.proof.length && node === bytes(input.root, "root").toString("hex");
  } catch {
    return false;
  }
}

/** recompute the leaf from the receipt body, then check the proof. */
export function verifyReceiptProof(receipt: UsageReceipt, proof: MerkleProof): boolean {
  try {
    const leaf = receiptLeaf(receipt);
    if (leaf !== proof.leaf.toLowerCase()) return false;
    return verifyMerkleProof({ ...proof, leaf });
  } catch {
    return false;
  }
}

/**
 * Rebuild the receipt tree for a settled batch from the ledger transactions.
 * Leaves are sorted, so the root is independent of transaction order.
 */
export function batchReceipts(transactions: LedgerTransaction[], batch: SettlementBatch): BatchReceipts {
  const byId = new Map(transactions.map((tx) => [tx.id, tx]));
  const rows: Array<{ txId: string; receipt: UsageReceipt; leaf: string }> = [];
  for (const txId of batch.txIds) {
    const tx = byId.get(txId);
    if (!tx || tx.kind !== "usage") continue;
    const receipt = usageReceiptFromTransaction(tx);
    rows.push({ txId, receipt, leaf: receiptLeaf(receipt) });
  }
  if (rows.length === 0) throw new Error(`batch ${batch.batchId} has no usage receipts`);
  rows.sort((a, b) => a.leaf.localeCompare(b.leaf) || a.txId.localeCompare(b.txId));
  const tree = buildReceiptTree(rows.map((row) => row.leaf));
  const receipts: BatchReceipt[] = rows.map((row, index) => ({
    txId: row.txId,
    receipt: row.receipt,
    leaf: row.leaf,
    index,
    count: tree.count,
    proof: merkleProofAt(tree, index),
    root: tree.root,
  }));
  return { root: tree.root, count: tree.count, receipts, tree };
}
