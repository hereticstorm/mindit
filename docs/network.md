# the living model network

Mindit is more than the multimodal workspace. Beside `/chat` there is `/network` — a local, inspectable
pipeline where knowledge becomes datasets, datasets become experiments, experiments become verifiable
model versions, and contributions become new dataset versions with simulated accounting.

Everything here runs **offline, locally, with no API keys, no mainnet, no token, and no real funds**.

```
knowledge collection ──▶ records ──▶ dataset version (manifest cid)
                                            │
                                   experiment spec (base, method, seed, budget)
                                            │
                         ┌──────────────────┴───────────────────┐
                 tiny-lm runner (REAL, local)         lora/qlora/simulated (DEMO)
                         │                                      │
                         └──────────────┬───────────────────────┘
                                        ▼
            adapter cid · eval report cid · experiment manifest cid
                                        │
                              model version (parent → child)
                                        │
                  verify artifacts ⇄ vault ⇄ local chain commitment
                                        │
                       contribution → validated → reviewed → accepted
                                        │                         │
                              new dataset version        simulated reward (ledger)
```

## layers

| layer | package | what it does |
|---|---|---|
| vault | `packages/vault` | content-addressed artifact storage. streaming sha-256 ingest, chunk manifests (1 MiB), dedupe, quota, integrity verification, range reads, export, gc. local disk first; optional remote publishers for IPFS (Kubo) and S3-compatible (SigV4 PUT). |
| ledger | `packages/ledger` | integer micro-USD double-entry ledger. idempotency keys on every write, keeper limits, creator share split, provider cost booking, bounded **simulated** contributor rewards, deterministic **simulated** settlement batches. |
| genome | `packages/network/src/genome.ts` | versioned model registry: families, parent/child lineage, kinds (base / finetune / adapter / quantized / rag), commitments, evaluation, verification status. |
| datasets | `packages/network/src/datasets.ts` | collections, text/markdown/json/jsonl import, dedupe, edit, version manifests (records root + manifest cid in the vault), training-ready jsonl export, version comparison. |
| trainer | `packages/network/src/trainer.ts` | a genuine tiny pure-TypeScript character LM (≈3k params, 1 hidden layer, SGD). real training, real held-out loss. **not an LLM.** |
| experiments | `packages/network/src/experiments.ts` | reproducible specs (base, dataset version, method, hyperparameters, seed, budget, compute provider) and runs. tiny-lm is real; lora/qlora/simulated are labeled offline demos. |
| contributions | `packages/network/src/contributions.ts` | lifecycle `submitted → validated → reviewed → accepted/rejected`. static checks: length, privacy (emails/phones/keys), poisoning patterns, repetition, links, near-duplicate. rate limit per author. acceptance appends to a collection, cuts a new version, attests and books a simulated reward. |
| chain mirror | `packages/network/src/chain.ts` | `LocalChainRegistry`: append-only, hash-linked event log recording the same commitments as the Anchor program (`ModelRegistered`, `ArtifactVerified`, `ContributionAccepted`). deterministic pseudo-PDA addresses. |
| anchor program | `programs/models` | `mindit_models` Anchor source: `initialize_registry`, `register_model`, `verify_model`, `set_endpoint`. compact `ModelAccount`, bounded strings, `layout_version` + `reserved[32]` for migrations. **source only — not compiled here (no anchor CLI).** |

## what the chain proves — and what it does not

A model account commits to an `artifact_root` (sha-256 over the sorted artifact cids), optional base /
adapter / dataset / evaluation commitments, an owner, a parent version and a license.

- **Proves:** the owner published this commitment at this slot; a verifier later attested that the stored
  bytes matched. The verifier can recompute it from the vault.
- **Does not prove:** honest training, honest evaluation numbers, dataset licensing, model quality, or
  intelligence. Weights are never on-chain (accounts max out at 10 MiB).

`LocalChainRegistry` is a dev mirror, not a Solana validator. It lives in `.mindit/chain/events.jsonl`.

## what is real, what is simulated

| thing | status |
|---|---|
| sha-256 cids, chunking, dedupe, quota, gc, verify | real, tested |
| dataset version manifests + export + compare | real, tested |
| tiny-lm training run + held-out eval before/after | **real** gradient descent, tested, deterministic. a tiny demo model, not an LLM |
| `lora` training on an open-weight model | **real** when the local Python runner is available (`.venv` + `python/requirements.txt`): PyTorch + PEFT, real LoRA adapter, held-out loss before/after. verified with `HuggingFaceTB/SmolLM2-135M-Instruct` (460,800 trainable params, adapter 1.86 MB). falls back to a clearly labeled simulated run when the runner is missing |
| `qlora` / `simulated` experiment runners | **explicitly simulated**: placeholder adapter + deterministic placeholder metrics, marked `simulated` everywhere (4-bit QLoRA needs CUDA/bitsandbytes) |
| Hugging Face import | **real** public Hub API: commit sha + file list with LFS sha-256 digests are committed in a model-card artifact; weights stay on the Hub |
| Hugging Face export | implemented (repo create + file upload via Hub API), mocked tests only — needs `HF_TOKEN` for a live run |
| real inference accounting | chat / research / image / audio book provider cost + user charge (provider cost × 1.30 default) into the ledger, with a one-time simulated $1 trial credit per browser id and optional creator share when `modelKey` is a registered model. **simulated ledger** — no funds move |
| model lineage, verification, chain event log | real, tested (local mirror) |
| contribution checks + lifecycle + inclusion into dataset version | real, tested |
| ledger, creator share, settlement batches | real code, **simulated accounting**. no funds move |
| contributor rewards | **simulated, non-withdrawable, bounded** ($0.05 per accepted contribution, hard cap $5) |
| remote storage adapters (IPFS, S3) | implemented, not exercised against live services here |
| Anchor program | **compiled and tested on a local validator** (`cargo-build-sbf` via the cached v1.57 platform tools with a rustup-less shim, 222 KB `.so`). `AnchorChainClient` + `scripts/anchor-e2e.ts` register base + child with parent account, attest both, and verify decoded on-chain accounts against local commitments. Optional on-chain mirror in `MinditNetwork` when `MINDIT_ANCHOR_*` env is set. **Not deployed to devnet/mainnet; local chain mirror remains the primary log.** |

### real open-weight model lifecycle

One real model proves the whole loop:

```bash
uv venv .venv --python 3.13
uv pip install --python .venv/bin/python -r python/requirements.txt   # torch, transformers, peft, accelerate

pnpm demo:lora            # ~10 s once the model (~270 MB) is cached
```

1. import `HuggingFaceTB/SmolLM2-135M-Instruct` from the Hub (commit `12fd25f…`, 25 files, 134,515,008 params, apache-2.0) → base model card + local chain commitment
2. dataset `solana-basics-lora` v1 (18 records: 14 train, 4 eval)
3. experiment spec `method=lora`: rank 8, alpha 16, lr 5e-4, 3 epochs / max 42 steps, maxLength 96, targets `q_proj,v_proj`, seed 7
4. `python/lora_runner.py` (PyTorch 2.16 + PEFT 0.22 on MPS) trains 460,800 LoRA params; held-out loss **6.368 → 5.9735** (ppl 582.9 → 392.9), improved = true
5. adapter (`adapter_model.safetensors`, 1.86 MB) + config + eval report + experiment manifest stored in the vault
6. child version `…-smollm2-135m-instruct-lora@0.1.0` registered with parent, adapter/dataset/eval commitments; 6 artifacts verified; chain verified=true
7. simulated $0.01 usage on the child → creator share $0.002, treasury $0.008, settlement batch

run it against the UI with the same data dir:

```bash
MINDIT_DATA_DIR=.mindit-lora MINDIT_HF_HOME=.lora-cache pnpm --filter @mindit/web dev
```

env: `MINDIT_HF_HOME` (HF cache), `MINDIT_LORA_RUNNER=off` (force simulated fallback), `MINDIT_PYTHON`, `HF_TOKEN` (Hub export / gated repos).

### anchor program on a local validator

`programs/models` compiles to a 222 KB SBF program (`mindit_models`). Program id in this repo:
`wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2` (generated dev keypair under
`programs/models/target/deploy/mindit_models-keypair.json`, **never committed** — on a fresh clone, regenerate
with `cargo build-sbf` and sync `declare_id!` + `Anchor.toml`, or `anchor keys sync`).

```bash
# build (needs a Solana SBF toolchain; on this machine the v1.57 platform-tools under
# ~/.cache/solana/v1.57 were used with a shim because rustup is not installed)
cargo build-sbf                      # or anchor build / cargo-build-sbf

# local validator + deploy
solana-test-validator --ledger .anchor-ledger --reset &
solana-keygen new --no-bip39-passphrase -s -o .anchor-payer.json
solana airdrop 500 "$(solana-keygen pubkey .anchor-payer.json)" --url http://127.0.0.1:8899
solana program deploy programs/models/target/deploy/mindit_models.so \
  --program-id programs/models/target/deploy/mindit_models-keypair.json \
  --payer .anchor-payer.json --url http://127.0.0.1:8899

# e2e: registers base + child (parent = base account), attests both, decodes accounts and compares
MINDIT_ANCHOR_RPC_URL=http://127.0.0.1:8899 \
MINDIT_ANCHOR_PROGRAM_ID=wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2 \
MINDIT_ANCHOR_PAYER_KEYPAIR=.anchor-payer.json pnpm anchor:e2e
```

what `scripts/anchor-e2e.ts` checks: base + child `verified` flags, `parent == base ModelAccount`,
`artifactRoot == artifactRootOf(artifactCids)`, `adapterHash/datasetHash/evalHash == sha256(cid)`, license,
artifact count, and `listModels()` count.

mirror mode in the app: set the same three `MINDIT_ANCHOR_*` variables for the web server. Every model
registration/verification is then also sent to the cluster (best-effort; state in `<dataDir>/anchor.json`,
surfaced on the lineage tab as on-chain account + tx signatures). Without them the app stays on the local mirror.

### inference accounting

`apps/web/src/lib/accounting.ts` is called from `/api/chat`, `/api/research`, `/api/images`, `/api/audio` when a provider returns usage/cost:

- provider cost = tokens × `MINDIT_PRICE_*` (or image/audio price env) — booked as `provider_cost`
- user charge = provider cost × (1 + `MINDIT_MARKUP_BPS/10000`, default 3000) — debits `user:<browserId>`
- creator share = 20% of the charge when the request names a registered `modelKey` owned by someone other than `mindit`; remainder to `treasury`
- first use of a browser id gets one simulated `$1` trial credit (idempotent key `trial:<userId>`)
- idempotency keys: `infer:<requestId>`, `provider:<requestId>` (requestId is generated per request)
- the streaming `done` event now reports `costUsd` (charge), `providerCostUsd` and `requestId`; the chat "cost so far" counter shows the charge
- zero-cost providers (ollama, demo backends) book nothing
- accounting failures never break a response (result `recorded: false` with a reason)

## data model on disk (default `.mindit/`, override with `MINDIT_DATA_DIR`)

```
.mindit/
  vault/
    blobs/sha256/<aa>/<hex>      bytes (streamed, chunked)
    manifests/<hex>.json         chunk hashes + sizes
    meta/<hex>.json              name, mime, size, tags, timestamps
    tmp/                         in-flight uploads (never read)
  ledger.json                    transactions, batches, keeper limits
  models.json                    model versions
  datasets.json                  collections, records, versions
  experiments.json               specs, runs
  contributions.json             contributions + checks
  chain/events.jsonl             append-only hash-linked commitments
```

## API (all under `/api/network`)

| route | method | actions |
|---|---|---|
| `/state` | GET | full snapshot for the UI |
| `/demo` | POST | reset data dir + run the 12-step journey |
| `/models` | POST | `register_base`, `register_version`, `verify` |
| `/collections` | POST / GET | `create`, `import`, `version`, `edit_record`, `delete_record`, `compare`; GET exports jsonl |
| `/experiments` | POST | `create`, `run` |
| `/contributions` | POST | `submit`, `validate`, `review`, `accept`, `reject` |
| `/ledger` | POST | `topup`, `usage`, `settle` |
| `/artifacts` | POST | `verify` |
| `/hub` | POST | `import` `{repoId, id?, version?}` · `export` `{repoId, files:[{path,cid}], message?}` (needs `HF_TOKEN`) |

the web app keeps one `MinditNetwork` per server process (`apps/web/src/lib/network.ts`), with state
persisted to disk after every mutation.

## demo journey

```bash
pnpm demo                                   # wipe .mindit and run the full journey
# or from the UI: open /network → "run the 12-step demo"
```

steps: create collection → import 18 jsonl records (1 duplicate skipped) → freeze dataset v1 manifest →
register base model reference → verify → create experiment spec → **real** tiny-lm training run → store
adapter / eval / manifest in vault → register adapted model version → verify artifacts → inspect lineage →
submit contribution → validate → review → accept into v2 with simulated reward → simulated top-up +
2 usages + settle, checking idempotent replays.

## hard boundaries

- no mainnet deployment, no token, no real transfers, no paid APIs, no auto-publish to remote storage
- private collections are never uploaded anywhere unless you configure a remote adapter and ask for it
- accepted contributions never trigger training automatically — a human picks a dataset version in a spec
- simulated metrics/artifacts/rewards are labeled `simulated` at every layer (package, API, UI)
- a model is only called "improved" when held-out loss decreased; we don't claim more than that

## current limitations

- chat history still lives in localStorage, not in the vault/Postgres; inference accounting is booked in the simulated ledger, not settled on-chain
- no real QLoRA: 4-bit needs CUDA/bitsandbytes; local LoRA runs on CPU/MPS (SmolLM2-135M ≈ 10 s for 18 short examples)
- the Anchor program compiles and runs on a local validator (`solana-test-validator`) and the app can mirror registrations/verifications to it; it is **not deployed to a public cluster** (no devnet deploy yet) and the local chain mirror remains the primary log. CI needs the SBF toolchain (or `anchor build` with rustup) to reproduce the build; committed `Cargo.lock` pins the crate graph.
- the optional anchor mirror is best-effort: failures are recorded in `<dataDir>/anchor.json` and never fail local registration; only the payer key is supported as owner (`MINDIT_ANCHOR_PAYER_KEYPAIR`).
- HF export is tested against mocks only (no token available in the session); gated/private model import needs a token and is not implemented in `fetchHuggingFaceModel`
- creators earn only when the request passes a registered `modelKey`; the workspace UI does not send one yet (API smoke does)
- no x402 handler, no distributed storage beyond the optional IPFS/S3 publishers, no token rewards
- remote adapters (IPFS/S3) are not covered by integration tests
- contribution dedupe is exact/normalized-text only (no semantic similarity)
- tiny-lm eval is a tiny held-out byte prediction task; the LoRA eval is 4 held-out examples — evidence for fitting this small dataset only, not general quality

## next sprint (suggested)

1. deploy `programs/models` to **devnet** when authorized (new program keypair, `anchor keys sync` or manual `declare_id!`, set `MINDIT_ANCHOR_*`), then make the Anchor account the primary registry and keep the hash-linked log as a cache; add Anchor TS tests (`anchor test`) alongside `scripts/anchor-e2e.ts`.
2. make the trained adapter servable: run inference with base + LoRA adapter (Python runner or vLLM/llama.cpp adapter), add a model picker entry / `modelKey` for registered versions so chat requests pay the creator share.
3. P1 polish: larger Solana dataset + real held-out eval suite (perplexity + task accuracy), QLoRA via bitsandbytes on CUDA, HF export live test with a token, gated model import.
4. P2: x402-compatible 402 flow for agent inference payments (USDC), IPFS/S3 live smoke tests (Kubo + MinIO), export/import bundle for vault + registry.
5. P3: contributor economy — dataset/model contribution attribution graph, quality-weighted bounded rewards, verified-contribution dashboard.
6. Postgres + Redis adapters behind the existing service classes; move accounting/metering out of process memory.
