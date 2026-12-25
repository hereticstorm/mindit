import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction } from "@solana/web3.js";
import { artifactRootOf, type ModelCommitmentInput } from "./chain";

/**
 * Client for the `mindit_models` Anchor program (programs/models).
 *
 * No generated IDL is needed: instruction discriminators are sha256("global:<name>")[..8]
 * and the compact ModelAccount is decoded by layout (see programs/models/src/lib.rs).
 * Only commitments (hashes, roots, keys) are sent on-chain — never weights.
 */

export const MODEL_KIND_U8: Record<string, number> = {
  base: 0,
  finetune: 1,
  adapter: 2,
  quantized: 3,
  rag: 4,
};

export const KIND_U8_LABEL: Record<number, string> = {
  0: "base",
  1: "finetune",
  2: "adapter",
  3: "quantized",
  4: "rag",
};

export const LAYOUT_VERSION = 1;
const MAX_URI_LEN = 200;
const MAX_LICENSE_LEN = 64;
const MAX_ENDPOINT_LEN = 160;

/** contribution kinds mirror packages/network/src/contributions.ts */
export const CONTRIBUTION_KIND_U8: Record<string, number> = {
  research_note: 0,
  training_example: 1,
  agent_trajectory: 2,
  eval_example: 3,
  correction: 4,
  knowledge: 5,
};
export const CONTRIBUTION_U8_KIND: Record<number, string> = Object.fromEntries(
  Object.entries(CONTRIBUTION_KIND_U8).map(([name, value]) => [value, name]),
);

export const AGENT_STATUS_U8 = { active: 0, dormant: 1 } as const;
export type AgentStatusName = keyof typeof AGENT_STATUS_U8;
export const AGENT_U8_STATUS: Record<number, AgentStatusName> = { 0: "active", 1: "dormant" };

/** fixed account sizes — keep in sync with programs/models/src/lib.rs */
export const SETTLEMENT_HEAD_SIZE = 130;
export const SETTLEMENT_BATCH_SIZE = 254;
export const CONTRIBUTION_ATTESTATION_SIZE = 243;
export const AGENT_POLICY_SIZE = 180;
export const AGENT_TASK_RECEIPT_SIZE = 115;

export interface AnchorModelAccount {
  address: string;
  layoutVersion: number;
  owner: string;
  modelIdHash: string;
  familyHash: string;
  versionHash: string;
  parent: string | null;
  kind: string;
  artifactRoot: string;
  artifactCount: number;
  baseHash: string | null;
  adapterHash: string | null;
  datasetHash: string | null;
  evalHash: string | null;
  publishedAt: number;
  verified: boolean;
  verifiedAt: number;
  verifiedBy: string | null;
  metadataUri: string;
  license: string;
  endpoint: string;
  slot: number;
}

export function sha256Bytes(value: string | Uint8Array): Buffer {
  return createHash("sha256").update(value).digest();
}

export function hex(buffer: Uint8Array): string {
  return Buffer.from(buffer).toString("hex");
}

export function anchorDiscriminator(name: string): Buffer {
  return sha256Bytes(`global:${name}`).subarray(0, 8);
}

export function registryPda(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("registry")], programId)[0];
}

export function modelPda(
  programId: PublicKey,
  owner: PublicKey,
  modelIdHash: Buffer,
  versionHash: Buffer,
): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("model"), owner.toBuffer(), modelIdHash, versionHash],
    programId,
  )[0];
}

export function settlementHeadPda(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("settlement_head")], programId)[0];
}

export function batchPdaFromHash(programId: PublicKey, batchIdHash: Buffer): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("batch"), batchIdHash], programId)[0];
}

export function batchPda(programId: PublicKey, batchId: string): PublicKey {
  return batchPdaFromHash(programId, sha256Bytes(batchId));
}

export function attestationPda(programId: PublicKey, contributionId: string, attester: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("attestation"), sha256Bytes(contributionId), attester.toBuffer()],
    programId,
  )[0];
}

export function agentPolicyPda(programId: PublicKey, agentId: string): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("agent"), sha256Bytes(agentId)], programId)[0];
}

export function agentTaskPda(programId: PublicKey, policy: PublicKey, taskId: string): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("agent_task"), policy.toBuffer(), sha256Bytes(taskId)],
    programId,
  )[0];
}

function optionBytes(value: Uint8Array | null | undefined): Buffer {
  if (!value) return Buffer.from([0]);
  return Buffer.concat([Buffer.from([1]), Buffer.from(value)]);
}

function stringBytes(value: string): Buffer {
  const data = Buffer.from(value, "utf8");
  const len = Buffer.alloc(4);
  len.writeUInt32LE(data.length, 0);
  return Buffer.concat([len, data]);
}

function u64(value: number): Buffer {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value), 0);
  return buffer;
}

function u32(value: number): Buffer {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new Error("u32 value out of range");
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value, 0);
  return buffer;
}

function i64(value: number): Buffer {
  if (!Number.isInteger(value)) throw new Error("i64 value must be an integer");
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64LE(BigInt(value), 0);
  return buffer;
}

function micros(value: number, label: string): Buffer {
  if (!Number.isInteger(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new Error(`${label} must be a non-negative integer number of micros`);
  }
  return u64(value);
}

function hex32(value: string, label: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error(`${label} must be a 32-byte hex string`);
  return Buffer.from(value, "hex");
}

export interface AnchorRegisterInput extends ModelCommitmentInput {
  owner: string;
  /** address of the parent ModelAccount when parentKey is set */
  parentAddress?: string;
  endpoint?: string;
}

export function encodeRegisterModelArgs(input: AnchorRegisterInput): Buffer {
  const [modelId = input.modelKey, version = "0.1.0"] = [input.modelKey.split("@")[0], input.modelKey.split("@")[1]];
  const kind = MODEL_KIND_U8[input.kind];
  if (kind === undefined) throw new Error(`unknown model kind: ${input.kind}`);
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(input.owner)) throw new Error("owner must be a base58 public key");
  void input;
  const modelIdHash = sha256Bytes(modelId);
  const familyHash = sha256Bytes(input.family);
  // version hash commits to id + version + publish timestamp so the PDA is unique per version
  const versionHash = sha256Bytes(`${input.modelKey}@${input.publishedAt}`);
  const artifactRoot = Buffer.from(artifactRootOf(input.artifactCids), "hex");
  const parent = input.parentAddress ? new PublicKey(input.parentAddress).toBuffer() : null;

  const metadataUri = `vault://${input.datasetCid ?? input.adapterCid ?? input.baseHash ?? "none"}`.slice(0, MAX_URI_LEN);
  const license = (input.license ?? "unknown").slice(0, MAX_LICENSE_LEN);
  const endpoint = (input.endpoint ?? "").slice(0, MAX_ENDPOINT_LEN);

  return Buffer.concat([
    anchorDiscriminator("register_model"),
    Buffer.from([kind]),
    modelIdHash,
    familyHash,
    versionHash,
    optionBytes(parent),
    artifactRoot,
    (() => {
      const count = Buffer.alloc(2);
      count.writeUInt16LE(Math.min(64, input.artifactCids.length), 0);
      return count;
    })(),
    optionBytes(input.baseHash ? sha256Bytes(input.baseHash) : null),
    optionBytes(input.adapterCid ? sha256Bytes(input.adapterCid) : null),
    optionBytes(input.datasetCid ? sha256Bytes(input.datasetCid) : null),
    optionBytes(input.evalCid ? sha256Bytes(input.evalCid) : null),
    stringBytes(metadataUri),
    stringBytes(license),
    stringBytes(endpoint),
  ]);
}

/** deterministic hashes the client uses, exposed for tests + registry sync. */
export function anchorHashesFor(input: AnchorRegisterInput): { owner: PublicKey; modelIdHash: Buffer; versionHash: Buffer } {
  const modelId = input.modelKey.split("@")[0]!;
  return {
    owner: new PublicKey(input.owner),
    modelIdHash: sha256Bytes(modelId),
    versionHash: sha256Bytes(`${input.modelKey}@${input.publishedAt}`),
  };
}

export interface AnchorMirrorRecord {
  modelKey: string;
  modelAddress: string;
  registerSignature?: string;
  verifySignature?: string;
  verified: boolean;
  artifactRoot?: string;
  updatedAt: string;
  error?: string;
}

/** derives the on-chain address for a local registry model without any RPC call. */
export function anchorAddressFor(
  client: AnchorChainClient,
  model: { key: string; publishedAt: string; owner: string },
): { address: string; owner: PublicKey; modelIdHash: Buffer; versionHash: Buffer } {
  const owner = new PublicKey(model.owner);
  const modelIdHash = sha256Bytes(model.key.split("@")[0]!);
  const versionHash = sha256Bytes(`${model.key}@${model.publishedAt}`);
  return { address: modelPda(client.programId, owner, modelIdHash, versionHash).toBase58(), owner, modelIdHash, versionHash };
}

export function anchorClientFromEnv(env: Record<string, string | undefined> = process.env): AnchorChainClient | null {
  const rpcUrl = env.MINDIT_ANCHOR_RPC_URL;
  const programId = env.MINDIT_ANCHOR_PROGRAM_ID;
  const payerPath = env.MINDIT_ANCHOR_PAYER_KEYPAIR;
  if (!rpcUrl || !programId || !payerPath) return null;
  try {
    const secret = JSON.parse(readFileSync(payerPath, "utf8")) as number[];
    const payer = Keypair.fromSecretKey(Uint8Array.from(secret));
    return new AnchorChainClient({ rpcUrl, programId, payer });
  } catch {
    return null;
  }
}

function readOption(data: Buffer, offset: number, size: number): { value: Buffer | null; offset: number } {
  const present = data.readUInt8(offset);
  const start = offset + 1;
  if (!present) return { value: null, offset: start };
  return { value: data.subarray(start, start + size), offset: start + size };
}

function readString(data: Buffer, offset: number, max: number): { value: string; offset: number } {
  const length = data.readUInt32LE(offset);
  if (length > max) throw new Error("string field exceeds max length");
  const start = offset + 4;
  return { value: data.subarray(start, start + length).toString("utf8"), offset: start + length };
}

/** decode the on-chain ModelAccount by its known layout. */
export function decodeModelAccount(address: string, data: Buffer, slot = 0): AnchorModelAccount {
  const expectedLength = 8 + 847;
  if (data.length < expectedLength) throw new Error(`account data too short: ${data.length} < ${expectedLength}`);
  let offset = 8; // discriminator
  const layoutVersion = data.readUInt8(offset); offset += 1;
  offset += 1; // bump
  const owner = new PublicKey(data.subarray(offset, offset + 32)).toBase58(); offset += 32;
  const modelIdHash = hex(data.subarray(offset, offset + 32)); offset += 32;
  const familyHash = hex(data.subarray(offset, offset + 32)); offset += 32;
  const versionHash = hex(data.subarray(offset, offset + 32)); offset += 32;
  const parentOpt = readOption(data, offset, 32); offset = parentOpt.offset;
  const kind = data.readUInt8(offset); offset += 1;
  const artifactRoot = hex(data.subarray(offset, offset + 32)); offset += 32;
  const artifactCount = data.readUInt16LE(offset); offset += 2;
  const baseOpt = readOption(data, offset, 32); offset = baseOpt.offset;
  const adapterOpt = readOption(data, offset, 32); offset = adapterOpt.offset;
  const datasetOpt = readOption(data, offset, 32); offset = datasetOpt.offset;
  const evalOpt = readOption(data, offset, 32); offset = evalOpt.offset;
  const publishedAt = Number(data.readBigInt64LE(offset)); offset += 8;
  const verified = data.readUInt8(offset) !== 0; offset += 1;
  const verifiedAt = Number(data.readBigInt64LE(offset)); offset += 8;
  const verifiedBy = new PublicKey(data.subarray(offset, offset + 32)).toBase58(); offset += 32;
  const uri = readString(data, offset, MAX_URI_LEN); offset = uri.offset;
  const license = readString(data, offset, MAX_LICENSE_LEN); offset = license.offset;
  const endpoint = readString(data, offset, MAX_ENDPOINT_LEN); offset = endpoint.offset;

  return {
    address,
    layoutVersion,
    owner,
    modelIdHash,
    familyHash,
    versionHash,
    parent: parentOpt.value ? new PublicKey(parentOpt.value).toBase58() : null,
    kind: KIND_U8_LABEL[kind] ?? `unknown(${kind})`,
    artifactRoot,
    artifactCount,
    baseHash: baseOpt.value ? hex(baseOpt.value) : null,
    adapterHash: adapterOpt.value ? hex(adapterOpt.value) : null,
    datasetHash: datasetOpt.value ? hex(datasetOpt.value) : null,
    evalHash: evalOpt.value ? hex(evalOpt.value) : null,
    publishedAt,
    verified,
    verifiedAt,
    verifiedBy: verified ? verifiedBy : null,
    metadataUri: uri.value,
    license: license.value,
    endpoint: endpoint.value,
    slot,
  };
}

export interface AnchorSettleBatchInput {
  batchId: string;
  batchHash: string;
  merkleRoot: string;
  receiptCount: number;
  usageMicros: number;
  creatorMicros: number;
  treasuryMicros: number;
  periodStart: number;
  periodEnd: number;
}

export function encodeSettleBatchArgs(input: AnchorSettleBatchInput): Buffer {
  return Buffer.concat([
    anchorDiscriminator("settle_batch"),
    sha256Bytes(input.batchId),
    hex32(input.batchHash, "batchHash"),
    hex32(input.merkleRoot, "merkleRoot"),
    u32(input.receiptCount),
    micros(input.usageMicros, "usageMicros"),
    micros(input.creatorMicros, "creatorMicros"),
    micros(input.treasuryMicros, "treasuryMicros"),
    i64(input.periodStart),
    i64(input.periodEnd),
  ]);
}

export interface AnchorAttestContributionInput {
  contributionId: string;
  author: string;
  kind: string;
  contentHash: string;
  normalizedHash: string;
  datasetHash: string;
  rewardMicros: number;
}

export function encodeAttestContributionArgs(input: AnchorAttestContributionInput): Buffer {
  const kind = CONTRIBUTION_KIND_U8[input.kind];
  if (kind === undefined) throw new Error(`unknown contribution kind: ${input.kind}`);
  return Buffer.concat([
    anchorDiscriminator("attest_contribution"),
    sha256Bytes(input.contributionId),
    sha256Bytes(input.author),
    hex32(input.contentHash, "contentHash"),
    hex32(input.normalizedHash, "normalizedHash"),
    hex32(input.datasetHash, "datasetHash"),
    micros(input.rewardMicros, "rewardMicros"),
    Buffer.from([kind]),
  ]);
}

export interface AnchorRegisterAgentInput {
  agentId: string;
  modelKey?: string | null;
  budgetMicros: number;
  maxTaskMicros: number;
}

export function encodeRegisterAgentArgs(input: AnchorRegisterAgentInput): Buffer {
  return Buffer.concat([
    anchorDiscriminator("register_agent"),
    sha256Bytes(input.agentId),
    optionBytes(input.modelKey ? sha256Bytes(input.modelKey) : null),
    micros(input.budgetMicros, "budgetMicros"),
    micros(input.maxTaskMicros, "maxTaskMicros"),
  ]);
}

export interface AnchorRecordAgentTaskArgs {
  taskId: string;
  costMicros: number;
  success: boolean;
}

export function encodeRecordAgentTaskArgs(input: AnchorRecordAgentTaskArgs): Buffer {
  return Buffer.concat([
    anchorDiscriminator("record_agent_task"),
    sha256Bytes(input.taskId),
    micros(input.costMicros, "costMicros"),
    Buffer.from([input.success ? 1 : 0]),
  ]);
}

export function encodeSetAgentStatusData(status: AgentStatusName): Buffer {
  const value = AGENT_STATUS_U8[status];
  if (value === undefined) throw new Error(`unknown agent status: ${status}`);
  return Buffer.concat([anchorDiscriminator("set_agent_status"), Buffer.from([value])]);
}

/** cursor over a decoded account after its 8-byte discriminator. */
class AccountReader {
  offset = 0;
  constructor(readonly data: Buffer) {}
  private need(size: number): void {
    if (this.offset + size > this.data.length) throw new Error(`account data too short (${this.data.length} bytes)`);
  }
  u8(): number {
    this.need(1);
    const value = this.data.readUInt8(this.offset);
    this.offset += 1;
    return value;
  }
  bool(): boolean {
    return this.u8() !== 0;
  }
  u32(): number {
    this.need(4);
    const value = this.data.readUInt32LE(this.offset);
    this.offset += 4;
    return value;
  }
  u64(): number {
    this.need(8);
    const value = this.data.readBigUInt64LE(this.offset);
    this.offset += 8;
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("u64 exceeds safe integer range");
    return Number(value);
  }
  i64(): number {
    this.need(8);
    const value = this.data.readBigInt64LE(this.offset);
    this.offset += 8;
    return Number(value);
  }
  bytes32(): Buffer {
    this.need(32);
    const value = this.data.subarray(this.offset, this.offset + 32);
    this.offset += 32;
    return value;
  }
  hex32(): string {
    return this.bytes32().toString("hex");
  }
  pubkey(): string {
    return new PublicKey(this.bytes32()).toBase58();
  }
  optionHex32(): string | null {
    return this.u8() ? this.hex32() : null;
  }
  skip(size: number): void {
    this.need(size);
    this.offset += size;
  }
}

function openAccount(name: string, data: Buffer, size: number): AccountReader {
  const expected = 8 + size;
  if (data.length < expected) throw new Error(`${name} account data too short: ${data.length} < ${expected}`);
  const discriminator = sha256Bytes(`account:${name}`).subarray(0, 8);
  if (Buffer.compare(data.subarray(0, 8), discriminator) !== 0) throw new Error(`not a ${name} account`);
  const reader = new AccountReader(data);
  reader.skip(8);
  return reader;
}

function readLayoutVersion(name: string, reader: AccountReader): number {
  const version = reader.u8();
  if (version !== LAYOUT_VERSION) throw new Error(`unsupported ${name} layout version: ${version}`);
  reader.skip(1); // bump
  return version;
}

export interface AnchorSettlementHead {
  address: string;
  layoutVersion: number;
  authority: string;
  batchCount: number;
  /** address of the most recent SettlementBatch; system program id when none */
  lastBatch: string;
  totalUsageMicros: number;
  totalCreatorMicros: number;
  totalTreasuryMicros: number;
}

export function decodeSettlementHead(address: string, data: Buffer): AnchorSettlementHead {
  const reader = openAccount("SettlementHead", data, SETTLEMENT_HEAD_SIZE);
  const layoutVersion = readLayoutVersion("SettlementHead", reader);
  const authority = reader.pubkey();
  const batchCount = reader.u64();
  const lastBatch = reader.pubkey();
  const totalUsageMicros = reader.u64();
  const totalCreatorMicros = reader.u64();
  const totalTreasuryMicros = reader.u64();
  return { address, layoutVersion, authority, batchCount, lastBatch, totalUsageMicros, totalCreatorMicros, totalTreasuryMicros };
}

export interface AnchorSettlementBatch {
  address: string;
  layoutVersion: number;
  authority: string;
  batchIdHash: string;
  batchHash: string;
  merkleRoot: string;
  receiptCount: number;
  usageMicros: number;
  creatorMicros: number;
  treasuryMicros: number;
  /** previous batch in the on-chain settlement chain; system program id for the first batch */
  prevBatch: string;
  sequence: number;
  periodStart: number;
  periodEnd: number;
  settledAt: number;
}

export function decodeSettlementBatch(address: string, data: Buffer): AnchorSettlementBatch {
  const reader = openAccount("SettlementBatch", data, SETTLEMENT_BATCH_SIZE);
  const layoutVersion = readLayoutVersion("SettlementBatch", reader);
  const authority = reader.pubkey();
  const batchIdHash = reader.hex32();
  const batchHash = reader.hex32();
  const merkleRoot = reader.hex32();
  const receiptCount = reader.u32();
  const usageMicros = reader.u64();
  const creatorMicros = reader.u64();
  const treasuryMicros = reader.u64();
  const prevBatch = reader.pubkey();
  const sequence = reader.u64();
  const periodStart = reader.i64();
  const periodEnd = reader.i64();
  const settledAt = reader.i64();
  return {
    address,
    layoutVersion,
    authority,
    batchIdHash,
    batchHash,
    merkleRoot,
    receiptCount,
    usageMicros,
    creatorMicros,
    treasuryMicros,
    prevBatch,
    sequence,
    periodStart,
    periodEnd,
    settledAt,
  };
}

export interface AnchorContributionAttestation {
  address: string;
  layoutVersion: number;
  attester: string;
  contributionIdHash: string;
  authorHash: string;
  contentHash: string;
  normalizedHash: string;
  datasetHash: string;
  rewardMicros: number;
  kind: string;
  attestedAt: number;
}

export function decodeContributionAttestation(address: string, data: Buffer): AnchorContributionAttestation {
  const reader = openAccount("ContributionAttestation", data, CONTRIBUTION_ATTESTATION_SIZE);
  const layoutVersion = readLayoutVersion("ContributionAttestation", reader);
  const attester = reader.pubkey();
  const contributionIdHash = reader.hex32();
  const authorHash = reader.hex32();
  const contentHash = reader.hex32();
  const normalizedHash = reader.hex32();
  const datasetHash = reader.hex32();
  const rewardMicros = reader.u64();
  const kind = reader.u8();
  const attestedAt = reader.i64();
  return {
    address,
    layoutVersion,
    attester,
    contributionIdHash,
    authorHash,
    contentHash,
    normalizedHash,
    datasetHash,
    rewardMicros,
    kind: CONTRIBUTION_U8_KIND[kind] ?? `unknown(${kind})`,
    attestedAt,
  };
}

export interface AnchorAgentPolicy {
  address: string;
  layoutVersion: number;
  authority: string;
  agentIdHash: string;
  modelKeyHash: string | null;
  budgetMicros: number;
  spentMicros: number;
  maxTaskMicros: number;
  tasksCompleted: number;
  tasksFailed: number;
  status: AgentStatusName;
  createdAt: number;
  updatedAt: number;
}

export function decodeAgentPolicy(address: string, data: Buffer): AnchorAgentPolicy {
  const reader = openAccount("AgentPolicy", data, AGENT_POLICY_SIZE);
  const layoutVersion = readLayoutVersion("AgentPolicy", reader);
  const authority = reader.pubkey();
  const agentIdHash = reader.hex32();
  const modelKeyHash = reader.optionHex32();
  const budgetMicros = reader.u64();
  const spentMicros = reader.u64();
  const maxTaskMicros = reader.u64();
  const tasksCompleted = reader.u32();
  const tasksFailed = reader.u32();
  const statusByte = reader.u8();
  const status = AGENT_U8_STATUS[statusByte];
  if (!status) throw new Error(`unknown agent status: ${statusByte}`);
  const createdAt = reader.i64();
  const updatedAt = reader.i64();
  return {
    address,
    layoutVersion,
    authority,
    agentIdHash,
    modelKeyHash,
    budgetMicros,
    spentMicros,
    maxTaskMicros,
    tasksCompleted,
    tasksFailed,
    status,
    createdAt,
    updatedAt,
  };
}

export interface AnchorAgentTaskReceipt {
  address: string;
  layoutVersion: number;
  agent: string;
  taskIdHash: string;
  costMicros: number;
  success: boolean;
  completedAt: number;
}

export function decodeAgentTaskReceipt(address: string, data: Buffer): AnchorAgentTaskReceipt {
  const reader = openAccount("AgentTaskReceipt", data, AGENT_TASK_RECEIPT_SIZE);
  const layoutVersion = readLayoutVersion("AgentTaskReceipt", reader);
  const agent = reader.pubkey();
  const taskIdHash = reader.hex32();
  const costMicros = reader.u64();
  const success = reader.bool();
  const completedAt = reader.i64();
  return { address, layoutVersion, agent, taskIdHash, costMicros, success, completedAt };
}

export interface AnchorChainClientOptions {
  rpcUrl: string;
  programId: string;
  payer: Keypair;
  commitment?: "processed" | "confirmed" | "finalized";
}

export class AnchorChainClient {
  readonly connection: Connection;
  readonly programId: PublicKey;
  readonly payer: Keypair;
  private readonly commitment: "processed" | "confirmed" | "finalized";

  constructor(options: AnchorChainClientOptions) {
    this.connection = new Connection(options.rpcUrl, "confirmed");
    this.programId = new PublicKey(options.programId);
    this.payer = options.payer;
    this.commitment = options.commitment ?? "confirmed";
  }

  private send(instruction: TransactionInstruction, signers: Keypair[]): Promise<string> {
    const transaction = new Transaction().add(instruction);
    return sendAndConfirmTransaction(this.connection, transaction, [this.payer, ...signers], {
      commitment: this.commitment,
    });
  }

  async getRegistry(): Promise<{ address: string; admin: string; modelCount: number; layoutVersion: number } | null> {
    const address = registryPda(this.programId);
    const info = await this.connection.getAccountInfo(address);
    if (!info) return null;
    const data = info.data;
    let offset = 8;
    const admin = new PublicKey(data.subarray(offset, offset + 32)).toBase58(); offset += 32;
    const layoutVersion = data.readUInt8(offset); offset += 1;
    offset += 1; // bump
    const modelCount = Number(data.readBigUInt64LE(offset));
    return { address: address.toBase58(), admin, modelCount, layoutVersion };
  }

  async initializeRegistry(): Promise<{ signature: string; address: string }> {
    const existing = await this.getRegistry();
    if (existing) return { signature: "already-initialized", address: existing.address };
    const config = registryPda(this.programId);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: config, isSigner: false, isWritable: true },
        { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: anchorDiscriminator("initialize_registry"),
    });
    return { signature: await this.send(instruction, []), address: config.toBase58() };
  }

  /** send register_model. returns the transaction signature and the new ModelAccount address. */
  async registerModel(input: AnchorRegisterInput): Promise<{ signature: string; modelAddress: string }> {
    const { owner, modelIdHash, versionHash } = anchorHashesFor(input);
    const config = registryPda(this.programId);
    const model = modelPda(this.programId, owner, modelIdHash, versionHash);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: config, isSigner: false, isWritable: true },
        { pubkey: model, isSigner: false, isWritable: true },
        { pubkey: owner, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: encodeRegisterModelArgs(input),
    });
    if (!owner.equals(this.payer.publicKey)) {
      throw new Error("register_model requires the owner to be the transaction signer (use the owner keypair as payer)");
    }
    return { signature: await this.send(instruction, []), modelAddress: model.toBase58() };
  }

  async verifyModel(input: { owner: string; modelIdHash: Buffer; versionHash: Buffer }): Promise<{ signature: string; modelAddress: string }> {
    const owner = new PublicKey(input.owner);
    const config = registryPda(this.programId);
    const model = modelPda(this.programId, owner, input.modelIdHash, input.versionHash);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: config, isSigner: false, isWritable: false },
        { pubkey: model, isSigner: false, isWritable: true },
        { pubkey: this.payer.publicKey, isSigner: true, isWritable: false },
      ],
      data: anchorDiscriminator("verify_model"),
    });
    return { signature: await this.send(instruction, []), modelAddress: model.toBase58() };
  }

  async setEndpoint(input: { owner: string; modelIdHash: Buffer; versionHash: Buffer; endpoint: string }): Promise<{ signature: string; modelAddress: string }> {
    const owner = new PublicKey(input.owner);
    const model = modelPda(this.programId, owner, input.modelIdHash, input.versionHash);
    if (!owner.equals(this.payer.publicKey)) throw new Error("set_endpoint requires the owner keypair as payer");
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: model, isSigner: false, isWritable: true },
        { pubkey: owner, isSigner: true, isWritable: false },
      ],
      data: Buffer.concat([anchorDiscriminator("set_endpoint"), stringBytes(input.endpoint.slice(0, MAX_ENDPOINT_LEN))]),
    });
    return { signature: await this.send(instruction, []), modelAddress: model.toBase58() };
  }

  async getModel(address: string): Promise<AnchorModelAccount | null> {
    const info = await this.connection.getAccountInfo(new PublicKey(address));
    if (!info) return null;
    return decodeModelAccount(address, Buffer.from(info.data), await this.connection.getSlot());
  }

  /** all ModelAccount accounts owned by the program (bounded by the fixed account size + discriminator check). */
  async listModels(): Promise<AnchorModelAccount[]> {
    const discriminator = sha256Bytes("account:ModelAccount").subarray(0, 8);
    const accounts = await this.connection.getProgramAccounts(this.programId);
    const models: AnchorModelAccount[] = [];
    for (const account of accounts) {
      try {
        if (account.account.data.length !== 8 + 847) continue;
        const data = Buffer.from(account.account.data);
        if (Buffer.compare(discriminator, data.subarray(0, 8)) !== 0) continue;
        models.push(decodeModelAccount(account.pubkey.toBase58(), data, 0));
      } catch {
        // skip accounts that do not match the current layout
      }
    }
    return models;
  }

  // ----- protocol v2: settlement batches, contribution attestations, agent policies -----

  private async listTypedAccounts<T>(accountName: string, size: number, decode: (address: string, data: Buffer) => T): Promise<T[]> {
    const accounts = await this.connection.getProgramAccounts(this.programId, {
      filters: [{ dataSize: 8 + size }],
    });
    const items: T[] = [];
    for (const account of accounts) {
      try {
        items.push(decode(account.pubkey.toBase58(), Buffer.from(account.account.data)));
      } catch {
        // skip accounts that do not match this layout / discriminator
      }
    }
    return items;
  }

  async getSettlementHead(): Promise<AnchorSettlementHead | null> {
    const address = settlementHeadPda(this.programId);
    const info = await this.connection.getAccountInfo(address);
    if (!info) return null;
    return decodeSettlementHead(address.toBase58(), Buffer.from(info.data));
  }

  async initializeSettlementHead(): Promise<{ signature: string; address: string }> {
    const existing = await this.getSettlementHead();
    if (existing) return { signature: "already-initialized", address: existing.address };
    const head = settlementHeadPda(this.programId);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: head, isSigner: false, isWritable: true },
        { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: anchorDiscriminator("initialize_settlement"),
    });
    return { signature: await this.send(instruction, []), address: head.toBase58() };
  }

  /** commit a settlement batch (Merkle root over receipts + micro-USD totals) on-chain. */
  async settleBatch(input: AnchorSettleBatchInput): Promise<{ signature: string; batchAddress: string; headAddress: string }> {
    const head = settlementHeadPda(this.programId);
    const batch = batchPda(this.programId, input.batchId);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: head, isSigner: false, isWritable: true },
        { pubkey: batch, isSigner: false, isWritable: true },
        { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: encodeSettleBatchArgs(input),
    });
    return { signature: await this.send(instruction, []), batchAddress: batch.toBase58(), headAddress: head.toBase58() };
  }

  async getBatch(address: string): Promise<AnchorSettlementBatch | null> {
    const info = await this.connection.getAccountInfo(new PublicKey(address));
    if (!info) return null;
    return decodeSettlementBatch(address, Buffer.from(info.data));
  }

  async getBatchByBatchId(batchId: string): Promise<AnchorSettlementBatch | null> {
    return this.getBatch(batchPda(this.programId, batchId).toBase58());
  }

  async listBatches(): Promise<AnchorSettlementBatch[]> {
    return this.listTypedAccounts("SettlementBatch", SETTLEMENT_BATCH_SIZE, decodeSettlementBatch);
  }

  /** attest an accepted contribution (signed by the payer; attester is part of the PDA). */
  async attestContribution(input: AnchorAttestContributionInput): Promise<{ signature: string; attestationAddress: string; attester: string }> {
    const attester = this.payer.publicKey;
    const attestation = attestationPda(this.programId, input.contributionId, attester);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: attestation, isSigner: false, isWritable: true },
        { pubkey: attester, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: encodeAttestContributionArgs(input),
    });
    return { signature: await this.send(instruction, []), attestationAddress: attestation.toBase58(), attester: attester.toBase58() };
  }

  async getAttestation(address: string): Promise<AnchorContributionAttestation | null> {
    const info = await this.connection.getAccountInfo(new PublicKey(address));
    if (!info) return null;
    return decodeContributionAttestation(address, Buffer.from(info.data));
  }

  async listAttestations(): Promise<AnchorContributionAttestation[]> {
    return this.listTypedAccounts("ContributionAttestation", CONTRIBUTION_ATTESTATION_SIZE, decodeContributionAttestation);
  }

  /** create the on-chain budget policy for an agent. */
  async registerAgentPolicy(input: AnchorRegisterAgentInput): Promise<{ signature: string; policyAddress: string }> {
    const policy = agentPolicyPda(this.programId, input.agentId);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: policy, isSigner: false, isWritable: true },
        { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: encodeRegisterAgentArgs(input),
    });
    return { signature: await this.send(instruction, []), policyAddress: policy.toBase58() };
  }

  /** record one agent task; the program enforces budget + per-task caps and uniqueness. */
  async recordAgentTask(input: { agentId: string; taskId: string; costMicros: number; success: boolean }): Promise<{ signature: string; policyAddress: string; taskAddress: string }> {
    const policy = agentPolicyPda(this.programId, input.agentId);
    const task = agentTaskPda(this.programId, policy, input.taskId);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: policy, isSigner: false, isWritable: true },
        { pubkey: task, isSigner: false, isWritable: true },
        { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: encodeRecordAgentTaskArgs({ taskId: input.taskId, costMicros: input.costMicros, success: input.success }),
    });
    return { signature: await this.send(instruction, []), policyAddress: policy.toBase58(), taskAddress: task.toBase58() };
  }

  async setAgentStatus(input: { agentId: string; status: AgentStatusName }): Promise<{ signature: string; policyAddress: string }> {
    const policy = agentPolicyPda(this.programId, input.agentId);
    const instruction = new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: policy, isSigner: false, isWritable: true },
        { pubkey: this.payer.publicKey, isSigner: true, isWritable: false },
      ],
      data: encodeSetAgentStatusData(input.status),
    });
    return { signature: await this.send(instruction, []), policyAddress: policy.toBase58() };
  }

  async getAgentPolicy(policyAddress: string): Promise<AnchorAgentPolicy | null> {
    const info = await this.connection.getAccountInfo(new PublicKey(policyAddress));
    if (!info) return null;
    return decodeAgentPolicy(policyAddress, Buffer.from(info.data));
  }

  async getAgentPolicyByAgentId(agentId: string): Promise<AnchorAgentPolicy | null> {
    return this.getAgentPolicy(agentPolicyPda(this.programId, agentId).toBase58());
  }

  async listAgentPolicies(): Promise<AnchorAgentPolicy[]> {
    return this.listTypedAccounts("AgentPolicy", AGENT_POLICY_SIZE, decodeAgentPolicy);
  }

  async getAgentTask(policyAddress: string, taskId: string): Promise<AnchorAgentTaskReceipt | null> {
    const address = agentTaskPda(this.programId, new PublicKey(policyAddress), taskId);
    const info = await this.connection.getAccountInfo(address);
    if (!info) return null;
    return decodeAgentTaskReceipt(address.toBase58(), Buffer.from(info.data));
  }

  async listAgentTasks(): Promise<AnchorAgentTaskReceipt[]> {
    return this.listTypedAccounts("AgentTaskReceipt", AGENT_TASK_RECEIPT_SIZE, decodeAgentTaskReceipt);
  }
}
