import { ProviderError } from "../errors";
import { parseNDJSON } from "../streams/ndjson";
import type {
  ChatRequest,
  ChatStreamEvent,
  LLMProvider,
  ProviderModel,
  TokenUsage,
} from "../types";

interface OllamaChatChunk {
  message?: { role?: string; content?: string };
  done?: boolean;
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

export interface OllamaOptions {
  baseUrl?: string;
  model?: string;
  models?: string[];
}

export class OllamaProvider implements LLMProvider {
  readonly id = "ollama";
  readonly name = "Ollama";
  readonly defaultModel: string;

  private readonly baseUrl: string;
  private readonly configuredModels?: string[];

  constructor(options: OllamaOptions = {}) {
    this.baseUrl = (options.baseUrl ?? "http://localhost:11434").replace(/\/+$/, "");
    this.defaultModel = options.model ?? "llama3.2:1b";
    this.configuredModels = options.models;
  }

  models(): ProviderModel[] {
    return (this.configuredModels ?? [this.defaultModel]).map((id) => ({ id }));
  }

  async *streamChat(request: ChatRequest): AsyncGenerator<ChatStreamEvent, void, unknown> {
    const options: Record<string, number> = {};
    if (request.temperature !== undefined) options.temperature = request.temperature;
    if (request.maxTokens !== undefined) options.num_predict = request.maxTokens;

    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: request.signal,
      body: JSON.stringify({
        model: request.model ?? this.defaultModel,
        messages: request.messages,
        stream: true,
        ...(Object.keys(options).length > 0 ? { options } : {}),
      }),
    });

    if (!response.ok) throw await ProviderError.fromResponse(response, this.id);
    if (!response.body) {
      throw new ProviderError("ollama returned an empty response body", {
        provider: this.id,
      });
    }

    let usage: TokenUsage | undefined;
    let finishReason: string | undefined;

    for await (const chunk of parseNDJSON<OllamaChatChunk>(response.body)) {
      if (chunk.error) {
        throw new ProviderError(chunk.error, { provider: this.id });
      }

      const text = chunk.message?.content;
      if (text) yield { type: "text", text };

      if (chunk.done) {
        usage = {
          inputTokens: chunk.prompt_eval_count ?? 0,
          outputTokens: chunk.eval_count ?? 0,
        };
        finishReason = chunk.done_reason;
      }
    }

    yield { type: "done", usage, finishReason };
  }

  async healthCheck(): Promise<boolean> {
    try {
      const response = await fetch(`${this.baseUrl}/api/tags`, {
        signal: AbortSignal.timeout(2000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }
}
