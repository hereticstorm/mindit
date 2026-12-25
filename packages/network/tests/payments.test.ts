import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { afterEach, describe, expect, it } from "vitest";
import { Ledger, userAccount } from "@mindit/ledger";
import {
  TopUpService,
  explorerTxUrl,
  extractTokenTransfers,
  formatUsdcAmount,
  type ChainTransfers,
  type PaymentChainReader,
  type ReferenceSignature,
} from "../src";

const dirs: string[] = [];
async function freshDir() {
  const dir = await mkdtemp(join(tmpdir(), "mindit-payments-"));
  dirs.push(dir);
  return dir;
}
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

class FakeChain implements PaymentChainReader {
  signatures: Record<string, ReferenceSignature[]> = {};
  txs: Record<string, ChainTransfers> = {};
  delayMs = 0;
  async listReferenceSignatures(reference: string): Promise<ReferenceSignature[]> {
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    return this.signatures[reference] ?? [];
  }
  async getTransfers(signature: string): Promise<ChainTransfers | null> {
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    return this.txs[signature] ?? null;
  }
}

async function setup() {
  const dir = await freshDir();
  const ledger = new Ledger(join(dir, "ledger.json"));
  const chain = new FakeChain();
  const mint = Keypair.generate().publicKey.toBase58();
  const treasury = Keypair.generate().publicKey.toBase58();
  const treasuryAta = getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(treasury), true).toBase58();
  let now = 1_700_000_000_000;
  const service = new TopUpService({
    filePath: join(dir, "payments.json"),
    ledger,
    reader: chain,
    now: () => now,
    config: {
      cluster: "devnet",
      rpcUrl: "http://127.0.0.1:8899",
      mint,
      treasury,
      treasuryAta,
      decimals: 6,
      minMicros: 1_000_000,
      maxMicros: 50_000_000,
      ttlSeconds: 900,
    },
  });
  return {
    dir,
    ledger,
    chain,
    service,
    mint,
    treasury,
    treasuryAta,
    advance: (ms: number) => {
      now += ms;
    },
    filePath: join(dir, "payments.json"),
  };
}

function pay(chain: FakeChain, reference: string, signature: string, overrides: Partial<ChainTransfers["transfers"][number]> = {}, blockTime = 1) {
  chain.signatures[reference] = [...(chain.signatures[reference] ?? []), { signature, err: null, blockTime }];
  chain.txs[signature] = {
    success: true,
    transfers: [{ destination: overrides.destination ?? "", amount: overrides.amount ?? 0, mint: overrides.mint, owner: overrides.owner ?? "payer-wallet", ...overrides }],
  };
}

describe("USDC top-up intents", () => {
  it("validates amounts and builds a Solana Pay transfer URL", async () => {
    const ctx = await setup();
    expect(() => ctx.service.createIntent({ userId: "u-1", amountMicros: 500_000 })).toThrow(/between 1 and 50 USDC/);
    expect(() => ctx.service.createIntent({ userId: "u-1", amountMicros: 51_000_000 })).toThrow(/between 1 and 50 USDC/);
    expect(() => ctx.service.createIntent({ userId: "u-1", amountMicros: 1_000_000.5 })).toThrow();
    expect(() => ctx.service.createIntent({ userId: "  ", amountMicros: 5_000_000 })).toThrow(/user is required/);

    const intent = ctx.service.createIntent({ userId: "u-1", amountMicros: 5_000_000 });
    expect(intent).toMatchObject({ userId: "u-1", amountMicros: 5_000_000, status: "pending", memo: `mindit:${intent.id}` });
    expect(intent.reference).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
    const url = ctx.service.solanaPayUrl(intent);
    expect(url.startsWith(`solana:${ctx.treasuryAta}?`)).toBe(true);
    const params = new URL(url.replace("solana:", "solana://")).searchParams;
    expect(params.get("amount")).toBe("5");
    expect(params.get("spl-token")).toBe(ctx.mint);
    expect(params.get("reference")).toBe(intent.reference);
    expect(params.get("memo")).toBe(intent.memo);
    expect(ctx.service.getIntent(intent.id)?.status).toBe("pending");
    expect(ctx.service.getConfig()).toMatchObject({ enabled: true, cluster: "devnet", treasuryAta: ctx.treasuryAta });
  });

  it("credits the ledger once when a matching USDC transfer confirms", async () => {
    const ctx = await setup();
    const intent = ctx.service.createIntent({ userId: "u-alice", amountMicros: 5_000_000 });
    expect(ctx.ledger.balanceOf(userAccount("u-alice"))).toBe(0);

    pay(ctx.chain, intent.reference, "sig-alice-1", { destination: ctx.treasuryAta, amount: 5_000_000, mint: ctx.mint });
    const paid = await ctx.service.refreshIntent(intent.id);
    expect(paid).toMatchObject({ status: "paid", paidSignature: "sig-alice-1", paidAmountMicros: 5_000_000, payer: "payer-wallet" });
    expect(paid?.paidAt).toBeTruthy();
    expect(ctx.ledger.balanceOf(userAccount("u-alice"))).toBe(5_000_000);
    const topUps = ctx.ledger.transactions().filter((tx) => tx.kind === "topup");
    expect(topUps).toHaveLength(1);
    expect(topUps[0]).toMatchObject({ idempotencyKey: "usdc:sig-alice-1", ref: intent.id, meta: expect.objectContaining({ usdc: true, signature: "sig-alice-1", intentId: intent.id, payer: "payer-wallet" }) });

    // replaying refresh does not double credit
    expect((await ctx.service.refreshIntent(intent.id))?.status).toBe("paid");
    expect(ctx.ledger.balanceOf(userAccount("u-alice"))).toBe(5_000_000);
    expect(ctx.ledger.transactions().filter((tx) => tx.kind === "topup")).toHaveLength(1);

    // persisted state survives a restart
    const reloaded = new TopUpService({
      filePath: ctx.filePath,
      ledger: ctx.ledger,
      reader: ctx.chain,
      config: ctx.service.getConfig(),
    });
    expect(reloaded.getIntent(intent.id)).toMatchObject({ status: "paid", paidSignature: "sig-alice-1" });

    // another intent cannot reuse an already consumed signature
    const second = ctx.service.createIntent({ userId: "u-bob", amountMicros: 1_000_000 });
    ctx.chain.signatures[second.reference] = [{ signature: "sig-alice-1", err: null, blockTime: 2 }];
    expect((await ctx.service.refreshIntent(second.id))?.status).toBe("pending");
    expect(ctx.ledger.balanceOf(userAccount("u-bob"))).toBe(0);
  });

  it("ignores failed transactions, wrong destination, wrong mint and underpayments; credits intent amount on overpay", async () => {
    const ctx = await setup();
    const intent = ctx.service.createIntent({ userId: "u-carol", amountMicros: 10_000_000 });
    const ref = intent.reference;

    // failed tx
    ctx.chain.signatures[ref] = [{ signature: "sig-failed", err: { InstructionError: [0, "Custom"] }, blockTime: 1 }];
    ctx.chain.txs["sig-failed"] = { success: true, transfers: [{ destination: ctx.treasuryAta, amount: 10_000_000, mint: ctx.mint }] };
    // wrong destination
    pay(ctx.chain, ref, "sig-wrong-dest", { destination: Keypair.generate().publicKey.toBase58(), amount: 10_000_000, mint: ctx.mint }, 2);
    // wrong mint
    pay(ctx.chain, ref, "sig-wrong-mint", { destination: ctx.treasuryAta, amount: 10_000_000, mint: Keypair.generate().publicKey.toBase58() }, 3);
    // chain reports failure
    ctx.chain.signatures[ref]!.push({ signature: "sig-reverted", err: null, blockTime: 4 });
    ctx.chain.txs["sig-reverted"] = { success: false, transfers: [{ destination: ctx.treasuryAta, amount: 10_000_000, mint: ctx.mint }] };
    // underpayment (one micro short)
    pay(ctx.chain, ref, "sig-underpay", { destination: ctx.treasuryAta, amount: 9_999_999, mint: ctx.mint }, 5);

    expect((await ctx.service.refreshIntent(intent.id))?.status).toBe("pending");
    expect(ctx.ledger.balanceOf(userAccount("u-carol"))).toBe(0);

    // correct payment (overpay by 2 USDC): intent amount is credited, not the overpayment
    pay(ctx.chain, ref, "sig-ok", { destination: ctx.treasuryAta, amount: 12_000_000, mint: ctx.mint, owner: "carol-wallet" }, 6);
    const paid = await ctx.service.refreshIntent(intent.id);
    expect(paid).toMatchObject({ status: "paid", paidSignature: "sig-ok", paidAmountMicros: 12_000_000, payer: "carol-wallet" });
    expect(ctx.ledger.balanceOf(userAccount("u-carol"))).toBe(10_000_000);

    // plain `transfer` instructions (no mint field) are accepted when the destination is the treasury ATA
    const plain = ctx.service.createIntent({ userId: "u-dave", amountMicros: 2_000_000 });
    ctx.chain.signatures[plain.reference] = [{ signature: "sig-plain", err: null, blockTime: 7 }];
    ctx.chain.txs["sig-plain"] = { success: true, transfers: [{ destination: ctx.treasuryAta, amount: 2_000_000, source: "some-ata", owner: "dave-wallet" }] };
    expect((await ctx.service.refreshIntent(plain.id))?.status).toBe("paid");
    expect(ctx.ledger.balanceOf(userAccount("u-dave"))).toBe(2_000_000);
  });

  it("expires stale intents but still credits a payment that confirms late", async () => {
    const ctx = await setup();
    const stale = ctx.service.createIntent({ userId: "u-erin", amountMicros: 3_000_000 });
    ctx.advance(901_000);
    expect(ctx.service.getIntent(stale.id)?.status).toBe("expired");
    expect(ctx.service.listIntents("u-erin")[0]?.status).toBe("expired");
    expect((await ctx.service.refreshIntent(stale.id))?.status).toBe("expired");

    // payment lands after the window: refresh finds it and flips the intent to paid
    pay(ctx.chain, stale.reference, "sig-late", { destination: ctx.treasuryAta, amount: 3_000_000, mint: ctx.mint });
    const paid = await ctx.service.refreshIntent(stale.id);
    expect(paid?.status).toBe("paid");
    expect(ctx.ledger.balanceOf(userAccount("u-erin"))).toBe(3_000_000);

    // new intents still get a fresh window
    const fresh = ctx.service.createIntent({ userId: "u-erin", amountMicros: 1_000_000 });
    expect(fresh.status).toBe("pending");
    expect(Date.parse(fresh.expiresAt) - Date.parse(fresh.createdAt)).toBe(900_000);
  });

  it("lists only the user's intents, newest first, and dedupes concurrent refresh calls", async () => {
    const ctx = await setup();
    const first = ctx.service.createIntent({ userId: "u-frank", amountMicros: 1_000_000 });
    ctx.advance(1_000);
    const second = ctx.service.createIntent({ userId: "u-frank", amountMicros: 2_000_000 });
    ctx.advance(1_000);
    ctx.service.createIntent({ userId: "u-grace", amountMicros: 3_000_000 });
    expect(ctx.service.listIntents("u-frank").map((item) => item.id)).toEqual([second.id, first.id]);
    expect(ctx.service.listIntents("u-frank", 1).map((item) => item.id)).toEqual([second.id]);
    expect(ctx.service.listIntents("nobody")).toEqual([]);

    pay(ctx.chain, second.reference, "sig-concurrent", { destination: ctx.treasuryAta, amount: 2_000_000, mint: ctx.mint });
    ctx.chain.delayMs = 20;
    const [a, b] = await Promise.all([ctx.service.refreshIntent(second.id), ctx.service.refreshIntent(second.id)]);
    expect(a?.status).toBe("paid");
    expect(b?.status).toBe("paid");
    expect(ctx.ledger.transactions().filter((tx) => tx.kind === "topup")).toHaveLength(1);
    expect(ctx.ledger.balanceOf(userAccount("u-frank"))).toBe(2_000_000);
    await expect(ctx.service.refreshIntent("pay_missing")).resolves.toBeNull();
  });
});

describe("USDC payments config + parsing", () => {
  it("formats USDC amounts and explorer links", () => {
    expect(formatUsdcAmount(5_000_000)).toBe("5");
    expect(formatUsdcAmount(1_500_000)).toBe("1.5");
    expect(formatUsdcAmount(1_234_567)).toBe("1.234567");
    expect(formatUsdcAmount(1)).toBe("0.000001");
    expect(explorerTxUrl("devnet", "abc")).toBe("https://explorer.solana.com/tx/abc?cluster=devnet");
    expect(explorerTxUrl("mainnet-beta", "abc")).toBe("https://explorer.solana.com/tx/abc");
    expect(explorerTxUrl("localnet", "abc")).toBeNull();
  });

  it("extracts SPL token transfers from jsonParsed instructions", () => {
    const transfers = extractTokenTransfers([
      {
        program: "spl-token",
        parsed: {
          type: "transferChecked",
          info: { source: "src", mint: "mint", destination: "dst", authority: "owner", tokenAmount: { amount: "5000000", decimals: 6 } },
        },
      },
      { program: "spl-token", parsed: { type: "transfer", info: { source: "a", destination: "b", authority: "c", amount: "2000000" } } },
      { program: "spl-memo", parsed: "mindit:pay_1" },
      { program: "system", parsed: { type: "transfer", info: { destination: "x", amount: "1" } } },
      { program: "spl-token", parsed: { type: "approve", info: { source: "a", delegate: "b", amount: "1" } } },
      { program: "spl-token-2022", parsed: { type: "transferChecked", info: { destination: "dst2", tokenAmount: { amount: "7" } } } },
    ]);
    expect(transfers).toEqual([
      { destination: "dst", amount: 5_000_000, mint: "mint", source: "src", owner: "owner" },
      { destination: "b", amount: 2_000_000, mint: undefined, source: "a", owner: "c" },
      { destination: "dst2", amount: 7, mint: undefined, source: undefined, owner: undefined },
    ]);
  });

  it("fromEnv requires wallet, RPC, mint and gates mainnet behind MINDIT_ENABLE_MAINNET", async () => {
    const dir = await freshDir();
    const ledger = new Ledger(join(dir, "ledger.json"));
    const mint = Keypair.generate().publicKey.toBase58();
    const treasury = Keypair.generate().publicKey.toBase58();
    const filePath = join(dir, "payments.json");
    const base = { MINDIT_SOLANA_RPC_URL: "http://127.0.0.1:8899", MINDIT_USDC_MINT: mint, MINDIT_TREASURY_WALLET: treasury, MINDIT_SOLANA_CLUSTER: "devnet" };

    expect(TopUpService.fromEnv({ filePath, ledger, env: {} })).toBeNull();
    expect(TopUpService.fromEnv({ filePath, ledger, env: { ...base, MINDIT_TREASURY_WALLET: "" } })).toBeNull();
    expect(TopUpService.fromEnv({ filePath, ledger, env: { ...base, MINDIT_USDC_MINT: "not-a-key" } })).toBeNull();
    expect(TopUpService.fromEnv({ filePath, ledger, env: { ...base, MINDIT_PAYMENTS_ENABLED: "false" } })).toBeNull();
    expect(TopUpService.fromEnv({ filePath, ledger, env: { ...base, MINDIT_SOLANA_CLUSTER: "mainnet-beta" } })).toBeNull();
    expect(
      TopUpService.fromEnv({ filePath, ledger, env: { ...base, MINDIT_SOLANA_CLUSTER: "mainnet-beta", MINDIT_ENABLE_MAINNET: "true" } }),
    ).not.toBeNull();

    const service = TopUpService.fromEnv({ filePath, ledger, env: { ...base, MINDIT_USDC_MIN_TOPUP_USD: "2", MINDIT_MAX_TOPUP_USDC: "500", MINDIT_PAYMENT_TTL_SECONDS: "600" } });
    expect(service).not.toBeNull();
    const config = service!.getConfig();
    expect(config).toMatchObject({
      enabled: true,
      cluster: "devnet",
      rpcUrl: "http://127.0.0.1:8899",
      mint,
      treasury,
      decimals: 6,
      minMicros: 2_000_000,
      // capped by the ledger keeper limit ($50 default) even though env asked for 500
      maxMicros: 50_000_000,
      ttlSeconds: 600,
    });
    expect(config.treasuryAta).toBe(getAssociatedTokenAddressSync(new PublicKey(mint), new PublicKey(treasury), true).toBase58());
  });
});
