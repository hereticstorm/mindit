import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { sha256, pda, base58 } from "./store";
import { createHash } from "node:crypto";

export type ChainEventType = "ModelRegistered" | "ArtifactVerified" | "ContributionAccepted";

export interface ChainEvent {
  slot: number;
  signature: string;
  program: "mindit_models";
  type: ChainEventType;
  accounts: Record<string, string>;
  data: Record<string, unknown>;
  timestamp: string;
  prev: string;
}

export interface ModelCommitmentInput {
  modelKey: string;
  family: string;
  version: string;
  kind: string;
  parentKey?: string;
  baseModel?: string;
  baseHash?: string;
  adapterCid?: string;
  datasetCid?: string;
  evalCid?: string;
  artifactCids: string[];
  license: string;
  owner: string;
  endpoint?: string;
  publishedAt: string;
  metadataCid?: string;
}

export interface ModelCommitment {
  modelKey: string;
  address: string;
  modelId: string;
  family: string;
  version: string;
  kind: string;
  parentKey?: string;
  baseModel?: string;
  baseHash?: string;
  adapterCid?: string;
  datasetCid?: string;
  evalCid?: string;
  artifactRoot: string;
  license: string;
  owner: string;
  endpoint?: string;
  publishedAt: string;
  metadataCid?: string;
  slot: number;
  signature: string;
  verified: boolean;
  verifiedSlot?: number;
}

/** commitment root over the sorted artifact cids. */
export function artifactRootOf(cids: string[]): string {
  return sha256([...cids].sort().join("\n"));
}

/**
 * Local, file-backed mirror of the `mindit_models` Anchor program.
 *
 * It records the same compact commitments (hashes, roots, keys) that the
 * on-chain program stores — never model weights — in an append-only event log
 * with hash-linked signatures. It is a deterministic local chain for dev and
 * tests; it is NOT a solana validator and proves nothing outside this machine.
 */
export class LocalChainRegistry {
  private events: ChainEvent[] = [];

  constructor(private readonly filePath: string) {
    if (existsSync(filePath)) {
      const lines = readFileSync(filePath, "utf8").split("\n").filter(Boolean);
      for (const line of lines) {
        try {
          this.events.push(JSON.parse(line) as ChainEvent);
        } catch {
          // ignore corrupt tail
        }
      }
    }
  }

  private append(type: ChainEventType, accounts: Record<string, string>, data: Record<string, unknown>): ChainEvent {
    const prev = this.events.at(-1)?.signature ?? "genesis";
    const slot = this.events.length + 1;
    const timestamp = new Date().toISOString();
    const signature = base58(
      createHash("sha256")
        .update(JSON.stringify({ slot, type, accounts, data, prev, timestamp }))
        .digest(),
    );
    const event: ChainEvent = { slot, signature, program: "mindit_models", type, accounts, data, timestamp, prev };
    mkdirSync(dirname(this.filePath), { recursive: true });
    appendFileSync(this.filePath, `${JSON.stringify(event)}\n`);
    this.events.push(event);
    return event;
  }

  eventsList(): ChainEvent[] {
    return [...this.events].reverse();
  }

  /** verify the hash-linked event log is intact. */
  verifyLog(): { ok: boolean; events: number; brokenAt?: number } {
    let prev = "genesis";
    for (const event of this.events) {
      if (event.prev !== prev) return { ok: false, events: this.events.length, brokenAt: event.slot };
      const expected = base58(
        createHash("sha256")
          .update(
            JSON.stringify({
              slot: event.slot,
              type: event.type,
              accounts: event.accounts,
              data: event.data,
              prev: event.prev,
              timestamp: event.timestamp,
            }),
          )
          .digest(),
      );
      if (expected !== event.signature) return { ok: false, events: this.events.length, brokenAt: event.slot };
      prev = event.signature;
    }
    return { ok: true, events: this.events.length };
  }

  registerModel(input: ModelCommitmentInput): ChainEvent {
    if (this.modelCommitment(input.modelKey)) {
      throw new Error(`model ${input.modelKey} is already registered in the chain registry`);
    }
    const [modelId, version = "0.1.0"] = input.modelKey.split("@");
    const accounts: Record<string, string> = {
      modelAccount: pda(`model:${input.modelKey}`),
      owner: input.owner,
    };
    const data: Record<string, unknown> = {
      modelKey: input.modelKey,
      modelId,
      version,
      family: input.family,
      kind: input.kind,
      parentKey: input.parentKey ?? null,
      baseModel: input.baseModel ?? null,
      baseHash: input.baseHash ?? null,
      adapterCid: input.adapterCid ?? null,
      datasetCid: input.datasetCid ?? null,
      evalCid: input.evalCid ?? null,
      artifactRoot: artifactRootOf(input.artifactCids),
      artifactCount: input.artifactCids.length,
      license: input.license,
      endpoint: input.endpoint ?? null,
      publishedAt: input.publishedAt,
      metadataCid: input.metadataCid ?? null,
    };
    return this.append("ModelRegistered", accounts, data);
  }

  markVerified(modelKey: string): ChainEvent {
    const commitment = this.modelCommitment(modelKey);
    if (!commitment) throw new Error(`unknown model ${modelKey}`);
    if (commitment.verified) {
      return this.events.find(
        (event) =>
          event.type === "ArtifactVerified" && event.accounts.modelAccount === commitment.address,
      )!;
    }
    return this.append(
      "ArtifactVerified",
      { modelAccount: commitment.address, owner: commitment.owner, verifiedBy: commitment.owner },
      { modelKey, artifactRoot: commitment.artifactRoot },
    );
  }

  attestContribution(input: { contributionId: string; contentHash: string; author: string; datasetCid?: string; collectionId?: string }): ChainEvent {
    return this.append(
      "ContributionAccepted",
      {
        contributionAccount: pda(`contribution:${input.contributionId}`),
        author: input.author,
        datasetAccount: input.datasetCid ? pda(`dataset:${input.datasetCid}`) : "",
      },
      {
        contributionId: input.contributionId,
        contentHash: input.contentHash,
        collectionId: input.collectionId ?? null,
        datasetCid: input.datasetCid ?? null,
      },
    );
  }

  /** latest commitment for a model version, assembled from registration + verification events. */
  modelCommitment(modelKey: string): ModelCommitment | null {
    const registered = this.events.find(
      (event) => event.type === "ModelRegistered" && event.data.modelKey === modelKey,
    );
    if (!registered) return null;
    const data = registered.data as Record<string, unknown>;
    const verifiedEvent = this.events.find(
      (event) =>
        event.type === "ArtifactVerified" &&
        event.accounts.modelAccount === registered.accounts.modelAccount,
    );
    return {
      modelKey,
      address: registered.accounts.modelAccount!,
      modelId: String(data.modelId),
      family: String(data.family),
      version: String(data.version),
      kind: String(data.kind),
      parentKey: (data.parentKey as string | null) ?? undefined,
      baseModel: (data.baseModel as string | null) ?? undefined,
      baseHash: (data.baseHash as string | null) ?? undefined,
      adapterCid: (data.adapterCid as string | null) ?? undefined,
      datasetCid: (data.datasetCid as string | null) ?? undefined,
      evalCid: (data.evalCid as string | null) ?? undefined,
      artifactRoot: String(data.artifactRoot),
      license: String(data.license),
      owner: registered.accounts.owner!,
      endpoint: (data.endpoint as string | null) ?? undefined,
      publishedAt: String(data.publishedAt),
      metadataCid: (data.metadataCid as string | null) ?? undefined,
      slot: registered.slot,
      signature: registered.signature,
      verified: Boolean(verifiedEvent),
      verifiedSlot: verifiedEvent?.slot,
    };
  }

  accounts(): ModelCommitment[] {
    const keys = new Set(
      this.events.filter((event) => event.type === "ModelRegistered").map((event) => String(event.data.modelKey)),
    );
    return [...keys].map((key) => this.modelCommitment(key)!).filter(Boolean);
  }
}
