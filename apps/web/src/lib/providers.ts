import {
  DeepSeekProvider,
  OllamaProvider,
  OpenAICompatibleProvider,
  ProviderRegistry,
  type LLMProvider,
} from "@mindit/llm-providers";

/**
 * builds the provider registry from env. ollama is always registered (it may be
 * offline, that's fine), the rest only when configured.
 */
export function buildRegistry(): ProviderRegistry {
  const providers: LLMProvider[] = [
    new OllamaProvider({
      baseUrl: process.env.MINDIT_OLLAMA_BASE_URL ?? "http://localhost:11434",
      model: process.env.MINDIT_OLLAMA_MODEL ?? "llama3.2:1b",
    }),
  ];

  if (process.env.DEEPSEEK_API_KEY) {
    providers.push(
      new DeepSeekProvider({
        apiKey: process.env.DEEPSEEK_API_KEY,
        baseUrl: process.env.MINDIT_DEEPSEEK_BASE_URL,
        model: process.env.MINDIT_DEEPSEEK_MODEL,
      }),
    );
  }

  if (process.env.MINDIT_OPENAI_BASE_URL) {
    providers.push(
      new OpenAICompatibleProvider({
        id: "openai-compatible",
        name: process.env.MINDIT_OPENAI_NAME ?? "OpenAI-compatible",
        baseUrl: process.env.MINDIT_OPENAI_BASE_URL,
        apiKey: process.env.MINDIT_OPENAI_API_KEY,
        defaultModel: process.env.MINDIT_OPENAI_MODEL ?? "default",
      }),
    );
  }

  return new ProviderRegistry(providers);
}

export function defaultProviderId(): string {
  return process.env.MINDIT_LLM_DEFAULT ?? "ollama";
}
