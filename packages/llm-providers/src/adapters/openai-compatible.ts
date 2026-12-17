import { ProviderError } from "../errors";
import { parseSSE } from "../streams/sse";
import type {
  ChatRequest,
  ChatStreamEvent,
  LLMProvider,
  ProviderModel,
  TokenUsage,
} from "../types";

interface ChatCompletionChunk {
  choices?: Array<{
    delta?: { content?: string | null };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  } | null;
}

export interface OpenAICompatibleOptions {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  apiKey?: string;
  models?: string[];
  headers?: Record<string, string>;
  /** send stream_options.include_usage so we get token counts. disable if your endpoint rejects it. */
  includeUsage?: boolean;
}

/**
 * works with anything that speaks the openai /chat/completions shape:
 * deepseek, groq, together, openrouter, vllm, lm studio, ...
 */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;
  readonly name: string;
  readonly defaultModel: string;

  private readonly options: OpenAICompatibleOptions;

  constructor(options: OpenAICompatibleOptions) {
    this.options = options;
    this.id = options.id;
    this.name = options.name;
    this.defaultModel = options.defaultModel;
  }

  models(): ProviderModel[] {
    return (this.options.models ?? [this.defaultModel]).map((id) => ({ id }));
  }

  async *streamChat(request: ChatRequest): AsyncGenerator<ChatStreamEvent, void, unknown> {
    const url = `${this.options.baseUrl.replace(/\/+$/, "")}/chat/completions`;

    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "text/event-stream",
      ...this.options.headers,
    };
    if (this.options.apiKey) headers.authorization = `Bearer ${this.options.apiKey}`;

    const response = await fetch(url, {
      method: "POST",
      headers,
      signal: request.signal,
      body: JSON.stringify({
        model: request.model ?? this.defaultModel,
        messages: request.messages,
        stream: true,
        ...(this.options.includeUsage === false
          ? {}
          : { stream_options: { include_usage: true } }),
        ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
      }),
    });

    if (!response.ok) throw await ProviderError.fromResponse(response, this.id);
    if (!response.body) {
      throw new ProviderError(`${this.id} returned an empty response body`, {
        provider: this.id,
      });
    }

    let usage: TokenUsage | undefined;
    let finishReason: string | undefined;

    for await (const event of parseSSE(response.body)) {
      if (event.data.trim() === "[DONE]") break;

      let chunk: ChatCompletionChunk;
      try {
        chunk = JSON.parse(event.data) as ChatCompletionChunk;
      } catch {
        continue;
      }

      const choice = chunk.choices?.[0];
      const text = choice?.delta?.content;
      if (text) yield { type: "text", text };

      if (choice?.finish_reason) finishReason = choice.finish_reason;
      if (chunk.usage) {
        usage = {
          inputTokens: chunk.usage.prompt_tokens ?? 0,
          outputTokens: chunk.usage.completion_tokens ?? 0,
        };
      }
    }

    yield { type: "done", usage, finishReason };
  }
}
