# go to mainnet checklist

devnet is the default for a reason. don't flip this switch until every box is checked.

## program

- [ ] anchor program reviewed by someone who isn't you (audit or a serious peer review)
- [ ] program tests cover: deposit, double-credit rejection, settlement idempotency, unauthorized debit, withdraw attestation
- [ ] upgrade authority is a multisig or a hardware wallet, not your laptop
- [ ] `MINDIT_CREDITS_PROGRAM_ID` points at the deployed mainnet program
- [ ] `MINDIT_ENABLE_MAINNET=true` and nothing else silently defaults to mainnet

## money

- [ ] `MINDIT_USDC_MINT` is mainnet USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`), triple-checked
- [ ] treasury wallet is a multisig
- [ ] keeper key is in a secret manager, not in `.env` on a laptop
- [ ] `MINDIT_MAX_TOPUP_USDC` and `MINDIT_DAILY_SPEND_CAP_USDC` are set low
- [ ] you've tested a full cycle on devnet: top up -> chat -> settle -> withdraw
- [ ] reconciliation: on-chain balance == ledger available + unsettled usage, for every user
- [ ] a pause/circuit breaker exists and you know how to use it

## product

- [ ] auth tested on mainnet wallets (phantom, backpack, embedded)
- [ ] top-up confirmation waits for finalized commitment, not processed
- [ ] idempotency keys survive a server restart
- [ ] rate limits and trial abuse protection are on
- [ ] moderation hook configured
- [ ] privacy policy and terms written
- [ ] support inbox and status page exist

## ops

- [ ] postgres backups tested by restoring one
- [ ] redis is persistent enough for your limits (or limits fail closed)
- [ ] alerts on keeper balance, settlement failures, provider 5xx
- [ ] runbook: what to do when settlement is stuck
- [ ] a rollback plan that doesn't involve deleting the database

## launch

- [ ] pricing double-checked against real provider invoices
- [ ] demo account funded with a small amount
- [ ] docs updated (`README`, `docs/guides/change-pricing.md`)
- [ ] one week of devnet-only usage with no ledger mismatches

when all of that is true, flip the flag and watch it like a hawk for 48 hours.
