# security policy

## reporting a vulnerability

please **do not open a public issue**. email **security@mindit.dev** with:

- what you found and where
- steps to reproduce
- impact you think it has
- any proof-of-concept (a failing test is perfect)

we'll acknowledge within 72 hours, keep you posted, and credit you in the fix unless you'd rather stay anonymous.

## scope

things we care about a lot:

- wallet signature verification (SIWS nonce, domain, expiry)
- double-crediting a top-up or double-spending a balance
- idempotency of ledger debits and settlement batches
- keeper key exposure or spending-cap bypass
- prompt/usage data leaking through public receipts
- auth bypass or trial-credit abuse at scale

## out of scope

- vulnerabilities in third-party providers (deepseek, privy, replicate, solana rpc)
- denial of service from huge prompts (there are length limits, but they're not a security boundary)
- issues that require a compromised user device

## keys

no private keys or API secrets belong in this repo. if you find one committed, treat it as a leak and email us immediately.
