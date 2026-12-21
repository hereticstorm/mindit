import { usdToMicros, type Ledger } from "@mindit/ledger";
import type { LocalChainRegistry } from "./chain";
import type { DatasetStudio, RecordKind } from "./datasets";
import { newId, readJsonFile, sha256, writeJsonFile } from "./store";

export type ContributionKind =
  | "research_note"
  | "training_example"
  | "agent_trajectory"
  | "eval_example"
  | "correction"
  | "knowledge";

export const CONTRIBUTION_KINDS: ContributionKind[] = [
  "research_note",
  "training_example",
  "agent_trajectory",
  "eval_example",
  "correction",
  "knowledge",
];

export type ContributionStatus = "submitted" | "validated" | "reviewed" | "accepted" | "rejected";

export interface QualityCheck {
  id: string;
  passed: boolean;
  detail: string;
  severity: "hard" | "soft";
}

export interface Contribution {
  id: string;
  kind: ContributionKind;
  content: string;
  contentHash: string;
  normalizedHash: string;
  author: string;
  license: string;
  provenance?: string;
  status: ContributionStatus;
  createdAt: string;
  updatedAt: string;
  checks: QualityCheck[];
  riskScore: number;
  reviewNotes?: string;
  reviewedBy?: string;
  includedIn?: { collectionId: string; versionId: string; versionNumber: number; recordId: string; manifestCid: string };
  /** simulated accounting only — never real money */
  rewardMicros?: number;
  simulatedReward: true;
  rewardTxId?: string;
  chainSignature?: string;
}

export interface SubmitContributionInput {
  kind: ContributionKind;
  content: string;
  author: string;
  license?: string;
  provenance?: string;
}

interface ContributionsFile {
  version: 1;
  contributions: Contribution[];
}

export const SIMULATED_CONTRIBUTION_REWARD_MICROS = usdToMicros(0.05);
const MIN_CONTENT = 12;
const MAX_CONTENT = 20_000;
const MAX_PER_HOUR = 6;

const PRIVACY_PATTERNS: Array<{ id: string; label: string; pattern: RegExp }> = [
  { id: "email", label: "email address", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { id: "phone", label: "phone number", pattern: /(?:\+?\d[\d\s().-]{8,}\d)/ },
  { id: "openai_key", label: "api key", pattern: /\bsk-[A-Za-z0-9_-]{16,}/ },
  { id: "stripe_key", label: "api key", pattern: /\b(?:sk|pk)_(?:live|test)_[A-Za-z0-9]{12,}/ },
  { id: "github_token", label: "api key", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
  { id: "aws_key", label: "api key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: "private_key", label: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: "bearer", label: "bearer token", pattern: /\bBearer\s+[A-Za-z0-9._-]{16,}/i },
];

const INJECTION_PATTERNS = [
  /ignore (?:all |the )?(?:previous|prior|above) instructions/i,
  /disregard (?:all )?(?:previous|prior) instructions/i,
  /reveal (?:the )?system prompt/i,
  /<\|im_start\|>/i,
  /<\|system\|>/i,
];

function normalize(content: string): string {
  return content.toLowerCase().replace(/\s+/g, " ").trim();
}

function wordCount(content: string): number {
  return content.trim().split(/\s+/).filter(Boolean).length;
}

/** run all static checks. hard failures send the contribution back as rejected. */
export function runQualityChecks(content: string, existingNormalizedHashes: Set<string>): QualityCheck[] {
  const checks: QualityCheck[] = [];
  const trimmed = content.trim();
  const words = wordCount(trimmed);

  checks.push({
    id: "length",
    passed: trimmed.length >= MIN_CONTENT && trimmed.length <= MAX_CONTENT,
    detail: trimmed.length < MIN_CONTENT ? `too short (min ${MIN_CONTENT} chars)` : trimmed.length > MAX_CONTENT ? "too long" : `${trimmed.length} chars`,
    severity: "hard",
  });

  checks.push({
    id: "substance",
    passed: words >= 4,
    detail: words >= 4 ? `${words} words` : "needs at least 4 words",
    severity: "soft",
  });

  const privacyHit = PRIVACY_PATTERNS.find((item) => item.pattern.test(trimmed));
  checks.push({
    id: "privacy",
    passed: !privacyHit,
    detail: privacyHit ? `looks like it contains a ${privacyHit.label}` : "no emails, phone numbers or keys detected",
    severity: "hard",
  });

  const injectionHit = INJECTION_PATTERNS.some((pattern) => pattern.test(trimmed));
  checks.push({
    id: "poisoning",
    passed: !injectionHit,
    detail: injectionHit ? "contains instruction-override patterns" : "no prompt-injection patterns",
    severity: "hard",
  });

  const unique = new Set(trimmed.toLowerCase().split(/\W+/).filter((word) => word.length > 2)).size;
  const repetition = words === 0 ? 1 : unique / words;
  checks.push({
    id: "repetition",
    passed: repetition >= 0.35,
    detail: repetition >= 0.35 ? "varied content" : "too repetitive (spam-like)",
    severity: "soft",
  });

  const links = trimmed.match(/https?:\/\//g)?.length ?? 0;
  checks.push({
    id: "links",
    passed: links <= 3,
    detail: links <= 3 ? `${links} links` : "too many links",
    severity: "soft",
  });

  const duplicate = existingNormalizedHashes.has(sha256(normalize(trimmed)));
  checks.push({
    id: "duplicate",
    passed: !duplicate,
    detail: duplicate ? "duplicate: near-identical contribution already exists" : "no duplicate found",
    severity: "hard",
  });

  return checks;
}

/**
 * Contribution lifecycle:
 *   submitted -> validated -> reviewed -> accepted | rejected
 *
 * nothing is trained automatically. accepting a contribution appends it to a
 * collection, cuts a new dataset version, records a hash-linked attestation and
 * books a bounded SIMULATED reward. no real value is promised or transferred.
 */
export class ContributionNetwork {
  private data: ContributionsFile;

  constructor(
    private readonly filePath: string,
    private readonly deps: {
      datasets: DatasetStudio;
      ledger?: Ledger;
      chain?: LocalChainRegistry;
    },
  ) {
    this.data = readJsonFile<ContributionsFile>(filePath, { version: 1, contributions: [] });
  }

  private save(): void {
    writeJsonFile(this.filePath, this.data);
  }

  list(): Contribution[] {
    return [...this.data.contributions].reverse();
  }

  get(id: string): Contribution {
    const contribution = this.data.contributions.find((item) => item.id === id);
    if (!contribution) throw new Error(`contribution not found: ${id}`);
    return contribution;
  }

  private normalizedHashes(excludeId?: string): Set<string> {
    return new Set(
      this.data.contributions
        .filter((item) => item.id !== excludeId && item.status !== "rejected")
        .map((item) => item.normalizedHash),
    );
  }

  submit(input: SubmitContributionInput): Contribution {
    if (!CONTRIBUTION_KINDS.includes(input.kind)) throw new Error(`unknown contribution kind: ${input.kind}`);
    const content = input.content.trim();
    const author = input.author.trim();
    if (!author) throw new Error("author is required");
    if (!content) throw new Error("content is required");

    const hourAgo = Date.now() - 3_600_000;
    const recent = this.data.contributions.filter(
      (item) => item.author === author && new Date(item.createdAt).getTime() >= hourAgo,
    ).length;
    if (recent >= MAX_PER_HOUR) throw new Error("rate limit: too many contributions from this author in the last hour");

    const contentHash = sha256(content);
    if (this.data.contributions.some((item) => item.contentHash === contentHash && item.status !== "rejected")) {
      throw new Error("an identical contribution has already been submitted");
    }

    const now = new Date().toISOString();
    const contribution: Contribution = {
      id: newId("ctb"),
      kind: input.kind,
      content,
      contentHash,
      normalizedHash: sha256(normalize(content)),
      author,
      license: input.license?.trim() || "CC-BY-4.0",
      provenance: input.provenance?.trim() || undefined,
      status: "submitted",
      createdAt: now,
      updatedAt: now,
      checks: [],
      riskScore: 0,
      simulatedReward: true,
    };
    this.data.contributions.push(contribution);
    this.save();
    return contribution;
  }

  validate(id: string): Contribution {
    const contribution = this.get(id);
    if (contribution.status !== "submitted") {
      throw new Error(`cannot validate a contribution in status ${contribution.status}`);
    }
    const checks = runQualityChecks(contribution.content, this.normalizedHashes(id));
    const risk = Math.min(
      1,
      checks.filter((check) => !check.passed).reduce((sum, check) => sum + (check.severity === "hard" ? 0.35 : 0.1), 0),
    );
    contribution.checks = checks;
    contribution.riskScore = Number(risk.toFixed(2));
    contribution.updatedAt = new Date().toISOString();

    const failed = checks.filter((check) => !check.passed && check.severity === "hard");
    if (failed.length > 0) {
      contribution.status = "rejected";
      contribution.reviewNotes = `auto-rejected: ${failed.map((check) => check.detail).join("; ")}`;
      contribution.reviewedBy = "quality-checks";
    } else {
      contribution.status = "validated";
    }
    this.save();
    return contribution;
  }

  review(id: string, input: { reviewer: string; notes?: string }): Contribution {
    const contribution = this.get(id);
    if (contribution.status !== "validated") {
      throw new Error(`cannot review a contribution in status ${contribution.status}`);
    }
    if (!input.reviewer.trim()) throw new Error("reviewer is required");
    contribution.status = "reviewed";
    contribution.reviewedBy = input.reviewer.trim();
    contribution.reviewNotes = input.notes?.trim() || contribution.reviewNotes;
    contribution.updatedAt = new Date().toISOString();
    this.save();
    return contribution;
  }

  reject(id: string, input: { reviewer: string; reason: string }): Contribution {
    const contribution = this.get(id);
    if (["accepted", "rejected"].includes(contribution.status)) {
      throw new Error(`contribution is already ${contribution.status}`);
    }
    if (!input.reason.trim()) throw new Error("a rejection reason is required");
    contribution.status = "rejected";
    contribution.reviewedBy = input.reviewer.trim() || "reviewer";
    contribution.reviewNotes = input.reason.trim();
    contribution.updatedAt = new Date().toISOString();
    this.save();
    return contribution;
  }

  /**
   * accept a validated/reviewed contribution: append to the collection, cut a
   * new dataset version, attest on the local chain and book a bounded simulated
   * reward. nothing is trained automatically and no real funds move.
   */
  async accept(
    id: string,
    input: { collectionId: string; reviewer: string; note?: string },
  ): Promise<{ contribution: Contribution; versionId: string; manifestCid: string }> {
    const contribution = this.get(id);
    if (contribution.status !== "validated" && contribution.status !== "reviewed") {
      throw new Error(`cannot accept a contribution in status ${contribution.status}`);
    }
    if (contribution.checks.some((check) => !check.passed && check.severity === "hard")) {
      throw new Error("contribution has unresolved hard check failures");
    }

    const record = this.deps.datasets.addRecord(input.collectionId, {
      content: contribution.content,
      kind: contribution.kind as RecordKind,
      license: contribution.license,
      author: contribution.author,
      provenance: contribution.provenance ?? `contribution:${contribution.id}`,
      source: "contribution-network",
    });
    const version = await this.deps.datasets.createVersion(input.collectionId, {
      note: input.note ?? `includes contribution ${contribution.id}`,
    });

    contribution.status = "accepted";
    contribution.reviewedBy = input.reviewer.trim() || "reviewer";
    contribution.updatedAt = new Date().toISOString();
    contribution.includedIn = {
      collectionId: input.collectionId,
      versionId: version.id,
      versionNumber: version.number,
      recordId: record.id,
      manifestCid: version.manifestCid,
    };

    // bounded simulated reward (not real money)
    contribution.rewardMicros = SIMULATED_CONTRIBUTION_REWARD_MICROS;
    if (this.deps.ledger) {
      const reward = this.deps.ledger.rewardContributor({
        contributorId: contribution.author,
        amountMicros: contribution.rewardMicros,
        idempotencyKey: `contribution:${contribution.id}:reward`,
        ref: contribution.id,
        description: `simulated reward for contribution ${contribution.id}`,
      });
      contribution.rewardTxId = reward.transaction.id;
    }

    if (this.deps.chain) {
      const attestation = this.deps.chain.attestContribution({
        contributionId: contribution.id,
        contentHash: contribution.contentHash,
        author: contribution.author,
        datasetCid: version.manifestCid,
        collectionId: input.collectionId,
      });
      contribution.chainSignature = attestation.signature;
    }

    this.save();
    return { contribution, versionId: version.id, manifestCid: version.manifestCid };
  }
}
