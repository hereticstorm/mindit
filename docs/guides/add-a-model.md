# add a new model

there are two ways. most of the time you want the first one.

## 1. any openai-compatible endpoint (no code)

if your provider speaks the `/chat/completions` shape (groq, together, openrouter, vllm, lm studio, a local proxy...), just set env:

```bash
MINDIT_OPENAI_BASE_URL=https://api.groq.com/openai/v1
MINDIT_OPENAI_API_KEY=gsk_...
MINDIT_OPENAI_MODEL=llama-3.3-70b-versatile
MINDIT_OPENAI_NAME=Groq
```

restart the app. it shows up in the model picker automatically. `MINDIT_OPENAI_NAME` is what users see.

## 2. a native adapter (when the API isn't openai-shaped)

1. create `packages/llm-providers/src/adapters/your-provider.ts`.
2. implement `LLMProvider` from `src/types.ts`:

```ts
import { ProviderError } from "../errors";
import type { ChatRequest, ChatStreamEvent, LLMProvider, ProviderModel } from "../types";

export class YourProvider implements LLMProvider {
  readonly id = "your-provider";
  readonly name = "Your Provider";
  readonly defaultModel = "your-model";

  constructor(private readonly apiKey: string) {}

  models(): ProviderModel[] {
    return [{ id: this.defaultModel }];
  }

  async *streamChat(request: ChatRequest): AsyncGenerator<ChatStreamEvent, void, unknown> {
    const response = await fetch("https://api.example.com/chat", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: request.model ?? this.defaultModel, messages: request.messages }),
      signal: request.signal,
    });

    if (!response.ok) throw await ProviderError.fromResponse(response, this.id);
    if (!response.body) throw new ProviderError("empty body", { provider: this.id });

    // parse the provider's stream, then:
    // yield { type: "text", text }
    // yield { type: "done", usage: { inputTokens, outputTokens }, finishReason }
  }
}
```

3. export it from `src/index.ts`.
4. register it in `apps/web/src/lib/providers.ts` behind an env var.
5. document the env var in `.env.example`.
6. add a test in `packages/llm-providers/tests/` with a mocked `fetch`.

## 3. local models

ollama is the default and needs no key:

```bash
ollama pull qwen2.5:3b
MINDIT_OLLAMA_MODEL=qwen2.5:3b
```

or point `MINDIT_OLLAMA_BASE_URL` at a remote ollama host.

## rules

- never import an adapter from the web app. go through `ProviderRegistry`.
- always pass `request.signal` to `fetch` so stop buttons work.
- always yield a final `done` event, even when usage is unknown.
- keep keys server-side. no `NEXT_PUBLIC_` provider keys, ever.
