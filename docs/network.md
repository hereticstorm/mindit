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
| model lineage, verification, chain event log | real, tested (local mirror) |
| contribution checks + lifecycle + inclusion into dataset version | real, tested |
| lora / qlora / simulated experiment runners | **explicitly simulated**: placeholder adapter + deterministic placeholder metrics, marked `simulated` everywhere |
| ledger, creator share, settlement batches | real code, **simulated accounting**. no funds move |
| contributor rewards | **simulated, non-withdrawable, bounded** ($0.05 per accepted contribution, hard cap $5) |
| remote storage adapters (IPFS, S3) | implemented, not exercised against live services here |
| Anchor program | source written, not compiled/tested in this environment (`anchor` CLI unavailable) |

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

- conversation history and `chat` mode are not yet wired into the network ledger or vault (separate flows)
- no real LoRA/QLoRA GPU runner; the manifest contract is ready for one
- no Postgres/Redis — state is file-backed for local dev; a DB adapter would slot behind the same classes
- `LocalChainRegistry` is not an Anchor client; `programs/models` has not been compiled here
- remote adapters (IPFS/S3) are not covered by integration tests
- contribution dedupe is exact/normalized-text only (no semantic similarity)
- tiny-lm eval is a tiny held-out byte prediction task; results say nothing about general model quality

## next sprint (suggested)

1. compile + test `programs/models` with Anchor on a machine that has the CLI; replace the local mirror
   with an Anchor client behind the same `NetworkSnapshot` shape.
2. wire chat usage into the ledger (one idempotent usage per request) and show creator shares for models
   registered in the network.
3. add a GPU LoRA/QLoRA runner adapter implementing the same experiment manifest + eval report contract.
4. persist to Postgres behind the existing service classes; move rate limits to Redis.
5. real remote storage smoke test (IPFS local node + MinIO S3) and an export/import bundle format.
