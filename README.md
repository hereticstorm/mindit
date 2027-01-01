<div align="center">

# mindit<span>.</span>

### your own chatgpt + image generator, paid per use in USDC on solana.

[![license: MIT](https://img.shields.io/badge/license-MIT-7c5cff.svg)](LICENSE)
[![ci](https://github.com/hereticstorm/mindit/actions/workflows/ci.yml/badge.svg)](https://github.com/hereticstorm/mindit/actions/workflows/ci.yml)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-3ddc97.svg)](CONTRIBUTING.md)
[![solana devnet](https://img.shields.io/badge/solana-devnet-9945FF.svg)](https://explorer.solana.com/?cluster=devnet)
[![docker compose](https://img.shields.io/badge/docker-compose%20up-2496ED.svg)](docker-compose.yml)

**live demo:** [mindit.dev](https://mindit.dev) · **docs:** [docs/](docs/) · **devnet first**

</div>

![mindit demo](docs/assets/demo.svg)

> your own chatgpt + image generator, powered by open models. users pay cents per use in USDC on solana. fork it, deploy it, earn from it.

mindit is a full, self-hostable AI workspace: **chat, image generation, audio generation, and research**, all from one composer. streaming responses, pluggable models, embedded wallets, and real per-use billing in USDC. normies sign in with google or email and never see the words "seed phrase" or "gas". devs clone it, run one command, and get a paid AI product they can rebrand.

### four modes, one composer

| mode | what it does | backends |
|---|---|---|
| 💬 **chat** | streaming answers with open models | ollama, deepseek, any openai-compatible |
| 🖼️ **image** | text to pictures, 5 aspect ratios, download | pollinations (keyless), cloudflare, huggingface, replicate, fal, together, comfyui |
| 🔊 **audio** | scripts to speech, voice picker, waveform player | elevenlabs, openai-compatible tts, replicate audio, offline demo |
| 🔎 **research** | searches the web, reads sources, writes a cited answer | duckduckgo + wikipedia fallback, any chat model |

image works with **no key at all** out of the box (`MINDIT_IMAGE_PROVIDER=pollinations`). cloudflare workers ai's free tier (~170 flux images/day with `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN`) is the best recurring-free upgrade. audio falls back to an offline chime until you add a key.

### the living model network

beside `/chat` there is `/network` — a local, offline, inspectable pipeline for open intelligence:

- **intelligence vault** — content-addressed artifacts: streaming sha-256, chunk manifests, dedupe, quota, integrity verification, gc, export, optional IPFS / S3 publishers
- **model genome** — versioned model families with parent → child lineage, commitments and verification status
- **dataset studio** — import text / markdown / json / jsonl, dedupe, edit, freeze versioned manifests, export training-ready jsonl, compare versions
- **model lab** — reproducible experiment specs. `tiny-lm` is a **genuine** local training run of a tiny ≈3k-parameter neural model; `lora` is **real** PyTorch+PEFT LoRA on an open-weight model when the local Python runner is installed (see `pnpm demo:lora`); `qlora` / `simulated` and lora-without-runner are explicitly labeled offline demonstrations
- **hugging face** — import any public model reference (commit sha + file hashes committed in the vault; weights stay on the Hub) and export adapters back to the Hub with `HF_TOKEN`
- **inference accounting** — chat/research/image/audio requests with provider usage book provider cost + markup (+ creator share for registered models) into the idempotent ledger. users are identified by an httpOnly session cookie; each new session gets a configurable trial credit (`MINDIT_TRIAL_CREDIT_USD`, set 0 when selling credit). pre-flight paper checks return HTTP 402 when a paid request lacks credit
- **real USDC top-ups** — buy credit with USDC on Solana from the chat UI: a Solana Pay style transfer (QR / wallet link with a per-intent reference key + memo) is verified on-chain by the server and credited 1 USDC = $1 of usage credit, idempotently per transaction signature. no custom program or keeper key needed; devnet by default, mainnet gated behind `MINDIT_ENABLE_MAINNET=true`; the network lab's simulated balance actions lock automatically while USDC is enabled
- **contribution network** — `submitted → validated → reviewed → accepted/rejected` with privacy, poisoning, repetition and duplicate checks; acceptance cuts a new dataset version, books a **simulated** reward and writes a compact on-chain attestation (content/author/dataset hashes + reward) when an anchor cluster is configured
- **verification layer** — compact hash commitments in a local chain mirror + the `mindit_models` Anchor program on a local Solana validator. On-chain accounts cover model versions + verification (`ModelAccount`), settlement batches (`SettlementBatch` + ordered `SettlementHead`), contribution attestations and agent budget policies with per-task receipts; `pnpm anchor:e2e` and `pnpm anchor:protocol` prove all of it on `solana-test-validator`. weights are never on-chain; a hash proves a commitment to bytes, not honest training
- **verifiable settlements** — idempotent double-entry ledger with creator shares, keeper limits and deterministic settlement batches. every batch commits a Merkle root over its usage receipts on-chain, so a single receipt (charge, creator share, model, time) can be proven against Solana with `GET /api/network/receipts` or `pnpm verify:receipt` (read-only, no keypair). the same proof/leaf logic is also implemented in Blood (`blood/`, `pnpm blood:test`, `pnpm blood:build:receipt`) as a fast native verifier for the settlement-proof trust boundary. amounts are **simulated** accounting units — no token, no mainnet, no real funds
- **program-enforced agent budgets** — sandbox agents get an `AgentPolicy` account; the program itself rejects tasks that would exceed the total budget, exceed the per-task cap, replay a task id or target a dormant agent

```bash
pnpm demo     # the whole 12-step journey in ~1s: collection → import → manifest → base model → real tiny training → registered & verified version → lineage → contribution → simulated settlement
```

**one real open-weight model, end to end:**

```bash
uv venv .venv --python 3.13
uv pip install --python .venv/bin/python -r python/requirements.txt   # torch, transformers, peft, accelerate
pnpm demo:lora   # HF import → dataset → real LoRA (PyTorch+PEFT) → registered & verified adapter → lineage → simulated usage
```

that imports `HuggingFaceTB/SmolLM2-135M-Instruct` (commit sha + file hashes committed, weights stay on the Hub), trains a real LoRA adapter (460,800 params, held-out loss 6.368 → 5.9735 on a tiny solana eval split, adapter 1.86 MB) and verifies every artifact. `qlora` and runs without the python runner stay explicitly simulated.

**inference accounting:** provider-backed requests in `/api/chat`, `/api/research`, `/api/images`, `/api/audio` book provider cost + a markup charge (+ optional 20% creator share for registered `modelKey`s) into the ledger. users are per-browser httpOnly cookie sessions; each new session gets one trial credit (`MINDIT_TRIAL_CREDIT_USD`, default 1, 0 disables). the chat header shows your credit balance and the "cost so far" counter; clicking the balance opens **add credit**.

**USDC credit top-ups:** set `MINDIT_TREASURY_WALLET` (your Solana wallet), `MINDIT_SOLANA_RPC_URL` and `MINDIT_USDC_MINT` (devnet defaults in `.env.example`) and users can pay real USDC to buy usage credit — QR code / Solana Pay link, verified on-chain, 1 USDC = $1 of credit, credited once per transaction signature. mainnet requires `MINDIT_ENABLE_MAINNET=true`. full walkthrough: [docs/guides/run-locally.md](docs/guides/run-locally.md).

**serve your adapter:** after training, start a local OpenAI-compatible LoRA server (`python/lora_server.py`) from `/network` → lineage → *serve for chat* (or the Rookery inspector). it appears in the `/chat` model picker as **LoRA (local)** with its `modelKey`; usage is attributed to the model and pays the creator share.

**sandbox agents & activity:** persistent agents (distinct from model versions) have bounded budgets ($0.01–$5 simulated), run local sandbox tasks (inference / maintenance / contribution), go dormant when exhausted and can be reactivated. every registration, training run, inference, contribution and agent task is appended to a hash-linked activity log.

**rookery (`/world`):** a cinematic 3D archipelago of the real network, built on Fieldwork's Grove terrain/vegetation/Three.js modules (vendored, MIT): model families are islands, model versions and agents are settlements, lineage and live/simulated activity are visible arcs. orbit/zoom/pan, click to inspect, search + fly-to, overlays, day/night, quality presets, ambient sound toggle, and a deterministic 22 s cinematic mode with 16:9 / 9:16 WebM recording. see [docs/rookery.md](docs/rookery.md).

then open [http://localhost:3000/network](http://localhost:3000/network) or [http://localhost:3000/world](http://localhost:3000/world). write-ups: [docs/network.md](docs/network.md) · [docs/rookery.md](docs/rookery.md).

## quick start

### one command (docker)

```bash
git clone https://github.com/hereticstorm/mindit.git
cd mindit
docker compose up
```

open [http://localhost:3000](http://localhost:3000). the first run pulls `llama3.2:1b` into ollama, so give it a minute.

### local dev (no docker)

```bash
corepack enable
pnpm install
cp .env.example .env        # repo-root .env is loaded by the web app

# terminal 1 (free local chat)
ollama serve

# terminal 2
ollama pull llama3.2:1b
pnpm --filter @mindit/web dev
```

open <http://localhost:3000>. for DeepSeek + local inference, real image providers, real USDC credit top-ups and running several users at once, follow **[docs/guides/run-locally.md](docs/guides/run-locally.md)**.

### want to use deepseek instead?

local ollama needs no account. deepseek is the hosted option, and you only need it when you want a bigger model or you don't want to run one locally:

1. sign up at [platform.deepseek.com](https://platform.deepseek.com)
2. create an API key
3. add it to `.env`:

```bash
DEEPSEEK_API_KEY=sk-...
MINDIT_LLM_DEFAULT=deepseek
```

that's the only setup step. no deepseek account is needed for the default local experience.

### real images and speech

images work on first run with no account: `MINDIT_IMAGE_PROVIDER=pollinations` is keyless (rate limited). swap or upgrade with env:

```bash
# images: pollinations | cloudflare | huggingface | replicate | fal | together | comfyui
MINDIT_IMAGE_PROVIDER=cloudflare          # free tier ~170 flux images/day
CLOUDFLARE_ACCOUNT_ID=...
CLOUDFLARE_API_TOKEN=...

# speech: elevenlabs | openai-tts | replicate
MINDIT_AUDIO_PROVIDER=elevenlabs
ELEVENLABS_API_KEY=...
```

research mode needs no keys: it searches via duckduckgo and falls back to wikipedia, then streams a cited answer from whichever chat model you picked.

## deploy in 10 minutes

**recommended: one small VPS with the production compose profile** (app + Caddy HTTPS + persistent volume):

```bash
git clone https://github.com/hereticstorm/mindit.git && cd mindit
cp .env.example .env.production && chmod 600 .env.production
# edit .env.production: MINDIT_DOMAIN, MINDIT_APP_URL=https://<domain>, MINDIT_ENV=production,
# MINDIT_TRIAL_CREDIT_USD=0, MINDIT_LAB_WRITES=false, provider keys, pricing
pnpm preflight --env-file=.env.production
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

point your domain's A/AAAA record at the server and open 80/443. full walkthrough
(devnet USDC first, backups, updates, hardening, honest limits):
**[docs/guides/deploy.md](docs/guides/deploy.md)**.

other options:

1. **fork / clone** this repo.
2. **pick a host.** railway or fly for the docker image (build target `prod`); vercel can
   host the Next app if you also provide the monorepo packages.
3. **set env.** copy `.env.example` into your host's env settings. every variable is documented there.
4. **deploy.** `docker build --target prod -t mindit-web .` or import the repo into vercel with root directory `apps/web`.
5. **open it.** rebrand in five minutes with [docs/guides/rebrand-in-5-minutes.md](docs/guides/rebrand-in-5-minutes.md).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/hereticstorm/mindit)
[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/new)

## features

| | feature | status | what it does |
|---|---|---|---|
| 💬 | streaming chat | ✅ | open models, token-by-token, markdown |
| 🔌 | provider interface | ✅ | deepseek, ollama, any openai-compatible endpoint |
| 🐳 | one-command local | ✅ | `docker compose up` gives you the whole app |
| 🖼️ | image generation | ✅ | the model decides when to draw, or use image mode directly. progress state, downloads, 5 aspect ratios |
| 🔊 | audio generation | ✅ | text-to-speech with a voice picker and animated waveform player |
| 🔎 | research mode | ✅ | web search, source cards, cited answers |
| 📂 | conversations sidebar | ✅ | saved locally, ⌘K new chat, deep links like `/chat?mode=image` |
| 👛 | embedded wallets | 🚧 phase 2 | google/email login -> solana wallet, phantom/backpack via SIWS |
| 💸 | pay per use | 🚧 phase 3 | USDC top-ups, per-user PDA, batched settlement |
| 🎁 | free trial | 🚧 phase 2 | 10 messages, rate-limited and abuse-checked |
| ⛽ | gasless users | 🚧 phase 3 | the app is fee payer |
| 🖼️ | mint this image | 🚧 phase 4 | compressed NFT via Metaplex Bubblegum |
| 🧾 | usage receipts | 🚧 phase 3 | merkle roots on-chain, prompts stay private |
| 📊 | admin dashboard | 🚧 phase 5 | revenue, model cost, top users, margin |

## architecture

```mermaid
flowchart LR
  subgraph web["apps/web"]
    UI["chat ui<br/>next.js + tailwind"]
    API["/api/chat<br/>SSE streaming"]
  end

  UI --> API
  API --> REG["provider registry<br/>chat + research"]
  REG --> OLL["ollama"]
  REG --> DS["deepseek"]
  REG --> OAI["openai-compatible"]

  API --> IMG["image providers<br/>replicate · fal · together · comfyui · demo"]
  API --> AUD["audio providers<br/>elevenlabs · openai-tts · demo"]
  API --> SRCH["web search<br/>duckduckgo + wikipedia"]

  API --> LED["ledger<br/>phase 3"]
  LED --> PG[("postgres")]
  LED --> RD[("redis")]

  API --> PR["privy auth<br/>phase 2"]
  LED --> SC["mindit_credits<br/>anchor program"]
  SC --> USD[("USDC vault")]

  SC --> REC["usage receipts<br/>merkle roots"]
```

### the money bit

- a user tops up USDC. their balance sits in a per-user PDA owned by the `mindit_credits` anchor program.
- the backend meters every request in an off-chain ledger. **we never write every message on-chain.**
- a keeper settles net usage in batches: PDA -> treasury, idempotent by `batch_id`.
- withdrawals need the user's signature *and* a backend attestation, so nobody double-spends credits that were already used.
- periodically we post a merkle root of usage logs. costs are verifiable without revealing prompts.

## why not just a wrapper + stripe?

| | typical AI wrapper | mindit |
|---|---|---|
| billing | stripe subscription | USDC per use on solana |
| signup | email + password | google/email -> embedded wallet |
| models | one vendor | open models + any openai-compatible |
| hosting | their cloud only | self-host with docker compose |
| margin | theirs | yours |
| usage receipts | none | on-chain merkle roots |
| gas | n/a | app pays, users never touch it |

## repo layout

```text
apps/web                  next.js app + api routes (chat, images, audio, research, /network lab, /api/network/*)
packages/llm-providers    chat provider interface + adapters
packages/image-providers  image backends (pollinations, cloudflare, huggingface, replicate, fal, together, comfyui, demo)
packages/audio-providers  speech backends (elevenlabs, openai-tts, replicate, demo)
packages/vault            content-addressed artifact storage (streaming sha-256, chunks, verify, gc, IPFS/S3 publishers)
packages/ledger           idempotent double-entry ledger, creator splits, simulated settlement
packages/network          model genome, dataset studio, tiny-LM trainer, experiment lab, contributions, local chain mirror, demo
programs/models           Anchor program mindit_models (commitments only: models, settlement roots, contribution attestations, agent budget policies; builds to ~340 KB SBF)
programs/credits          Anchor credit program (phase 3, planned)
docs/                     architecture, guides, network.md, vision
```

## configuration

everything lives in [`.env.example`](.env.example), commented. app-owned variables use the `MINDIT_` prefix. third-party keys keep their normal names (`DEEPSEEK_API_KEY`, `PRIVY_APP_ID`, ...).

## roadmap

- [x] **phase 1** - monorepo, docker, chat ui, provider interface (ollama / deepseek / openai-compatible), streaming
- [x] **modes** - image, audio and research modes with animated ui, offline demo backends, local conversation history
- [x] **rookery + real lora serving + sandbox agents** - `/world` 3D archipelago built on vendored Fieldwork modules, local LoRA inference server wired into the model picker with `modelKey` attribution, persistent sandbox agents with budgets/tasks, hash-linked activity log. see [docs/rookery.md](docs/rookery.md)
- [x] **living model network (local)** - vault, genome registry + lineage, dataset studio, real tiny-LM experiment runner, contribution lifecycle, local chain mirror, simulated ledger + `/network` lab. see [docs/network.md](docs/network.md)
- [x] **p0/p1 slice** - real inference accounting (provider cost + markup + creator share), real local LoRA training on `HuggingFaceTB/SmolLM2-135M-Instruct`, Hugging Face model import (real) + adapter export (token-gated). Anchor `mindit_models` now **compiles and runs on a local Solana validator** (222 KB `.so`, registry + base/child model accounts + verification attestations, checked by `pnpm anchor:e2e`); the app mirrors model versions on-chain when `MINDIT_ANCHOR_*` env is set. Devnet deploy, Anchor as primary log, QLoRA, x402 and contributor weighting remain open
- [x] **protocol v2 on-chain** - `mindit_models` extended with settlement batches (Merkle receipt roots + ordered head), contribution attestations, agent budget policies + task receipts. mirrored automatically when `MINDIT_ANCHOR_*` is set; `/network` ledger shows on-chain batch chips and a **prove a receipt** verifier; Rookery agents show their on-chain policy. 28-check local-validator e2e (`pnpm anchor:protocol`) + 83 unit tests. local validator only — devnet deploy, real USDC payouts (x402) and multi-key roles remain open
- [ ] **phase 2** - privy login, embedded wallet, SIWS, trial credits, abuse limits
- [ ] **phase 3** - anchor credit program, top-ups, ledger, batched settlement, devnet faucet
- [ ] **phase 4** - image storage in s3, compressed NFT mint
- [ ] **phase 5** - admin dashboard, docs, launch kit, semantic releases
- [ ] **phase 6** - on-chain model registry + fine-tuned open model with USDC revenue share. see [docs/vision/onchain-models.md](docs/vision/onchain-models.md)

see [docs/architecture.md](docs/architecture.md) for the full design.

## contributing

good first issues, a code of conduct, and a short guide live in [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/good-first-issues.md](docs/good-first-issues.md).

## license

MIT. take it, fork it, ship it.
