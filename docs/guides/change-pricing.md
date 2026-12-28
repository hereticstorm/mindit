# change your pricing

pricing is configured with env values in `.env` (see `.env.example`):

```bash
MINDIT_PRICE_INPUT_PER_1M_USD=0.30
MINDIT_PRICE_OUTPUT_PER_1M_USD=1.20
MINDIT_PRICE_IMAGE_USD=0.003
MINDIT_PRICE_AUDIO_PER_1K_CHARS_USD=0.015
MINDIT_MARKUP_BPS=3000
```

they drive the cost estimate, the pre-flight credit check and the amount charged to the
session's credit balance. the defaults approximate DeepSeek V4.1 Flash peak list prices
($0.30 in / $1.20 out per 1M tokens; off-peak is half) — **set them to your real provider
costs** and run `pnpm preflight` to catch missing values. the user is charged
`cost × (1 + MINDIT_MARKUP_BPS / 10000)` (3000 = 30% markup).

## how the estimate works

```text
cost = (input tokens  / 1,000,000) * input price
     + (output tokens / 1,000,000) * output price
```

for a 200-token prompt and a 400-token answer with the values above:

```text
(200 / 1M) * 0.30 + (400 / 1M) * 1.20 = $0.00054
```

with the default 30% markup the user pays $0.000702. the UI shows four to six decimals so
it doesn't round to "$0.00". local ollama and demo providers cost $0 and never require credit.

## picking a price

1. look up what your provider charges per 1M input/output tokens (or per image / 1k audio chars).
2. put your real provider cost in the env vars — the markup is applied on top.
3. restart the app (env is read at request time from process env).
4. if you run local ollama, its cost is reported as $0.

## what's coming

phase 5 replaces the env values with `packages/config/pricing.config.ts`:

```ts
export default {
  "deepseek-flash": { inputPer1M: 0.30, outputPer1M: 1.20, markup: 1.3 },
  "llama3.2:1b": { inputPer1M: 0, outputPer1M: 0 },
};
```

that lets you price per model, per image size, and show the same numbers in the admin dashboard. the env values stay as the fallback.
