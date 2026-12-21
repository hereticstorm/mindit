import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  IdempotencyConflictError,
  InsufficientFundsError,
  Ledger,
  LedgerError,
  LimitExceededError,
  TREASURY,
  contributorAccount,
  creatorAccount,
  microsToUsd,
  usdToMicros,
  userAccount,
} from "../src";

const dirs: string[] = [];
async function tempLedger() {
  const dir = await mkdtemp(join(tmpdir(), "mindit-ledger-"));
  dirs.push(dir);
  return new Ledger(join(dir, "ledger.json"));
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("Ledger", () => {
  it("tops up a user and rejects duplicate top-ups without double crediting", async () => {
    const ledger = await tempLedger();
    const first = ledger.topUp({ userId: "ana", amountMicros: usdToMicros(10), idempotencyKey: "tx:sig-1" });
    const replay = ledger.topUp({ userId: "ana", amountMicros: usdToMicros(10), idempotencyKey: "tx:sig-1" });

    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.transaction.id).toBe(first.transaction.id);
    expect(ledger.balanceOf(userAccount("ana"))).toBe(usdToMicros(10));
    expect(ledger.transactions()).toHaveLength(1);
  });

  it("rejects an idempotency key reused with a different payload", async () => {
    const ledger = await tempLedger();
    ledger.topUp({ userId: "ana", amountMicros: usdToMicros(10), idempotencyKey: "k1" });
    expect(() =>
      ledger.topUp({ userId: "ana", amountMicros: usdToMicros(11), idempotencyKey: "k1" }),
    ).toThrow(IdempotencyConflictError);
  });

  it("enforces keeper top-up and charge limits", async () => {
    const ledger = await tempLedger();
    expect(() =>
      ledger.topUp({ userId: "ana", amountMicros: usdToMicros(51), idempotencyKey: "big" }),
    ).toThrow(LimitExceededError);
    expect(() =>
      ledger.recordUsage({ userId: "ana", amountMicros: usdToMicros(2), idempotencyKey: "u1" }),
    ).toThrow(LimitExceededError);
    expect(() =>
      ledger.setLimits({ maxTopUpMicros: -1 }),
    ).toThrow(LedgerError);
  });

  it("debits usage idempotently and splits creator share from treasury", async () => {
    const ledger = await tempLedger();
    ledger.topUp({ userId: "ana", amountMicros: usdToMicros(10), idempotencyKey: "topup" });

    const usage = ledger.recordUsage({
      userId: "ana",
      amountMicros: usdToMicros(0.01),
      idempotencyKey: "req-1",
      modelId: "mindit-tiny-v1",
      creatorShareBps: 2000,
    });
    const replay = ledger.recordUsage({
      userId: "ana",
      amountMicros: usdToMicros(0.01),
      idempotencyKey: "req-1",
      modelId: "mindit-tiny-v1",
      creatorShareBps: 2000,
    });

    expect(usage.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(ledger.balanceOf(userAccount("ana"))).toBe(usdToMicros(9.99));
    expect(ledger.balanceOf(creatorAccount("mindit-tiny-v1"))).toBe(usdToMicros(0.002));
    expect(ledger.balanceOf(TREASURY)).toBe(usdToMicros(0.008));
    expect(ledger.snapshot().totals).toMatchObject({
      topUpMicros: usdToMicros(10),
      usageMicros: usdToMicros(0.01),
      creatorMicros: usdToMicros(0.002),
      treasuryMicros: usdToMicros(0.008),
    });
  });

  it("rejects usage that exceeds balance or the daily spend cap", async () => {
    const ledger = await tempLedger();
    ledger.topUp({ userId: "ana", amountMicros: usdToMicros(3), idempotencyKey: "topup" });
    ledger.setLimits({ maxChargeMicros: usdToMicros(5) });
    expect(() =>
      ledger.recordUsage({ userId: "ana", amountMicros: usdToMicros(4), idempotencyKey: "u1" }),
    ).toThrow(InsufficientFundsError);

    ledger.topUp({ userId: "bob", amountMicros: usdToMicros(50), idempotencyKey: "topup-bob" });
    ledger.setLimits({ dailySpendCapMicros: usdToMicros(0.03), maxChargeMicros: usdToMicros(0.02) });
    ledger.recordUsage({ userId: "bob", amountMicros: usdToMicros(0.02), idempotencyKey: "b1" });
    ledger.recordUsage({ userId: "bob", amountMicros: usdToMicros(0.01), idempotencyKey: "b2" });
    expect(() =>
      ledger.recordUsage({ userId: "bob", amountMicros: usdToMicros(0.001), idempotencyKey: "b3" }),
    ).toThrow(LimitExceededError);
    // next day resets the daily cap
    expect(
      ledger.recordUsage({
        userId: "bob",
        amountMicros: usdToMicros(0.001),
        idempotencyKey: "b4",
        now: new Date(Date.now() + 86_400_000),
      }).replayed,
    ).toBe(false);
  });

  it("settles pending usage deterministically and replay-safely", async () => {
    const ledger = await tempLedger();
    ledger.topUp({ userId: "ana", amountMicros: usdToMicros(5), idempotencyKey: "topup" });
    ledger.recordUsage({ userId: "ana", amountMicros: usdToMicros(0.004), idempotencyKey: "a", modelId: "m1", creatorShareBps: 2500 });
    ledger.recordUsage({ userId: "ana", amountMicros: usdToMicros(0.006), idempotencyKey: "b" });

    const first = ledger.settle("batch-1");
    const replay = ledger.settle("batch-1");
    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.batch.hash).toBe(first.batch.hash);
    expect(first.batch).toMatchObject({
      usageMicros: usdToMicros(0.01),
      creatorMicros: usdToMicros(0.001),
      treasuryMicros: usdToMicros(0.009),
      status: "simulated",
    });
    expect(first.batch.txIds).toHaveLength(2);
    expect(first.batch.chainRef).toBe(`sim:settlement:${first.batch.hash.slice(0, 24)}`);
    expect(ledger.snapshot().pending.unsettledUsageCount).toBe(0);

    // a second batch only picks up new usage
    ledger.recordUsage({ userId: "ana", amountMicros: usdToMicros(0.002), idempotencyKey: "c" });
    const second = ledger.settle("batch-2");
    expect(second.batch.txIds).toHaveLength(1);
    expect(second.batch.hash).not.toBe(first.batch.hash);
  });

  it("produces the same settlement hash for the same usage set", async () => {
    const a = await tempLedger();
    const b = await tempLedger();
    for (const ledger of [a, b]) {
      ledger.topUp({ userId: "u", amountMicros: usdToMicros(1), idempotencyKey: "t" });
      ledger.recordUsage({ userId: "u", amountMicros: usdToMicros(0.003), idempotencyKey: "x" });
    }
    expect(a.settle("batch").batch.hash).toBe(b.settle("batch").batch.hash);
  });

  it("books provider costs and caps simulated contributor rewards", async () => {
    const ledger = await tempLedger();
    ledger.chargeProviderCost({ provider: "deepseek", amountMicros: usdToMicros(0.001), idempotencyKey: "cost-1" });
    expect(ledger.snapshot().totals.providerCostMicros).toBe(usdToMicros(0.001));

    const reward = ledger.rewardContributor({ contributorId: "sam", amountMicros: usdToMicros(0.5), idempotencyKey: "r1" });
    expect(reward.transaction.simulated).toBe(true);
    expect(ledger.balanceOf(contributorAccount("sam"))).toBe(usdToMicros(0.5));
    expect(() =>
      ledger.rewardContributor({ contributorId: "sam", amountMicros: usdToMicros(6), idempotencyKey: "r2" }),
    ).toThrow(LimitExceededError);
  });

  it("persists state and rebuilds the same balances from disk", async () => {
    const ledger = await tempLedger();
    const file = (ledger as unknown as { filePath: string }).filePath;
    ledger.topUp({ userId: "ana", amountMicros: usdToMicros(4), idempotencyKey: "t" });
    ledger.recordUsage({ userId: "ana", amountMicros: usdToMicros(0.5), idempotencyKey: "u" });

    const reloaded = new Ledger(file);
    expect(reloaded.balanceOf(userAccount("ana"))).toBe(usdToMicros(3.5));
    expect(reloaded.transactions()).toHaveLength(2);
    expect(microsToUsd(reloaded.balanceOf(TREASURY))).toBe(0.5);
  });
});
