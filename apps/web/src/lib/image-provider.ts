import {
  CloudflareImageProvider,
  ComfyUIImageProvider,
  DemoImageProvider,
  FalImageProvider,
  HuggingFaceImageProvider,
  PollinationsImageProvider,
  ReplicateImageProvider,
  TogetherImageProvider,
  type ImageProvider,
} from "@mindit/image-providers";

/**
 * picks the image backend. if the requested provider has no key it falls back
 * to the offline demo provider so the flow still works end to end.
 */
export function getImageProvider(): ImageProvider {
  // real images out of the box: pollinations (flux) works keyless; set MINDIT_IMAGE_PROVIDER=demo for offline use
  const requested = process.env.MINDIT_IMAGE_PROVIDER ?? "pollinations";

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
    case "cloudflare":
      if (process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN) {
        return new CloudflareImageProvider({
          accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
          apiToken: process.env.CLOUDFLARE_API_TOKEN,
          model: process.env.MINDIT_CLOUDFLARE_IMAGE_MODEL,
        });
      }
      break;
    case "huggingface":
      if (process.env.HF_TOKEN) {
        return new HuggingFaceImageProvider({
          apiToken: process.env.HF_TOKEN,
          model: process.env.MINDIT_HF_IMAGE_MODEL,
        });
      }
      break;
    case "pollinations":
      // works keyless on the legacy host; an optional key raises the limits
      return new PollinationsImageProvider({
        apiKey: process.env.POLLINATIONS_API_KEY,
        baseUrl: process.env.MINDIT_POLLINATIONS_BASE_URL,
        model: process.env.MINDIT_POLLINATIONS_MODEL,
      });
    default:
      break;
  }

  return new DemoImageProvider();
}

export function isDemoImageProvider(provider: ImageProvider): boolean {
  return provider.id === "demo";
}
