import {
  ImageProviderError,
  dimensionsFor,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../types";

export interface PollinationsImageOptions {
  /** optional api key; the legacy image endpoint works keyless at low volume */
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  seed?: number;
}

/**
 * pollinations.ai. simple GET endpoint that returns image bytes.
 * the legacy host works without a key (rate limited). newer gen.pollinations.ai
 * keys can be passed via POLLINATIONS_API_KEY.
 */
export class PollinationsImageProvider implements ImageProvider {
  readonly id = "pollinations";
  readonly name = "Pollinations";

  constructor(private readonly options: PollinationsImageOptions = {}) {}

  async generate(request: ImageRequest): Promise<ImageResult> {
    const baseUrl = (this.options.baseUrl ?? "https://image.pollinations.ai").replace(
      /\/+$/,
      "",
    );
    const { width, height } = dimensionsFor(request.aspectRatio);
    const seed = this.options.seed ?? Math.floor(Math.random() * 1_000_000_000);

    const params = new URLSearchParams({
      width: String(width),
      height: String(height),
      seed: String(seed),
      model: request.model ?? this.options.model ?? "flux",
      nologo: "true",
    });

    const url = `${baseUrl}/prompt/${encodeURIComponent(request.prompt)}?${params.toString()}`;
    const response = await fetch(url, {
      signal: request.signal,
      headers: this.options.apiKey
        ? { authorization: `Bearer ${this.options.apiKey}` }
        : undefined,
    });

    if (!response.ok) {
      // pollinations answers with JSON errors, e.g. the keyless free tier limit:
      // { status: 402, error: { code: "FREE_LIMIT", message: "Free limit reached: 1 image every 45 seconds per network..." } }
      let detail = "";
      try {
        const body = (await response.json()) as { error?: { code?: string; message?: string } | string; message?: string };
        detail = typeof body.error === "string" ? body.error : body.error?.message ?? body.message ?? "";
      } catch {
        // non-json error body
      }
      const freeLimit = response.status === 402 && /limit|free/i.test(detail);
      const message = freeLimit
        ? "pollinations free tier allows 1 image every 45s per network — add POLLINATIONS_API_KEY or switch MINDIT_IMAGE_PROVIDER (cloudflare, huggingface, replicate, fal, together, comfyui)"
        : detail
          ? `pollinations: ${detail.slice(0, 160)}`
          : `pollinations returned ${response.status}`;
      throw new ImageProviderError(message, this.id, response.status);
    }

    const mimeType = (response.headers.get("content-type") ?? "image/jpeg").split(";")[0]!.trim();
    if (!mimeType.startsWith("image/")) {
      throw new ImageProviderError("pollinations did not return an image", this.id);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      provider: this.id,
      images: [
        {
          url: `data:${mimeType};base64,${buffer.toString("base64")}`,
          mimeType,
          width,
          height,
        },
      ],
    };
  }
}
