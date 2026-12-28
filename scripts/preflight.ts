#!/usr/bin/env tsx
/**
 * mindit production preflight.
 *
 *   pnpm preflight                          # loads .env.production (or .env) from the repo root
 *   pnpm preflight --env-file=.env.prod     # explicit env file
 *   pnpm preflight --strict                 # warnings fail too
 *   pnpm preflight --json                   # machine-readable result
 *
 * Real environment variables always win over values from the file. Exit code is
 * 0 when the config is deployable, 1 otherwise.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runPreflight } from "../apps/web/src/lib/preflight";

interface Args {
  envFile?: string;
  strict: boolean;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { strict: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--strict") args.strict = true;
    else if (arg === "--json") args.json = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg.startsWith("--env-file="))
      args.envFile = arg.slice("--env-file=".length);
    else if (arg === "--env-file") {
      const next = argv[i + 1];
      if (!next) throw new Error("--env-file needs a path");
      args.envFile = next;
      i += 1;
    } else if (arg.startsWith("--env="))
      args.envFile = arg.slice("--env=".length);
    else if (arg === "--env") {
      const next = argv[i + 1];
      if (!next) throw new Error("--env needs a path");
      args.envFile = next;
      i += 1;
    } else if (arg === "--") {
      // pnpm passes a literal "--" through: ignore it
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return args;
}

function parseEnvFile(content: string): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(
      line,
    );
    if (!match) continue;
    const key = match[1]!;
    let value = match[2]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      const comment = value.indexOf(" #");
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    pairs.push([key, value.replace(/\\n/g, "\n")]);
  }
  return pairs;
}

const HELP = `mindit preflight — check a production configuration before deploying

usage:
  pnpm preflight [--env-file=<path>] [--strict] [--json]

options:
  --env-file=<path>  env file to read (default: .env.production if present, else .env)
  --strict           fail on warnings too
  --json             print the result as JSON
  --help             show this help

real environment variables override values from the env file.
checks: MINDIT_ENV, https app URL + domain, secure cookies, USDC cluster/mint
match, mainnet gate, treasury address, trial credit, lab lock, provider keys,
pricing/markup, data dir, anchor mirror, env file permissions.`;

function main(): number {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      `preflight: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 2;
  }
  if (args.help) {
    console.log(HELP);
    return 0;
  }

  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const env: Record<string, string | undefined> = { ...process.env };

  let files: string[] = [];
  if (args.envFile) {
    files = [resolve(process.cwd(), args.envFile)];
    if (!existsSync(files[0]!)) {
      console.error(`preflight: env file not found: ${files[0]}`);
      return 2;
    }
  } else {
    const candidates = [".env.production", ".env.local", ".env"].map((name) =>
      join(repoRoot, name),
    );
    const found = candidates.find((file) => existsSync(file));
    if (found) files = [found];
  }

  let envFileMode: number | undefined;
  for (const file of files) {
    // real env wins; first file loaded wins over later files
    if (envFileMode === undefined) envFileMode = statSync(file).mode;
    for (const [key, value] of parseEnvFile(readFileSync(file, "utf8"))) {
      if (env[key] === undefined) env[key] = value;
    }
  }

  const result = runPreflight(env, { strict: args.strict, envFileMode });
  if (args.json) {
    console.log(JSON.stringify({ envFiles: files, ...result }, null, 2));
  } else {
    console.log("mindit preflight — production readiness\n");
    console.log(
      files.length
        ? `env file: ${files.join(", ")}`
        : "env file: none found (using the process environment)",
    );
    if (envFileMode !== undefined)
      console.log(
        `env file mode: ${(envFileMode & 0o777).toString(8).padStart(3, "0")}`,
      );
    console.log("");
    for (const entry of result.entries) {
      const label =
        entry.level === "ok"
          ? "ok   "
          : entry.level === "warn"
            ? "warn "
            : "ERROR";
      console.log(`${label} ${entry.code.padEnd(18)} ${entry.message}`);
    }
    console.log("");
    const strictNote = result.strict ? " (strict: warnings fail too)" : "";
    if (result.ok) {
      console.log(
        `ready: ${result.passed} checks passed, ${result.warnings} warning(s)${strictNote}.`,
      );
    } else if (result.errors > 0) {
      console.log(
        `not ready: ${result.errors} error(s), ${result.warnings} warning(s)${strictNote} — fix the errors before deploying.`,
      );
    } else {
      console.log(
        `not ready: 0 errors but ${result.warnings} warning(s) and --strict is on${strictNote}.`,
      );
    }
  }
  return result.ok ? 0 : 1;
}

process.exit(main());
