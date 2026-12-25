import { usdToMicros, userAccount } from "@mindit/ledger";
import type { MinditNetwork } from "@mindit/network";

/**
 * Inference accounting on top of the double-entry ledger.
 *
 * Every provider-backed request books:
 *   - provider cost  (debit treasury / credit provider_cost) at the estimated provider price
 *   - user charge    (debit user / credit treasury + optional creator share) at provider price * (1 + markup)
 *
 * Users are identified by an httpOnly session cookie (`lib/session.ts`), never
 * by a client-supplied id. A new session gets one trial credit
 * (MINDIT_TRIAL_CREDIT_USD, default 1, set 0 to disable). Real USDC top-ups
 * credit the same ledger balance (`lib/billing.ts` -> TopUpService): 1 USDC =
 * 1_000_000 micro-USD. Usage itself is still booked in the ledger, not settled
 * per-request on-chain.
 */

const CREATOR_SHARE_BPS = 2000;

export function trialCreditMicros(): number {
  const usd = Number(process.env.MINDIT_TRIAL_CREDIT_USD ?? 1);
  return Number.isFinite(usd) && usd > 0 ? usdToMicros(usd) : 0;
}

export function markupBps(): number {
  return Number(process.env.MINDIT_MARKUP_BPS ?? 3000);
}

export function sanitizeUserId(userId: unknown): string {
  if (typeof userId === "string" && /^[A-Za-z0-9._:-]{1,64}$/.test(userId)) return userId;
  return "anon";
}

/** what the user is charged for a request that cost us `providerCostMicros`. */
export function userChargeMicros(providerCostMicros: number): number {
  if (providerCostMicros <= 0) return 0;
  return Math.max(1, Math.round(providerCostMicros * (1 + markupBps() / 10_000)));
}

/** one trial credit per session user id (disabled when MINDIT_TRIAL_CREDIT_USD=0). returns the current balance. */
export function ensureTrialCredit(network: MinditNetwork, userId: string): number {
  const account = userAccount(userId);
  const trial = trialCreditMicros();
  if (trial <= 0) return network.ledger.balanceOf(account);
  const balance = network.ledger.balanceOf(account);
  if (balance >= Math.min(usdToMicros(0.25), trial)) return balance;
  try {
    network.ledger.topUp({
      userId,
      amountMicros: trial,
      idempotencyKey: `trial:${userId}`,
      description: `trial credit for ${userId}`,
    });
  } catch {
    // trial already used (idempotent) or over keeper limits
  }
  return network.ledger.balanceOf(account);
}

export interface CreditCheck {
  ok: boolean;
  balanceMicros: number;
  requiredMicros: number;
}

/**
 * Pre-flight check before spending provider money: applies the trial credit if
 * eligible and verifies the session has enough credit for the request's reserve.
 * `requiredMicros` is 0 for free providers (local ollama, demo backends).
 */
export function ensureCreditFor(network: MinditNetwork, userId: string, requiredMicros: number): CreditCheck {
  const balanceMicros = ensureTrialCredit(network, userId);
  const required = Math.max(0, Math.ceil(requiredMicros));
  return { ok: balanceMicros >= required, balanceMicros, requiredMicros: required };
}

/** JSON body for HTTP 402 responses when the session is out of credit. */
export function insufficientCreditBody(check: CreditCheck) {
  return {
    error: "you're out of credit — add USDC credit to keep going.",
    code: "insufficient_credit",
    balanceMicros: check.balanceMicros,
    requiredMicros: check.requiredMicros,
  };
}

export interface InferenceUsageInput {
  userId?: unknown;
  kind: "chat" | "research" | "image" | "audio";
  provider: string;
  /** estimated provider cost in micro-USD */
  providerCostMicros: number;
  /** unique per request; used as the idempotency key */
  requestId: string;
  /** optional registered model version that earned the creator share */
  modelKey?: string;
  tokens?: { inputTokens: number; outputTokens: number };
}

export interface InferenceUsageResult {
  recorded: boolean;
  chargedMicros: number;
  providerCostMicros: number;
  userId: string;
  reason?: string;
}

/**
 * book one inference request. never throws: accounting problems must not break
 * a chat response.
 */
export function recordInferenceUsage(network: MinditNetwork, input: InferenceUsageInput): InferenceUsageResult {
  const userId = sanitizeUserId(input.userId);
  const providerCost = Math.max(0, Math.round(input.providerCostMicros));
  const charge = userChargeMicros(providerCost);
  if (charge <= 0) {
    return { recorded: false, chargedMicros: 0, providerCostMicros: 0, userId, reason: "zero_cost" };
  }

  try {
    ensureTrialCredit(network, userId);

    network.ledger.chargeProviderCost({
      provider: input.provider,
      amountMicros: providerCost,
      idempotencyKey: `provider:${input.requestId}`,
      ref: input.requestId,
      description: `${input.kind} provider cost (${input.provider})`,
    });

    const model = input.modelKey ? network.registry.list().find((item) => item.key === input.modelKey) : undefined;
    const creatorBps = model && model.owner !== "mindit" ? CREATOR_SHARE_BPS : 0;

    network.ledger.recordUsage({
      userId,
      amountMicros: charge,
      idempotencyKey: `infer:${input.requestId}`,
      modelId: model && creatorBps > 0 ? model.key : undefined,
      creatorShareBps: creatorBps || undefined,
      ref: input.requestId,
      description: `${input.kind} · ${input.provider}${input.modelKey ? ` · ${input.modelKey}` : ""}`,
      meta: {
        kind: input.kind,
        provider: input.provider,
        requestId: input.requestId,
        providerCostMicros: providerCost,
        marginMicros: charge - providerCost,
        modelKey: input.modelKey ?? null,
        tokens: input.tokens ?? null,
      },
    });

    try {
      network.activity.append({
        type: "inference.completed",
        origin: "live",
        actor: { kind: "user", id: userId, label: userId },
        ...(model ? { target: { kind: "model", id: model.key } } : {}),
        summary: `${input.kind} via ${input.provider}${model ? ` on ${model.key}` : ""} · charged ${charge} µ$ (provider cost ${providerCost} µ$)`,
        data: {
          kind: input.kind,
          provider: input.provider,
          modelKey: input.modelKey ?? null,
          chargedMicros: charge,
          providerCostMicros: providerCost,
          requestId: input.requestId,
          tokens: input.tokens ?? null,
        },
      });
    } catch {
      // activity logging must never break accounting
    }

    return { recorded: true, chargedMicros: charge, providerCostMicros: providerCost, userId };
  } catch (error) {
    return {
      recorded: false,
      chargedMicros: 0,
      providerCostMicros: providerCost,
      userId,
      reason: error instanceof Error ? error.message : "ledger error",
    };
  }
}
