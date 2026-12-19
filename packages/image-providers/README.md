# @mindit/image-providers

provider-agnostic image generation for mindit.

| provider | key(s) | notes |
|---|---|---|
| `CloudflareImageProvider` | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Workers AI, flux-1-schnell. free tier ~170 images/day |
| `PollinationsImageProvider` | none (`POLLINATIONS_API_KEY` optional) | keyless legacy endpoint, returns image bytes |
| `HuggingFaceImageProvider` | `HF_TOKEN` | HF inference providers router, `/v1/images/generations` |
| `ReplicateImageProvider` | `REPLICATE_API_TOKEN` | default `black-forest-labs/flux-schnell` |
| `FalImageProvider` | `FAL_KEY` | default `fal-ai/flux/schnell` |
| `TogetherImageProvider` | `TOGETHER_API_KEY` | default `black-forest-labs/FLUX.1-schnell-Free` |
| `ComfyUIImageProvider` | none (local) | stock text-to-image workflow, polls `/history` |
| `DemoImageProvider` | none | offline placeholder gradient art from the prompt |

pick one with `MINDIT_IMAGE_PROVIDER`. when unset, the web app falls back to `demo` (`.env.example` ships with `pollinations` so real images work with no key).
