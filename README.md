<div align="center">

# mindit<span>.</span>

### your own chatgpt + image generator, paid per use in USDC on solana.

[![license: MIT](https://img.shields.io/badge/license-MIT-7c5cff.svg)](LICENSE)
[![ci](https://github.com/mindit-dev/mindit/actions/workflows/ci.yml/badge.svg)](https://github.com/mindit-dev/mindit/actions/workflows/ci.yml)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-3ddc97.svg)](CONTRIBUTING.md)
[![solana devnet](https://img.shields.io/badge/solana-devnet-9945FF.svg)](https://explorer.solana.com/?cluster=devnet)
[![docker compose](https://img.shields.io/badge/docker-compose%20up-2496ED.svg)](docker-compose.yml)

**live demo:** [mindit.dev](https://mindit.dev) · **docs:** [docs/](docs/) · **devnet first**

</div>

![mindit demo](docs/assets/demo.svg)

> your own chatgpt + image generator, powered by open models. users pay cents per use in USDC on solana. fork it, deploy it, earn from it.

mindit is a full, self-hostable AI chat app: streaming responses, pluggable models, embedded wallets, and real per-use billing in USDC. normies sign in with google or email and never see the words "seed phrase" or "gas". devs clone it, run one command, and get a paid AI product they can rebrand.

## quick start

### one command (docker)

```bash
git clone https://github.com/mindit-dev/mindit.git
cd mindit
docker compose up
```

open [http://localhost:3000](http://localhost:3000). the first run pulls `llama3.2:1b` into ollama, so give it a minute.

### local dev (no docker)

```bash
corepack enable
pnpm install
cp .env.example .env

# terminal 1
ollama serve

# terminal 2
ollama pull llama3.2:1b
pnpm --filter @mindit/web dev
```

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

## deploy in 10 minutes

1. **fork / clone** this repo.
2. **pick a host.** vercel for the web app, railway or fly for the docker image (the `prod` stage), neon/supabase for postgres, upstash for redis.
3. **set env.** copy `.env.example` into your host's env settings. every variable is documented there.
4. **deploy.** `docker build --target prod -t mindit-web .` or import the repo into vercel with root directory `apps/web`.
5. **open it.** rebrand in five minutes with [docs/guides/rebrand-in-5-minutes.md](docs/guides/rebrand-in-5-minutes.md).

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/mindit-dev/mindit)
[![Deploy on Railway](https://railway.com/button.svg)](https://railway.com/new)

## features

| | feature | status | what it does |
|---|---|---|---|
| 💬 | streaming chat | ✅ phase 1 | open models, token-by-token, markdown |
| 🔌 | provider interface | ✅ phase 1 | deepseek, ollama, any openai-compatible endpoint |
| 🐳 | one-command local | ✅ phase 1 | `docker compose up` gives you the whole app |
| 🖼️ | image generation tool | 🚧 phase 4 | the model calls an image backend when it decides to draw |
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
  API --> REG["provider registry"]
  REG --> OLL["ollama"]
  REG --> DS["deepseek"]
  REG --> OAI["openai-compatible"]

  API --> LED["ledger<br/>phase 3"]
  LED --> PG[("postgres")]
  LED --> RD[("redis")]

  API --> PR["privy auth<br/>phase 2"]
  LED --> SC["mindit_credits<br/>anchor program"]
  SC --> USD[("USDC vault")]

  API --> IMG["image providers<br/>phase 4"]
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
apps/web                  next.js app + api routes
packages/llm-providers    provider interface + adapters
packages/image-providers  image backends (phase 4)
packages/ledger           idempotent credit/debit engine (phase 3)
programs/credits          anchor program (phase 3)
docs/                     architecture + guides
```

## configuration

everything lives in [`.env.example`](.env.example), commented. app-owned variables use the `MINDIT_` prefix. third-party keys keep their normal names (`DEEPSEEK_API_KEY`, `PRIVY_APP_ID`, ...).

## roadmap

- [x] **phase 1** - monorepo, docker, chat ui, provider interface (ollama / deepseek / openai-compatible), streaming
- [ ] **phase 2** - privy login, embedded wallet, SIWS, trial credits, abuse limits
- [ ] **phase 3** - anchor credit program, top-ups, ledger, batched settlement, devnet faucet
- [ ] **phase 4** - image tool, storage, compressed NFT mint
- [ ] **phase 5** - admin dashboard, docs, launch kit, semantic releases

see [docs/architecture.md](docs/architecture.md) for the full design.

## contributing

good first issues, a code of conduct, and a short guide live in [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/good-first-issues.md](docs/good-first-issues.md).

## license

MIT. take it, fork it, ship it.
