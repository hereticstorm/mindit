import { NextResponse } from "next/server";
import { microsToUsd, usdToMicros } from "@mindit/ledger";
import { AudioProviderError, MAX_AUDIO_CHARS } from "@mindit/audio-providers";
import { z } from "zod";
import { ensureCreditFor, insufficientCreditBody, recordInferenceUsage, userChargeMicros } from "@/lib/accounting";
import { getAudioProvider, isDemoAudioProvider } from "@/lib/audio-provider";
import { moderateInput } from "@/lib/moderation";
import { estimateAudioCost } from "@/lib/pricing";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";
import { getNetwork } from "@/lib/network";
import { sessionUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bodySchema = z.object({
  text: z.string().trim().min(1).max(MAX_AUDIO_CHARS),
  voice: z.string().trim().min(1).max(64).optional(),
  userId: z.string().min(1).max(64).optional(),
});

export async function POST(request: Request) {
  const userId = await sessionUserId();
  // rate-limit by IP (abuse/cost guard) — session id alone is bypassable by cookie-less bots
  const rateLimit = checkRateLimit(
    `audio:${clientKey(request)}`,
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

  const moderation = moderateInput(parsed.data.text);
  if (!moderation.allowed) {
    return NextResponse.json({ error: moderation.reason }, { status: 400 });
  }

  const provider = getAudioProvider();
  const demo = isDemoAudioProvider(provider);
  // audio cost is known up-front: refuse before calling the provider when credit is short
  const audioChargeMicros = demo ? 0 : userChargeMicros(usdToMicros(estimateAudioCost(parsed.data.text.length)));
  if (audioChargeMicros > 0) {
    const credit = ensureCreditFor(getNetwork(), userId, audioChargeMicros);
    if (!credit.ok) return NextResponse.json(insufficientCreditBody(credit), { status: 402 });
  }

  try {
    const result = await provider.generate({
      text: parsed.data.text,
      voice: parsed.data.voice,
      signal: request.signal,
    });
    const providerCostMicros = estimateAudioCost(parsed.data.text.length);
    let chargeMicros = 0;
    const requestId = crypto.randomUUID();
    if (!demo && providerCostMicros > 0) {
      chargeMicros = recordInferenceUsage(getNetwork(), {
        userId,
        kind: "audio",
        provider: provider.id,
        providerCostMicros: usdToMicros(providerCostMicros),
        requestId,
      }).chargedMicros;
    }
    return NextResponse.json({
      provider: result.provider,
      demo,
      voice: result.voice,
      mimeType: result.mimeType,
      audio: `data:${result.mimeType};base64,${result.audioBase64}`,
      costUsd: microsToUsd(chargeMicros),
      providerCostUsd: providerCostMicros,
      requestId,
    });
  } catch (error) {
    if ((error as Error).name === "AbortError") {
      return new Response(null, { status: 499 });
    }
    const message =
      error instanceof AudioProviderError
        ? error.status === 401 || error.status === 403
          ? `${provider.name} rejected the api key. check your env and restart.`
          : error.message
        : error instanceof Error
          ? error.message
          : "audio generation failed";
    return NextResponse.json({ error: message, provider: provider.id }, { status: 502 });
  }
}
