import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { usdToMicros, userAccount } from "@mindit/ledger";
import { MinditNetwork } from "@mindit/network";
import { ensureTrialCredit, recordInferenceUsage, userChargeMicros } from "../src/lib/accounting";

function freshNetwork() {
  const dir = mkdtempSync(join(tmpdir(), "mindit-accounting-"));
  const network = new MinditNetwork({ dataDir: dir, loraRunner: null });
  return { network, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("real inference accounting", () => {
  it("charges provider cost + markup, grants a one-time trial credit and is idempotent per request", () => {
    const { network, cleanup } = freshNetwork();
    try {
      expect(userChargeMicros(0)).toBe(0);
      expect(userChargeMicros(10_000)).toBe(13_000); // 30% default markup

      const result = recordInferenceUsage(network, {
        userId: "anon-test",
        kind: "chat",
        provider: "deepseek",
        providerCostMicros: 10_000,
        requestId: "req-1",
        tokens: { inputTokens: 1000, outputTokens: 500 },
      });

      expect(result).toMatchObject({ recorded: true, chargedMicros: 13_000, providerCostMicros: 10_000, userId: "anon-test" });
      // $1 simulated trial credit minus the charge
      expect(network.ledger.balanceOf(userAccount("anon-test"))).toBe(usdToMicros(1) - 13_000);
      const snapshot = network.ledger.snapshot();
      expect(snapshot.totals).toMatchObject({
        topUpMicros: usdToMicros(1),
        usageMicros: 13_000,
        providerCostMicros: 10_000,
        treasuryMicros: 13_000,
        creatorMicros: 0,
      });
      expect(snapshot.transactions.some((tx) => tx.kind === "provider_cost")).toBe(true);
      const usageTx = snapshot.transactions.find((tx) => tx.kind === "usage")!;
      expect(usageTx.meta).toMatchObject({ kind: "chat", provider: "deepseek", requestId: "req-1", providerCostMicros: 10_000, marginMicros: 3000 });

      // replay with the same request id: same idempotency key, no double charge
      const replay = recordInferenceUsage(network, {
        userId: "anon-test",
        kind: "chat",
        provider: "deepseek",
        providerCostMicros: 10_000,
        requestId: "req-1",
      });
      expect(replay.recorded).toBe(true);
      expect(network.ledger.balanceOf(userAccount("anon-test"))).toBe(usdToMicros(1) - 13_000);
      expect(network.ledger.transactions().filter((tx) => tx.kind === "usage")).toHaveLength(1);
      expect(network.ledger.transactions().filter((tx) => tx.kind === "provider_cost")).toHaveLength(1);
    } finally {
      cleanup();
    }
  });

  it("pays a creator share for registered models owned by someone else", () => {
    const { network, cleanup } = freshNetwork();
    try {
      network.registerModelVersion({
        id: "community-model",
        kind: "base",
        owner: "ada",
        architecture: { type: "tiny-lm", parameters: 1 },
        baseModel: "ada/tiny",
      });

      const result = recordInferenceUsage(network, {
        userId: "anon-creator",
        kind: "chat",
        provider: "deepseek",
        providerCostMicros: 10_000,
        requestId: "req-creator",
        modelKey: "community-model@0.1.0",
      });

      expect(result.chargedMicros).toBe(13_000);
      // 20% of gross charge goes to the model creator, the rest to treasury
      expect(network.ledger.balanceOf("creator:community-model@0.1.0")).toBe(2_600);
      expect(network.ledger.snapshot().totals.treasuryMicros).toBe(10_400);
    } finally {
      cleanup();
    }
  });

  it("zero-cost providers record nothing and an exhausted user is rejected without throwing", () => {
    const { network, cleanup } = freshNetwork();
    try {
      expect(
        recordInferenceUsage(network, { userId: "u", kind: "chat", provider: "ollama", providerCostMicros: 0, requestId: "r0" }),
      ).toMatchObject({ recorded: false, reason: "zero_cost" });
      expect(network.ledger.transactions()).toHaveLength(0);

      // exhaust the trial credit, then a charge larger than the remaining balance is not recorded
      ensureTrialCredit(network, "broke-user");
      network.ledger.setLimits({ maxChargeMicros: usdToMicros(10) });
      const first = recordInferenceUsage(network, {
        userId: "broke-user",
        kind: "image",
        provider: "replicate",
        providerCostMicros: usdToMicros(5),
        requestId: "big-1",
      });
      // trial credit ($1) cannot cover a $6.50 charge and the trial top-up is idempotent
      expect(first.recorded).toBe(false);
      expect(first.reason).toContain("insufficient funds");
      expect(network.ledger.balanceOf(userAccount("broke-user"))).toBe(usdToMicros(1));
      expect(network.ledger.snapshot().pending.unsettledUsageCount).toBe(0);
    } finally {
      cleanup();
    }
  });
});
