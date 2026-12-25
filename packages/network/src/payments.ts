import { randomBytes } from "node:crypto";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Ledger } from "@mindit/ledger";
import { readJsonFile, writeJsonFile } from "./store";

/**
 * USDC credit top-ups without a custom on-chain program.
 *
 * Flow (Solana Pay compatible):
 *  1. the server creates a payment intent: amount (micro-USD == USDC base units
 *     at 6 decimals), a fresh `reference` public key and a memo.
 *  2. the user pays USDC to the treasury's associated token account (ATA) with a
 *     wallet; a Solana Pay transfer includes the `reference` key as a read-only
 *     account and the memo in a memo instruction, so the transaction is indexed
 *     by the reference.
 *  3. `refreshIntent` reads the signatures that reference the intent's key from
 *     RPC, validates a successful SPL token transfer to the treasury ATA (right
 *     mint, amount >= intent amount) and credits the ledger once, keyed by the
 *     transaction signature (`usdc:<signature>`).
 *
 * The server never holds user keys and never signs transfers. Amounts are
 * verified on-chain; the ledger credit is 1:1 with USDC base units (6 decimals),
 * so 1 USDC = 1_000_000 micro-USD = $1 of usage credit. Overpayments credit the
 * intent amount only. Top-ups are real USDC transfers when a real cluster is
 * configured; mainnet requires MINDIT_ENABLE_MAINNET=true.
 */

export type TopUpIntentStatus = "pending" | "paid" | "expired";

export interface TopUpIntent {
  id: string;
  userId: string;
  amountMicros: number;
  reference: string;
  memo: string;
  status: TopUpIntentStatus;
  createdAt: string;
  expiresAt: string;
  updatedAt: string;
  paidAt?: string;
  paidSignature?: string;
  /** amount actually transferred on-chain (>= amountMicros); only amountMicros is credited */
  paidAmountMicros?: number;
  payer?: string;
  creditedTxId?: string;
}

export interface PaymentConfig {
  enabled: true;
  cluster: string;
  rpcUrl: string;
  mint: string;
  treasury: string;
  treasuryAta: string;
  decimals: number;
  minMicros: number;
  maxMicros: number;
  ttlSeconds: number;
}

export interface ReferenceSignature {
  signature: string;
  err: unknown | null;
  blockTime?: number | null;
}

export interface TokenTransfer {
  destination: string;
  /** base units (USDC: 1 = 0.000001 USDC = 1 micro-USD) */
  amount: number;
  mint?: string;
  source?: string;
  owner?: string;
}

export interface ChainTransfers {
  success: boolean;
  transfers: TokenTransfer[];
}

/** minimal read-only RPC surface, injectable for tests. */
export interface PaymentChainReader {
  listReferenceSignatures(reference: string): Promise<ReferenceSignature[]>;
  getTransfers(signature: string): Promise<ChainTransfers | null>;
}

interface ParsedInstructionLike {
  program?: string;
  parsed?: { type?: string; info?: Record<string, unknown> } | string | null;
}

/** extract SPL token transfers from `jsonParsed` transaction instructions. */
export function extractTokenTransfers(instructions: unknown[]): TokenTransfer[] {
  const transfers: TokenTransfer[] = [];
  for (const raw of instructions) {
    const ix = raw as ParsedInstructionLike;
    if (ix.program !== "spl-token" && ix.program !== "spl-token-2022") continue;
    const parsed = ix.parsed;
    if (!parsed || typeof parsed !== "object") continue;
    const type = parsed.type;
    const info = parsed.info ?? {};
    if (type !== "transfer" && type !== "transferChecked") continue;
    const destination = typeof info.destination === "string" ? info.destination : undefined;
    const rawAmount =
      type === "transferChecked"
        ? (info.tokenAmount as { amount?: unknown } | undefined)?.amount
        : info.amount;
    const amount = typeof rawAmount === "string" || typeof rawAmount === "number" ? Number(rawAmount) : Number.NaN;
    if (!destination || !Number.isFinite(amount)) continue;
    const authority =
      typeof info.authority === "string"
        ? info.authority
        : typeof info.multisigAuthority === "string"
          ? info.multisigAuthority
          : undefined;
    transfers.push({
      destination,
      amount,
      mint: typeof info.mint === "string" ? info.mint : undefined,
      source: typeof info.source === "string" ? info.source : undefined,
      owner: authority,
    });
  }
  return transfers;
}

/** reads transactions straight from Solana RPC (no keypair, read-only). */
export class SolanaPaymentReader implements PaymentChainReader {
  constructor(private readonly connection: Connection) {}

  async listReferenceSignatures(reference: string): Promise<ReferenceSignature[]> {
    const signatures = await this.connection.getSignaturesForAddress(new PublicKey(reference), { limit: 25 }, "confirmed");
    return signatures.map((item) => ({ signature: item.signature, err: item.err, blockTime: item.blockTime ?? null }));
  }

  async getTransfers(signature: string): Promise<ChainTransfers | null> {
    const tx = await this.connection.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    });
    if (!tx || !tx.meta) return null;
    return {
      success: tx.meta.err === null || tx.meta.err === undefined,
      transfers: extractTokenTransfers(tx.transaction.message.instructions as unknown[]),
    };
  }
}

/** format micro-USD / USDC base units as a decimal USDC string, e.g. 5_000_000 -> "5". */
export function formatUsdcAmount(micros: number): string {
  if (!Number.isInteger(micros) || micros < 0) throw new Error("amount must be a non-negative integer");
  const whole = Math.floor(micros / 1_000_000);
  const fraction = micros % 1_000_000;
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(6, "0").replace(/0+$/, "")}`;
}

export function explorerTxUrl(cluster: string, signature: string): string | null {
  if (cluster === "devnet") return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
  if (cluster === "testnet") return `https://explorer.solana.com/tx/${signature}?cluster=testnet`;
  if (cluster === "mainnet-beta") return `https://explorer.solana.com/tx/${signature}`;
  return null;
}

export interface TopUpServiceOptions {
  filePath: string;
  ledger: Ledger;
  reader: PaymentChainReader;
  config: Omit<PaymentConfig, "enabled">;
  now?: () => number;
  label?: string;
  message?: string;
}

interface PaymentsFile {
  version: 1;
  intents: TopUpIntent[];
}

export class TopUpService {
  private intents: TopUpIntent[] = [];
  private readonly inFlight = new Map<string, Promise<TopUpIntent | null>>();
  private readonly cfg: PaymentConfig;
  private readonly now: () => number;

  constructor(private readonly options: TopUpServiceOptions) {
    if (options.config.decimals !== 6) throw new Error("USDC top-ups require a 6-decimal token (micro-USD 1:1)");
    this.cfg = { ...options.config, enabled: true };
    this.now = options.now ?? (() => Date.now());
    const file = readJsonFile<PaymentsFile>(options.filePath, { version: 1, intents: [] });
    this.intents = Array.isArray(file.intents) ? file.intents : [];
  }

  private save(): void {
    writeJsonFile(this.options.filePath, { version: 1, intents: this.intents });
  }

  private iso(ms: number): string {
    return new Date(ms).toISOString();
  }

  getConfig(): PaymentConfig {
    return { ...this.cfg };
  }

  solanaPayUrl(intent: TopUpIntent): string {
    const params = new URLSearchParams({
      amount: formatUsdcAmount(intent.amountMicros),
      "spl-token": this.cfg.mint,
      reference: intent.reference,
      label: this.options.label ?? "mindit",
      memo: intent.memo,
      message: this.options.message ?? "mindit credit",
    });
    return `solana:${this.cfg.treasuryAta}?${params.toString()}`;
  }

  /** mark pending intents past their expiry window as expired (a later refresh can still find a late payment). */
  private expireStale(): void {
    const now = this.now();
    let changed = false;
    for (const intent of this.intents) {
      if (intent.status === "pending" && Date.parse(intent.expiresAt) <= now) {
        intent.status = "expired";
        intent.updatedAt = this.iso(now);
        changed = true;
      }
    }
    if (changed) this.save();
  }

  createIntent(input: { userId: string; amountMicros: number }): TopUpIntent {
    const userId = input.userId.trim();
    if (!userId) throw new Error("user is required");
    const amountMicros = input.amountMicros;
    if (!Number.isInteger(amountMicros) || amountMicros < this.cfg.minMicros || amountMicros > this.cfg.maxMicros) {
      throw new Error(
        `amount must be between ${formatUsdcAmount(this.cfg.minMicros)} and ${formatUsdcAmount(this.cfg.maxMicros)} USDC`,
      );
    }
    if (amountMicros > this.options.ledger.getLimits().maxTopUpMicros) {
      throw new Error("amount exceeds the ledger top-up limit");
    }
    this.expireStale();
    const now = this.now();
    const id = `pay_${randomBytes(8).toString("hex")}`;
    const intent: TopUpIntent = {
      id,
      userId,
      amountMicros,
      reference: Keypair.generate().publicKey.toBase58(),
      memo: `mindit:${id}`,
      status: "pending",
      createdAt: this.iso(now),
      expiresAt: this.iso(now + this.cfg.ttlSeconds * 1000),
      updatedAt: this.iso(now),
    };
    this.intents.push(intent);
    this.save();
    return { ...intent };
  }

  getIntent(id: string): TopUpIntent | null {
    this.expireStale();
    const intent = this.intents.find((item) => item.id === id);
    return intent ? { ...intent } : null;
  }

  listIntents(userId: string, limit = 5): TopUpIntent[] {
    this.expireStale();
    return this.intents
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map((item) => ({ ...item }));
  }

  /**
   * check the chain for a payment of this intent and credit the ledger once.
   * safe to call repeatedly / concurrently (deduped in-process, ledger idempotent
   * by transaction signature).
   */
  async refreshIntent(id: string): Promise<TopUpIntent | null> {
    const current = this.intents.find((item) => item.id === id);
    if (!current) return null;
    if (current.status === "paid") return { ...current };
    const pending = this.inFlight.get(id);
    if (pending) return pending;
    const run = this.check(id).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, run);
    return run;
  }

  private async check(id: string): Promise<TopUpIntent | null> {
    const intent = this.intents.find((item) => item.id === id);
    if (!intent) return null;
    if (intent.status === "paid") return { ...intent };

    const signatures = await this.options.reader.listReferenceSignatures(intent.reference);
    // oldest first so the first valid payment wins
    const ordered = [...signatures].sort((a, b) => (a.blockTime ?? 0) - (b.blockTime ?? 0));
    for (const info of ordered) {
      if (!info.signature || info.err) continue;
      if (this.intents.some((item) => item.paidSignature === info.signature)) continue;
      const chain = await this.options.reader.getTransfers(info.signature).catch(() => null);
      if (!chain || !chain.success) continue;
      const transfer = chain.transfers.find(
        (item) =>
          item.destination === this.cfg.treasuryAta &&
          (item.mint === undefined || item.mint === this.cfg.mint) &&
          item.amount >= intent.amountMicros,
      );
      if (!transfer) continue;

      const now = this.iso(this.now());
      // idempotent by signature: the same on-chain tx can never credit twice
      const topUp = this.options.ledger.topUp({
        userId: intent.userId,
        amountMicros: intent.amountMicros,
        idempotencyKey: `usdc:${info.signature}`,
        description: `USDC top-up · ${formatUsdcAmount(intent.amountMicros)} USDC`,
        ref: intent.id,
        meta: {
          usdc: true,
          signature: info.signature,
          cluster: this.cfg.cluster,
          mint: this.cfg.mint,
          intentId: intent.id,
          payer: transfer.owner ?? null,
        },
      });
      intent.status = "paid";
      intent.paidAt = now;
      intent.updatedAt = now;
      intent.paidSignature = info.signature;
      intent.paidAmountMicros = transfer.amount;
      if (transfer.owner) intent.payer = transfer.owner;
      intent.creditedTxId = topUp.transaction.id;
      this.save();
      return { ...intent };
    }

    if (this.now() >= Date.parse(intent.expiresAt) && intent.status !== "expired") {
      intent.status = "expired";
      intent.updatedAt = this.iso(this.now());
      this.save();
    }
    return { ...intent };
  }

  /**
   * build from MINDIT_* env. returns null when USDC top-ups are not configured
   * (missing wallet / RPC / mint) or when mainnet is requested without the
   * explicit MINDIT_ENABLE_MAINNET=true gate.
   */
  static fromEnv(input: {
    filePath: string;
    ledger: Ledger;
    env?: Record<string, string | undefined>;
    now?: () => number;
  }): TopUpService | null {
    const env = input.env ?? process.env;
    if (env.MINDIT_PAYMENTS_ENABLED === "false") return null;
    const cluster = (env.MINDIT_SOLANA_CLUSTER ?? "devnet").trim() || "devnet";
    const rpcUrl = env.MINDIT_SOLANA_RPC_URL?.trim();
    const mintText = env.MINDIT_USDC_MINT?.trim();
    const treasuryText = env.MINDIT_TREASURY_WALLET?.trim();
    if (!rpcUrl || !mintText || !treasuryText) return null;
    if (cluster === "mainnet-beta" && env.MINDIT_ENABLE_MAINNET !== "true") return null;
    const decimals = Number(env.MINDIT_USDC_DECIMALS ?? 6);
    if (!Number.isInteger(decimals) || decimals !== 6) return null;
    try {
      const mint = new PublicKey(mintText);
      const treasury = new PublicKey(treasuryText);
      const treasuryAta = getAssociatedTokenAddressSync(mint, treasury, true).toBase58();
      const minMicros = Math.max(1, Math.round(Number(env.MINDIT_USDC_MIN_TOPUP_USD ?? 1) * 1_000_000));
      const maxMicros = Math.min(
        input.ledger.getLimits().maxTopUpMicros,
        Math.round(Number(env.MINDIT_MAX_TOPUP_USDC ?? 50) * 1_000_000),
      );
      if (!Number.isFinite(minMicros) || !Number.isFinite(maxMicros) || minMicros > maxMicros) return null;
      const ttlSeconds = Math.max(60, Math.round(Number(env.MINDIT_PAYMENT_TTL_SECONDS ?? 900)));
      const connection = new Connection(rpcUrl, "confirmed");
      return new TopUpService({
        filePath: input.filePath,
        ledger: input.ledger,
        reader: new SolanaPaymentReader(connection),
        now: input.now,
        config: {
          cluster,
          rpcUrl,
          mint: mint.toBase58(),
          treasury: treasury.toBase58(),
          treasuryAta,
          decimals,
          minMicros,
          maxMicros,
          ttlSeconds,
        },
      });
    } catch {
      return null;
    }
  }
}
