/**
 * small, openly written fixture used by the demo and tests.
 * every line is one JSONL record with an explicit kind so retrieval knowledge,
 * training examples and evaluation examples stay distinguishable.
 */
export const SOLANA_FIXTURE_LINES: string[] = [
  JSON.stringify({ kind: "knowledge", content: "a program derived address (pda) is derived from seeds and a program id, so the program can sign for it without a private key.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "knowledge", content: "solana processes transactions in parallel using a scheduler called sealevel.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "a lamport is the smallest unit of sol; one sol equals one billion lamports.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "rent is the cost of keeping an account's data on chain; an account needs enough lamports to stay rent exempt.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "the owner of an account is the program allowed to change its data or debit its lamports.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "a token account holds a balance of one mint, for example usdc.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "a keypair combines a public key used as an address and a private key used to sign.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "instruction data is arbitrary bytes passed to a program when it is invoked.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "signers authorize a transaction by signing its message with their private key.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "commitment levels on solana include processed, confirmed and finalized.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "a pda is not a keypair and has no private key.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "priority fees let a transaction pay extra to be scheduled sooner.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "a transaction needs a recent blockhash to be valid.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "training_example", content: "accounts store their data in bytes and their balance in lamports.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "eval_example", content: "anchor accounts are validated by constraints before an instruction body runs.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "eval_example", content: "compressed nfts store metadata in merkle trees instead of separate accounts.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "eval_example", content: "a bubblegum tree holds compressed nft leaves and is owned by the tree authority.", license: "CC-BY-4.0", author: "mindit" }),
  JSON.stringify({ kind: "eval_example", content: "a failed transaction still pays its base fee to the network.", license: "CC-BY-4.0", author: "mindit" }),
  // intentional duplicate to exercise dedupe on import
  JSON.stringify({ kind: "training_example", content: "a pda is not a keypair and has no private key.", license: "CC-BY-4.0", author: "mindit" }),
];

export const SOLANA_FIXTURE_JSONL = SOLANA_FIXTURE_LINES.join("\n");
