# @mindit/ledger

idempotent, file-backed double-entry ledger in integer micro-USD.

- `topUp` — credits a user against `external` (USDC deposit / fiat). capped by `maxTopUpMicros`.
- `recordUsage` — debits the user, credits the model creator share (`creator:<modelId>`) and the treasury. enforces balance, per-charge cap and per-day spend cap.
- `chargeProviderCost` — books what a provider charged us (cost account).
- `rewardContributor` — **simulated only** contributor reward. marked `simulated` + `nonWithdrawable`, bounded per contribution. not real money.
- `settle(batchId)` — deterministic, replay-safe **simulated** settlement batch over pending usage. no funds move on-chain.

every write carries an idempotency key: replaying the same key with the same payload returns the original transaction; reusing it with a different payload throws `IdempotencyConflictError`.
