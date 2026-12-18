import {
  ImageProviderError,
  dimensionsFor,
  type AspectRatio,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../types";

/** replicate's model prediction api with `Prefer: wait` for short runs. */
export interface ReplicateOptions {
  apiToken: string;
  model?: string;
  baseUrl?: string;
}

interface ReplicatePrediction {
  status?: string;
  output?: unknown;
  error?: string;
  urls?: { get?: string };
}

export class ReplicateImageProvider implements ImageProvider {
  readonly id = "replicate";
  readonly name = "Replicate";

  constructor(private readonly options: ReplicateOptions) {}

  async generate(request: ImageRequest): Promise<ImageResult> {
    const model = request.model ?? this.options.model ?? "black-forest-labs/flux-schnell";
    const baseUrl = (this.options.baseUrl ?? "https://api.replicate.com/v1").replace(/\/+$/, "");
    const { width, height } = dimensionsFor(request.aspectRatio);

    const response = await fetch(`${baseUrl}/models/${model}/predictions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.options.apiToken}`,
        "content-type": "application/json",
        prefer: "wait=60",
      },
      signal: request.signal,
      body: JSON.stringify({
        input: {
          prompt: request.prompt,
          width,
          height,
          aspect_ratio: request.aspectRatio ?? "1:1",
          output_format: "webp",
          num_outputs: 1,
        },
      }),
    });

    if (!response.ok) {
      throw new ImageProviderError(
        `replicate returned ${response.status}`,
        this.id,
        response.status,
      );
    }

    let prediction = (await response.json()) as ReplicatePrediction;

    // if replicate didn't finish within the wait window, poll the prediction.
    const deadline = Date.now() + 90_000;
    while (
      prediction.status &&
      !["succeeded", "failed", "canceled"].includes(prediction.status) &&
      prediction.urls?.get &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const poll = await fetch(prediction.urls.get, {
        headers: { authorization: `Bearer ${this.options.apiToken}` },
        signal: request.signal,
      });
      if (!poll.ok) break;
      prediction = (await poll.json()) as ReplicatePrediction;
    }

    if (prediction.status !== "succeeded") {
      throw new ImageProviderError(
        prediction.error ?? `replicate prediction ${prediction.status ?? "failed"}`,
        this.id,
      );
    }

    const urls = Array.isArray(prediction.output)
      ? prediction.output.filter((item): item is string => typeof item === "string")
      : typeof prediction.output === "string"
        ? [prediction.output]
        : [];

    if (urls.length === 0) {
      throw new ImageProviderError("replicate returned no images", this.id);
    }

    return {
      provider: this.id,
      images: urls.map((url) => ({
        url,
        mimeType: url.endsWith(".png") ? "image/png" : "image/webp",
        width,
        height,
      })),
    };
  }
}

export type { AspectRatio };
