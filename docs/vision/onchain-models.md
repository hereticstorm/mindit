# on-chain models: what's real, what isn't, and the plan

This is a thinking doc, not a promise. It covers the idea of "open/local models with weights on-chain, training released models the crypto way" and how it fits mindit.

## the money loop we already have

```text
user ── USDC on solana ──▶ mindit credits (PDA) ──▶ metered usage
                                                     │
deployer ◀── margin ── settles in USD ──▶ pays providers (deepseek, replicate, fal, elevenlabs, ...)
```

Users pay in crypto, providers bill in fiat. The spread is the business. Everything below is about lowering the fiat bill and making the model layer ownable.

## "weights on-chain" — the honest version

Putting actual weights in Solana accounts does not work:

| | a 1.5B model (4-bit) | a 7B model (4-bit) |
|---|---|---|
| size | ~1 GB | ~4 GB |
| Solana max account size | 10 MiB | 10 MiB |
| rent for 1 GB | thousands of SOL | — |

So the thing that goes on-chain is a **commitment**, not the bytes:

1. weights + tokenizer + config live on decentralized storage (Irys/Arweave, IPFS/Filecoin) or Hugging Face.
2. we hash each tensor file, build a Merkle root, and store it in a `ModelAccount` PDA together with the storage URI, base model hash, license, owner and price.
3. anyone can re-download the files, re-hash them and compare to the on-chain root.
4. usage receipts already planned for phase 3 can include the `model_id` so a user can check which exact weights answered them.

That is verifiable provenance at ~0 cost and no fake decentralization.

"On-chain inference" is the same story: the verifiable part is the **receipt** (prompt hash, model id, token counts, signature). The compute runs off-chain, on GPUs.

## inference from other networks (DePIN)

There is a real market of decentralized inference providers in 2026 — Bittensor subnets such as Chutes, Akash, io.net, Aethir, Hyperbolic, NEAR AI, Prime Intellect, Gensyn and others. Almost all of them expose an OpenAI-compatible endpoint.

That means mindit can already use them **with zero new code**:

```bash
MINDIT_LLM_DEFAULT=openai-compatible
MINDIT_OPENAI_BASE_URL=https://<provider>/v1
MINDIT_OPENAI_API_KEY=...
MINDIT_OPENAI_MODEL=<model>
MINDIT_OPENAI_NAME=<provider>
```

The same trick works for image models (`fal`, `replicate`, `together`, `cloudflare`, `huggingface`, `pollinations` — all in `packages/image-providers`) and audio (`elevenlabs`, any OpenAI-compatible `/audio/speech`, `replicate` audio models).

What we add on top, later:

- a provider health/cost table so the router picks the cheapest healthy endpoint per request;
- pay-per-request where the provider accepts USDC (some accept x402-style payments) so the margin loop shortens;
- a fallback chain: primary provider → secondary → local ComfyUI/demo.

## "train a released model and make it crypto-based"

Realistic version: **fine-tune, commit, register, share revenue.** Not pre-training from scratch on-chain.

### step 1 — fine-tune an open model (off-chain, small)

- base: an already released open model, e.g. Qwen3-1.7B/4B, Llama 3.2 1B/3B, or a small diffusion model.
- method: LoRA / QLoRA on a single 24 GB GPU, a few hours, a few dollars.
- data: Solana docs, Anchor error messages, mindit docs, common DeFi/cNFT questions. Curated, licensed, public.
- output: a small adapter (tens of MB), not a full checkpoint.

### step 2 — commit the artifacts

- upload adapter + eval report + dataset card to Irys / Hugging Face.
- hash: `base_model_hash`, `adapter_hash`, `dataset_hash`.
- optional: mint the model card as a Metaplex Core / compressed NFT with the hashes in metadata.

### step 3 — register in the `mindit_models` registry (new Anchor program)

```text
ModelAccount PDA (seeds = ["model", model_id])
  owner            Pubkey        creator who gets paid
  base_model_hash  [u8; 32]
  adapter_hash     [u8; 32]
  dataset_hash     [u8; 32]
  weights_uri      String        irys:// or https://
  license          u8            open | commercial | revenue-share
  price_per_1k     u64           lamports / USDC base units
  endpoint         String        optional openai-compatible url
  active           bool
```

- inference through mindit (`MINDIT_MODEL_REGISTRY=<program id>`) loads the model card, routes to its endpoint, and meters usage like any other model.
- a share of each request is split: deployer treasury, model owner, and (if the dataset had contributors) a dataset split.
- settlement rides the same batched USDC ledger as everything else — no per-message transactions.

### step 4 — the decentralized part (optional, later)

- decentralized training networks (Nous Psyche, Prime Intellect INTELLECT, Gensyn, Pluralis) can run the fine-tune and write the same artifacts; the registry doesn't care who trained it, only that the hashes match.
- verifiable inference: start with hash commitments + receipts; add TEE attestations (Phala, Marlin) for endpoints that support them; zkML (EZKL, Lagrange) only for tiny models where the proving cost makes sense.

## why this matters for mindit

- **a reason to pick mindit over a wrapper:** models are ownable, creators earn when their fine-tunes are used, and the model source is provable.
- **a reason to pay in USDC:** providers can be paid in crypto too, so the whole loop can stay on-chain.
- **still simple for normies:** nothing above changes the chat UI. users see "generated by mindit" and a price.

## what not to do

- don't put weights in accounts; don't call a hash "on-chain weights".
- don't claim decentralized training or zkML before we actually run it.
- don't make users touch tokens, wallets or gas beyond what phase 2/3 already needs.
- don't let a registry model bypass moderation, rate limits, or the ledger.

## roadmap

| milestone | ships | exit test |
|---|---|---|
| M0 | openai-compatible DePIN endpoint docs + provider health table | a DePIN endpoint answers chat through mindit |
| M1 | `mindit_models` registry + model explorer page | a model card is registered and listed |
| M2 | one fine-tuned adapter (e.g. `mindit-solana-lora`) with hashes on Irys | users can pick it; hashes verify |
| M3 | USDC revenue share to model owners | a settlement pays the owner, replay-safe |
| M4 | TEE / zkML proof option for small models | receipt verifies on-chain |
