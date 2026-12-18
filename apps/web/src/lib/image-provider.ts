import {
  ComfyUIImageProvider,
  DemoImageProvider,
  FalImageProvider,
  ReplicateImageProvider,
  TogetherImageProvider,
  type ImageProvider,
} from "@mindit/image-providers";

/**
 * picks the image backend. if the requested provider has no key it falls back
 * to the offline demo provider so the flow still works end to end.
 */
export function getImageProvider(): ImageProvider {
  const requested = process.env.MINDIT_IMAGE_PROVIDER ?? "demo";

  switch (requested) {
    case "replicate":
      if (process.env.REPLICATE_API_TOKEN) {
        return new ReplicateImageProvider({ apiToken: process.env.REPLICATE_API_TOKEN });
      }
      break;
    case "fal":
      if (process.env.FAL_KEY) return new FalImageProvider({ apiKey: process.env.FAL_KEY });
      break;
    case "together":
      if (process.env.TOGETHER_API_KEY) {
        return new TogetherImageProvider({ apiKey: process.env.TOGETHER_API_KEY });
      }
      break;
    case "comfyui":
      return new ComfyUIImageProvider({ baseUrl: process.env.MINDIT_COMFYUI_URL });
    default:
      break;
  }

  return new DemoImageProvider();
}

export function isDemoImageProvider(provider: ImageProvider): boolean {
  return provider.id === "demo";
}
