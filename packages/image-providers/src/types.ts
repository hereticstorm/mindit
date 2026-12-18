export type AspectRatio = "1:1" | "16:9" | "9:16" | "3:2" | "2:3";

export interface ImageRequest {
  prompt: string;
  aspectRatio?: AspectRatio;
  /** override the provider default model */
  model?: string;
  signal?: AbortSignal;
}

export interface GeneratedImage {
  /** remote url or data url */
  url: string;
  mimeType: string;
  width?: number;
  height?: number;
}

export interface ImageResult {
  images: GeneratedImage[];
  provider: string;
}

export interface ImageProvider {
  readonly id: string;
  readonly name: string;
  generate(request: ImageRequest): Promise<ImageResult>;
}

export class ImageProviderError extends Error {
  constructor(
    message: string,
    readonly provider: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ImageProviderError";
  }
}

export const ASPECT_RATIOS: AspectRatio[] = ["1:1", "16:9", "9:16", "3:2", "2:3"];

/** pixel dimensions used by providers that take explicit width/height. */
export function dimensionsFor(aspectRatio: AspectRatio = "1:1"): { width: number; height: number } {
  const base = 1024;
  switch (aspectRatio) {
    case "16:9":
      return { width: 1344, height: 768 };
    case "9:16":
      return { width: 768, height: 1344 };
    case "3:2":
      return { width: 1216, height: 832 };
    case "2:3":
      return { width: 832, height: 1216 };
    default:
      return { width: base, height: base };
  }
}
