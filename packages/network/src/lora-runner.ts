import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface LoraRunnerConfig {
  pythonPath: string;
  scriptPath: string;
  timeoutMs?: number;
  hfHome?: string;
}

export interface LoraJobInput {
  baseModel: string;
  trainTexts: string[];
  evalTexts: string[];
  outputDir: string;
  seed: number;
  hyperparameters: Record<string, unknown>;
}

export interface LoraResult {
  format: string;
  engine: string;
  versions?: Record<string, string>;
  device?: string;
  baseModel: string;
  seed: number;
  hyperparameters: Record<string, unknown>;
  trainSamples: number;
  evalSamples: number;
  steps: number;
  trainableParameters: number;
  totalParameters: number;
  metrics: {
    before: { loss: number; perplexity: number; accuracy: number; samples: number };
    after: { loss: number; perplexity: number; accuracy: number; samples: number };
    improved: boolean;
  };
  history?: unknown[];
  durationMs: number;
  adapterDir: string;
}

function findRepoRoot(): string {
  let current = process.cwd();
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, "python", "lora_runner.py"))) return current;
    if (existsSync(join(current, "pnpm-workspace.yaml"))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return process.cwd();
}

let cachedDetection: { key: string; config: LoraRunnerConfig | null } | null = null;

/**
 * finds the local Python LoRA runner. returns null when the venv or the
 * torch/transformers/peft imports are unavailable, so experiments can fall
 * back to the clearly-labeled simulated runner.
 *
 * env:
 *   MINDIT_LORA_RUNNER=off        disable the real runner explicitly
 *   MINDIT_PYTHON=/path/python    override interpreter
 *   MINDIT_LORA_SCRIPT=/path.py   override script
 *   MINDIT_HF_HOME=/path          HF cache dir passed as HF_HOME
 */
export function detectLoraRunner(env: Record<string, string | undefined> = process.env): LoraRunnerConfig | null {
  if (env.MINDIT_LORA_RUNNER === "off" || env.MINDIT_LORA_RUNNER === "0") return null;
  const root = env.MINDIT_REPO_ROOT ? resolve(env.MINDIT_REPO_ROOT) : findRepoRoot();
  const scriptPath = env.MINDIT_LORA_SCRIPT ? resolve(env.MINDIT_LORA_SCRIPT) : join(root, "python", "lora_runner.py");
  const candidates = [env.MINDIT_PYTHON, join(root, ".venv", "bin", "python"), join(root, ".venv", "bin", "python3")].filter(
    (value): value is string => Boolean(value),
  );
  const pythonPath = candidates.find((candidate) => existsSync(candidate));
  if (!pythonPath || !existsSync(scriptPath)) return null;

  const key = `${pythonPath}|${scriptPath}|${env.MINDIT_HF_HOME ?? ""}`;
  if (cachedDetection?.key === key) return cachedDetection.config;

  const probe = spawnSync(pythonPath, ["-c", "import torch, transformers, peft; print('ok')"], {
    encoding: "utf8",
    timeout: 25_000,
    env: { ...process.env, ...(env.MINDIT_HF_HOME ? { HF_HOME: env.MINDIT_HF_HOME } : {}) },
  });
  const ok = probe.status === 0 && probe.stdout.includes("ok");
  const config = ok ? { pythonPath, scriptPath, timeoutMs: 15 * 60_000, hfHome: env.MINDIT_HF_HOME } : null;
  cachedDetection = { key, config };
  return config;
}

export function resetLoraRunnerDetection(): void {
  cachedDetection = null;
}

/**
 * runs the Python PEFT runner on a real open-weight model. streams log lines to
 * onLog and returns the parsed result.json. throws on non-zero exit.
 */
export async function runLoraJob(
  job: LoraJobInput,
  config: LoraRunnerConfig,
  onLog: (line: string) => void,
): Promise<LoraResult> {
  mkdirSync(job.outputDir, { recursive: true });
  const trainFile = join(job.outputDir, "train.jsonl");
  const evalFile = join(job.outputDir, "eval.jsonl");
  writeFileSync(trainFile, job.trainTexts.map((text) => JSON.stringify({ text })).join("\n") + "\n");
  writeFileSync(evalFile, job.evalTexts.map((text) => JSON.stringify({ text })).join("\n") + "\n");

  const jobFile = join(job.outputDir, "job.json");
  writeFileSync(
    jobFile,
    JSON.stringify(
      {
        baseModel: job.baseModel,
        trainFile,
        evalFile,
        outputDir: job.outputDir,
        seed: job.seed,
        hyperparameters: job.hyperparameters,
      },
      null,
      2,
    ),
  );

  return new Promise<LoraResult>((resolvePromise, rejectPromise) => {
    const child = spawn(config.pythonPath, [config.scriptPath, "--job", jobFile], {
      env: {
        ...process.env,
        ...(config.hfHome ? { HF_HOME: config.hfHome } : {}),
        PYTHONUNBUFFERED: "1",
        TOKENIZERS_PARALLELISM: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      rejectPromise(new Error(`lora runner timed out after ${Math.round((config.timeoutMs ?? 900_000) / 1000)}s`));
    }, config.timeoutMs ?? 15 * 60_000);

    const handle = (chunk: Buffer, isError: boolean) => {
      const text = chunk.toString("utf8");
      if (isError) stderr += text;
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.replace(/\r/g, "").trim();
        if (!line) continue;
        // tqdm / weight-loading progress bars are noisy; keep only meaningful lines
        if (!isError && (line.includes("Loading weights") || line.startsWith("Warning: You are sending"))) continue;
        onLog(line.slice(0, 400));
      }
    };

    child.stdout.on("data", (chunk: Buffer) => handle(chunk, false));
    child.stderr.on("data", (chunk: Buffer) => handle(chunk, true));

    child.on("error", (error) => {
      clearTimeout(timer);
      rejectPromise(new Error(`could not start lora runner: ${error.message}`));
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        const tail = stderr.trim().split(/\r?\n/).slice(-4).join(" | ");
        rejectPromise(new Error(`lora runner exited with ${code}${tail ? `: ${tail}` : ""}`));
        return;
      }
      try {
        const result = JSON.parse(readFileSync(join(job.outputDir, "result.json"), "utf8")) as LoraResult;
        resolvePromise(result);
      } catch (error) {
        rejectPromise(new Error(`could not read lora result: ${error instanceof Error ? error.message : "parse error"}`));
      }
    });
  });
}
