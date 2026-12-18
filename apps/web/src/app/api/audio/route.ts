import { NextResponse } from "next/server";
import { AudioProviderError, MAX_AUDIO_CHARS } from "@mindit/audio-providers";
import { z } from "zod";
import { getAudioProvider, isDemoAudioProvider } from "@/lib/audio-provider";
import { moderateInput } from "@/lib/moderation";
import { estimateAudioCost } from "@/lib/pricing";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bodySchema = z.object({
  text: z.string().trim().min(1).max(MAX_AUDIO_CHARS),
  voice: z.string().trim().min(1).max(64).optional(),
});

export async function POST(request: Request) {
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

  try {
    const result = await provider.generate({
      text: parsed.data.text,
      voice: parsed.data.voice,
      signal: request.signal,
    });
    const demo = isDemoAudioProvider(provider);
    return NextResponse.json({
      provider: result.provider,
      demo,
      voice: result.voice,
      mimeType: result.mimeType,
      audio: `data:${result.mimeType};base64,${result.audioBase64}`,
      costUsd: demo ? 0 : estimateAudioCost(parsed.data.text.length),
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
