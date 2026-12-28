# deploy mindit on one server

the production profile is a single small VPS running two containers: the Next.js app
(built from the `prod` stage of `apps/web/Dockerfile`) and Caddy, which obtains and
renews HTTPS certificates automatically. state (ledger, payment intents, vault) is
stored in a named Docker volume at `MINDIT_DATA_DIR=/data`.

this is enough for a real multi-user launch on one box. read
[what this profile does not do](#what-this-profile-does-not-do) before scaling up.

- [1. what you need](#1-what-you-need)
- [2. first deploy](#2-first-deploy)
- [3. preflight checks](#3-preflight-checks)
- [4. verify the live deployment](#4-verify-the-live-deployment)
- [5. go live with USDC (devnet first)](#5-go-live-with-usdc-devnet-first)
- [6. operations: logs, updates, backups, restore](#6-operations)
- [7. connecting Ollama or a GPU box](#7-connecting-ollama-or-a-gpu-box)
- [8. what this profile does not do](#what-this-profile-does-not-do)
- [9. troubleshooting](#9-troubleshooting)

---

## 1. what you need

- a Linux server (1 vCPU / 1 GB RAM is enough for hosted LLMs; 2 GB+ is comfortable)
  with Docker Engine + the Compose plugin (`docker compose version` >= 2.24)
- a domain, with an `A` (and `AAAA` if IPv6) record pointing at the server's public IP
- inbound ports **80** and **443** open (Caddy needs 80 for the ACME challenge and
  the HTTPS redirect), plus SSH
- API keys for the providers you chose (see `.env.example`); no paid key is needed to
  boot, but hosted chat/images/audio need them

Ollama, Postgres and Redis are **not** part of the production profile: the app does
not use Postgres/Redis yet, and Ollama runs on the host or a separate GPU box (see
[section 7](#7-connecting-ollama-or-a-gpu-box)).

## 2. first deploy

```bash
git clone https://github.com/hereticstorm/mindit.git
cd mindit

cp .env.example .env.production
chmod 600 .env.production
$EDITOR .env.production
```

the minimum to change in `.env.production`:

| variable                              | production value                                                            | why                                                                                                                                 |
| ------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `MINDIT_ENV`                          | `production`                                                                | the compose profile also forces this                                                                                                |
| `MINDIT_DOMAIN`                       | `mindit.example.com`                                                        | hostname Caddy serves and gets a certificate for                                                                                    |
| `MINDIT_APP_URL`                      | `https://mindit.example.com`                                                | must be the same host as `MINDIT_DOMAIN`; drives Secure cookies + links                                                             |
| `MINDIT_COOKIE_SECURE`                | `true`                                                                      | session cookie only over HTTPS                                                                                                      |
| `MINDIT_TRIAL_CREDIT_USD`             | `0`                                                                         | required when you accept real USDC; otherwise clearing cookies farms free credit                                                    |
| `MINDIT_LAB_WRITES`                   | `false`                                                                     | locks the network lab's simulated top-up / reset endpoints                                                                          |
| `MINDIT_LLM_DEFAULT`                  | `deepseek` (or `openai-compatible`)                                         | hosted chat; or `ollama` if you run one (section 7)                                                                                 |
| `DEEPSEEK_API_KEY`                    | `sk-...`                                                                    | with `MINDIT_LLM_DEFAULT=deepseek` and `MINDIT_DEEPSEEK_MODEL=deepseek-flash` (verify the current model id in the DeepSeek console) |
| `MINDIT_IMAGE_PROVIDER`               | `cloudflare` / `fal` / `huggingface` / `replicate` / `together` / `comfyui` | keyless Pollinations is limited to 1 image / 45 s / IP — fine for a demo, not a launch                                              |
| `MINDIT_AUDIO_PROVIDER`               | `elevenlabs` / `openai-tts` / `replicate`                                   | `demo` is only a chime                                                                                                              |
| `MINDIT_SOLANA_CLUSTER`               | `devnet` first                                                              | switch to `mainnet-beta` only with `MINDIT_ENABLE_MAINNET=true`                                                                     |
| `MINDIT_SOLANA_RPC_URL`               | dedicated HTTPS RPC                                                         | the public `api.mainnet-beta.solana.com` is heavily rate-limited                                                                    |
| `MINDIT_USDC_MINT`                    | devnet `4zMMC…JgZJDncDU` / mainnet `EPjFW…TDt1v`                            | must match the cluster                                                                                                              |
| `MINDIT_TREASURY_WALLET`              | your wallet address                                                         | USDC top-ups are disabled without it                                                                                                |
| `MINDIT_PRICE_*`, `MINDIT_MARKUP_BPS` | your real provider prices + markup                                          | the defaults are sample values                                                                                                      |
| `MINDIT_DATA_DIR`                     | `/data`                                                                     | the compose profile forces this to the persistent volume                                                                            |
| `MINDIT_DEEPSEEK_MODEL`               | `deepseek-flash`                                                            | `deepseek-chat` / `deepseek-reasoner` were retired in 2026 — confirm in the console                                                 |

everything else is documented inline in `.env.example`.

build and start:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

the app has no published host port; only Caddy binds `80`/`443`. check status:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml ps
```

`web` should become `healthy` (the container polls `GET /api/health` every 30 s) and
`caddy` should be running. the first request may take a few seconds while the
certificate is issued.

## 3. preflight checks

`pnpm preflight` statically checks an env file for the mistakes that silently ruin a
public deployment: dev defaults, `http://`/localhost URLs, `MINDIT_DOMAIN` vs
`MINDIT_APP_URL` mismatch, mainnet without the gate, devnet/mainnet USDC mint
mismatches, invalid treasury address, trial credit still on while USDC is live, lab
writes unlocked, missing provider keys (which fall back to demo placeholders), sample
pricing, unset/relative data dir, and a world-readable env file.

on the server (inside the built image — no local Node needed):

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  run --rm --no-deps web pnpm preflight
```

or on your laptop after `pnpm install`:

```bash
pnpm preflight --env-file=.env.production          # exit 0 = no errors
pnpm preflight --env-file=.env.production --strict # warnings fail too
pnpm preflight --env-file=.env.production --json   # machine-readable
```

real environment variables override values from the file. the script exits `1` on
errors (or warnings with `--strict`). warnings are advisory — e.g. keyless
Pollinations, public Solana RPC, or a `644` env file — fix the ones that apply to you.

## 4. verify the live deployment

```bash
# health (also confirms TLS)
curl -fsS https://mindit.example.com/api/health

# landing + billing config load
curl -fsS -o /dev/null -w '%{http_code}\n' https://mindit.example.com/
curl -fsS https://mindit.example.com/api/billing/me | head -c 400

# the session cookie is httpOnly + Secure
curl -sI https://mindit.example.com/api/billing/me | grep -i set-cookie
```

then open the site in a browser:

- `/chat` → pick the configured model, send a message, watch the balance chip
- `/chat` → image tab → generate an image (make sure it is not a demo gradient)
- `/chat` → audio tab → generate speech (not the demo chime)
- header balance chip → **add credit** → confirm the QR / link shows your treasury and
  the right cluster, then pay on devnet with faucet USDC and watch the balance update

## 5. go live with USDC (devnet first)

start with devnet even if you are sure:

1. set `MINDIT_SOLANA_CLUSTER=devnet`, `MINDIT_SOLANA_RPC_URL=https://api.devnet.solana.com`
   (or a devnet RPC), `MINDIT_USDC_MINT=4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`,
   `MINDIT_TREASURY_WALLET=<your wallet>`, `MINDIT_ENABLE_MAINNET=false`.
2. `MINDIT_TRIAL_CREDIT_USD=0` and `MINDIT_LAB_WRITES=false`.
3. get devnet USDC to a test wallet from <https://faucet.circle.com> (choose Solana Devnet).
4. pay a $1–$5 top-up through the dialog; confirm `paid` and that a second browser
   session cannot see or spend that balance.
5. chat/image once to confirm the balance drops by the marked-up provider cost.

only then switch to mainnet:

```bash
MINDIT_SOLANA_CLUSTER=mainnet-beta
MINDIT_ENABLE_MAINNET=true
MINDIT_SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=...
MINDIT_USDC_MINT=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
```

re-run `pnpm preflight` after the change (it rejects a mismatch between cluster and
mint and enforces the explicit gate). mainnet top-ups are real money: use a dedicated
treasury wallet, keep `MINDIT_MAX_TOPUP_USDC` low, and watch the first days closely.
`scripts/payments-e2e.ts` (local validator) and `docs/guides/go-to-mainnet.md` cover
the deeper verification.

to pause top-ups at any time without redeploying code: set
`MINDIT_PAYMENTS_ENABLED=false` in `.env.production` and restart (`docker compose …
up -d`). trial credit and existing balances keep working.

## 6. operations

all commands assume `DC="docker compose --env-file .env.production -f docker-compose.prod.yml"`.

```bash
$DC ps                       # status + health
$DC logs -f --tail=200 web   # app logs (usage, payment verification, errors)
$DC logs -f --tail=200 caddy # TLS + access logs
$DC restart web
$DC down                     # stop (volumes survive)
```

**update to a new commit**

```bash
git pull
$DC build web
$DC up -d
```

the `mindit-data` volume is untouched. run `pnpm preflight` after pulling if the new
version adds env vars.

**back up state** (the single source of truth for balances, intents and vault)

```bash
$DC stop web
docker run --rm \
  -v mindit-prod_mindit-data:/data:ro \
  -v "$PWD/backups":/backup \
  alpine tar czf /backup/mindit-data-$(date +%F-%H%M).tgz -C /data .
$DC start web
```

copy backups off the server (object storage, another machine) on a schedule. stopping
`web` for the few seconds of the tar avoids copying a half-written JSON file; it also
briefly interrupts service, so do it in a quiet window.

**restore**

```bash
$DC stop web
docker run --rm \
  -v mindit-prod_mindit-data:/data \
  -v "$PWD/backups":/backup \
  alpine sh -c 'rm -rf /data/* && tar xzf /backup/mindit-data-YYYY-MM-DD-HHMM.tgz -C /data'
$DC start web
```

(the volume name is `<compose project>_mindit-data`; with `name: mindit-prod` at the
top of `docker-compose.prod.yml` that is `mindit-prod_mindit-data`. check with
`docker volume ls`.)

**host firewall**: allow only SSH (restrict it to your IP if possible), 80 and 443.
nothing else needs to be public — do not publish 3000, 11434 (Ollama), 8188
(ComfyUI) or any database port.

## 7. connecting Ollama or a GPU box

- **Ollama on the same host**: run `ollama serve` bound to localhost
  (`OLLAMA_HOST=127.0.0.1:11434`) and set
  `MINDIT_OLLAMA_BASE_URL=http://host.docker.internal:11434` in `.env.production`
  (the compose file maps `host.docker.internal` to the host gateway on Linux), then
  `MINDIT_LLM_DEFAULT=ollama`. on the host run `ollama pull llama3.2:1b` (or your
  model of choice). never expose port 11434 publicly.
- **friend's GPU box / remote Ollama or vLLM**: do not open the model port to the
  internet. put it on a private network / VPN, or front it with a Cloudflare Tunnel +
  Access service token, and point `MINDIT_OLLAMA_BASE_URL` or
  `MINDIT_OPENAI_BASE_URL` at that private address. note the built-in Ollama adapter
  does not send Cloudflare Access headers; an OpenAI-compatible endpoint with a token
  (`MINDIT_OPENAI_API_KEY`) is simplest behind a tunnel.
- **ComfyUI for images**: same rule — reach it over the private network/tunnel via
  `MINDIT_COMFYUI_URL`; never publish 8188.

local models are free per request and never require credit, so they need no `402`
handling; hosted providers are charged at markup through the ledger.

## 8. what this profile does not do

be honest about the limits of this single-host setup:

- **one app process, file-backed state.** ledger, payments and vault are JSON files
  under `/data`. do not scale `web` to several replicas on the same volume. rate
  limits are in-memory and reset on restart. this is a single point of failure until
  Postgres/Redis adapters land.
- **uploaded state is not automatically replicated.** backups are your job (section
  6). losing the volume loses balances and top-up intents (on-chain payments can be
  re-verified from the signature, but the local intent records would be gone).
- **no user accounts/login.** identity is a browser cookie; clearing it creates a new
  balance. keep `MINDIT_TRIAL_CREDIT_USD=0` and treat credit as usage credit, not a
  withdrawable wallet balance.
- **USDC top-ups are pre-paid credit.** usage is booked in the ledger and can be
  committed in settlement batches, but it is not transferred per request on-chain and
  there is no x402 pay-per-request or in-page wallet connect yet.
- **the Anchor program is validated on a local validator only.** leave
  `MINDIT_ANCHOR_*` unset unless you are intentionally testing the mirror on
  devnet/localnet.
- **Caddy terminates TLS for the one hostname in `MINDIT_DOMAIN`.** multiple domains
  or a CDN in front need their own configuration; if you use a CDN, make sure the
  origin is only reachable from it (firewall) and `MINDIT_APP_URL` is still the
  public https URL.

## 9. troubleshooting

| symptom                                                                          | cause / fix                                                                                                                                                                                          |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MINDIT_DOMAIN: set MINDIT_DOMAIN in .env.production` when running compose       | pass `--env-file .env.production` before `-f`, or export `MINDIT_DOMAIN` in the shell                                                                                                                |
| Caddy logs `no such host` / ACME errors                                          | DNS record for `MINDIT_DOMAIN` is missing or not propagated; ports 80/443 not reachable from the internet (cloud firewall/security group?)                                                           |
| `web` never becomes healthy                                                      | `docker compose … logs web`; usually a bad env value (e.g. invalid `MINDIT_APP_URL`), a crash on boot, or the image was built before `pnpm install` completed                                        |
| `pnpm preflight` reports `payments: USDC top-ups need …`                         | either set all of `MINDIT_TREASURY_WALLET`, `MINDIT_SOLANA_RPC_URL`, `MINDIT_USDC_MINT`, or unset all three to run without top-ups                                                                   |
| `pnpm preflight` reports `image_provider … silently fall back to demo`           | the chosen provider's key is empty; the app would serve placeholder gradients. set the key or choose `pollinations` temporarily                                                                      |
| 502 from Caddy                                                                   | `web` is unhealthy or still starting; check `$DC ps` and `$DC logs web`                                                                                                                              |
| balance/QR dialog says top-ups are not configured on a live site                 | env wasn't passed to the container: check `$DC exec web printenv MINDIT_TREASURY_WALLET` and that you edited `.env.production` (not `.env`)                                                          |
| paid USDC but status stays pending                                               | wait a few seconds; the transfer must be a successful SPL token transfer of at least the intent amount to the treasury ATA for the configured mint; if it expired, press "check again" in the dialog |
| session cookie not sticking                                                      | `MINDIT_APP_URL` must be the exact https origin users visit; don't mix `www.` and apex                                                                                                               |
| `docker compose up` asks for a password / permission denied on the Docker socket | run with a user in the `docker` group or via sudo                                                                                                                                                    |
