# architecture

mindit is a pnpm + turbo monorepo. the web app is the only deployable surface in phase 1. packages are consumed as TypeScript source through `transpilePackages`, so there is no package build step yet.

```mermaid
flowchart TB
  subgraph web["apps/web (next.js app router)"]
    UI["chat ui<br/>client component"]
    API["POST /api/chat"]
    MODELS["GET /api/models"]
    LIB["lib/providers<br/>lib/pricing<br/>lib/moderation<br/>lib/rate-limit"]
  end

  subgraph providers["packages/llm-providers"]
    IFACE["LLMProvider interface"]
    REG["ProviderRegistry"]
    OLL["OllamaProvider"]
    DS["DeepSeekProvider"]
    OAI["OpenAICompatibleProvider"]
    SSE["SSE parser"]
    ND["NDJSON parser"]
  end

  UI -->|"fetch + SSE"| API
  UI --> MODELS
  API --> LIB
  MODELS --> LIB
  LIB --> REG
  REG --> OLL
  REG --> DS
  REG --> OAI
  OLL --> ND
  DS --> SSE
  OAI --> SSE
```

## request flow

1. the client posts `{ messages, providerId?, model? }` to `/api/chat`.
2. the route applies an in-memory rate limit, zod validation, and the moderation hook.
3. `buildRegistry()` constructs providers from env. ollama is always present; deepseek appears when `DEEPSEEK_API_KEY` is set; a generic openai-compatible provider appears when `MINDIT_OPENAI_BASE_URL` is set.
4. the provider streams `{ type: "text" }` chunks and a final `{ type: "done", usage }`.
5. the route forwards them as SSE (`event: token`, `event: done`, `event: error`).
6. the client appends tokens to the assistant message and adds the estimated cost from the `done` event.

## streaming contract

```text
event: token
data: {"text":"hel"}

event: token
data: {"text":"lo"}

event: done
data: {"usage":{"inputTokens":3,"outputTokens":2},"finishReason":"stop","costUsd":0.000003}
```

the contract is intentionally provider-agnostic so image/tool events can be added later without changing the chat UI's transport.

## provider interface

```ts
interface LLMProvider {
  readonly id: string;
  readonly name: string;
  readonly defaultModel: string;
  models(): ProviderModel[];
  streamChat(request: ChatRequest): AsyncGenerator<ChatStreamEvent>;
  healthCheck?(): Promise<boolean>;
}
```

adding a backend means adding one adapter and one env var. see [guides/add-a-model.md](guides/add-a-model.md).

## planned layers

| layer | package | phase | notes |
|---|---|---|---|
| auth | apps/web + privy | 2 | google/email embedded wallet, SIWS for external wallets |
| credits | programs/credits | 3 | anchor PDA per user, settlement authority |
| ledger | packages/ledger | 3 | idempotent debits, batched settlement, postgres |
| images | packages/image-providers | 4 | replicate/fal/together/comfyui |
| receipts | programs/credits | 3 | merkle roots, no prompt data on-chain |

## security boundaries

- **client is untrusted.** price, model, and usage are computed server-side.
- **provider keys are server-only.** they never enter a client bundle.
- **ledger writes are idempotent.** every debit carries a unique key; every top-up is keyed by tx signature.
- **keeper is capped.** daily spend and max top-up are env limits, not hopes.
- **moderation is a hook.** the default blocklist is intentionally small; deployers can swap in a classifier.
- **no private keys in the repo.** `keys/` is gitignored and `.env.example` only has empty values.

## provider layers

- chat / research: `packages/llm-providers` (ollama, deepseek, any openai-compatible endpoint — which includes most DePIN inference networks)
- image: `packages/image-providers` (pollinations, cloudflare, huggingface, replicate, fal, together, comfyui, demo)
- audio: `packages/audio-providers` (elevenlabs, openai-tts, replicate, demo)

every adapter is selected by env, keeps its key server-side, and is exercised through the same rate limiter, moderation hook and cost meter. for the on-chain model idea (weights hash, registry, fine-tune revenue share) see [vision/onchain-models.md](vision/onchain-models.md).
