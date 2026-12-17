# change your pricing

phase 1 uses two env values in `.env`:

```bash
MINDIT_PRICE_INPUT_PER_1M_USD=0.27
MINDIT_PRICE_OUTPUT_PER_1M_USD=1.10
```

they feed the "cost so far" counter in the chat header. they do not charge anyone yet - billing lands in phase 3.

## how the estimate works

```text
cost = (input tokens  / 1,000,000) * input price
     + (output tokens / 1,000,000) * output price
```

for a 200-token prompt and a 400-token answer with the values above:

```text
(200 / 1M) * 0.27 + (400 / 1M) * 1.10 = $0.000494
```

that's about a twentieth of a cent. the UI shows four to six decimals so it doesn't round to "$0.00".

## picking a price

1. look up what your provider charges per 1M input/output tokens.
2. add your margin. if you want 40%, multiply by 1.4.
3. put the result in the two env vars.
4. if you run local ollama, its cost is reported as $0.

## what's coming

phase 5 replaces the env pair with `packages/config/pricing.config.ts`:

```ts
export default {
  "deepseek-chat": { inputPer1M: 0.27, outputPer1M: 1.10, markup: 1.4 },
  "llama3.2:1b": { inputPer1M: 0, outputPer1M: 0 },
};
```

that lets you price per model, per image size, and show the same numbers in the admin dashboard. the env values stay as the fallback.
