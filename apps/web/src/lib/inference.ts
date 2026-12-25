import { OpenAICompatibleProvider, type LLMProvider, type TokenUsage } from "@mindit/llm-providers";
import { usdToMicros } from "@mindit/ledger";
import { userChargeMicros } from "./accounting";
import { getNetwork } from "./network";
import { estimateCost } from "./pricing";
import { buildRegistry, defaultProviderId } from "./providers";

export interface ResolvedProvider {
  provider: LLMProvider;
  providerId: string;
  /** model id to send to the provider */
  model?: string;
  /** registered model version key for creator attribution */
  modelKey?: string;
  lora: boolean;
}

export type ResolveResult =
  | { ok: true; value: ResolvedProvider }
  | { ok: false; error: string; status: number };

/**
 * resolve a chat/research request to a provider instance.
 *
 * providerId "lora" routes to a running local LoRA inference server
 * (python/lora_server.py) whose model id is the registered modelKey; the
 * modelKey is then attached to usage so the creator earns their share.
 */
export function resolveInferenceProvider(input: {
  providerId?: string;
  model?: string;
  modelKey?: string;
}): ResolveResult {
  const requestedId = input.providerId ?? defaultProviderId();

  if (requestedId === "lora") {
    const net = getNetwork();
    const wanted = input.modelKey ?? input.model ?? "";
    const server = net.findInferenceServer(wanted) ?? (input.model ? net.findInferenceServer(input.model) : undefined);
    if (!server || !server.url) {
      return {
        ok: false,
        status: 400,
        error:
          "this model is not being served right now. open /network → lineage → \"serve for chat\" to start its local inference server, then pick it again in the model menu.",
      };
    }
    return {
      ok: true,
      value: {
        provider: new OpenAICompatibleProvider({
          id: "lora",
          name: "LoRA (local)",
          baseUrl: server.url,
          defaultModel: "mindit-lora",
          includeUsage: true,
        }),
        providerId: "lora",
        model: "mindit-lora",
        modelKey: server.modelKey,
        lora: true,
      },
    };
  }

  const registry = buildRegistry();
  try {
    const value = registry.get(requestedId);
    return {
      ok: true,
      value: {
        provider: value,
        providerId: value.id,
        model: input.model,
        modelKey: input.modelKey,
        lora: false,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown provider";
    const hint =
      message.includes("deepseek") && !process.env.DEEPSEEK_API_KEY
        ? "deepseek is selected but DEEPSEEK_API_KEY is not set. add it to .env or switch MINDIT_LLM_DEFAULT back to ollama."
        : message;
    return { ok: false, error: hint, status: 400 };
  }
}

/** estimated provider cost in micro-USD for one request (Ollama/demo are free). */
export function providerCostMicrosFor(providerId: string, usage?: TokenUsage): number {
  if (providerId === "ollama" || providerId === "demo") return 0;
  if (providerId === "lora") return usdToMicros(Number(process.env.MINDIT_LORA_REQUEST_PRICE_USD ?? 0.001));
  return usdToMicros(estimateCost(usage));
}

/**
 * Minimum credit a request needs up-front (micro-USD) so an empty balance cannot
 * stream a paid answer for free. Free providers (ollama, demo) need nothing;
 * lora is priced per request; hosted LLMs reserve the estimated charge for the
 * prompt + a configurable output allowance (actual usage is charged at the end).
 */
export function chatReserveMicros(providerId: string, promptChars: number): number {
  if (providerId === "ollama" || providerId === "demo") return 0;
  if (providerId === "lora") return userChargeMicros(providerCostMicrosFor("lora"));
  const inputTokens = Math.ceil(Math.max(0, promptChars) / 4);
  const outputTokens = Number(process.env.MINDIT_CHAT_RESERVE_OUTPUT_TOKENS ?? 800);
  return Math.max(1, userChargeMicros(usdToMicros(estimateCost({ inputTokens, outputTokens }))));
}
