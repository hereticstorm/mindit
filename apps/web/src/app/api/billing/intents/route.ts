import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";
import { errorResponse } from "@/lib/api-helpers";
import { getBilling, publicIntent } from "@/lib/billing";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";
import { sessionUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const bodySchema = z.object({ amountUsd: z.number().positive().max(100_000) });

/**
 * POST /api/billing/intents — create a USDC top-up intent for this session.
 * returns the Solana Pay transfer URL + QR code; the transfer is verified
 * on-chain by GET /api/billing/intents/[id].
 */
export async function POST(request: Request) {
  const rateLimit = checkRateLimit(`billing:${clientKey(request)}`, 30);
  if (!rateLimit.ok) {
    return NextResponse.json(
      { error: "slow down a little. try again in a few seconds." },
      { status: 429, headers: { "retry-after": String(rateLimit.retryAfterSeconds) } },
    );
  }
  const userId = await sessionUserId();
  const billing = getBilling();
  if (!billing) {
    return NextResponse.json(
      {
        ok: false,
        code: "payments_disabled",
        error:
          "USDC top-ups are not configured on this server. set MINDIT_TREASURY_WALLET, MINDIT_SOLANA_RPC_URL and MINDIT_USDC_MINT (and MINDIT_ENABLE_MAINNET=true for mainnet).",
      },
      { status: 503 },
    );
  }
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return errorResponse(new Error("body must be json"));
  }
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return errorResponse(new Error("amountUsd must be a positive number"));
  try {
    const amountMicros = Math.round(parsed.data.amountUsd * 1_000_000);
    const intent = billing.createIntent({ userId, amountMicros });
    const view = publicIntent(billing, intent);
    let qrDataUrl: string | null = null;
    try {
      qrDataUrl = await QRCode.toDataURL(view.solanaPayUrl, {
        width: 280,
        margin: 1,
        errorCorrectionLevel: "M",
        color: { dark: "#0b0b10", light: "#ffffff" },
      });
    } catch {
      qrDataUrl = null;
    }
    return NextResponse.json({ ok: true, intent: view, qrDataUrl });
  } catch (error) {
    return errorResponse(error);
  }
}
