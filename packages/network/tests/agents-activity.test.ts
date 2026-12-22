import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MinditNetwork, usdToMicros } from "../src";

const dirs: string[] = [];
async function freshNetwork() {
  const dir = await mkdtemp(join(tmpdir(), "mindit-agents-"));
  dirs.push(dir);
  return new MinditNetwork({ dataDir: dir, loraRunner: null });
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("activity log", () => {
  it("is append-only, hash-linked and verifies", async () => {
    const network = await freshNetwork();
    network.registerAgent({ name: "atlas", budgetUsd: 0.5 });
    network.registerAgent({ name: "hermes", budgetUsd: 0.5 });
    const events = network.activity.list();
    expect(events.map((event) => event.type)).toEqual(["agent.registered", "agent.registered"]);
    expect(network.activity.verify()).toEqual({ ok: true, events: 2 });
    expect(events[0]?.prev).toBe(events[1]?.hash);
    expect(events[0]?.origin).toBe("simulated");
    expect(network.activity.list({ origin: "simulated" })).toHaveLength(2);
  });
});

describe("sandbox agents", () => {
  it("registers with a bounded budget, debits the ledger and pays a creator share", async () => {
    const network = await freshNetwork();
    const base = await network.registerBaseModel({
      id: "community",
      baseModel: "community/model",
      owner: "ada",
      architecture: { type: "tiny-lm", parameters: 1 },
    });
    const agent = network.registerAgent({ name: "atlas", modelKey: base.model.key, budgetUsd: 0.5, owner: "tester" });
    expect(agent).toMatchObject({ status: "active", islandId: "family:community", simulated: true, budget: { limitMicros: 500_000, spentMicros: 0 } });
    expect(network.ledger.balanceOf(`user:agent:${agent.id}`)).toBe(500_000);

    expect(() => network.registerAgent({ name: "atlas" })).toThrow("already exists");
    expect(() => network.registerAgent({ name: "too-rich", budgetUsd: 50 })).toThrow("between $0.01 and $5.00");
    expect(() => network.registerAgent({ name: "ghost", modelKey: "missing@0.1.0" })).toThrow("unknown model version");

    const { agent: after, task } = network.runAgentTask(agent.id, { kind: "inference", title: "summarise pda notes", costMicros: 500 });
    expect(task).toMatchObject({ status: "completed", costMicros: 500, simulated: true });
    expect(after.budget.spentMicros).toBe(500);
    expect(after.tasksCompleted).toBe(1);
    // 20% creator share of the 500 µ$ charge goes to the model owner
    expect(network.ledger.balanceOf("creator:community@0.1.0")).toBe(100);
    expect(network.ledger.balanceOf(`user:agent:${agent.id}`)).toBe(500_000 - 500);
    expect(network.activity.list({ type: "agent.task.completed" })[0]).toMatchObject({ origin: "simulated", target: { kind: "model", id: base.model.key } });
  });

  it("goes dormant when the budget is exhausted and can be reactivated", async () => {
    const network = await freshNetwork();
    const agent = network.registerAgent({ name: "tiny-budget", budgetUsd: 0.01 });
    const { agent: dormant, task } = network.runAgentTask(agent.id, { kind: "inference", title: "expensive thought", costMicros: usdToMicros(0.02) });
    expect(task.status).toBe("failed");
    expect(task.error).toContain("budget exhausted");
    expect(dormant.status).toBe("dormant");
    expect(dormant.tasksFailed).toBe(1);
    expect(() => network.runAgentTask(agent.id, { kind: "maintenance", title: "tidy" })).toThrow("dormant");
    expect(network.activity.list({ type: "agent.dormant" })[0]?.origin).toBe("simulated");

    const awake = network.reactivateAgent(agent.id);
    expect(awake.status).toBe("active");
    const maintenance = network.runAgentTask(agent.id, { kind: "maintenance", title: "tidy the index" });
    expect(maintenance.task.status).toBe("completed");
    expect(maintenance.task.costMicros).toBe(0);
  });

  it("runs contribution tasks through the real contribution lifecycle", async () => {
    const network = await freshNetwork();
    const agent = network.registerAgent({ name: "scribe", role: "writer", budgetUsd: 0.1 });
    const ok = network.runAgentTask(agent.id, {
      kind: "contribution",
      title: "note on blockhashes",
      note: "scribe observation: a solana transaction message embeds a recent blockhash that expires quickly.",
    });
    expect(ok.task.status).toBe("completed");
    expect(ok.task.result).toContain("validated");
    expect(network.contributions.list()[0]).toMatchObject({ status: "validated", author: "agent:scribe" });
    // a second identical submission is rejected by the duplicate check
    const dup = network.runAgentTask(agent.id, {
      kind: "contribution",
      title: "duplicate",
      note: "scribe observation: a solana transaction message embeds a recent blockhash that expires quickly.",
    });
    expect(dup.task.status).toBe("failed");
    expect(dup.task.error).toContain("already been submitted");
  });

  it("surfaces agents and activity in the snapshot", async () => {
    const network = await freshNetwork();
    network.registerAgent({ name: "snap", budgetUsd: 0.1 });
    const snapshot = await network.snapshot();
    expect(snapshot.agents).toHaveLength(1);
    expect(snapshot.activity.length).toBeGreaterThan(0);
    expect(snapshot.activityIntegrity.ok).toBe(true);
    expect(snapshot.servers).toEqual([]);
  });
});

const FAKE_SERVER = `
import json, sys, http.server
port = int(sys.argv[sys.argv.index("--port") + 1])
class H(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        body = json.dumps({"ok": True}).encode()
        self.send_response(200); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)
http.server.HTTPServer(("127.0.0.1", port), H).serve_forever()
`;

describe("lora inference serving manager", () => {
  it("is unavailable without the python runner and refuses to start", async () => {
    const network = await freshNetwork();
    expect(network.servers.available()).toBe(false);
    await expect(network.startInferenceServer("anything@0.1.0")).rejects.toThrow("local Python runner");
  });

  it("materialises adapter files from the vault, starts a server and stops it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mindit-serve-"));
    dirs.push(dir);
    await writeFile(join(dir, "lora_server.py"), FAKE_SERVER);
    await writeFile(join(dir, "lora_runner.py"), "# placeholder runner next to the fake server\n");
    const network = new MinditNetwork({
      dataDir: join(dir, "data"),
      loraRunner: { pythonPath: "python3", scriptPath: join(dir, "lora_runner.py"), timeoutMs: 20_000 },
    });
    expect(network.servers.available()).toBe(true);

    const adapter = await network.vault.putFile(join(dir, "lora_runner.py"), {
      name: "spec1.lora.adapter.safetensors",
      tags: ["adapter", "lora", "safetensors"],
    });
    const config = await network.vault.putText('{"r": 8, "lora_alpha": 16}', {
      name: "spec1.lora.adapter_config.json",
      tags: ["adapter", "lora", "config"],
    });
    const base = await network.registerBaseModel({
      id: "smol",
      baseModel: "HuggingFaceTB/SmolLM2-135M-Instruct@abcdef1234",
      architecture: { type: "LlamaForCausalLM", parameters: 1 },
    });
    const child = network.registerModelVersion({
      id: "smol-lora",
      kind: "adapter",
      parentKey: base.model.key,
      baseModel: "HuggingFaceTB/SmolLM2-135M-Instruct@abcdef1234",
      baseHash: base.model.baseHash,
      adapterCid: adapter.cid,
      artifactCids: [adapter.cid, config.cid],
      architecture: { type: "LlamaForCausalLM", parameters: 128 },
    });
    await network.verifyModel(child.model.key);

    const server = await network.startInferenceServer(child.model.key);
    try {
      expect(server.status).toBe("running");
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
      expect(network.findInferenceServer(child.model.key)?.modelKey).toBe(child.model.key);
      expect((await fetch(`${server.url}/health`)).ok).toBe(true);
    } finally {
      const stopped = await network.stopInferenceServer(child.model.key);
      expect(stopped?.status).toBe("stopped");
      expect(network.findInferenceServer(child.model.key)).toBeUndefined();
    }
  });

  it("rejects models without an adapter", async () => {
    const network = await freshNetwork();
    const base = await network.registerBaseModel({ id: "plain", baseModel: "x/y", architecture: { type: "x", parameters: 1 } });
    // runner unavailable is checked first; use a direct manager with a runner to hit the adapter check
    const dir = await mkdtemp(join(tmpdir(), "mindit-serve2-"));
    dirs.push(dir);
    await writeFile(join(dir, "lora_server.py"), FAKE_SERVER);
    await writeFile(join(dir, "lora_runner.py"), "# placeholder\n");
    const net2 = new MinditNetwork({
      dataDir: join(dir, "data"),
      loraRunner: { pythonPath: "python3", scriptPath: join(dir, "lora_runner.py"), timeoutMs: 20_000 },
      vaultQuotaBytes: undefined,
    });
    const b2 = await net2.registerBaseModel({ id: "plain", baseModel: "x/y", architecture: { type: "x", parameters: 1 } });
    await expect(net2.startInferenceServer(b2.model.key)).rejects.toThrow("no adapter artifact");
    void base;
  });
});
