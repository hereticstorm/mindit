# mindit_models (Anchor)

Compact on-chain commitments for the living model network. Everything here is a hash, root, key or integer
micro-USD amount — never weights and never personal data.

## accounts

`RegistryConfig` (seeds: `["registry"]`): admin, model count.

`ModelAccount` (seeds: `["model", owner, model_id_hash, version_hash]`, 847 B):

- owner, kind (base / finetune / adapter / quantized / rag)
- `model_id_hash`, `family_hash`, `version_hash`, `parent`
- `artifact_root` (Merkle root over the sorted artifact cids) + `artifact_count`
- optional `base_hash`, `adapter_hash`, `dataset_hash`, `eval_hash`
- `metadata_uri`, `license`, `endpoint`, `published_at`
- verification attestation: `verified`, `verified_by`, `verified_at`
- `layout_version` + `reserved[32]` for forward-compatible migrations

`SettlementHead` (seeds: `["settlement_head"]`, 130 B): settlement authority, `batch_count`, `last_batch`,
cumulative `total_usage_micros`, `total_creator_micros`, `total_treasury_micros`.

`SettlementBatch` (seeds: `["batch", batch_id_hash]`, 254 B): `batch_id_hash`, `batch_hash` (the ledger batch hash),
`merkle_root` over usage receipts, `receipt_count`, `usage_micros`, `creator_micros`, `treasury_micros`,
`prev_batch` (previous `SettlementBatch`, system program id for the first), `sequence`, `period_start`, `period_end`,
`settled_at`. The head + `prev_batch` links form an append-only settlement chain.

`ContributionAttestation` (seeds: `["attestation", contribution_id_hash, attester]`, 243 B): attester, author hash,
content hash, normalized hash, dataset manifest hash, `reward_micros`, `kind`, `attested_at`. The attester is part of
the PDA, so several validators can attest the same contribution independently.

`AgentPolicy` (seeds: `["agent", agent_id_hash]`, 180 B): authority, optional model key hash, `budget_micros`,
`spent_micros`, `max_task_micros`, `tasks_completed`, `tasks_failed`, `status` (0 active / 1 dormant), timestamps.

`AgentTaskReceipt` (seeds: `["agent_task", policy, task_id_hash]`, 115 B): policy, task id hash, `cost_micros`,
`success`, `completed_at`. Unique per task, so a replayed task can never be counted twice.

## instructions

- models: `initialize_registry`, `register_model`, `verify_model`, `set_endpoint`
- settlements: `initialize_settlement`, `settle_batch`
- contributions: `attest_contribution`
- agents: `register_agent`, `record_agent_task`, `set_agent_status`

`record_agent_task` enforces, on-chain: authority == policy.authority, status == active,
`cost_micros <= max_task_micros`, `spent_micros + cost_micros <= budget_micros`, and unique task receipts.

## what the chain proves — and what it does not

Proves: a given owner published a commitment to a particular artifact root (and optional dataset/eval/base
commitments) at a given slot; an authorized signer attested that the bytes matched; a settled batch committed to a
Merkle root over its usage receipts and to aggregate micro-USD split totals, in an ordered chain; an accepted
contribution's hashes, kind and (simulated) reward were attested by a named key; an agent policy's budget and per-task
cap were respected for every task recorded against it.

Does **not** prove: that weights were honestly trained, that an evaluation is honest, that a model is useful, that an
inference really happened as described, or that any real funds moved — amounts are simulated accounting units in this
build. Contribution attestations are permissionless signed claims (the attester is recorded, not endorsed). Weights
never touch the chain: accounts max out at 10 MiB and rent scales with size, so multi-GB files live in the
content-addressed vault or remote storage.

## status

- 2026-12-21: Anchor source written.
- 2026-12-22: first compile + local-validator test (models). `scripts/anchor-e2e.ts` passed against
  `solana-test-validator`.
- 2026-12-25: **protocol v2** — settlement batches + receipts Merkle roots, contribution attestations, agent budget
  policies and task receipts. Rebuilt with the cached v1.57 platform tools (~340 KB `.so`). `scripts/anchor-protocol-e2e.ts`
  (`pnpm anchor:protocol`) runs 28 checks on the local validator: model mirror, two linked settlement batches with
  receipt proofs, a contribution attestation, and an agent policy that rejects overspend / oversized tasks / replays /
  dormant tasks. Unit tests cover the TS encoders/decoders against the Rust layout and the Merkle tree.
- Program id `wkpjYYcViwr7uLq6QoHn9FxQqDY13gViBWCCMPhBrn2` (generated dev keypair lives in gitignored
  `target/deploy/`, never committed). `Anchor.toml` and `declare_id!` are in sync; `Cargo.lock` is committed.
- Not done: devnet/mainnet deployment, `anchor test` TS suite in CI, multi-signer authorities (the app uses one payer
  key for all roles), on-chain proof verification / payouts.
- Building here needed a workaround for the missing `rustup` (PATH shim mapping `+toolchain` to the cached v1.57
  platform-tools cargo); on a machine with rustup, `anchor build` should work directly. Deploying the 4.5.0-built
  `.so` to the 2.1.0 validator fails (`ELF error`); use the matching Agave 4.4.2 CLI + validator.

## to build and test locally

```bash
anchor build          # or: cargo build-sbf
anchor test           # or point scripts/anchor-protocol-e2e.ts at a deployed local validator
```

See `docs/network.md` ("anchor program on a local validator") for the exact validator + deploy + e2e commands and the
toolchain notes.
