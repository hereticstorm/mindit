import { existsSync, readFileSync } from "node:fs";
import type { Vault } from "@mindit/vault";
import { readJsonFile, writeJsonFile } from "./store";

export type ModelKind = "base" | "finetune" | "adapter" | "quantized" | "rag";
export type VerificationStatus = "unverified" | "verified" | "failed";

export interface EvalMetrics {
  loss: number;
  perplexity: number;
  accuracy: number;
  samples: number;
}

export interface ModelEvaluation {
  before: EvalMetrics;
  after: EvalMetrics;
  /** true only when the evaluation shows a lower loss after adaptation */
  improved: boolean;
  simulated?: boolean;
  evaluator?: string;
}

export interface ModelContributor {
  name: string;
  role: string;
}

export interface ModelVersion {
  key: string;
  id: string;
  version: string;
  family: string;
  name: string;
  kind: ModelKind;
  parentKey?: string;
  /** base model reference for derived versions, e.g. "Qwen/Qwen2.5-0.5B-Instruct" */
  baseModel?: string;
  baseHash?: string;
  adapterCid?: string;
  datasetCid?: string;
  evalCid?: string;
  artifactCids: string[];
  architecture: { type: string; parameters: number; contextLength?: number };
  quantization: string;
  license: string;
  contributors: ModelContributor[];
  owner: string;
  trainingConfig?: Record<string, unknown>;
  evaluation?: ModelEvaluation;
  publishedAt: string;
  verification: { status: VerificationStatus; checkedAt?: string; details?: string };
  endpoint?: string;
  description?: string;
  /** true when the version came from the explicitly simulated runner */
  simulatedTraining?: boolean;
  /** set when the model reference was imported from a model hub */
  hub?: {
    provider: "huggingface";
    repoId: string;
    commitSha: string;
    files: number;
    filesRoot: string;
    url: string;
    license?: string;
  };
}

export interface RegisterModelInput {
  id: string;
  version?: string;
  family?: string;
  name?: string;
  kind: ModelKind;
  parentKey?: string;
  baseModel?: string;
  baseHash?: string;
  adapterCid?: string;
  datasetCid?: string;
  evalCid?: string;
  artifactCids?: string[];
  architecture?: { type: string; parameters: number; contextLength?: number };
  quantization?: string;
  license?: string;
  contributors?: ModelContributor[];
  owner?: string;
  trainingConfig?: Record<string, unknown>;
  evaluation?: ModelEvaluation;
  endpoint?: string;
  description?: string;
  simulatedTraining?: boolean;
  hub?: ModelVersion["hub"];
}

export interface ModelVerification {
  modelKey: string;
  ok: boolean;
  checkedAt: string;
  artifacts: Array<{ cid: string; ok: boolean; size?: number; error?: string }>;
}

interface RegistryFile {
  version: 1;
  models: ModelVersion[];
}

export function modelKey(id: string, version: string): string {
  return `${id}@${version}`;
}

export function makeKey(input: { id: string; version?: string }): string {
  return modelKey(input.id, input.version ?? "0.1.0");
}

/**
 * Versioned model registry: families, versions, branching parents and
 * integrity verification. hashes/commitments only; weights live in the vault.
 */
export class ModelRegistry {
  private data: RegistryFile;

  constructor(private readonly filePath: string) {
    this.data = readJsonFile<RegistryFile>(filePath, { version: 1, models: [] });
  }

  private save(): void {
    writeJsonFile(this.filePath, this.data);
  }

  list(): ModelVersion[] {
    return [...this.data.models].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  }

  get(key: string): ModelVersion {
    const found = this.data.models.find((model) => model.key === key);
    if (!found) throw new Error(`unknown model version: ${key}`);
    return found;
  }

  has(key: string): boolean {
    return this.data.models.some((model) => model.key === key);
  }

  register(input: RegisterModelInput): ModelVersion {
    const version = input.version ?? "0.1.0";
    const key = modelKey(input.id, version);
    if (this.has(key)) throw new Error(`model version already exists: ${key}`);
    if (input.kind === "base" && input.parentKey) {
      throw new Error("a base model cannot have a parent version");
    }
    if (input.parentKey && !this.has(input.parentKey)) {
      throw new Error(`parent model version not found: ${input.parentKey}`);
    }
    const parent = input.parentKey ? this.get(input.parentKey) : null;
    const versionPattern = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/;
    if (!versionPattern.test(version)) throw new Error("version must look like 0.1.0");

    const artifactCids = [...new Set(input.artifactCids ?? [])];
    for (const cid of [input.baseHash, input.adapterCid, input.datasetCid, input.evalCid]) {
      if (cid && !artifactCids.includes(cid)) artifactCids.push(cid);
    }

    const model: ModelVersion = {
      key,
      id: input.id,
      version,
      family: input.family ?? parent?.family ?? input.id,
      name: input.name ?? `${input.id} ${version}`,
      kind: input.kind,
      parentKey: input.parentKey,
      baseModel: input.baseModel,
      baseHash: input.baseHash,
      adapterCid: input.adapterCid,
      datasetCid: input.datasetCid,
      evalCid: input.evalCid,
      artifactCids,
      architecture: input.architecture ?? { type: "unknown", parameters: 0 },
      quantization: input.quantization ?? "none",
      license: input.license ?? "Apache-2.0",
      contributors: input.contributors ?? [{ name: input.owner ?? "mindit", role: "publisher" }],
      owner: input.owner ?? "mindit",
      trainingConfig: input.trainingConfig,
      evaluation: input.evaluation,
      publishedAt: new Date().toISOString(),
      verification: { status: "unverified" },
      endpoint: input.endpoint,
      description: input.description,
      simulatedTraining: input.simulatedTraining,
      hub: input.hub,
    };

    this.data.models.push(model);
    this.save();
    return model;
  }

  /** mark a derived version's adapter/base fields without changing identity. */
  setEndpoint(key: string, endpoint: string): ModelVersion {
    const model = this.get(key);
    model.endpoint = endpoint;
    this.save();
    return model;
  }

  /** re-hash every artifact of a version against the vault. */
  async verify(key: string, vault: Vault): Promise<ModelVerification> {
    const model = this.get(key);
    if (model.artifactCids.length === 0) {
      model.verification = {
        status: "unverified",
        checkedAt: new Date().toISOString(),
        details: "no artifacts registered for this version",
      };
      this.save();
      return { modelKey: key, ok: false, checkedAt: new Date().toISOString(), artifacts: [] };
    }

    const artifacts: ModelVerification["artifacts"] = [];
    for (const cid of model.artifactCids) {
      if (!existsSync(vault.blobPath(cid))) {
        artifacts.push({ cid, ok: false, error: "artifact missing from vault" });
        continue;
      }
      const result = await vault.verify(cid);
      artifacts.push({ cid, ok: result.ok, size: result.size, error: result.error });
    }

    const ok = artifacts.every((artifact) => artifact.ok);
    const checkedAt = new Date().toISOString();
    model.verification = {
      status: ok ? "verified" : "failed",
      checkedAt,
      details: ok
        ? `${artifacts.length} artifact${artifacts.length === 1 ? "" : "s"} match their commitments`
        : artifacts.find((artifact) => !artifact.ok)?.error ?? "verification failed",
    };
    this.save();
    return { modelKey: key, ok, checkedAt, artifacts };
  }

  /** walk the parent chain from the root down to this version. */
  ancestors(key: string): ModelVersion[] {
    const chain: ModelVersion[] = [];
    let current = this.get(key);
    const seen = new Set<string>([current.key]);
    while (current.parentKey) {
      if (seen.has(current.parentKey)) break;
      const parent = this.data.models.find((model) => model.key === current.parentKey);
      if (!parent) break;
      chain.unshift(parent);
      seen.add(parent.key);
      current = parent;
    }
    return chain;
  }

  descendants(key: string): ModelVersion[] {
    const out: ModelVersion[] = [];
    const queue = [key];
    while (queue.length > 0) {
      const parent = queue.shift()!;
      for (const model of this.data.models) {
        if (model.parentKey === parent && !out.some((item) => item.key === model.key)) {
          out.push(model);
          queue.push(model.key);
        }
      }
    }
    return out;
  }

  lineage(key: string): { node: ModelVersion; ancestors: ModelVersion[]; descendants: ModelVersion[]; depth: number } {
    const node = this.get(key);
    const ancestors = this.ancestors(key);
    return { node, ancestors, descendants: this.descendants(key), depth: ancestors.length };
  }

  /** compact forest for the lineage explorer. */
  tree(): Array<Pick<ModelVersion, "key" | "id" | "version" | "name" | "kind" | "parentKey" | "family" | "verification" | "publishedAt" | "simulatedTraining" | "license">> {
    return this.list()
      .reverse()
      .map(({ key, id, version, name, kind, parentKey, family, verification, publishedAt, simulatedTraining, license }) => ({
        key,
        id,
        version,
        name,
        kind,
        parentKey,
        family,
        verification,
        publishedAt,
        simulatedTraining,
        license,
      }));
  }
}
