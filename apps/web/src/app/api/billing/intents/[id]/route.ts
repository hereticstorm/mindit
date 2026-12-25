import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api-helpers";
import { getBilling, publicIntent } from "@/lib/billing";
import { sessionUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/billing/intents/[id] — re-check the intent's reference key on Solana.
 * If a matching USDC transfer confirmed, the ledger is credited once and the
 * intent is returned as "paid" (with the transaction signature + explorer link).
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const userId = await sessionUserId();
  const billing = getBilling();
  if (!billing) {
    return NextResponse.json({ ok: false, code: "payments_disabled", error: "USDC top-ups are not configured on this server." }, { status: 503 });
  }
  const { id } = await context.params;
  const existing = billing.getIntent(id);
  if (!existing || existing.userId !== userId) {
    return NextResponse.json({ ok: false, error: "payment intent not found" }, { status: 404 });
  }
  try {
    const refreshed = (await billing.refreshIntent(id)) ?? existing;
    return NextResponse.json({ ok: true, intent: publicIntent(billing, refreshed) });
  } catch (error) {
    return errorResponse(
      new Error(`could not check the solana network: ${error instanceof Error ? error.message : "rpc error"}`),
      502,
    );
  }
}
