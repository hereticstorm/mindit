import { OpenAICompatibleProvider } from "./openai-compatible";

export interface DeepSeekOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
}

export class DeepSeekProvider extends OpenAICompatibleProvider {
  constructor(options: DeepSeekOptions) {
    super({
      id: "deepseek",
      name: "DeepSeek",
      baseUrl: options.baseUrl ?? "https://api.deepseek.com/v1",
      apiKey: options.apiKey,
      defaultModel: options.model ?? "deepseek-chat",
      models: ["deepseek-chat", "deepseek-reasoner"],
    });
  }
}
