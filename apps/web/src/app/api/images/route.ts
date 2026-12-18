import { NextResponse } from "next/server";
import { ASPECT_RATIOS, ImageProviderError } from "@mindit/image-providers";
import { z } from "zod";
import { getImageProvider, isDemoImageProvider } from "@/lib/image-provider";
import { moderateInput } from "@/lib/moderation";
import { estimateImageCost } from "@/lib/pricing";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const bodySchema = z.object({
  prompt: z.string().trim().min(2).max(1200),
  aspectRatio: z.enum(ASPECT_RATIOS as [string, ...string[]]).optional(),
});

export async function POST(request: Request) {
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

  try {
    const result = await provider.generate({
      prompt: parsed.data.prompt,
      aspectRatio: (parsed.data.aspectRatio ?? "1:1") as never,
      signal: request.signal,
    });
    return NextResponse.json({
      provider: result.provider,
      demo: isDemoImageProvider(provider),
      images: result.images,
      costUsd: isDemoImageProvider(provider) ? 0 : estimateImageCost(result.images.length),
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
