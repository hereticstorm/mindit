import type { NetworkSnapshot } from "@mindit/network";
import { getBilling } from "./billing";

const SESSION_USER_RE = /u-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** mask session-scoped user ids (`u-<uuid>`) so public lab views do not show other users' ids. */
export function maskSessionIds(text: string): string {
  return text.replace(SESSION_USER_RE, "u-•••");
}

/**
 * When USDC top-ups are enabled, the network lab / rookery snapshots are shared
 * views: aggregate balances and transaction history per session user instead of
 * exposing every visitor's ledger account. No-op when payments are not configured.
 */
export function redactSnapshot<T extends NetworkSnapshot>(snapshot: T): T {
  if (getBilling() === null) return snapshot;
  const copy = structuredClone(snapshot);

  const balances: Record<string, number> = {};
  for (const [account, value] of Object.entries(copy.ledger.balances)) {
    const key = maskSessionIds(account);
    balances[key] = (balances[key] ?? 0) + value;
  }
  copy.ledger.balances = balances;

  copy.ledger.transactions = copy.ledger.transactions.map((tx) => {
    let meta = tx.meta;
    if (meta && typeof meta.userId === "string" && meta.userId.startsWith("u-")) {
      meta = { ...meta, userId: "u-•••" };
    }
    return {
      ...tx,
      description: maskSessionIds(tx.description),
      idempotencyKey: maskSessionIds(tx.idempotencyKey),
      ref: tx.ref ? maskSessionIds(tx.ref) : tx.ref,
      meta,
      postings: tx.postings.map((posting) => ({ ...posting, account: maskSessionIds(posting.account) })),
    };
  });

  copy.activity = copy.activity.map((event) => ({
    ...event,
    actor: {
      ...event.actor,
      id: maskSessionIds(event.actor.id),
      ...(event.actor.label ? { label: maskSessionIds(event.actor.label) } : {}),
    },
    summary: maskSessionIds(event.summary),
    data: event.data ? (JSON.parse(maskSessionIds(JSON.stringify(event.data))) as Record<string, unknown>) : event.data,
  }));

  return copy;
}
