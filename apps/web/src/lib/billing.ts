import { join } from "node:path";
import { TopUpService, explorerTxUrl, type TopUpIntent } from "@mindit/network";
import { getNetwork, networkDataDir } from "./network";

interface BillingStore {
  network: unknown;
  service: TopUpService | null;
}

const KEY = "__minditBilling__";

/**
 * process-wide USDC top-up service, built from MINDIT_* env on first use.
 * returns null when USDC top-ups are not configured (no treasury wallet / RPC /
 * mint, MINDIT_PAYMENTS_ENABLED=false, or mainnet without MINDIT_ENABLE_MAINNET).
 * re-created when the network instance is swapped (demo reset).
 */
export function getBilling(): TopUpService | null {
  const store = globalThis as unknown as Record<string, BillingStore | undefined>;
  const network = getNetwork();
  const current = store[KEY];
  if (current && current.network === network) return current.service;
  const service = TopUpService.fromEnv({
    filePath: join(networkDataDir(), "payments.json"),
    ledger: network.ledger,
  });
  store[KEY] = { network, service };
  return service;
}

export interface PublicPaymentConfig {
  enabled: boolean;
  cluster?: string;
  mint?: string;
  treasury?: string;
  treasuryAta?: string;
  decimals?: number;
  minUsd?: number;
  maxUsd?: number;
  ttlSeconds?: number;
  /** true when the cluster is a real public network (devnet / testnet / mainnet-beta) */
  liveCluster?: boolean;
}

export function publicPaymentConfig(): PublicPaymentConfig {
  const billing = getBilling();
  if (!billing) return { enabled: false };
  const config = billing.getConfig();
  return {
    enabled: true,
    cluster: config.cluster,
    mint: config.mint,
    treasury: config.treasury,
    treasuryAta: config.treasuryAta,
    decimals: config.decimals,
    minUsd: config.minMicros / 1_000_000,
    maxUsd: config.maxMicros / 1_000_000,
    ttlSeconds: config.ttlSeconds,
    liveCluster: config.cluster === "devnet" || config.cluster === "testnet" || config.cluster === "mainnet-beta",
  };
}

export interface PublicIntent {
  id: string;
  amountMicros: number;
  status: TopUpIntent["status"];
  createdAt: string;
  expiresAt: string;
  memo: string;
  reference: string;
  paidAt?: string;
  paidSignature?: string;
  paidAmountMicros?: number;
  payer?: string;
  solanaPayUrl: string;
  explorerUrl: string | null;
}

/** client-safe view of an intent (never exposes the owning session id). */
export function publicIntent(billing: TopUpService, intent: TopUpIntent): PublicIntent {
  const cluster = billing.getConfig().cluster;
  return {
    id: intent.id,
    amountMicros: intent.amountMicros,
    status: intent.status,
    createdAt: intent.createdAt,
    expiresAt: intent.expiresAt,
    memo: intent.memo,
    reference: intent.reference,
    paidAt: intent.paidAt,
    paidSignature: intent.paidSignature,
    paidAmountMicros: intent.paidAmountMicros,
    payer: intent.payer,
    solanaPayUrl: billing.solanaPayUrl(intent),
    explorerUrl: intent.paidSignature ? explorerTxUrl(cluster, intent.paidSignature) : null,
  };
}

export function billingLiveCluster(): boolean {
  const config = publicPaymentConfig();
  return config.enabled && Boolean(config.liveCluster);
}
