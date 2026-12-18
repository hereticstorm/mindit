import {
  ImageProviderError,
  dimensionsFor,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../types";

export interface TogetherImageOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

interface TogetherResponse {
  data?: Array<{ url?: string; b64_json?: string }>;
}

export class TogetherImageProvider implements ImageProvider {
  readonly id = "together";
  readonly name = "Together";

  constructor(private readonly options: TogetherImageOptions) {}

  async generate(request: ImageRequest): Promise<ImageResult> {
    const baseUrl = (this.options.baseUrl ?? "https://api.together.xyz/v1").replace(/\/+$/, "");
    const { width, height } = dimensionsFor(request.aspectRatio);

    const response = await fetch(`${baseUrl}/images/generations`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.options.apiKey}`,
        "content-type": "application/json",
      },
      signal: request.signal,
      body: JSON.stringify({
        model: request.model ?? this.options.model ?? "black-forest-labs/FLUX.1-schnell-Free",
        prompt: request.prompt,
        width,
        height,
        steps: 4,
        n: 1,
        response_format: "url",
      }),
    });

    if (!response.ok) {
      throw new ImageProviderError(
        `together returned ${response.status}`,
        this.id,
        response.status,
      );
    }

    const payload = (await response.json()) as TogetherResponse;
    const images = (payload.data ?? [])
      .map((item) => {
        if (typeof item.url === "string") return { url: item.url, mimeType: "image/webp" };
        if (typeof item.b64_json === "string") {
          return { url: `data:image/png;base64,${item.b64_json}`, mimeType: "image/png" };
        }
        return null;
      })
      .filter((image): image is { url: string; mimeType: string } => image !== null)
      .map((image) => ({ ...image, width, height }));

    if (images.length === 0) throw new ImageProviderError("together returned no images", this.id);
    return { provider: this.id, images };
  }
}
