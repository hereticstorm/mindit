# mindit_models (Anchor)

Compact on-chain commitments for the living model network.

## what it stores

`ModelAccount` (seeds: `["model", owner, model_id_hash, version_hash]`):

- owner, kind (base / finetune / adapter / quantized / rag)
- `model_id_hash`, `family_hash`, `version_hash`, `parent`
- `artifact_root` (Merkle root over the sorted artifact cids) + `artifact_count`
- optional `base_hash`, `adapter_hash`, `dataset_hash`, `eval_hash`
- `metadata_uri`, `license`, `endpoint`, `published_at`
- verification attestation: `verified`, `verified_by`, `verified_at`
- `layout_version` + `reserved[32]` for forward-compatible migrations

`RegistryConfig` (seeds: `["registry"]`): admin, model count.

Instructions: `initialize_registry`, `register_model`, `verify_model`, `set_endpoint`.

## what the chain proves — and what it does not

Proves: a given owner published a commitment to a particular artifact root
(and optional dataset/eval/base commitments) at a given slot, and that an
authorized signer later attested that the bytes matched.

Does **not** prove: that the weights were honestly trained, that the dataset is
licensed, that the evaluation metrics are honest, or that the model is good.
Weights never touch the chain — accounts max out at 10 MiB and rent scales with
size, so multi-GB files live in the content-addressed vault or remote storage.

## status

- 2026-12-21: Anchor source written; not compiled (CLI unavailable in that session).
- 2026-12-22: `avm` + `anchor` 0.31.1 installed (`~/.avm/bin/anchor-0.31.1`). `programs/models/Cargo.toml`
  now includes `[workspace]` + `[profile.release]` (overflow-checks) as Anchor requires. Build is still
  **not completed**: `anchor build` needs `rustup` (absent on this machine) for `cargo-build-sbf`, and
  installing the SBF platform tools/toolchain needs more free disk than was available. No devnet deploy.
  The running app uses the deterministic local mirror in `packages/network/src/chain.ts`
  (`LocalChainRegistry`) which records the same commitment fields in a hash-linked event log for offline
  dev and tests.

## to build and test locally

```bash
anchor build
anchor test
```

then set the deployed program id in the web app's env (`MINDIT_MODELS_PROGRAM_ID`)
and swap `LocalChainRegistry` for an Anchor client adapter — the `NetworkSnapshot`
shape is designed to stay the same.
