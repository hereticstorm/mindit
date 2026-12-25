import { readFileSync } from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  batchPda,
  decodeSettlementBatch,
  receiptLeaf,
  verifyMerkleProof,
  verifyReceiptProof,
  type MerkleProof,
  type UsageReceipt,
} from "../packages/network/src/index";

/**
 * Independent receipt verifier.
 *
 *   tsx scripts/verify-receipt.ts --file=proof.json
 *   tsx scripts/verify-receipt.ts --file=proof.json --batch=<batchId> \
 *        --rpc=http://127.0.0.1:8899 --program=<programId>
 *
 * The proof JSON is what the network UI exports with "copy receipt proof":
 *   { "receipt": UsageReceipt, "proof": { leaf, index, count, proof[], root } }
 *
 * Read-only: no keypair, no transaction, no trust in the Mindit server. Step 1
 * recomputes the leaf from the receipt body and checks the Merkle proof against
 * the recorded root. Step 2 (optional) derives the SettlementBatch PDA from the
 * batch id, reads the account straight from Solana and checks that its
 * merkle_root equals the root the proof was verified against.
 */

function flag(name: string): string | undefined {
  const found = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.split("=").slice(1).join("=") : undefined;
}

interface ProofFile {
  receipt: UsageReceipt;
  proof: MerkleProof;
}

async function main() {
  const file = flag("file") ?? process.argv[2];
  if (!file) throw new Error("usage: verify-receipt.ts --file=<proof.json> [--batch=<batchId> --rpc=<url> --program=<programId>]");
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<ProofFile> & {
    ok?: boolean;
    batchId?: string;
    anchor?: { batchAddress?: string };
  };
  const receipt = parsed.receipt;
  const proof = parsed.proof;
  if (!receipt || !proof) throw new Error("proof file must contain { receipt, proof }");

  const checks: Record<string, boolean> = {};
  const expectedLeaf = receiptLeaf(receipt);
  checks["leaf recomputed from receipt matches proof.leaf"] = expectedLeaf === String(proof.leaf).toLowerCase();
  checks["merkle proof verifies against proof.root"] = verifyMerkleProof({ ...proof, leaf: expectedLeaf });
  checks["receipt + proof verify"] = verifyReceiptProof(receipt, { ...proof, leaf: expectedLeaf });

  const batchId = flag("batch") ?? parsed.batchId;
  const rpc = flag("rpc") ?? process.env.MINDIT_ANCHOR_RPC_URL;
  const programId = flag("program") ?? process.env.MINDIT_ANCHOR_PROGRAM_ID;
  console.log(`receipt ${receipt.idempotencyKey} · model ${receipt.modelId ?? "none"} · charge ${receipt.chargeMicros} µ$ · creator ${receipt.creatorMicros} µ$ · treasury ${receipt.treasuryMicros} µ$`);
  console.log(`leaf   ${expectedLeaf}`);
  console.log(`root   ${proof.root}   (index ${proof.index + 1}/${proof.count}, ${proof.proof.length} proof hashes)`);

  if (rpc && programId && (batchId || parsed.anchor?.batchAddress)) {
    const connection = new Connection(rpc, "confirmed");
    const address = parsed.anchor?.batchAddress ?? batchPda(new PublicKey(programId), batchId!).toBase58();
    const info = await connection.getAccountInfo(new PublicKey(address));
    checks["settlement batch account exists on-chain"] = Boolean(info);
    if (info) {
      const onchain = decodeSettlementBatch(address, Buffer.from(info.data));
      checks["on-chain merkle_root equals proof root"] = onchain.merkleRoot === proof.root;
      checks["on-chain receipt_count equals proof count"] = onchain.receiptCount === proof.count;
      console.log(`chain  batch ${onchain.address} · seq ${onchain.sequence} · ${onchain.receiptCount} receipts · ${onchain.usageMicros} µ$ usage · root ${onchain.merkleRoot.slice(0, 16)}…`);
    }
  } else {
    console.log("chain  skipped (pass --batch, --rpc and --program to check the on-chain root)");
  }

  let ok = true;
  for (const [name, passed] of Object.entries(checks)) {
    console.log(`${passed ? "PASS" : "FAIL"} ${name}`);
    if (!passed) ok = false;
  }
  if (!ok) {
    console.error("\nreceipt NOT verified");
    process.exit(1);
  }
  console.log("\nOK — receipt is included in the committed merkle root." + (rpc && programId && batchId ? " The root matches the on-chain settlement batch." : ""));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
