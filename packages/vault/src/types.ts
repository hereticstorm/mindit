import { createHash } from "node:crypto";

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultError";
  }
}

export class VaultQuotaError extends VaultError {
  constructor(
    readonly requiredBytes: number,
    readonly quotaBytes: number,
  ) {
    super(`vault quota exceeded: need ${requiredBytes} bytes, quota is ${quotaBytes}`);
    this.name = "VaultQuotaError";
  }
}

export class ArtifactNotFoundError extends VaultError {
  constructor(readonly cid: string) {
    super(`artifact not found: ${cid}`);
    this.name = "ArtifactNotFoundError";
  }
}

export interface VaultConfig {
  /** directory backing the vault */
  root: string;
  /** hard cap on stored bytes. default 1 GiB */
  quotaBytes?: number;
  /** chunk size for large-file manifests. default 1 MiB */
  chunkSize?: number;
}

export interface ArtifactMeta {
  cid: string;
  size: number;
  mime: string;
  name: string;
  createdAt: string;
  tags: string[];
  /** origin of the artifact, e.g. "upload", "dataset-manifest", "experiment" */
  source?: string;
  chunkCount: number;
}

export interface PutOptions {
  name: string;
  mime?: string;
  tags?: string[];
  source?: string;
}

export interface PutResult {
  cid: string;
  size: number;
  /** true when the same bytes already existed in the vault */
  deduped: boolean;
}

export interface ChunkRef {
  hash: string;
  size: number;
}

export interface ChunkManifest {
  version: 1;
  cid: string;
  size: number;
  chunkSize: number;
  chunks: ChunkRef[];
}

export interface VerifyResult {
  ok: boolean;
  cid: string;
  size: number;
  chunksChecked: number;
  error?: string;
}

export interface VaultUsage {
  bytes: number;
  count: number;
  quotaBytes: number;
  chunkSize: number;
}

export interface GcOptions {
  /** cids that must survive gc even if unreferenced */
  keep?: string[];
  /** only collect artifacts older than this age. omitted = all unreferenced */
  maxAgeMs?: number;
  dryRun?: boolean;
}

export interface GcResult {
  removed: string[];
  freedBytes: number;
  dryRun: boolean;
}

/** streaming sha-256 helper used for cids and chunk hashes. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function cidFromHex(hex: string): string {
  return `sha256:${hex}`;
}

export function parseCid(cid: string): string {
  const match = /^sha256:([a-f0-9]{64})$/.exec(cid);
  if (!match?.[1]) throw new VaultError(`invalid cid: ${cid}`);
  return match[1];
}
