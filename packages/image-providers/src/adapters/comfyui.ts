import {
  ImageProviderError,
  dimensionsFor,
  type ImageProvider,
  type ImageRequest,
  type ImageResult,
} from "../types";

export interface ComfyUIOptions {
  baseUrl?: string;
  /** name of the checkpoint file installed in ComfyUI/models/checkpoints */
  checkpoint?: string;
  steps?: number;
}

interface ComfyHistoryEntry {
  outputs?: Record<string, { images?: Array<{ filename: string; subfolder?: string; type?: string }> }>;
  status?: { completed?: boolean; status_str?: string };
}

/**
 * local ComfyUI adapter. fills the stock text-to-image workflow (checkpoint ->
 * clip encode -> ksampler -> vae decode -> save) and polls for the result.
 */
export class ComfyUIImageProvider implements ImageProvider {
  readonly id = "comfyui";
  readonly name = "ComfyUI";

  constructor(private readonly options: ComfyUIOptions = {}) {}

  async generate(request: ImageRequest): Promise<ImageResult> {
    const baseUrl = (this.options.baseUrl ?? "http://localhost:8188").replace(/\/+$/, "");
    const { width, height } = dimensionsFor(request.aspectRatio);
    const checkpoint = request.model ?? this.options.checkpoint ?? "sd_xl_base_1.0.safetensors";
    const seed = Math.floor(Math.random() * 1_000_000_000);

    const workflow: Record<string, { class_type: string; inputs: Record<string, unknown> }> = {
      "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: checkpoint } },
      "2": { class_type: "CLIPTextEncode", inputs: { text: request.prompt, clip: ["1", 1] } },
      "3": {
        class_type: "CLIPTextEncode",
        inputs: { text: "blurry, low quality, watermark, text", clip: ["1", 1] },
      },
      "4": {
        class_type: "EmptyLatentImage",
        inputs: { width, height, batch_size: 1 },
      },
      "5": {
        class_type: "KSampler",
        inputs: {
          seed,
          steps: this.options.steps ?? 20,
          cfg: 7,
          sampler_name: "euler",
          scheduler: "normal",
          denoise: 1,
          model: ["1", 0],
          positive: ["2", 0],
          negative: ["3", 0],
          latent_image: ["4", 0],
        },
      },
      "6": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["1", 2] } },
      "7": { class_type: "SaveImage", inputs: { filename_prefix: "mindit", images: ["6", 0] } },
    };

    const submit = await fetch(`${baseUrl}/prompt`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: request.signal,
      body: JSON.stringify({ prompt: workflow }),
    });

    if (!submit.ok) {
      throw new ImageProviderError(`comfyui returned ${submit.status}`, this.id, submit.status);
    }
    const { prompt_id: promptId } = (await submit.json()) as { prompt_id?: string };
    if (!promptId) throw new ImageProviderError("comfyui returned no prompt id", this.id);

    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const poll = await fetch(`${baseUrl}/history/${promptId}`, { signal: request.signal });
      if (!poll.ok) continue;
      const history = (await poll.json()) as Record<string, ComfyHistoryEntry>;
      const entry = history[promptId];
      const image = entry?.outputs
        ? Object.values(entry.outputs).flatMap((output) => output.images ?? [])[0]
        : undefined;
      if (image) {
        const params = new URLSearchParams({
          filename: image.filename,
          subfolder: image.subfolder ?? "",
          type: image.type ?? "output",
        });
        const file = await fetch(`${baseUrl}/view?${params.toString()}`, {
          signal: request.signal,
        });
        if (!file.ok) throw new ImageProviderError("could not fetch comfyui image", this.id);
        const buffer = Buffer.from(await file.arrayBuffer());
        return {
          provider: this.id,
          images: [
            {
              url: `data:image/png;base64,${buffer.toString("base64")}`,
              mimeType: "image/png",
              width,
              height,
            },
          ],
        };
      }
    }

    throw new ImageProviderError("comfyui timed out waiting for the image", this.id);
  }
}
