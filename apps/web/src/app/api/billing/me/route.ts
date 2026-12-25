import { NextResponse } from "next/server";
import { ensureTrialCredit, trialCreditMicros } from "@/lib/accounting";
import { getBilling, publicIntent, publicPaymentConfig } from "@/lib/billing";
import { getNetwork } from "@/lib/network";
import { sessionUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/billing/me — the session's credit balance, payment config and recent
 * top-up intents. Identity comes from the httpOnly session cookie only.
 */
export async function GET() {
  const userId = await sessionUserId();
  const network = getNetwork();
  const balanceMicros = ensureTrialCredit(network, userId);
  const billing = getBilling();
  const intents = billing ? billing.listIntents(userId, 5).map((intent) => publicIntent(billing, intent)) : [];
  return NextResponse.json({
    ok: true,
    balanceMicros,
    trialCreditMicros: trialCreditMicros(),
    payments: publicPaymentConfig(),
    intents,
  });
}
