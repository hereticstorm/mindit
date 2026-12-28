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
      // current DeepSeek API ids (deepseek-chat / deepseek-reasoner were retired in 2026)
      defaultModel: options.model ?? "deepseek-flash",
      models: ["deepseek-flash", "deepseek-v4-pro"],
    });
  }
}
