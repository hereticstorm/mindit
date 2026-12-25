import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { NextConfig } from "next";

/**
 * Load the repo-root `.env` files into process.env before Next reads config.
 *
 * `cp .env.example .env` at the repo root is the documented setup, and scripts
 * (tsx) share that file, but Next runs with apps/web as its cwd and would only
 * look in apps/web. Real environment variables always win; values from the
 * root files fill in what is unset. apps/web/.env* files are still loaded by
 * Next afterwards.
 */
function findRepoRoot(start: string): string {
  let current = start;
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return start;
}

function loadRootEnv(): void {
  const root = findRepoRoot(process.cwd());
  const mode = process.env.NODE_ENV ?? "development";
  for (const name of [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`]) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    let content: string;
    try {
      content = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const key = match[1]!;
      if (process.env[key] !== undefined) continue;
      let value = match[2]!.trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      } else {
        const comment = value.indexOf(" #");
        if (comment >= 0) value = value.slice(0, comment).trim();
      }
      process.env[key] = value.replace(/\\n/g, "\n");
    }
  }
}

loadRootEnv();

const nextConfig: NextConfig = {
  transpilePackages: [
    "@mindit/llm-providers",
    "@mindit/image-providers",
    "@mindit/audio-providers",
    "@mindit/vault",
    "@mindit/ledger",
    "@mindit/network",
  ],
  poweredByHeader: false,
  serverExternalPackages: [],
};

export default nextConfig;
