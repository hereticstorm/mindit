# @mindit/ledger

phase 3. the money brain, off-chain and idempotent:

- `debit({ userId, amount, idempotencyKey })` - one row per request, unique key, postgres transaction
- `creditTopUp({ userId, txSignature, amount })` - unique tx signature, never double-credits
- `settle(batchId)` - net usage for a period, handed to the anchor program
- `availableBalance(userId)` - on-chain balance minus unsettled usage

every write is idempotent. every batch is replayable. the chain is the vault, not the database.
