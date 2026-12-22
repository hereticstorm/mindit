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
}
