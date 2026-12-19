import {
  ImageProviderError,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../types";

export interface CloudflareImageOptions {
  accountId: string;
  apiToken: string;
  /** e.g. @cf/black-forest-labs/flux-1-schnell */
  model?: string;
  steps?: number;
}

interface CloudflareResponse {
  success?: boolean;
  errors?: Array<{ message?: string }>;
  result?: { image?: string };
}

/**
 * cloudflare workers ai. recurring free tier (10k neurons/day ~ 170 flux
 * images). rest api returns a base64 image in result.image.
 * model params: prompt + steps (1-8).
 */
export class CloudflareImageProvider implements ImageProvider {
  readonly id = "cloudflare";
  readonly name = "Cloudflare Workers AI";

  constructor(private readonly options: CloudflareImageOptions) {}

  async generate(request: ImageRequest): Promise<ImageResult> {
    const model = request.model ?? this.options.model ?? "@cf/black-forest-labs/flux-1-schnell";
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${this.options.accountId}/ai/run/${model}`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.options.apiToken}`,
          "content-type": "application/json",
        },
        signal: request.signal,
        body: JSON.stringify({
          prompt: request.prompt,
          steps: this.options.steps ?? 4,
        }),
      },
    );

    if (!response.ok) {
      throw new ImageProviderError(
        `cloudflare returned ${response.status}`,
        this.id,
        response.status,
      );
    }

    const payload = (await response.json()) as CloudflareResponse;
    if (payload.success === false || !payload.result?.image) {
      throw new ImageProviderError(
        payload.errors?.[0]?.message ?? "cloudflare returned no image",
        this.id,
      );
    }

    const raw = payload.result.image;
    const url = raw.startsWith("data:") ? raw : `data:image/jpeg;base64,${raw}`;

    return {
      provider: this.id,
      images: [{ url, mimeType: "image/jpeg" }],
    };
  }
}
