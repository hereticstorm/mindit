/** all amounts are integer micro-USD. 1 USD = 1_000_000 micros. no floats. */
export function usdToMicros(usd: number): number {
  return Math.round(usd * 1_000_000);
}

export function microsToUsd(micros: number): number {
  return micros / 1_000_000;
}

export type PostingDirection = "debit" | "credit";

export interface Posting {
  account: string;
  direction: PostingDirection;
  amountMicros: number;
}

export type TransactionKind =
  | "topup"
  | "usage"
  | "provider_cost"
  | "creator_share"
  | "contribution_reward"
  | "adjustment";

export interface LedgerTransaction {
  id: string;
  idempotencyKey: string;
  kind: TransactionKind;
  description: string;
  postings: Posting[];
  /** deterministic hash over the transaction content (no timestamps) */
  hash: string;
  createdAt: string;
  ref?: string;
  /** batch id once included in a settlement */
  settlementBatch?: string;
  /** true for simulated accounting that must never be paid out */
  simulated?: boolean;
  meta?: Record<string, unknown>;
}

export interface KeeperLimits {
  /** max single top-up in micros */
  maxTopUpMicros: number;
  /** max usage spend per user per utc day in micros */
  dailySpendCapMicros: number;
  /** max single usage charge in micros */
  maxChargeMicros: number;
}

export const DEFAULT_KEEPER_LIMITS: KeeperLimits = {
  maxTopUpMicros: usdToMicros(50),
  dailySpendCapMicros: usdToMicros(5),
  maxChargeMicros: usdToMicros(1),
};

export interface UsageInput {
  userId: string;
  amountMicros: number;
  idempotencyKey: string;
  description?: string;
  /** when set, a creator share is credited to creator:<modelId> */
  modelId?: string;
  creatorShareBps?: number;
  ref?: string;
  meta?: Record<string, unknown>;
  /** override "now" for deterministic tests */
  now?: Date;
}

export interface TopUpInput {
  userId: string;
  amountMicros: number;
  idempotencyKey: string;
  description?: string;
  ref?: string;
  meta?: Record<string, unknown>;
}

export interface SettlementBatch {
  batchId: string;
  createdAt: string;
  txIds: string[];
  usageMicros: number;
  creatorMicros: number;
  treasuryMicros: number;
  /** deterministic hash of the batch contents */
  hash: string;
  /** simulated on-chain settlement reference */
  chainRef: string;
  status: "simulated";
}

export interface LedgerState {
  version: 1;
  transactions: LedgerTransaction[];
  batches: SettlementBatch[];
  limits: KeeperLimits;
}

export class LedgerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

export class InsufficientFundsError extends LedgerError {
  constructor(
    readonly account: string,
    readonly balanceMicros: number,
    readonly requiredMicros: number,
  ) {
    super(`insufficient funds for ${account}: have ${balanceMicros}, need ${requiredMicros}`);
    this.name = "InsufficientFundsError";
  }
}

export class IdempotencyConflictError extends LedgerError {
  constructor(readonly idempotencyKey: string) {
    super(`idempotency key reused with a different payload: ${idempotencyKey}`);
    this.name = "IdempotencyConflictError";
  }
}

export class LimitExceededError extends LedgerError {
  constructor(
    readonly limit: keyof KeeperLimits | "contributionReward",
    readonly attemptedMicros: number,
    readonly limitMicros: number,
  ) {
    super(`${limit} exceeded: attempted ${attemptedMicros}, limit ${limitMicros}`);
    this.name = "LimitExceededError";
  }
}

export const EXTERNAL = "external";
export const TREASURY = "treasury";
export const PROVIDER_COST = "provider_cost";
export const SIM_POOL = "sim:contribution_pool";

export const userAccount = (userId: string) => `user:${userId}`;
export const creatorAccount = (modelId: string) => `creator:${modelId}`;
export const contributorAccount = (contributorId: string) => `contributor:${contributorId}`;
