# mindit_credits (anchor)

phase 3. the on-chain half of pay-per-use:

- `Config` PDA - admin, USDC mint, treasury, settlement authority
- `UserCredit` PDA - one per user, holds the USDC vault authority
- `Receipt` PDA - merkle root of usage logs per period

instructions: `initialize_config`, `init_user`, `deposit`, `settle_usage`, `withdraw`, `post_receipt`.

the backend never writes per-message transactions. it settles net usage in batches, keyed by `batch_id`, and withdrawals require the user plus a backend attestation.

tests will cover double-credit rejection, unauthorized debit, replay rejection, and cap enforcement.
