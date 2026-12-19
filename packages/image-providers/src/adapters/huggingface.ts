import {
  ImageProviderError,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../types";

export interface HuggingFaceImageOptions {
  apiToken: string;
  /** any image model served by HF inference providers, e.g. black-forest-labs/FLUX.1-schnell */
  model?: string;
  baseUrl?: string;
}

interface HFImageResponse {
  data?: Array<{ url?: string; b64_json?: string }>;
}

/**
 * hugging face inference providers through the openai-compatible router.
 * POST /v1/images/generations with a bearer token.
 */
export class HuggingFaceImageProvider implements ImageProvider {
  readonly id = "huggingface";
  readonly name = "Hugging Face";

  constructor(private readonly options: HuggingFaceImageOptions) {}

  async generate(request: ImageRequest): Promise<ImageResult> {
    const baseUrl = (this.options.baseUrl ?? "https://router.huggingface.co/v1").replace(
      /\/+$/,
      "",
    );
    const model = request.model ?? this.options.model ?? "black-forest-labs/FLUX.1-schnell";

    const response = await fetch(`${baseUrl}/images/generations`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${this.options.apiToken}`,
        "content-type": "application/json",
      },
      signal: request.signal,
      body: JSON.stringify({
        model,
        prompt: request.prompt,
        response_format: "b64_json",
      }),
    });

    if (!response.ok) {
      throw new ImageProviderError(
        `hugging face returned ${response.status}`,
        this.id,
        response.status,
      );
    }

    const payload = (await response.json()) as HFImageResponse;
    const images = (payload.data ?? [])
      .map((item) => {
        if (typeof item.b64_json === "string") {
          return { url: `data:image/png;base64,${item.b64_json}`, mimeType: "image/png" };
        }
        if (typeof item.url === "string") return { url: item.url, mimeType: "image/png" };
        return null;
      })
      .filter((image): image is { url: string; mimeType: string } => image !== null);

    if (images.length === 0) {
      throw new ImageProviderError("hugging face returned no images", this.id);
    }

    return { provider: this.id, images };
  }
}
