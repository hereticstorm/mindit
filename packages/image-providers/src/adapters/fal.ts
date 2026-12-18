import {
  ImageProviderError,
  dimensionsFor,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../types";

export interface FalOptions {
  apiKey: string;
  model?: string;
}

interface FalResponse {
  images?: Array<{ url?: string; content_type?: string; width?: number; height?: number }>;
}

const FAL_SIZES: Record<string, string> = {
  "1:1": "square_hd",
  "16:9": "landscape_16_9",
  "9:16": "portrait_16_9",
  "3:2": "landscape_4_3",
  "2:3": "portrait_4_3",
};

export class FalImageProvider implements ImageProvider {
  readonly id = "fal";
  readonly name = "fal.ai";

  constructor(private readonly options: FalOptions) {}

  async generate(request: ImageRequest): Promise<ImageResult> {
    const model = request.model ?? this.options.model ?? "fal-ai/flux/schnell";
    const { width, height } = dimensionsFor(request.aspectRatio);

    const response = await fetch(`https://fal.run/${model}`, {
      method: "POST",
      headers: {
        authorization: `Key ${this.options.apiKey}`,
        "content-type": "application/json",
      },
      signal: request.signal,
      body: JSON.stringify({
        prompt: request.prompt,
        image_size: FAL_SIZES[request.aspectRatio ?? "1:1"] ?? "square_hd",
        num_images: 1,
      }),
    });

    if (!response.ok) {
      throw new ImageProviderError(`fal returned ${response.status}`, this.id, response.status);
    }

    const payload = (await response.json()) as FalResponse;
    const images = (payload.images ?? [])
      .filter(
        (image): image is { url: string; width?: number; height?: number } =>
          typeof image.url === "string",
      )
      .map((image) => ({
        url: image.url,
        mimeType: "image/jpeg",
        width: image.width ?? width,
        height: image.height ?? height,
      }));

    if (images.length === 0) throw new ImageProviderError("fal returned no images", this.id);
    return { provider: this.id, images };
  }
}
