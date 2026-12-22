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

- 2026-12-21: Anchor source written.
- 2026-12-22: **compiled and tested on a local validator.** `cargo-build-sbf` produced `target/deploy/mindit_models.so`
  (222 KB) using the platform-tools v1.57 toolchain. Program id synced to the generated dev keypair
  `wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2` (keypair lives in gitignored `target/deploy/`, never committed).
  `Anchor.toml` and `declare_id!` were updated; `Cargo.lock` is committed.
- `scripts/anchor-e2e.ts` (`pnpm anchor:e2e`) deploys against `solana-test-validator` (instructions in
  `docs/network.md`), registers a base model + a child with `parent` set, attests both with `verify_model`, then
  decodes the on-chain accounts and checks lineage, artifact roots, adapter/dataset/eval commitments, license
  and count. All checks pass on the local validator.
- The web app can mirror registrations to the cluster when `MINDIT_ANCHOR_RPC_URL`,
  `MINDIT_ANCHOR_PROGRAM_ID`, `MINDIT_ANCHOR_PAYER_KEYPAIR` are set (`packages/network/src/anchor-chain.ts`).
- Not done: devnet/mainnet deployment, `anchor test` TS suite, replacing `LocalChainRegistry` as the primary log.
- Building here needed a workaround for the missing `rustup` (PATH shim mapping `+toolchain` to the cached
  v1.57 platform-tools cargo); on a machine with rustup, `anchor build` should work directly.

## to build and test locally

```bash
anchor build
anchor test
```

then set the deployed program id in the web app's env (`MINDIT_MODELS_PROGRAM_ID`)
and swap `LocalChainRegistry` for an Anchor client adapter — the `NetworkSnapshot`
shape is designed to stay the same.
