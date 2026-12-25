import { NextResponse } from "next/server";
import { microsToUsd, usdToMicros } from "@mindit/ledger";
import { ASPECT_RATIOS, ImageProviderError } from "@mindit/image-providers";
import { z } from "zod";
import { ensureCreditFor, insufficientCreditBody, recordInferenceUsage, userChargeMicros } from "@/lib/accounting";
import { getImageProvider, isDemoImageProvider } from "@/lib/image-provider";
import { moderateInput } from "@/lib/moderation";
import { estimateImageCost } from "@/lib/pricing";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";
import { getNetwork } from "@/lib/network";
import { sessionUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const bodySchema = z.object({
  prompt: z.string().trim().min(2).max(1200),
  aspectRatio: z.enum(ASPECT_RATIOS as [string, ...string[]]).optional(),
  userId: z.string().min(1).max(64).optional(),
});

export async function POST(request: Request) {
  const userId = await sessionUserId();
  // rate-limit by IP (abuse/cost guard) — session id alone is bypassable by cookie-less bots
  const rateLimit = checkRateLimit(
    `image:${clientKey(request)}`,
    Number(process.env.MINDIT_RATE_LIMIT_PER_MINUTE ?? 30),
  );
  if (!rateLimit.ok) {
    return NextResponse.json(
      { error: "slow down a little. try again in a few seconds." },
      { status: 429, headers: { "retry-after": String(rateLimit.retryAfterSeconds) } },
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "body must be json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid request", details: parsed.error.flatten() }, { status: 400 });
  }

  const moderation = moderateInput(parsed.data.prompt);
  if (!moderation.allowed) {
    return NextResponse.json({ error: moderation.reason }, { status: 400 });
  }

  const provider = getImageProvider();
  const demo = isDemoImageProvider(provider);
  // image cost is known up-front: refuse before calling the provider when credit is short
  const imageChargeMicros = demo ? 0 : userChargeMicros(usdToMicros(estimateImageCost(1)));
  if (imageChargeMicros > 0) {
    const credit = ensureCreditFor(getNetwork(), userId, imageChargeMicros);
    if (!credit.ok) return NextResponse.json(insufficientCreditBody(credit), { status: 402 });
  }

  try {
    const result = await provider.generate({
      prompt: parsed.data.prompt,
      aspectRatio: (parsed.data.aspectRatio ?? "1:1") as never,
      signal: request.signal,
    });
    const providerCostMicros = estimateImageCost(result.images.length);
    let chargeMicros = 0;
    let requestId: string | undefined;
    if (!demo && providerCostMicros > 0) {
      requestId = crypto.randomUUID();
      chargeMicros = recordInferenceUsage(getNetwork(), {
        userId,
        kind: "image",
        provider: provider.id,
        providerCostMicros: usdToMicros(providerCostMicros),
        requestId,
      }).chargedMicros;
    }
    return NextResponse.json({
      provider: result.provider,
      demo,
      images: result.images,
      costUsd: microsToUsd(chargeMicros),
      providerCostUsd: providerCostMicros,
      requestId,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") {
      return new Response(null, { status: 499 });
    }
    const message =
      error instanceof ImageProviderError
        ? error.status === 401 || error.status === 403
          ? `${provider.name} rejected the api key. check your env and restart.`
          : error.message
        : error instanceof Error
          ? error.message
          : "image generation failed";
    return NextResponse.json({ error: message, provider: provider.id }, { status: 502 });
  }
}
