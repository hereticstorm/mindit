import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MinditNetwork, runDemo } from "@mindit/network";
import { buildWorldProjection, worldSeedFrom } from "../src/lib/world";

describe("rookery world projection", () => {
  it("projects real mindit state into islands, settlements and edges", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mindit-world-"));
    try {
      await runDemo({ dataDir: join(dir, "demo"), reset: true, loraRunner: null });
      const network = new MinditNetwork({ dataDir: join(dir, "demo"), loraRunner: null });
      const snapshot = await network.snapshot();
      const world = buildWorldProjection(snapshot);

      expect(world.islands).toHaveLength(1);
      expect(world.islands[0]).toMatchObject({ id: "family:mindit-tiny", kind: "family", models: expect.any(Array), agents: expect.any(Array) });
      expect(world.islands[0]!.models).toHaveLength(2);
      expect(world.islands[0]!.agents).toHaveLength(2);
      expect(world.islands[0]!.seed).toBe(worldSeedFrom("family:mindit-tiny"));

      // every model version and every sandbox agent is a settlement
      expect(world.settlements).toHaveLength(snapshot.models.length + snapshot.agents.length);
      const agentSettlements = world.settlements.filter((item) => item.kind === "agent");
      expect(agentSettlements).toHaveLength(2);
      expect(agentSettlements.every((item) => item.simulated === true && item.islandId === "family:mindit-tiny")).toBe(true);
      const modelSettlement = world.settlements.find((item) => item.id === "model:mindit-tiny-tiny-ft@0.1.0");
      expect(modelSettlement).toMatchObject({ kind: "model", modelKind: "finetune", serving: false });

      // lineage, agent bindings and activity flows come from the real registry / activity log
      const lineage = world.edges.filter((edge) => edge.type === "lineage");
      expect(lineage).toEqual([
        expect.objectContaining({ from: "model:mindit-tiny@0.1.0", to: "model:mindit-tiny-tiny-ft@0.1.0", simulated: false }),
      ]);
      expect(world.edges.filter((edge) => edge.type === "binding")).toHaveLength(2);
      const activityEdges = world.edges.filter((edge) => edge.type === "activity");
      expect(activityEdges.length).toBeGreaterThan(0);
      expect(activityEdges.some((edge) => edge.to === "model:mindit-tiny-tiny-ft@0.1.0")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("puts unbound agents on their own community island", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mindit-world2-"));
    try {
      const network = new MinditNetwork({ dataDir: dir, loraRunner: null });
      network.registerAgent({ name: "nomad", budgetUsd: 0.1 });
      const world = buildWorldProjection(await network.snapshot());
      expect(world.islands.map((island) => island.id)).toEqual(["community:free-agents"]);
      expect(world.settlements).toHaveLength(1);
      expect(world.edges).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
