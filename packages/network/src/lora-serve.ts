import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import type { Vault } from "@mindit/vault";
import type { ModelRegistry } from "./genome";
import type { LoraRunnerConfig } from "./lora-runner";

export type LoraServerStatus = "starting" | "running" | "stopped" | "failed";

export interface LoraServerInfo {
  modelKey: string;
  status: LoraServerStatus;
  port?: number;
  /** OpenAI-compatible base url, e.g. http://127.0.0.1:PORT/v1 */
  url?: string;
  pid?: number;
  startedAt: string;
  lastError?: string;
}

interface ServerEntry {
  info: LoraServerInfo;
  process?: ChildProcess;
  logs: string[];
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      server.close(() => resolve(port));
    });
  });
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

/**
 * starts/stops local LoRA inference servers (python/lora_server.py) for
 * registered adapter model versions. One process per model key, 127.0.0.1 only.
 * The adapter is materialised from the vault into <dataDir>/serve/<model>/adapter.
 */
export class LoraServeManager {
  private readonly entries = new Map<string, ServerEntry>();
  private readonly runner: LoraRunnerConfig | null;
  private readonly serverScript: string | null;

  constructor(
    private readonly deps: { vault: Vault; registry: ModelRegistry; dataDir: string; runner?: LoraRunnerConfig | null },
  ) {
    this.runner = deps.runner ?? null;
    this.serverScript = this.runner ? join(dirname(this.runner.scriptPath), "lora_server.py") : null;
  }

  /** true when python + lora_server.py are present. */
  available(): boolean {
    return Boolean(this.runner && this.serverScript && existsSync(this.serverScript));
  }

  list(): LoraServerInfo[] {
    return [...this.entries.values()].map((entry) => ({ ...entry.info }));
  }

  get(modelKey: string): LoraServerInfo | null {
    const entry = this.entries.get(modelKey);
    return entry ? { ...entry.info } : null;
  }

  /** the running server for a model key, if any (used by /api/chat). */
  findRunning(modelKey: string): LoraServerInfo | undefined {
    const entry = this.entries.get(modelKey);
    return entry && entry.info.status === "running" ? { ...entry.info } : undefined;
  }

  async start(modelKey: string): Promise<LoraServerInfo> {
    if (!this.available() || !this.runner || !this.serverScript) {
      throw new Error("LoRA serving needs the local Python runner (.venv + python/requirements.txt)");
    }
    const existing = this.entries.get(modelKey);
    if (existing && existing.info.status === "running") return { ...existing.info };
    if (existing && existing.info.status === "starting") throw new Error("this model is already starting");

    const model = this.deps.registry.get(modelKey);
    if (!model.adapterCid) throw new Error(`${modelKey} has no adapter artifact to serve`);
    const baseModel = (model.baseModel ?? "").split("@")[0];
    if (!baseModel || baseModel === model.id) throw new Error(`${modelKey} has no base model reference to serve with`);

    // materialise adapter files from the vault
    const adapterMeta = await this.deps.vault.stat(model.adapterCid);
    const artifacts = await this.deps.vault.list();
    const configName = adapterMeta.name.replace(/\.lora\.adapter\.safetensors$/, ".lora.adapter_config.json");
    const configArtifact =
      artifacts.find((item) => item.name === configName) ??
      artifacts.find((item) => item.tags.includes("lora") && item.tags.includes("config") && item.name.startsWith(configName.split(".")[0] ?? "__none__"));
    if (!configArtifact) {
      throw new Error("adapter_config.json artifact not found in the vault for this model");
    }

    const adapterDir = join(this.deps.dataDir, "serve", slug(modelKey), "adapter");
    mkdirSync(adapterDir, { recursive: true });
    writeFileSync(join(adapterDir, "adapter_model.safetensors"), await this.deps.vault.readAll(model.adapterCid));
    writeFileSync(join(adapterDir, "adapter_config.json"), await this.deps.vault.readAll(configArtifact.cid));

    const port = await freePort();
    const entry: ServerEntry = {
      info: { modelKey, status: "starting", port, startedAt: new Date().toISOString() },
      logs: [],
    };
    this.entries.set(modelKey, entry);

    const child = spawn(
      this.runner.pythonPath,
      [this.serverScript, "--base-model", baseModel, "--adapter-dir", adapterDir, "--port", String(port), "--idle-timeout", "900"],
      {
        env: {
          ...process.env,
          ...(this.runner.hfHome ? { HF_HOME: this.runner.hfHome } : {}),
          PYTHONUNBUFFERED: "1",
          TOKENIZERS_PARALLELISM: "false",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    entry.process = child;
    entry.info.pid = child.pid;

    const log = (line: string) => {
      entry.logs.push(line);
      if (entry.logs.length > 80) entry.logs.shift();
    };
    const handle = (chunk: Buffer) => {
      for (const raw of chunk.toString("utf8").split(/\r?\n/)) {
        const line = raw.trim();
        if (line && !line.includes("Loading weights")) log(line);
      }
    };
    child.stdout?.on("data", handle);
    child.stderr?.on("data", handle);
    child.on("exit", (code) => {
      if (entry.info.status !== "stopped") {
        entry.info.status = "failed";
        entry.info.lastError = `server exited with code ${code}: ${entry.logs.slice(-2).join(" | ")}`;
      }
      entry.process = undefined;
    });

    const deadline = Date.now() + 180_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        entry.info.status = "failed";
        entry.info.lastError = `server exited early: ${entry.logs.slice(-3).join(" | ")}`;
        throw new Error(entry.info.lastError);
      }
      try {
        const response = await fetch(`http://127.0.0.1:${port}/health`);
        if (response.ok) {
          entry.info.status = "running";
          entry.info.url = `http://127.0.0.1:${port}/v1`;
          return { ...entry.info };
        }
      } catch {
        // not ready yet
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    child.kill("SIGKILL");
    entry.info.status = "failed";
    entry.info.lastError = "timed out waiting for the model server";
    throw new Error(entry.info.lastError);
  }

  async stop(modelKey: string): Promise<LoraServerInfo | null> {
    const entry = this.entries.get(modelKey);
    if (!entry) return null;
    const child = entry.process;
    entry.info.status = "stopped";
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => setTimeout(resolve, 800));
      if (child.exitCode === null) child.kill("SIGKILL");
    }
    entry.process = undefined;
    return { ...entry.info };
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.entries.keys()].map((key) => this.stop(key)));
  }
}
