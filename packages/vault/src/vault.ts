import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { once } from "node:events";
import {
  ArtifactNotFoundError,
  VaultError,
  VaultQuotaError,
  cidFromHex,
  parseCid,
  sha256Hex,
  type ArtifactMeta,
  type ChunkManifest,
  type ChunkRef,
  type GcOptions,
  type GcResult,
  type PutOptions,
  type PutResult,
  type VaultConfig,
  type VaultUsage,
  type VerifyResult,
} from "./types";

const DEFAULT_QUOTA = 1024 * 1024 * 1024; // 1 GiB
const DEFAULT_CHUNK = 1024 * 1024; // 1 MiB

/**
 * Content-addressed artifact vault.
 *
 * bytes live under blobs/sha256/<aa>/<rest>, metadata under meta/<hex>.json and
 * the chunk manifest under manifests/<hex>.json. everything is streamed: a
 * multi-gigabyte file never sits in memory.
 *
 * the vault is an offline, local store. remote adapters (see remote.ts) only
 * publish copies of the same bytes elsewhere.
 */
export class Vault {
  readonly root: string;
  readonly quotaBytes: number;
  readonly chunkSize: number;

  private readonly blobsDir: string;
  private readonly metaDir: string;
  private readonly manifestsDir: string;
  private readonly tmpDir: string;
  private ready: Promise<void> | null = null;

  constructor(config: VaultConfig) {
    this.root = config.root;
    this.quotaBytes = config.quotaBytes ?? DEFAULT_QUOTA;
    this.chunkSize = config.chunkSize ?? DEFAULT_CHUNK;
    this.blobsDir = join(this.root, "blobs", "sha256");
    this.metaDir = join(this.root, "meta");
    this.manifestsDir = join(this.root, "manifests");
    this.tmpDir = join(this.root, "tmp");
  }

  private ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = Promise.all([
        mkdir(this.blobsDir, { recursive: true }),
        mkdir(this.metaDir, { recursive: true }),
        mkdir(this.manifestsDir, { recursive: true }),
        mkdir(this.tmpDir, { recursive: true }),
      ]).then(() => undefined);
    }
    return this.ready;
  }

  blobPath(cid: string): string {
    const hex = parseCid(cid);
    return join(this.blobsDir, hex.slice(0, 2), hex);
  }

  private metaPath(cid: string): string {
    return join(this.metaDir, `${parseCid(cid)}.json`);
  }

  private manifestPath(cid: string): string {
    return join(this.manifestsDir, `${parseCid(cid)}.json`);
  }

  /**
   * ingest a stream. hashes while writing to a temp file, enforces the quota,
   * dedupes identical bytes and records chunk + artifact metadata.
   */
  async putStream(source: AsyncIterable<Uint8Array>, options: PutOptions): Promise<PutResult> {
    await this.ensureReady();
    const tmpPath = join(this.tmpDir, `${randomUUID()}.part`);
    const out = createWriteStream(tmpPath);
    const hash = createHash("sha256");
    const chunks: ChunkRef[] = [];
    let chunkHash = createHash("sha256");
    let chunkLen = 0;
    let total = 0;

    try {
      for await (const raw of source) {
        const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        if (buffer.length === 0) continue;

        hash.update(buffer);
        total += buffer.length;

        let offset = 0;
        while (offset < buffer.length) {
          const take = Math.min(this.chunkSize - chunkLen, buffer.length - offset);
          chunkHash.update(buffer.subarray(offset, offset + take));
          chunkLen += take;
          offset += take;
          if (chunkLen === this.chunkSize) {
            chunks.push({ hash: chunkHash.digest("hex"), size: chunkLen });
            chunkHash = createHash("sha256");
            chunkLen = 0;
          }
        }

        if (!out.write(buffer)) await once(out, "drain");
      }

      await new Promise<void>((resolve, reject) => {
        out.on("error", reject);
        out.end(() => resolve());
      });
    } catch (error) {
      out.destroy();
      await rm(tmpPath, { force: true });
      throw error;
    }

    if (chunkLen > 0 || chunks.length === 0) {
      chunks.push({ hash: chunkHash.digest("hex"), size: chunkLen });
    }

    const cid = cidFromHex(hash.digest("hex"));
    const blobPath = this.blobPath(cid);

    try {
      const exists = await stat(blobPath).then(() => true, () => false);
      if (!exists) {
        const usage = await this.usage();
        if (usage.bytes + total > this.quotaBytes) {
          throw new VaultQuotaError(usage.bytes + total, this.quotaBytes);
        }
        await mkdir(dirname(blobPath), { recursive: true });
        await rename(tmpPath, blobPath);
      } else {
        await rm(tmpPath, { force: true });
      }

      const manifest: ChunkManifest = {
        version: 1,
        cid,
        size: total,
        chunkSize: this.chunkSize,
        chunks,
      };
      await writeFile(this.manifestPath(cid), JSON.stringify(manifest));

      const existingMeta = await this.stat(cid).catch(() => null);
      if (!existingMeta) {
        const meta: ArtifactMeta = {
          cid,
          size: total,
          mime: options.mime ?? "application/octet-stream",
          name: options.name,
          createdAt: new Date().toISOString(),
          tags: options.tags ?? [],
          source: options.source,
          chunkCount: chunks.length,
        };
        await writeFile(this.metaPath(cid), JSON.stringify(meta, null, 2));
      }

      return { cid, size: total, deduped: exists };
    } catch (error) {
      await rm(tmpPath, { force: true });
      throw error;
    }
  }

  async putText(text: string, options: PutOptions): Promise<PutResult> {
    async function* once() {
      yield Buffer.from(text, "utf8");
    }
    return this.putStream(once(), {
      mime: "text/plain; charset=utf-8",
      ...options,
    });
  }

  async putJson(value: unknown, options: PutOptions): Promise<PutResult> {
    const text = `${JSON.stringify(value, null, 2)}\n`;
    return this.putText(text, { mime: "application/json", ...options });
  }

  async putFile(path: string, options: PutOptions): Promise<PutResult> {
    return this.putStream(createReadStream(path), options);
  }

  /** open a byte range (or the whole blob) as a readable stream. resumable by offset. */
  open(cid: string, range?: { start?: number; end?: number }) {
    return createReadStream(this.blobPath(cid), range);
  }

  /** read a small artifact fully into memory. manifests and eval reports only. */
  async readAll(cid: string): Promise<Buffer> {
    return readFile(this.blobPath(cid));
  }

  async readJson<T>(cid: string): Promise<T> {
    return JSON.parse((await this.readAll(cid)).toString("utf8")) as T;
  }

  async readRange(cid: string, start: number, length: number): Promise<Buffer> {
    const path = this.blobPath(cid);
    const info = await stat(path);
    if (start < 0 || start >= info.size) return Buffer.alloc(0);
    const end = Math.min(info.size - 1, start + length - 1);
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = createReadStream(path, { start, end });
      stream.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      stream.on("error", reject);
      stream.on("end", () => resolve(Buffer.concat(chunks)));
    });
  }

  async stat(cid: string): Promise<ArtifactMeta> {
    await this.ensureReady();
    try {
      return JSON.parse(await readFile(this.metaPath(cid), "utf8")) as ArtifactMeta;
    } catch {
      throw new ArtifactNotFoundError(cid);
    }
  }

  async has(cid: string): Promise<boolean> {
    try {
      parseCid(cid);
      await stat(this.blobPath(cid));
      return true;
    } catch {
      return false;
    }
  }

  async manifest(cid: string): Promise<ChunkManifest> {
    try {
      return JSON.parse(await readFile(this.manifestPath(cid), "utf8")) as ChunkManifest;
    } catch {
      throw new ArtifactNotFoundError(cid);
    }
  }

  async list(): Promise<ArtifactMeta[]> {
    await this.ensureReady();
    let files: string[] = [];
    try {
      files = await readdir(this.metaDir);
    } catch {
      return [];
    }
    const metas = await Promise.all(
      files
        .filter((file) => file.endsWith(".json"))
        .map(async (file) => {
          try {
            return JSON.parse(await readFile(join(this.metaDir, file), "utf8")) as ArtifactMeta;
          } catch {
            return null;
          }
        }),
    );
    return metas
      .filter((meta): meta is ArtifactMeta => meta !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /**
   * re-hash the stored bytes and compare against the manifest + the cid.
   * catches bit rot, truncated files and manifest tampering.
   */
  async verify(cid: string): Promise<VerifyResult> {
    let manifest: ChunkManifest;
    let meta: ArtifactMeta;
    try {
      manifest = await this.manifest(cid);
      meta = await this.stat(cid);
    } catch {
      return { ok: false, cid, size: 0, chunksChecked: 0, error: "missing manifest or metadata" };
    }

    try {
      const stored = await stat(this.blobPath(cid));
      if (stored.size !== manifest.size || meta.size !== manifest.size) {
        return {
          ok: false,
          cid,
          size: stored.size,
          chunksChecked: 0,
          error: `size mismatch: blob ${stored.size}, manifest ${manifest.size}`,
        };
      }

      const overall = createHash("sha256");
      let chunkHasher = createHash("sha256");
      let chunkLen = 0;
      let chunkIndex = 0;
      let checked = 0;

      for await (const raw of createReadStream(this.blobPath(cid))) {
        const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        overall.update(buffer);
        let offset = 0;
        while (offset < buffer.length) {
          const take = Math.min(manifest.chunkSize - chunkLen, buffer.length - offset);
          chunkHasher.update(buffer.subarray(offset, offset + take));
          chunkLen += take;
          offset += take;
          if (chunkLen === manifest.chunkSize) {
            const expected = manifest.chunks[chunkIndex];
            if (!expected || expected.hash !== chunkHasher.digest("hex")) {
              return {
                ok: false,
                cid,
                size: stored.size,
                chunksChecked: checked,
                error: `chunk ${chunkIndex} hash mismatch`,
              };
            }
            checked += 1;
            chunkIndex += 1;
            chunkHasher = createHash("sha256");
            chunkLen = 0;
          }
        }
      }

      const remaining = manifest.chunks[chunkIndex];
      if (chunkLen > 0 || chunkIndex === 0) {
        if (!remaining || remaining.hash !== chunkHasher.digest("hex") || remaining.size !== chunkLen) {
          return {
            ok: false,
            cid,
            size: stored.size,
            chunksChecked: checked,
            error: `chunk ${chunkIndex} hash mismatch`,
          };
        }
        checked += 1;
        chunkIndex += 1;
      }

      if (chunkIndex !== manifest.chunks.length) {
        return {
          ok: false,
          cid,
          size: stored.size,
          chunksChecked: checked,
          error: "chunk count mismatch",
        };
      }

      if (cidFromHex(overall.digest("hex")) !== cid) {
        return { ok: false, cid, size: stored.size, chunksChecked: checked, error: "cid mismatch" };
      }

      return { ok: true, cid, size: stored.size, chunksChecked: checked };
    } catch (error) {
      return {
        ok: false,
        cid,
        size: 0,
        chunksChecked: 0,
        error: error instanceof Error ? error.message : "unreadable blob",
      };
    }
  }

  async usage(): Promise<VaultUsage> {
    const metas = await this.list();
    return {
      bytes: metas.reduce((total, meta) => total + meta.size, 0),
      count: metas.length,
      quotaBytes: this.quotaBytes,
      chunkSize: this.chunkSize,
    };
  }

  /** export the exact stored bytes to a path on disk. */
  async export(cid: string, destination: string): Promise<void> {
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(this.blobPath(cid), destination);
  }

  /**
   * garbage collection. removes artifacts that are not in `keep` (and, when
   * `maxAgeMs` is set, are older than that). dryRun reports without deleting.
   */
  async gc(options: GcOptions = {}): Promise<GcResult> {
    const keep = new Set(options.keep ?? []);
    const now = Date.now();
    const removed: string[] = [];
    let freedBytes = 0;

    for (const meta of await this.list()) {
      if (keep.has(meta.cid)) continue;
      if (options.maxAgeMs !== undefined) {
        const age = now - new Date(meta.createdAt).getTime();
        if (age <= options.maxAgeMs) continue;
      }
      removed.push(meta.cid);
      freedBytes += meta.size;
      if (options.dryRun) continue;
      await unlink(this.blobPath(meta.cid)).catch(() => undefined);
      await unlink(this.metaPath(meta.cid)).catch(() => undefined);
      await unlink(this.manifestPath(meta.cid)).catch(() => undefined);
    }

    return { removed, freedBytes, dryRun: options.dryRun ?? false };
  }
}

export { sha256Hex };
