import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { MinditNetwork, runDemo, type DemoReport } from "@mindit/network";

const GLOBAL_KEY = "__minditNetwork__";

function findRepoRoot(): string {
  let current = process.cwd();
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return process.cwd();
}

export function networkDataDir(): string {
  const root = findRepoRoot();
  const configured = process.env.MINDIT_DATA_DIR;
  if (!configured) return join(root, ".mindit");
  return configured.startsWith("/") ? configured : resolve(root, configured);
}

/**
 * one shared MinditNetwork per server process. the services keep their state in
 * memory and persist every mutation to files under MINDIT_DATA_DIR.
 */
export function getNetwork(): MinditNetwork {
  const store = globalThis as unknown as Record<string, MinditNetwork | undefined>;
  if (!store[GLOBAL_KEY]) {
    store[GLOBAL_KEY] = new MinditNetwork({ dataDir: networkDataDir() });
  }
  return store[GLOBAL_KEY]!;
}

/** wipe the data dir, run the full demo journey and swap in a fresh instance. */
export async function runNetworkDemo(): Promise<DemoReport> {
  const dataDir = networkDataDir();
  const report = await runDemo({ dataDir, reset: true });
  const store = globalThis as unknown as Record<string, MinditNetwork | undefined>;
  store[GLOBAL_KEY] = new MinditNetwork({ dataDir });
  return report;
}
