import type { Vault } from "@mindit/vault";
import { newId, readJsonFile, sha256, writeJsonFile } from "./store";

export type RecordKind =
  | "knowledge"
  | "training_example"
  | "eval_example"
  | "research_note"
  | "correction"
  | "agent_trajectory";

export const RECORD_KINDS: RecordKind[] = [
  "knowledge",
  "training_example",
  "eval_example",
  "research_note",
  "correction",
  "agent_trajectory",
];

export type ImportFormat = "text" | "markdown" | "json" | "jsonl";

export interface DatasetRecord {
  id: string;
  content: string;
  contentHash: string;
  kind: RecordKind;
  license: string;
  author: string;
  source?: string;
  provenance?: string;
  createdAt: string;
}

export interface DatasetVersion {
  id: string;
  number: number;
  collectionId: string;
  createdAt: string;
  recordCount: number;
  recordsHash: string;
  manifestCid: string;
  previousVersionId?: string;
  note?: string;
  kinds: Record<string, number>;
  entries: Array<{ recordId: string; contentHash: string; kind: RecordKind }>;
}

export interface Collection {
  id: string;
  name: string;
  description: string;
  license: string;
  author: string;
  createdAt: string;
  records: DatasetRecord[];
  versions: DatasetVersion[];
}

export interface ImportInput {
  format: ImportFormat;
  content: string;
  kind?: RecordKind;
  license?: string;
  author?: string;
  source?: string;
  provenance?: string;
}

export interface ImportResult {
  added: DatasetRecord[];
  duplicates: number;
  errors: string[];
}

export interface DatasetComparison {
  fromVersionId: string;
  toVersionId: string;
  added: Array<{ recordId: string; contentHash: string; kind: RecordKind }>;
  removed: Array<{ recordId: string; contentHash: string; kind: RecordKind }>;
  changed: Array<{ recordId: string; kind: RecordKind; beforeHash: string; afterHash: string; preview?: string }>;
}

export interface DatasetManifest {
  format: "mindit-dataset-manifest@1";
  collectionId: string;
  collectionName: string;
  number: number;
  createdAt: string;
  license: string;
  recordCount: number;
  recordsHash: string;
  kinds: Record<string, number>;
  records: Array<{ recordId: string; contentHash: string; kind: RecordKind; license: string; author: string; source?: string }>;
}

interface DatasetsFile {
  version: 1;
  collections: Collection[];
}

interface RawItem {
  content?: unknown;
  text?: unknown;
  kind?: unknown;
  license?: unknown;
  author?: unknown;
  source?: unknown;
  provenance?: unknown;
}

function isRecordKind(value: unknown): value is RecordKind {
  return typeof value === "string" && (RECORD_KINDS as string[]).includes(value);
}

function toRecordInput(item: unknown, defaults: ImportInput): { content: string; kind: RecordKind; license: string; author: string; source?: string; provenance?: string } | null {
  if (typeof item === "string") {
    const content = item.trim();
    if (!content) return null;
    return {
      content,
      kind: defaults.kind ?? "knowledge",
      license: defaults.license ?? "CC-BY-4.0",
      author: defaults.author ?? "anonymous",
      source: defaults.source,
      provenance: defaults.provenance,
    };
  }
  if (item && typeof item === "object") {
    const raw = item as RawItem;
    const content = typeof raw.content === "string" ? raw.content : typeof raw.text === "string" ? raw.text : "";
    const trimmed = content.trim();
    if (!trimmed) return null;
    return {
      content: trimmed,
      kind: isRecordKind(raw.kind) ? raw.kind : (defaults.kind ?? "knowledge"),
      license: typeof raw.license === "string" ? raw.license : (defaults.license ?? "CC-BY-4.0"),
      author: typeof raw.author === "string" ? raw.author : (defaults.author ?? "anonymous"),
      source: typeof raw.source === "string" ? raw.source : defaults.source,
      provenance: typeof raw.provenance === "string" ? raw.provenance : defaults.provenance,
    };
  }
  return null;
}

/** parse text, markdown, json or jsonl into normalized record inputs. */
export function parseRecords(input: ImportInput): { records: Array<{ content: string; kind: RecordKind; license: string; author: string; source?: string; provenance?: string }>; errors: string[] } {
  const errors: string[] = [];
  const records: Array<{ content: string; kind: RecordKind; license: string; author: string; source?: string; provenance?: string }> = [];

  if (input.format === "text" || input.format === "markdown") {
    const content = input.content.trim();
    if (!content) return { records, errors: ["content is empty"] };
    const rec = toRecordInput(content, input);
    if (rec) records.push(rec);
    return { records, errors };
  }

  if (input.format === "json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(input.content);
    } catch (error) {
      return { records, errors: [`invalid json: ${error instanceof Error ? error.message : "parse error"}`] };
    }
    const items = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { records?: unknown[] }).records)
        ? (parsed as { records: unknown[] }).records
        : [parsed];
    items.forEach((item, index) => {
      const rec = toRecordInput(item, input);
      if (rec) records.push(rec);
      else errors.push(`item ${index} has no content/text`);
    });
    return { records, errors };
  }

  // jsonl / ndjson
  input.content.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const rec = toRecordInput(JSON.parse(trimmed), input);
      if (rec) records.push(rec);
      else errors.push(`line ${index + 1}: no content/text`);
    } catch {
      errors.push(`line ${index + 1}: invalid json`);
    }
  });
  return { records, errors };
}

export function normalizeHash(content: string): string {
  return sha256(content.trim());
}

/**
 * Knowledge collections + versioned dataset manifests.
 *
 * a record's kind makes the distinction explicit: "knowledge" is available for
 * retrieval, "training_example"/"eval_example" are only used when an experiment
 * asks for them, and parameters only change when an experiment runs.
 */
export class DatasetStudio {
  private data: DatasetsFile;

  constructor(
    private readonly filePath: string,
    private readonly vault: Vault,
  ) {
    this.data = readJsonFile<DatasetsFile>(filePath, { version: 1, collections: [] });
  }

  private save(): void {
    writeJsonFile(this.filePath, this.data);
  }

  list(): Collection[] {
    return [...this.data.collections].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(collectionId: string): Collection {
    const collection = this.data.collections.find((item) => item.id === collectionId);
    if (!collection) throw new Error(`collection not found: ${collectionId}`);
    return collection;
  }

  createCollection(input: { name: string; description?: string; license?: string; author?: string }): Collection {
    const name = input.name.trim();
    if (name.length < 2) throw new Error("collection name must be at least 2 characters");
    const collection: Collection = {
      id: newId("col"),
      name,
      description: (input.description ?? "").trim(),
      license: input.license ?? "CC-BY-4.0",
      author: input.author ?? "mindit",
      createdAt: new Date().toISOString(),
      records: [],
      versions: [],
    };
    this.data.collections.push(collection);
    this.save();
    return collection;
  }

  deleteCollection(collectionId: string): void {
    this.data.collections = this.data.collections.filter((item) => item.id !== collectionId);
    this.save();
  }

  importRecords(collectionId: string, input: ImportInput): ImportResult {
    const collection = this.get(collectionId);
    const parsed = parseRecords(input);
    const existing = new Set(collection.records.map((record) => record.contentHash));
    const added: DatasetRecord[] = [];
    let duplicates = 0;

    for (const rec of parsed.records) {
      const contentHash = normalizeHash(rec.content);
      if (existing.has(contentHash)) {
        duplicates += 1;
        continue;
      }
      existing.add(contentHash);
      const record: DatasetRecord = {
        id: newId("rec"),
        content: rec.content,
        contentHash,
        kind: rec.kind,
        license: rec.license,
        author: rec.author,
        source: rec.source,
        provenance: rec.provenance,
        createdAt: new Date().toISOString(),
      };
      collection.records.push(record);
      added.push(record);
    }

    this.save();
    return { added, duplicates, errors: parsed.errors };
  }

  addRecord(collectionId: string, rec: { content: string; kind: RecordKind; license: string; author: string; source?: string; provenance?: string }): DatasetRecord {
    const collection = this.get(collectionId);
    const content = rec.content.trim();
    if (!content) throw new Error("record content is empty");
    const contentHash = normalizeHash(content);
    if (collection.records.some((record) => record.contentHash === contentHash)) {
      throw new Error("a record with identical content already exists in this collection");
    }
    const record: DatasetRecord = {
      id: newId("rec"),
      content,
      contentHash,
      kind: rec.kind,
      license: rec.license,
      author: rec.author,
      source: rec.source,
      provenance: rec.provenance,
      createdAt: new Date().toISOString(),
    };
    collection.records.push(record);
    this.save();
    return record;
  }

  updateRecord(
    collectionId: string,
    recordId: string,
    patch: Partial<Pick<DatasetRecord, "content" | "kind" | "license" | "provenance" | "source">>,
  ): DatasetRecord {
    const collection = this.get(collectionId);
    const record = collection.records.find((item) => item.id === recordId);
    if (!record) throw new Error(`record not found: ${recordId}`);

    if (patch.content !== undefined) {
      const content = patch.content.trim();
      if (!content) throw new Error("record content is empty");
      const contentHash = normalizeHash(content);
      if (collection.records.some((item) => item.id !== recordId && item.contentHash === contentHash)) {
        throw new Error("another record with identical content already exists in this collection");
      }
      record.content = content;
      record.contentHash = contentHash;
    }
    if (patch.kind !== undefined) {
      if (!isRecordKind(patch.kind)) throw new Error(`invalid record kind: ${patch.kind}`);
      record.kind = patch.kind;
    }
    if (patch.license !== undefined) record.license = patch.license;
    if (patch.provenance !== undefined) record.provenance = patch.provenance;
    if (patch.source !== undefined) record.source = patch.source;
    this.save();
    return record;
  }

  deleteRecord(collectionId: string, recordId: string): void {
    const collection = this.get(collectionId);
    collection.records = collection.records.filter((record) => record.id !== recordId);
    this.save();
  }

  getVersion(collectionId: string, versionId: string): DatasetVersion {
    const collection = this.get(collectionId);
    const version = collection.versions.find((item) => item.id === versionId);
    if (!version) throw new Error(`dataset version not found: ${versionId}`);
    return version;
  }

  latestVersion(collectionId: string): DatasetVersion | null {
    const collection = this.get(collectionId);
    return collection.versions.at(-1) ?? null;
  }

  /** snapshot the current records into a content-addressed version manifest stored in the vault. */
  async createVersion(collectionId: string, options: { note?: string } = {}): Promise<DatasetVersion> {
    const collection = this.get(collectionId);
    if (collection.records.length === 0) throw new Error("cannot version an empty collection");
    if (collection.versions.length === 0) {
      // make sure there is something to train on before freezing a version
    }

    const sorted = [...collection.records].sort((a, b) => a.contentHash.localeCompare(b.contentHash));
    const recordsHash = sha256(sorted.map((record) => record.contentHash).join("\n"));
    const number = collection.versions.length + 1;
    const createdAt = new Date().toISOString();
    const kinds: Record<string, number> = {};
    for (const record of sorted) kinds[record.kind] = (kinds[record.kind] ?? 0) + 1;

    const manifest: DatasetManifest = {
      format: "mindit-dataset-manifest@1",
      collectionId,
      collectionName: collection.name,
      number,
      createdAt,
      license: collection.license,
      recordCount: sorted.length,
      recordsHash,
      kinds,
      records: sorted.map((record) => ({
        recordId: record.id,
        contentHash: record.contentHash,
        kind: record.kind,
        license: record.license,
        author: record.author,
        source: record.source,
      })),
    };

    const stored = await this.vault.putJson(manifest, {
      name: `${collection.id}-v${number}.manifest.json`,
      tags: ["dataset-manifest", collectionId],
      source: "dataset-studio",
    });

    const version: DatasetVersion = {
      id: newId("dsv"),
      number,
      collectionId,
      createdAt,
      recordCount: sorted.length,
      recordsHash,
      manifestCid: stored.cid,
      previousVersionId: collection.versions.at(-1)?.id,
      note: options.note,
      kinds,
      entries: sorted.map((record) => ({ recordId: record.id, contentHash: record.contentHash, kind: record.kind })),
    };

    collection.versions.push(version);
    this.save();
    return version;
  }

  /** training-ready jsonl. every line is a self-describing record. */
  exportJsonl(collectionId: string, options: { versionId?: string; kinds?: RecordKind[] } = {}): string {
    const collection = this.get(collectionId);
    let records = collection.records;
    if (options.versionId) {
      const version = this.getVersion(collectionId, options.versionId);
      const allowed = new Set(version.entries.map((entry) => `${entry.recordId}:${entry.contentHash}`));
      records = records.filter((record) => allowed.has(`${record.id}:${record.contentHash}`));
    }
    if (options.kinds?.length) {
      const kinds = new Set(options.kinds);
      records = records.filter((record) => kinds.has(record.kind));
    }
    return records
      .map((record) =>
        JSON.stringify({
          text: record.content,
          kind: record.kind,
          contentHash: record.contentHash,
          source: record.source ?? collection.name,
          license: record.license,
          author: record.author,
        }),
      )
      .join("\n");
  }

  compareVersions(collectionId: string, fromVersionId: string, toVersionId: string): DatasetComparison {
    const collection = this.get(collectionId);
    const from = this.getVersion(collectionId, fromVersionId);
    const to = this.getVersion(collectionId, toVersionId);
    const fromMap = new Map(from.entries.map((entry) => [entry.recordId, entry]));
    const toMap = new Map(to.entries.map((entry) => [entry.recordId, entry]));
    const preview = (recordId: string) =>
      collection.records.find((record) => record.id === recordId)?.content.slice(0, 140);

    const comparison: DatasetComparison = {
      fromVersionId,
      toVersionId,
      added: [],
      removed: [],
      changed: [],
    };

    for (const [recordId, entry] of toMap) {
      const before = fromMap.get(recordId);
      if (!before) comparison.added.push({ recordId, contentHash: entry.contentHash, kind: entry.kind });
      else if (before.contentHash !== entry.contentHash) {
        comparison.changed.push({
          recordId,
          kind: entry.kind,
          beforeHash: before.contentHash,
          afterHash: entry.contentHash,
          preview: preview(recordId),
        });
      }
    }
    for (const [recordId, entry] of fromMap) {
      if (!toMap.has(recordId)) comparison.removed.push({ recordId, contentHash: entry.contentHash, kind: entry.kind });
    }
    return comparison;
  }
}
