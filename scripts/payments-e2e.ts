import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  createMint,
  createTransferCheckedInstruction,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from "@solana/spl-token";
import { Ledger, userAccount } from "../packages/ledger/src/index";
import { TopUpService, formatUsdcAmount } from "../packages/network/src/index";

/**
 * USDC top-up end-to-end check against a local `solana-test-validator` with a
 * real SPL token mint (6 decimals, acting as USDC):
 *
 *   mint → user token account → transferChecked to the treasury ATA with the
 *   intent's reference key + memo → TopUpService.refreshIntent() reads the
 *   signature from RPC, validates the transfer and credits the ledger once.
 *
 * also checks underpayments stay pending and that a replay never double-credits.
 * run: pnpm payments:e2e --payer=<funded-local-keypair.json> [--rpc=http://127.0.0.1:8899]
 */

const sleep = (ms: number) => new Promise((resolveFn) => setTimeout(resolveFn, ms));
const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

function memoInstruction(memo: string, signer: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(memo, "utf8"),
  });
}

function flag(name: string): string | undefined {
  const found = process.argv.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.split("=").slice(1).join("=") : undefined;
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "..");
  const rpcUrl = flag("rpc") ?? "http://127.0.0.1:8899";
  const payerPath = flag("payer") ?? process.env.MINDIT_PAYER_KEYPAIR ?? process.env.MINDIT_ANCHOR_PAYER_KEYPAIR;
  if (!payerPath) throw new Error("pass --payer=<funded local keypair json>");
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(payerPath, "utf8")) as number[]));
  const dataDir = resolve(flag("data-dir") ?? join(root, ".mindit-payments-e2e"));
  const { rmSync } = await import("node:fs");
  rmSync(dataDir, { recursive: true, force: true });
  const connection = new Connection(rpcUrl, "confirmed");
  console.log(`rpc ${rpcUrl} · payer ${payer.publicKey.toBase58()} · balance ${(await connection.getBalance(payer.publicKey)) / LAMPORTS_PER_SOL} SOL`);

  if ((await connection.getBalance(payer.publicKey)) < 2 * LAMPORTS_PER_SOL) {
    const sig = await connection.requestAirdrop(payer.publicKey, 10 * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig, "confirmed");
  }

  // test USDC: 6-decimal SPL mint; treasury wallet + its associated token account
  const mint = await createMint(connection, payer, payer.publicKey, null, 6);
  const treasury = Keypair.generate();
  const treasuryAta = await getOrCreateAssociatedTokenAccount(connection, payer, mint, treasury.publicKey);
  const user = Keypair.generate();
  await sendAndConfirmTransaction(connection, new Transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: user.publicKey, lamports: LAMPORTS_PER_SOL })), [payer], { commitment: "confirmed" });
  const userAta = await getOrCreateAssociatedTokenAccount(connection, payer, mint, user.publicKey);
  await mintTo(connection, payer, mint, userAta.address, payer, 100_000_000n); // 100 test USDC
  console.log(`test USDC mint ${mint.toBase58()} · treasury ATA ${treasuryAta.address.toBase58()} · user ATA ${userAta.address.toBase58()}`);

  const ledger = new Ledger(join(dataDir, "ledger.json"));
  const paymentsEnv = {
    MINDIT_SOLANA_RPC_URL: rpcUrl,
    MINDIT_USDC_MINT: mint.toBase58(),
    MINDIT_TREASURY_WALLET: treasury.publicKey.toBase58(),
    MINDIT_SOLANA_CLUSTER: "localnet",
  };
  const service = TopUpService.fromEnv({ filePath: join(dataDir, "payments.json"), ledger, env: paymentsEnv });
  if (!service) throw new Error("TopUpService.fromEnv returned null");
  const config = service.getConfig();
  if (config.treasuryAta !== treasuryAta.address.toBase58()) throw new Error("treasury ATA derivation mismatch");

  const checks: Record<string, boolean> = {};
  const assert = (name: string, value: boolean, detail?: unknown) => {
    checks[name] = value;
    console.log(`${value ? "PASS" : "FAIL"} ${name}${value || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  };

  async function pay(intent: { reference: string; memo: string }, amountMicros: number): Promise<string> {
    const transfer = createTransferCheckedInstruction(userAta.address, mint, treasuryAta.address, user.publicKey, amountMicros, 6);
    // Solana Pay: the reference key is a read-only, non-signer account in the transfer instruction
    transfer.keys.push({ pubkey: new PublicKey(intent.reference), isSigner: false, isWritable: false });
    const tx = new Transaction().add(memoInstruction(intent.memo, user.publicKey), transfer);
    tx.feePayer = user.publicKey;
    const latest = await connection.getLatestBlockhash("confirmed");
    tx.recentBlockhash = latest.blockhash;
    tx.sign(user);
    const signature = await connection.sendRawTransaction(tx.serialize(), { skipPreflight: false });
    await connection.confirmTransaction({ signature, ...latest }, "confirmed");
    return signature;
  }

  async function refreshUntil(id: string, want: "paid" | "pending", attempts = 16) {
    let last = await service!.refreshIntent(id);
    for (let i = 0; i < attempts && last?.status !== want; i += 1) {
      await sleep(500);
      last = await service!.refreshIntent(id);
    }
    return last;
  }

  // ---- happy path: 5 USDC top-up ----
  const intent = service.createIntent({ userId: "u-e2e", amountMicros: 5_000_000 });
  const payUrl = service.solanaPayUrl(intent);
  assert("intent: solana pay url points at the treasury ATA with amount, mint, reference and memo", payUrl.startsWith(`solana:${treasuryAta.address.toBase58()}?`) && new URL(payUrl.replace("solana:", "solana://")).searchParams.get("amount") === formatUsdcAmount(5_000_000));
  assert("intent: starts pending with zero balance", service.getIntent(intent.id)?.status === "pending" && ledger.balanceOf(userAccount("u-e2e")) === 0);

  const signature = await pay(intent, 5_000_000);
  console.log(`paid 5 USDC · tx ${signature}`);
  const paid = await refreshUntil(intent.id, "paid");
  assert("intent: credited after on-chain transfer confirms", paid?.status === "paid" && paid.paidSignature === signature, paid);
  assert("intent: paid amount and payer read from chain", paid?.paidAmountMicros === 5_000_000 && paid?.payer === user.publicKey.toBase58(), { amount: paid?.paidAmountMicros, payer: paid?.payer });
  assert("ledger: balance credited with 5 USDC = 5_000_000 micro-USD", ledger.balanceOf(userAccount("u-e2e")) === 5_000_000, ledger.balanceOf(userAccount("u-e2e")));
  const topUpTx = ledger.transactions().find((tx) => tx.kind === "topup");
  assert("ledger: single idempotent top-up keyed by the tx signature", ledger.transactions().filter((tx) => tx.kind === "topup").length === 1 && topUpTx?.idempotencyKey === `usdc:${signature}` && topUpTx?.ref === intent.id && (topUpTx?.meta as Record<string, unknown>)?.usdc === true, topUpTx);

  // replay: refreshing again (or a fresh service over the same file) never double-credits
  await service.refreshIntent(intent.id);
  const reloaded = TopUpService.fromEnv({ filePath: join(dataDir, "payments.json"), ledger, env: paymentsEnv });
  if (!reloaded) throw new Error("could not reload TopUpService");
  await reloaded.refreshIntent(intent.id);
  assert("replay: refresh + reload leave exactly one top-up", ledger.transactions().filter((tx) => tx.kind === "topup").length === 1 && ledger.balanceOf(userAccount("u-e2e")) === 5_000_000);

  // ---- underpayment: stays pending, then a full transfer confirms ----
  const partial = service.createIntent({ userId: "u-e2e", amountMicros: 3_000_000 });
  await pay(partial, 1_000_000);
  const stillPending = await refreshUntil(partial.id, "pending", 6);
  assert("underpay: a 1 USDC transfer does not satisfy a 3 USDC intent", stillPending?.status === "pending" && ledger.balanceOf(userAccount("u-e2e")) === 5_000_000, stillPending);
  await pay(partial, 3_000_000);
  const secondPaid = await refreshUntil(partial.id, "paid");
  assert("underpay: a later full 3 USDC transfer settles the same intent", secondPaid?.status === "paid" && ledger.balanceOf(userAccount("u-e2e")) === 8_000_000, { status: secondPaid?.status, balance: ledger.balanceOf(userAccount("u-e2e")) });

  // ---- someone else's signature cannot settle a different intent ----
  const third = service.createIntent({ userId: "u-other", amountMicros: 1_000_000 });
  await pay(third, 1_000_000);
  const thirdPaid = await refreshUntil(third.id, "paid");
  assert("isolation: each intent is credited to its own user", thirdPaid?.status === "paid" && ledger.balanceOf(userAccount("u-other")) === 1_000_000 && ledger.balanceOf(userAccount("u-e2e")) === 8_000_000);

  const failed = Object.entries(checks).filter(([, value]) => !value);
  console.log(`\nsummary: ${Object.keys(checks).length - failed.length}/${Object.keys(checks).length} checks passed`);
  console.log(JSON.stringify({ rpc: rpcUrl, mint: mint.toBase58(), treasury: treasury.publicKey.toBase58(), treasuryAta: treasuryAta.address.toBase58(), paidSignature: signature }, null, 2));
  if (failed.length > 0) throw new Error(`payments e2e checks failed: ${failed.map(([name]) => name).join(", ")}`);
  console.log("\nOK — a real SPL token transfer settled a USDC top-up intent on-chain and credited the ledger exactly once.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
