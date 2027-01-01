# mindit Blood verifier

This folder contains a small [Blood](https://blood-lang.org) package used by
mindit for the **cryptographic** side of settlement receipt verification.

## Why it matters

Mindit commits settlement batches on-chain as Merkle roots (the `mindit_models`
Anchor program). A usage receipt is only trustworthy if:

1. the receipt leaf is recomputed from the canonical receipt body, and
2. the Merkle proof resolves to the committed root.

That is the trust boundary for verifiable usage / on-chain settlement. This Blood
tool implements the same canonical receipt encoding and Merkle verification as
`packages/network/src/receipts.ts`, but as a small native, auditable verifier
that can run without Node.

## What it verifies

Input: a proof JSON file (`{ "receipt": ..., "proof": { leaf, index, count, proof, root } }`),
the same shape exported by the network UI / `scripts/verify-receipt.ts`.

Output: JSON with `leaf`, `root`, `leaf_matches`, `merkle_verified`, `ok` and exit
code `0` (valid) or `1` (invalid).

It verifies the receipt leaf + Merkle proof. The on-chain root comparison (reading
the SettlementBatch PDA from Solana RPC) stays in `scripts/verify-receipt.ts`
because it needs an RPC connection; use both for a full end-to-end check.

## Commands

```sh
# from this directory
blood check .
blood test .
blood run . -- verify ../proof.json

# build a native binary (faster, no blood toolchain needed at runtime)
blood build -o target/mindit-receipt
./target/mindit-receipt verify ../proof.json
```

From the repo root:

```sh
pnpm blood:check
pnpm blood:test
pnpm blood:build:receipt
pnpm verify:receipt:blood -- /path/to/proof.json
```

## Notes

- Uses Blood `std.crypto.sha256` and `std.json`/`std.enc`.
- Keep the canonical receipt field order in sync with
  `packages/network/src/receipts.ts` (`canonicalReceipt`).
- The Blood verifier is the fast/native cryptographic check; the TS script remains
  the reference implementation and does the optional on-chain RPC comparison.
