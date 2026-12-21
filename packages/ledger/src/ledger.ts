import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  DEFAULT_KEEPER_LIMITS,
  EXTERNAL,
  IdempotencyConflictError,
  InsufficientFundsError,
  LedgerError,
  LimitExceededError,
  PROVIDER_COST,
  SIM_POOL,
  TREASURY,
  contributorAccount,
  creatorAccount,
  userAccount,
  type KeeperLimits,
  type LedgerState,
  type LedgerTransaction,
  type Posting,
  type SettlementBatch,
  type TopUpInput,
  type TransactionKind,
  type UsageInput,
} from "./types";

const MAX_CONTRIBUTION_REWARD_MICROS = 5_000_000; // $5 simulated cap per contribution

export interface RecordResult {
  transaction: LedgerTransaction;
  replayed: boolean;
}

export interface ContributorRewardInput {
  contributorId: string;
  amountMicros: number;
  idempotencyKey: string;
  ref?: string;
  description?: string;
}

export interface ProviderCostInput {
  provider: string;
  amountMicros: number;
  idempotencyKey: string;
  description?: string;
  ref?: string;
}

export interface LedgerSnapshot {
  balances: Record<string, number>;
  transactions: LedgerTransaction[];
  batches: SettlementBatch[];
  limits: KeeperLimits;
  pending: {
    unsettledUsageCount: number;
    unsettledUsageMicros: number;
  };
  totals: {
    topUpMicros: number;
    usageMicros: number;
    creatorMicros: number;
    treasuryMicros: number;
    providerCostMicros: number;
    contributionRewardMicros: number;
  };
  simulated: true;
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function assertAmount(amountMicros: number): void {
  if (!Number.isInteger(amountMicros) || amountMicros <= 0) {
    throw new LedgerError("amount must be a positive integer number of micros");
  }
}

function canonicalPostings(postings: Posting[]): Posting[] {
  return [...postings].sort((a, b) =>
    `${a.account}|${a.direction}|${a.amountMicros}`.localeCompare(
      `${b.account}|${b.direction}|${b.amountMicros}`,
    ),
  );
}

function transactionHash(input: {
  kind: TransactionKind;
  description: string;
  postings: Posting[];
  ref?: string;
  simulated?: boolean;
}): string {
  return sha256({
    kind: input.kind,
    description: input.description,
    postings: canonicalPostings(input.postings),
    ref: input.ref ?? null,
    simulated: input.simulated ?? false,
  });
}

/**
 * File-backed double-entry ledger. Every write carries an idempotency key, so a
 * retried request can never double-charge or double-credit.
 *
 * "simulated" marks accounting that exists for contribution rewards and
 * settlement previews. it is never withdrawable and must not be presented as
 * real money.
 */
export class Ledger {
  private state: LedgerState;

  constructor(private readonly filePath: string | null = null) {
    this.state = this.load();
  }

  private load(): LedgerState {
    if (this.filePath && existsSync(this.filePath)) {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as LedgerState;
      if (parsed.version === 1) {
        return {
          ...parsed,
          limits: { ...DEFAULT_KEEPER_LIMITS, ...parsed.limits },
        };
      }
    }
    return {
      version: 1,
      transactions: [],
      batches: [],
      limits: { ...DEFAULT_KEEPER_LIMITS },
    };
  }

  private save(): void {
    if (!this.filePath) return;
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    renameSync(tmp, this.filePath);
  }

  getLimits(): KeeperLimits {
    return { ...this.state.limits };
  }

  setLimits(partial: Partial<KeeperLimits>): KeeperLimits {
    for (const value of Object.values(partial)) {
      if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
        throw new LedgerError("limits must be non-negative integers");
      }
    }
    this.state.limits = { ...this.state.limits, ...partial };
    this.save();
    return this.getLimits();
  }

  balances(): Record<string, number> {
    const balances: Record<string, number> = {};
    for (const tx of this.state.transactions) {
      for (const posting of tx.postings) {
        const delta = posting.direction === "credit" ? posting.amountMicros : -posting.amountMicros;
        balances[posting.account] = (balances[posting.account] ?? 0) + delta;
      }
    }
    return balances;
  }

  balanceOf(account: string): number {
    return this.balances()[account] ?? 0;
  }

  transactions(filter?: { account?: string; kind?: TransactionKind; limit?: number }): LedgerTransaction[] {
    let items = this.state.transactions;
    if (filter?.account) {
      items = items.filter((tx) => tx.postings.some((posting) => posting.account === filter.account));
    }
    if (filter?.kind) items = items.filter((tx) => tx.kind === filter.kind);
    const sorted = [...items].reverse();
    return filter?.limit ? sorted.slice(0, filter.limit) : sorted;
  }

  private findByKey(key: string): LedgerTransaction | undefined {
    return this.state.transactions.find((tx) => tx.idempotencyKey === key);
  }

  private commit(candidate: Omit<LedgerTransaction, "id" | "hash" | "createdAt"> & { createdAt?: string }): RecordResult {
    const existing = this.findByKey(candidate.idempotencyKey);
    const hash = transactionHash(candidate);
    if (existing) {
      if (existing.hash !== hash) throw new IdempotencyConflictError(candidate.idempotencyKey);
      return { transaction: existing, replayed: true };
    }

    const transaction: LedgerTransaction = {
      ...candidate,
      id: randomUUID(),
      hash,
      createdAt: candidate.createdAt ?? new Date().toISOString(),
    };
    this.state.transactions.push(transaction);
    this.save();
    return { transaction, replayed: false };
  }

  /** mint user credit against an external (fiat / USDC deposit) counter-account. */
  topUp(input: TopUpInput): RecordResult {
    assertAmount(input.amountMicros);
    if (input.amountMicros > this.state.limits.maxTopUpMicros) {
      throw new LimitExceededError("maxTopUpMicros", input.amountMicros, this.state.limits.maxTopUpMicros);
    }
    return this.commit({
      idempotencyKey: input.idempotencyKey,
      kind: "topup",
      description: input.description ?? `top-up ${input.userId}`,
      ref: input.ref,
      postings: [
        { account: EXTERNAL, direction: "debit", amountMicros: input.amountMicros },
        { account: userAccount(input.userId), direction: "credit", amountMicros: input.amountMicros },
      ],
      meta: { userId: input.userId, ...input.meta },
    });
  }

  /**
   * charge a user for one request. debits the user, credits the model creator's
   * share (when modelId + creatorShareBps are given) and the treasury remainder.
   * enforces balance, per-charge cap and the daily spend cap.
   */
  recordUsage(input: UsageInput): RecordResult {
    assertAmount(input.amountMicros);
    const limits = this.state.limits;
    if (input.amountMicros > limits.maxChargeMicros) {
      throw new LimitExceededError("maxChargeMicros", input.amountMicros, limits.maxChargeMicros);
    }
    const account = userAccount(input.userId);
    const balance = this.balanceOf(account);
    if (balance < input.amountMicros) {
      throw new InsufficientFundsError(account, balance, input.amountMicros);
    }

    const now = input.now ?? new Date();
    const day = isoDay(now);
    const spentToday = this.state.transactions
      .filter((tx) => tx.kind === "usage" && tx.meta?.userId === input.userId && isoDay(new Date(tx.createdAt)) === day)
      .reduce((sum, tx) => sum + tx.postings.filter((p) => p.account === account && p.direction === "debit").reduce((s, p) => s + p.amountMicros, 0), 0);
    if (spentToday + input.amountMicros > limits.dailySpendCapMicros) {
      throw new LimitExceededError("dailySpendCapMicros", spentToday + input.amountMicros, limits.dailySpendCapMicros);
    }

    const bps = input.modelId ? Math.min(Math.max(input.creatorShareBps ?? 0, 0), 10_000) : 0;
    const creatorShare = Math.floor((input.amountMicros * bps) / 10_000);
    const treasuryShare = input.amountMicros - creatorShare;

    const postings: Posting[] = [
      { account, direction: "debit", amountMicros: input.amountMicros },
      { account: TREASURY, direction: "credit", amountMicros: treasuryShare },
    ];
    if (creatorShare > 0 && input.modelId) {
      postings.push({ account: creatorAccount(input.modelId), direction: "credit", amountMicros: creatorShare });
    }

    return this.commit({
      idempotencyKey: input.idempotencyKey,
      kind: "usage",
      description: input.description ?? `usage ${input.userId}${input.modelId ? ` · ${input.modelId}` : ""}`,
      ref: input.ref,
      postings,
      meta: {
        userId: input.userId,
        modelId: input.modelId,
        creatorShareBps: bps,
        ...input.meta,
      },
      createdAt: now.toISOString(),
    });
  }

  /** book what a provider charged us for a request. tracked as a cost account. */
  chargeProviderCost(input: ProviderCostInput): RecordResult {
    assertAmount(input.amountMicros);
    return this.commit({
      idempotencyKey: input.idempotencyKey,
      kind: "provider_cost",
      description: input.description ?? `provider cost ${input.provider}`,
      ref: input.ref,
      postings: [
        { account: TREASURY, direction: "debit", amountMicros: input.amountMicros },
        { account: PROVIDER_COST, direction: "credit", amountMicros: input.amountMicros },
      ],
      meta: { provider: input.provider },
    });
  }

  /**
   * simulated contributor reward. never withdrawable: marked simulated and
   * bounded per contribution so no real value can be promised or drained.
   */
  rewardContributor(input: ContributorRewardInput): RecordResult {
    assertAmount(input.amountMicros);
    if (input.amountMicros > MAX_CONTRIBUTION_REWARD_MICROS) {
      throw new LimitExceededError("contributionReward", input.amountMicros, MAX_CONTRIBUTION_REWARD_MICROS);
    }
    return this.commit({
      idempotencyKey: input.idempotencyKey,
      kind: "contribution_reward",
      description: input.description ?? `simulated reward ${input.contributorId}`,
      ref: input.ref,
      simulated: true,
      postings: [
        { account: SIM_POOL, direction: "debit", amountMicros: input.amountMicros },
        { account: contributorAccount(input.contributorId), direction: "credit", amountMicros: input.amountMicros },
      ],
      meta: { contributorId: input.contributorId, simulated: true, nonWithdrawable: true },
    });
  }

  /**
   * deterministic simulated settlement. picks every usage transaction not yet in
   * a batch, computes the same hash for the same set + batchId, and records it.
   * no money moves and nothing is sent on-chain.
   */
  settle(batchId: string): { batch: SettlementBatch; replayed: boolean } {
    if (!batchId.trim()) throw new LedgerError("batchId is required");
    const existing = this.state.batches.find((batch) => batch.batchId === batchId);
    if (existing) return { batch: existing, replayed: true };

    const pending = this.state.transactions.filter(
      (tx) => tx.kind === "usage" && !tx.settlementBatch,
    );
    const txIds = pending.map((tx) => tx.id).sort();
    // hashes are content-derived, so two ledgers with the same usage settle to
    // the same batch hash even though their row ids are random uuids.
    const txHashes = pending.map((tx) => tx.hash).sort();

    let usageMicros = 0;
    let creatorMicros = 0;
    let treasuryMicros = 0;
    for (const tx of pending) {
      for (const posting of tx.postings) {
        if (posting.direction === "debit") usageMicros += posting.amountMicros;
        else if (posting.account.startsWith("creator:")) creatorMicros += posting.amountMicros;
        else if (posting.account === TREASURY) treasuryMicros += posting.amountMicros;
      }
    }

    const hash = sha256({ batchId, txHashes, usageMicros, creatorMicros, treasuryMicros });
    const batch: SettlementBatch = {
      batchId,
      createdAt: new Date().toISOString(),
      txIds,
      usageMicros,
      creatorMicros,
      treasuryMicros,
      hash,
      chainRef: `sim:settlement:${hash.slice(0, 24)}`,
      status: "simulated",
    };

    for (const tx of pending) tx.settlementBatch = batchId;
    this.state.batches.push(batch);
    this.save();
    return { batch, replayed: false };
  }

  snapshot(): LedgerSnapshot {
    const balances = this.balances();
    const pending = this.state.transactions.filter((tx) => tx.kind === "usage" && !tx.settlementBatch);
    const sumDirection = (kind: TransactionKind, direction: "debit" | "credit", accountPrefix?: string) =>
      this.state.transactions
        .filter((tx) => tx.kind === kind)
        .flatMap((tx) => tx.postings)
        .filter((posting) => posting.direction === direction && (!accountPrefix || posting.account.startsWith(accountPrefix)))
        .reduce((sum, posting) => sum + posting.amountMicros, 0);

    return {
      balances,
      transactions: this.transactions(),
      batches: [...this.state.batches].reverse(),
      limits: this.getLimits(),
      pending: {
        unsettledUsageCount: pending.length,
        unsettledUsageMicros: pending
          .flatMap((tx) => tx.postings)
          .filter((posting) => posting.direction === "debit")
          .reduce((sum, posting) => sum + posting.amountMicros, 0),
      },
      totals: {
        topUpMicros: sumDirection("topup", "credit", "user:"),
        usageMicros: sumDirection("usage", "debit", "user:"),
        creatorMicros: sumDirection("usage", "credit", "creator:"),
        treasuryMicros: sumDirection("usage", "credit", TREASURY),
        providerCostMicros: sumDirection("provider_cost", "credit", PROVIDER_COST),
        contributionRewardMicros: sumDirection("contribution_reward", "credit", "contributor:"),
      },
      simulated: true,
    };
  }
}
