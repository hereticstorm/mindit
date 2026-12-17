# @mindit/image-providers

phase 4. the adapter interface for image generation backends:

- replicate
- fal
- together
- comfyui (local)

shape will mirror `@mindit/llm-providers`: one `ImageProvider` interface, one adapter per backend, selected by `MINDIT_IMAGE_PROVIDER`. the llm calls it through a `generate_image` tool.
