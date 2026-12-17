export type ChatRole = "system" | "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export type ChatStreamEvent =
  | { type: "text"; text: string }
  | { type: "done"; usage?: TokenUsage; finishReason?: string };

export interface ChatRequest {
  messages: ChatMessage[];
  /** override the provider default */
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface ProviderModel {
  id: string;
  label?: string;
}

export interface ProviderSummary {
  id: string;
  name: string;
  defaultModel: string;
  models: ProviderModel[];
}

/**
 * every llm backend implements this. the app never imports an adapter directly,
 * it talks to the registry. adding a provider = one file + one env var.
 */
export interface LLMProvider {
  readonly id: string;
  readonly name: string;
  readonly defaultModel: string;
  models(): ProviderModel[];
  streamChat(request: ChatRequest): AsyncGenerator<ChatStreamEvent, void, unknown>;
  healthCheck?(): Promise<boolean>;
}
