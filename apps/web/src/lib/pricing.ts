import type { TokenUsage } from "@mindit/llm-providers";

// phase 5 moves this into the admin pricing config. for now one price per
// deployment, in usd per 1M tokens.
const INPUT_PER_MILLION = Number(process.env.MINDIT_PRICE_INPUT_PER_1M_USD ?? 0.27);
const OUTPUT_PER_MILLION = Number(process.env.MINDIT_PRICE_OUTPUT_PER_1M_USD ?? 1.1);

export function estimateCost(usage?: TokenUsage): number {
  if (!usage) return 0;
  return (
    (usage.inputTokens / 1_000_000) * INPUT_PER_MILLION +
    (usage.outputTokens / 1_000_000) * OUTPUT_PER_MILLION
  );
}
