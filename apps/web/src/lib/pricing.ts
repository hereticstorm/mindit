import type { TokenUsage } from "@mindit/llm-providers";

// phase 5 moves this into the admin pricing config. for now one price per
// deployment, in usd. defaults are DeepSeek V4.1 Flash peak rates
// ($0.30 in / $1.20 out per 1M tokens; off-peak is half) — set your real prices.
const inputPerMillion = () => Number(process.env.MINDIT_PRICE_INPUT_PER_1M_USD ?? 0.3);
const outputPerMillion = () => Number(process.env.MINDIT_PRICE_OUTPUT_PER_1M_USD ?? 1.2);
const pricePerImage = () => Number(process.env.MINDIT_PRICE_IMAGE_USD ?? 0.003);
const pricePer1kAudioChars = () =>
  Number(process.env.MINDIT_PRICE_AUDIO_PER_1K_CHARS_USD ?? 0.015);

export function estimateCost(usage?: TokenUsage): number {
  if (!usage) return 0;
  return (
    (usage.inputTokens / 1_000_000) * inputPerMillion() +
    (usage.outputTokens / 1_000_000) * outputPerMillion()
  );
}

export function estimateImageCost(images = 1): number {
  return pricePerImage() * images;
}

export function estimateAudioCost(chars: number): number {
  return (chars / 1000) * pricePer1kAudioChars();
}
