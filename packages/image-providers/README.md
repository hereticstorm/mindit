# @mindit/image-providers

provider-agnostic image generation for mindit.

- `ReplicateImageProvider` - `REPLICATE_API_TOKEN` (default model `black-forest-labs/flux-schnell`)
- `FalImageProvider` - `FAL_KEY` (default model `fal-ai/flux/schnell`)
- `TogetherImageProvider` - `TOGETHER_API_KEY` (default model `black-forest-labs/FLUX.1-schnell-Free`)
- `ComfyUIImageProvider` - local ComfyUI at `MINDIT_COMFYUI_URL`
- `DemoImageProvider` - offline placeholder that makes gradient art from the prompt

pick one with `MINDIT_IMAGE_PROVIDER`. when unset, the web app falls back to `demo`.
