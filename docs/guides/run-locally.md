# run mindit locally

everything you need to go from a fresh clone to a working multi-user instance with
real DeepSeek / local inference, real image generation and real USDC credit top-ups.

- [1. what you get](#1-what-you-get)
- [2. prerequisites](#2-prerequisites)
- [3. quick start](#3-quick-start)
- [4. inference: deepseek, local ollama, any openai-compatible, lora](#4-inference)
- [5. images that actually look good](#5-images-that-actually-look-good)
- [6. audio + research](#6-audio--research)
- [7. USDC credits (real top-ups)](#7-usdc-credits-real-top-ups)
- [8. several users at once (how sessions, limits and safety work)](#8-several-users-at-once)
- [9. security checklist](#9-security-checklist)
- [10. verify your deployment](#10-verify-your-deployment)
- [11. troubleshooting](#11-troubleshooting)
- [12. commands + ports](#12-commands--ports)

> going public on a server? see **[deploy.md](deploy.md)** for the single-host
> production profile (`docker-compose.prod.yml` + Caddy HTTPS) and `pnpm preflight`.

---

## 1. what you get

| surface | route | what it does |
|---|---|---|
| chat | `/chat` | streaming chat through DeepSeek, local Ollama, any OpenAI-compatible endpoint, or a local LoRA adapter server |
| image | `/chat` (image tab) | real text-to-image (Pollinations flux keyless, Cloudflare Workers AI, Hugging Face FLUX, Replicate, Fal, Together, local ComfyUI) |
| audio | `/chat` (audio tab) | text-to-speech (ElevenLabs, OpenAI-compatible TTS, Replicate, offline demo) |
| research | `/chat` (research tab) | web search + cited answer from the selected LLM |
| credits | header balance chip / sidebar | USDC top-ups on Solana (devnet or mainnet): pay from any wallet, verified on-chain, credited 1 USDC = $1 |
| network lab | `/network` | lineage, dataset studio, experiment lab, contributions, vault, ledger, on-chain receipt proofs |
| rookery | `/world` | 3D archipelago of the real network state |

accounting in one sentence: every paid request is charged `provider cost × (1 +
MINDIT_MARKUP_BPS/10000)` from the session's credit balance; USDC top-ups are real
on-chain transfers; usage is booked in the ledger (not a separate on-chain transfer
per request) and settled batches can commit Merkle receipt roots to Solana when an
anchor cluster is configured.

---

## 2. prerequisites

- **node 20.11+ / 22** and **pnpm 9** (`corepack enable` is enough)
- optional **ollama** for free local chat: <https://ollama.com>
- optional **python 3.13 + uv** for real LoRA training/serving (see `pnpm demo:lora`)
- a **Solana wallet** for USDC credits (Phantom, Solflare, Backpack…) — any wallet that
  can pay a Solana Pay transfer (QR scan or mobile deep link)
- API keys only for the providers you want: `DEEPSEEK_API_KEY` (chat),
  `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` (recommended images), `HF_TOKEN`,
  `REPLICATE_API_TOKEN`, `FAL_KEY`, `TOGETHER_API_KEY`, `ELEVENLABS_API_KEY`…

no paid key is required to boot: with nothing configured the app still runs (demo
image/audio, trial credit, network lab) but hosted chat needs a provider.

---

## 3. quick start

```bash
git clone https://github.com/hereticstorm/mindit.git
cd mindit
pnpm install
cp .env.example .env        # repo-root .env is loaded by the web app automatically
```

edit `.env` (minimum: one chat provider, see next section), then:

```bash
# development (hot reload, port 3000)
pnpm --filter @mindit/web dev
# or production build
pnpm build && pnpm --filter @mindit/web start
```

open <http://localhost:3000>. press Ctrl+C in that terminal to stop.

things to peek at:

- `/chat` — send a message, watch the cost chip and the balance chip (top right)
- `/chat` → image tab — generate an image
- header balance chip → **add credit** → pay USDC (QR / link) — balance updates live
- `/network` — lineage, ledger (receipt proofs), contributions, vault
- `/world` — rookery
- `/` — landing page

> the web app (`next.config.ts`) loads `.env`, `.env.local` from the repo root
> before Next starts, so one root `.env` feeds both the app and the scripts. real
> environment variables always win over values from the file. `apps/web/.env*` also
> still works.

### docker compose

```bash
cp .env.example .env   # fill in what you need
docker compose up
```

the web container gets the same env passthrough (llm keys, image providers, USDC
variables) and persists data in the `mindit-data` volume (`MINDIT_DATA_DIR=/data`),
so balances, vault and ledger survive restarts. `MINDIT_IMAGE_PROVIDER` defaults to
`pollinations`; `MINDIT_TREASURY_WALLET` is empty unless you set it in `.env` (top-ups
are disabled until you do).

---

## 4. inference

the model picker in `/chat` lists every provider configured on the server. chat,
research, image and audio routes all book usage into the ledger under the session's
balance.

### deepseek (hosted)

```bash
DEEPSEEK_API_KEY=sk-...
MINDIT_DEEPSEEK_MODEL=deepseek-flash        # or deepseek-v4-pro (deepseek-chat / deepseek-reasoner were retired in 2026)
MINDIT_LLM_DEFAULT=deepseek                # make it the picker default
```

get a key at <https://platform.deepseek.com>. pricing defaults (`MINDIT_PRICE_INPUT_PER_1M_USD=0.30`,
`MINDIT_PRICE_OUTPUT_PER_1M_USD=1.20`) approximate DeepSeek V4.1 Flash peak list prices (off-peak
is half; cache hits are much cheaper) — set them to your actual price and verify the current
model id in the DeepSeek console; the user is charged `cost × (1 + MINDIT_MARKUP_BPS/10000)`
(default markup 30%). token usage comes from the stream's final `usage` chunk
(`stream_options.include_usage`).

### local ollama (free, keyless)

```bash
ollama serve                 # terminal 1
ollama pull llama3.2:1b      # or qwen2.5:7b, llama3.1:8b, ... (terminal 2)

MINDIT_LLM_DEFAULT=ollama
MINDIT_OLLAMA_BASE_URL=http://localhost:11434
MINDIT_OLLAMA_MODEL=llama3.2:1b
```

ollama requests cost `0` and never require credit (works with a $0 balance). you
can also point `MINDIT_OLLAMA_MODEL` at any model you have pulled; choose it in the
model picker.

### any openai-compatible endpoint

groq, together, openrouter, vllm, lm studio, a self-hosted server:

```bash
MINDIT_LLM_DEFAULT=openai-compatible
MINDIT_OPENAI_BASE_URL=https://api.groq.com/openai/v1
MINDIT_OPENAI_API_KEY=...
MINDIT_OPENAI_MODEL=llama-3.3-70b-versatile
MINDIT_OPENAI_NAME=Groq
```

### your own LoRA adapter (local)

train one with `pnpm demo:lora` (needs `.venv`, see README), then in
`/network` → lineage → select the adapted version → **serve for chat**. it appears in
the `/chat` model picker as **LoRA (local)** and requests are attributed to that
`modelKey` (creator share 20% of the charge). price per request:
`MINDIT_LORA_REQUEST_PRICE_USD` (default 0.001) + markup.

---

## 5. images that actually look good

`MINDIT_IMAGE_PROVIDER` picks the backend:

| provider | cost | quality | setup |
|---|---|---|---|
| `pollinations` (default) | free, keyless | flux / sana — good | **1 image every 45 s per IP** on the free tier (shared by everyone behind the same address). set `POLLINATIONS_API_KEY` to lift it |
| `cloudflare` | free tier: 10k neurons/day ≈ 170 flux images/day, then cheap | `flux-1-schnell` — fast, sharp | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `MINDIT_IMAGE_PROVIDER=cloudflare` (dashboard → AI → Workers AI → REST API) |
| `huggingface` | free monthly credits, then paid | `FLUX.1-schnell` | `HF_TOKEN`, `MINDIT_IMAGE_PROVIDER=huggingface` |
| `replicate` | paid per image | flux, sdxl, … | `REPLICATE_API_TOKEN` |
| `fal` | paid per image | flux | `FAL_KEY` |
| `together` | paid per image | flux schnell/dev | `TOGETHER_API_KEY` |
| `comfyui` | your GPU | any workflow you run | `MINDIT_COMFYUI_URL=http://localhost:8188` |
| `demo` | free | offline gradient placeholder | `MINDIT_IMAGE_PROVIDER=demo` |

**for several users generating images**, the keyless pollinations free tier is not
enough (one image per 45 s per IP) — set `MINDIT_IMAGE_PROVIDER=cloudflare` (best
free-tier value) or any keyed provider / local ComfyUI. failures are surfaced with the
provider's message and **never charge the session**.

sizes: `1:1` 1024×1024, `16:9` 1344×768, `9:16` 768×1344, `3:2` 1216×832, `2:3` 832×1216.
price to the user: `MINDIT_PRICE_IMAGE_USD` (default 0.003) × markup → $0.0039/image
with default settings. set it to your provider's real per-image cost.

---

## 6. audio + research

- audio: `MINDIT_AUDIO_PROVIDER=demo|elevenlabs|openai-tts|replicate` with
  `ELEVENLABS_API_KEY` or `MINDIT_TTS_BASE_URL` / `MINDIT_TTS_API_KEY` /
  `MINDIT_TTS_MODEL`. priced at `MINDIT_PRICE_AUDIO_PER_1K_CHARS_USD` (0.015) × markup.
- research: performs a web search, then answers with numbered citations using the
  selected LLM (same provider resolution + pricing as chat).

---

## 7. USDC credits (real top-ups)

no custom program, no keeper key: a Solana Pay style transfer + on-chain verification.

### enable it (devnet first)

```bash
MINDIT_SOLANA_CLUSTER=devnet
MINDIT_SOLANA_RPC_URL=https://api.devnet.solana.com
MINDIT_USDC_MINT=4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU   # devnet USDC
MINDIT_TREASURY_WALLET=<your wallet address>                    # the wallet that receives USDC
```

restart the app. `MINDIT_TREASURY_WALLET` can be any wallet you control (Phantom
address) — the server derives its associated token account (ATA) for the USDC and
never needs your private key. get devnet USDC sent *to your user wallet* from
<https://faucet.circle.com> (choose Solana Devnet) to test paying.

mainnet (only when you mean it):

```bash
MINDIT_SOLANA_CLUSTER=mainnet-beta
MINDIT_ENABLE_MAINNET=true                                     # safety gate
MINDIT_SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=...   # or another reliable RPC
MINDIT_USDC_MINT=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v   # mainnet USDC
```

the app refuses mainnet-beta (USDC top-ups stay disabled) unless
`MINDIT_ENABLE_MAINNET=true`. `MINDIT_PAYMENTS_ENABLED=false` force-disables even when
the wallet is configured.

### how a top-up works

1. in `/chat`, click the balance chip (top right) or the credit card in the sidebar →
   **add credit** → choose $5 / $10 / $25 or a custom amount (`MINDIT_USDC_MIN_TOPUP_USD`
   … `MINDIT_MAX_TOPUP_USDC`, default 1–50).
2. the server creates a payment intent: amount, a fresh `reference` public key and a
   memo (`mindit:pay_…`), and shows a **Solana Pay QR** plus an "open in wallet" link.
   the QR encodes `solana:<treasury ATA>?amount=5&spl-token=<mint>&reference=…&memo=…`.
3. pay from any wallet (scan the QR with Phantom / Backpack / Solflare, or tap the
   link on mobile). the wallet sends a `transferChecked` of USDC to the treasury ATA.
4. the dialog polls `GET /api/billing/intents/<id>` every 2.5 s. each poll asks the
   RPC for transactions that reference the intent key, parses the token transfers and
   accepts only a **successful** transfer to the treasury ATA, for the right mint, of
   **at least** the intent amount. it then credits the session's ledger balance **once**
   (idempotency key `usdc:<tx signature>`) and stores the signature.
5. the dialog flips to `paid · 5 USDC credited`, a toast fires, and the balance chip
   updates. intents expire after `MINDIT_PAYMENT_TTL_SECONDS` (default 15 min); a
   transfer that confirms late is still credited when the intent is checked again.

rules worth knowing:

- **1 USDC = $1 of usage credit** = 1,000,000 micro-USD (USDC has 6 decimals, the
  ledger works in micro-USD). only the intent amount is credited — overpayments are
  not credited automatically; underpayments stay pending.
- the first payment for an intent wins; a transaction signature can never credit twice
  and cannot settle a second intent.
- balances are **usage credit**, not withdrawable USDC. failed generations (provider
  errors) are not charged. free providers (ollama, demo image/audio) never need credit.
- **pre-flight check:** paid requests reserve estimated credit before calling the
  provider: hosted LLMs reserve the prompt + `MINDIT_CHAT_RESERVE_OUTPUT_TOKENS`
  (default 800) output tokens at the configured pricing; images/audio reserve the
  exact price; lora reserves the fixed request price. if the session lacks credit the
  API returns HTTP `402` with `{ code: "insufficient_credit", balanceMicros,
  requiredMicros }` and the UI shows "you're out of credit — add USDC credit to keep
  going." the final charge is booked from the real token usage when the stream ends.
- **trial credit:** a new browser session gets `MINDIT_TRIAL_CREDIT_USD` (default 1).
  **set it to 0 when selling USDC credit** — otherwise clearing cookies earns a fresh
  trial. the balance card labels trial-only setups as `trial credit · simulated` and
  USDC-enabled setups as `USDC on <cluster>`.
- **the network lab is locked:** while USDC top-ups are enabled, the lab's simulated
  balance actions (`POST /api/network/ledger`, `POST /api/network/demo`) return `403
  lab_read_only` so nobody can mint simulated credit or wipe balances. read-only lab
  views still work and session user ids are masked in them (`user:u-•••`). set
  `MINDIT_LAB_WRITES=true` to unlock simulated lab actions (not recommended with real
  USDC), or `false` to lock them even without payments.

### verify the payment flow yourself

on a local validator with a real test SPL mint (6 decimals):

```bash
solana-test-validator --ledger /tmp/mindit-pay-ledger --reset --quiet &
solana airdrop 500 <your-local-payer.json> --url http://127.0.0.1:8899

pnpm payments:e2e --payer=<your-local-payer.json>
```

`scripts/payments-e2e.ts` creates a 6-decimal mint, a treasury ATA and a funded user
token account, then pays intents with real `transferChecked` transactions carrying the
reference key + memo, and asserts: credited exactly once, paid amount + payer read from
chain, underpayment stays pending, reload/replay never double-credits, and every
intent credits only its own user. (10 checks.)

---

## 8. several users at once

- **identity = httpOnly cookie session** (`mindit_sid`, random UUID, 1 year). all
  accounting and billing routes derive the ledger user id (`u-<uuid>`) from the cookie
  only; request bodies cannot pick or spoof a user id. each browser = its own balance,
  cost history and top-ups.
- **concurrency:** one Node process handles concurrent requests. the ledger, payments
  and vault are JSON/files under `MINDIT_DATA_DIR` (default `<repo>/.mindit`); writes
  are synchronous within the process so requests cannot interleave a ledger write.
  **this is single-process storage**: do not run multiple app replicas against the same
  data dir, and back up `MINDIT_DATA_DIR` (it holds balances, intents, vault, chain).
  for horizontal scaling swap the service classes for Postgres/Redis (roadmap).
- **rate limiting:** in-memory per-session fixed window,
  `MINDIT_RATE_LIMIT_PER_MINUTE` (default 30) for chat / research / images / audio
  separately. resets on restart; single-process only.
- **provider concurrency:** requests go straight to the provider on each call, so
  DeepSeek/OpenAI-compatible limits are whatever your key allows. keyless Pollinations
  is limited to one image / 45 s / IP — use a keyed provider for real multi-user image
  traffic. local Ollama serialises on your GPU.
- **cookies + https:** the session cookie is `Secure` when `MINDIT_APP_URL` starts
  with `https://` or `MINDIT_COOKIE_SECURE=true`. behind a reverse proxy (nginx /
  caddy / fly / railway) set `MINDIT_APP_URL=https://your.domain` and
  `MINDIT_COOKIE_SECURE=true`. plain `http://localhost` works without it.

---

## 9. security checklist

- [ ] `.env` and `MINDIT_DATA_DIR` are gitignored and backed up — never commit them
- [ ] `MINDIT_TRIAL_CREDIT_USD=0` when accepting real USDC
- [ ] start on devnet (`MINDIT_SOLANA_CLUSTER=devnet`), test the full pay → credit →
      spend flow with faucet USDC before touching mainnet
- [ ] mainnet only with `MINDIT_ENABLE_MAINNET=true` + a reliable RPC + your own
      treasury wallet (a dedicated wallet is a good idea)
- [ ] serve over HTTPS (`MINDIT_APP_URL=https://…`, `MINDIT_COOKIE_SECURE=true`)
- [ ] keep the network lab locked (`MINDIT_LAB_WRITES` unset = locked while USDC is
      enabled); don't expose `/network` write actions unless you trust your users
- [ ] set `MINDIT_PRICE_*` to your real provider prices and choose your markup
      (`MINDIT_MARKUP_BPS`, 3000 = 30%)
- [ ] set per-day spend guard `MINDIT_DAILY_SPEND_CAP_USDC` (ledger keeper limit,
      default $5/user/day) and per-charge cap if you want tighter limits
- [ ] no user accounts/login yet — a session is a browser cookie, so a user who clears
      cookies is a new user (disable trial credit so that costs them nothing)
- [ ] resource limits: `MINDIT_RATE_LIMIT_PER_MINUTE`, `MINDIT_MAX_MESSAGE_CHARS`

---

## 10. verify your deployment

```bash
pnpm typecheck            # 7 packages
pnpm test                 # 108 tests (network 45, web 22, legacy 41)
pnpm build                # production build
pnpm demo                 # offline 12-step network journey (no keys, no network)
pnpm payments:e2e --payer=<local-payer.json>   # real SPL token top-up against a local validator
pnpm anchor:protocol -- --payer=...            # on-chain model/settlement/attestation/agent policy e2e (local validator)
```

quick manual smoke (with the server running):

```bash
# fresh session gets trial credit (or $0 when MINDIT_TRIAL_CREDIT_USD=0)
curl -s -c /tmp/mindit.jar http://localhost:3000/api/billing/me

# chat (streams SSE; charges at the end when the provider costs money)
curl -s -N -b /tmp/mindit.jar -X POST http://localhost:3000/api/chat \
  -H 'content-type: application/json' -d '{"messages":[{"role":"user","content":"hi"}]}'

# create a USDC top-up intent (returns solana pay url + QR png data url)
curl -s -b /tmp/mindit.jar -X POST http://localhost:3000/api/billing/intents \
  -H 'content-type: application/json' -d '{"amountUsd":5}'
```

---

## 11. troubleshooting

| symptom | cause / fix |
|---|---|
| `deepseek is selected but DEEPSEEK_API_KEY is not set` | add the key to `.env` (server restart) or pick Ollama / configure `MINDIT_OPENAI_*` |
| ollama fails to connect | `ollama serve` must be running; check `MINDIT_OLLAMA_BASE_URL` (in docker it is `http://ollama:11434`); `ollama pull <model>` first |
| `USDC top-ups are not configured on this server` | `MINDIT_TREASURY_WALLET`, `MINDIT_SOLANA_RPC_URL`, `MINDIT_USDC_MINT` must be set; on mainnet also `MINDIT_ENABLE_MAINNET=true`; invalid base58 or non-6-decimal mint also disables it |
| paid but status stays `pending` | wait a few seconds (confirmation + poll every 2.5 s); check the tx in an explorer: it must be a **successful** SPL token transfer of ≥ the intent amount to the treasury **ATA** for the right mint; if the window expired, the dialog's "check again" still credits a late payment |
| `you're out of credit` (HTTP 402) | balance is below the request reserve — add credit (or use a free provider like Ollama / demo image). trial credit is disabled with `MINDIT_TRIAL_CREDIT_USD=0` |
| image request fails with a pollinations limit message | keyless pollinations allows 1 image / 45 s / IP — add `POLLINATIONS_API_KEY` or switch `MINDIT_IMAGE_PROVIDER` (cloudflare / huggingface / replicate / fal / together / comfyui) |
| image falls back to a gradient placeholder | the chosen provider has no key → falls back to `demo`. configure its key or set the provider explicitly |
| `network lab simulation writes are read-only…` | USDC credits are enabled — that's the guard. `MINDIT_LAB_WRITES=true` unlocks simulated lab actions |
| login/session resets or balance seems to belong to someone else | the session is an httpOnly cookie per browser/profile; clearing cookies = new session. behind https make sure `MINDIT_COOKIE_SECURE` matches the scheme |
| `ERR_PNPM_...`/build weirdness after pulling | `pnpm install` then `pnpm build` again; stale `.next` can be removed with `rm -rf apps/web/.next` |

---

## 12. commands + ports

| what | command | port |
|---|---|---|
| web dev server | `pnpm --filter @mindit/web dev` (or `pnpm dev`) | 3000 |
| web prod build + start | `pnpm build && pnpm --filter @mindit/web start` | 3000 |
| docker stack | `docker compose up` | 3000 (web), 11434 (ollama), 5432, 6379 |
| local ollama | `ollama serve` | 11434 |
| local solana validator | `solana-test-validator --ledger /tmp/ledger --reset` | 8899 |
| payments e2e | `pnpm payments:e2e --payer=<keypair.json>` | uses 8899 |
| anchor protocol e2e | `pnpm anchor:protocol -- --payer=<keypair.json>` | uses 8899 |
| offline demo | `pnpm demo` | — |
| real LoRA demo | `pnpm demo:lora` | — |
| tests / typecheck / build | `pnpm test` · `pnpm typecheck` · `pnpm build` | — |

data lives in `MINDIT_DATA_DIR` (default `<repo>/.mindit`): `ledger.json`, `payments.json`,
`models.json`, `datasets.json`, `experiments.json`, `contributions.json`, `agents.json`,
`activity.jsonl`, `vault/`, `chain/`, `anchor.json`, `serve/`.
