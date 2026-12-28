/**
 * Production readiness checks for a mindit deployment.
 *
 * Pure function over an env map (no I/O, no network) so it can run on a laptop,
 * in CI, or inside the production container before going live. The CLI wrapper
 * is `scripts/preflight.ts` (`pnpm preflight`).
 *
 * It catches the mistakes that silently degrade a public deployment:
 * dev defaults left on, trial credit farmable while USDC top-ups are live, the
 * mainnet gate off, a devnet mint on mainnet (or vice versa), missing provider
 * keys that make images/audio fall back to demo placeholders, and unsafe
 * URLs/cookies.
 */

export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const DEVNET_USDC_MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** true when `value` is a base58-encoded 32-byte Solana address (public key). */
export function isValidSolanaAddress(value: string): boolean {
  const text = value.trim();
  if (text.length < 32 || text.length > 44) return false;
  const bytes: number[] = [];
  for (const char of text) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit < 0) return false;
    let carry = digit;
    for (let i = 0; i < bytes.length; i += 1) {
      carry += bytes[i]! * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const char of text) {
    if (char === "1") bytes.push(0);
    else break;
  }
  return bytes.length === 32;
}

export type PreflightLevel = "ok" | "warn" | "error";

export interface PreflightEntry {
  level: PreflightLevel;
  code: string;
  message: string;
}

export interface PreflightOptions {
  /** treat warnings as failures too */
  strict?: boolean;
  /** unix mode of the loaded env file (e.g. 0o644), if any */
  envFileMode?: number;
}

export interface PreflightResult {
  entries: PreflightEntry[];
  errors: number;
  warnings: number;
  passed: number;
  strict: boolean;
  /** true when there are no errors (and no warnings in strict mode) */
  ok: boolean;
}

type Env = Record<string, string | undefined>;

function safeUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "[::1]" ||
    h === "0.0.0.0"
  );
}

function numberOf(value: string, fallback: number): number {
  const text = value.trim();
  if (text === "") return fallback;
  return Number(text);
}

function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
}

export function runPreflight(
  env: Env,
  options: PreflightOptions = {},
): PreflightResult {
  const entries: PreflightEntry[] = [];
  const ok = (code: string, message: string) =>
    entries.push({ level: "ok", code, message });
  const warn = (code: string, message: string) =>
    entries.push({ level: "warn", code, message });
  const error = (code: string, message: string) =>
    entries.push({ level: "error", code, message });
  const get = (key: string): string => (env[key] ?? "").trim();

  // ── environment + public URL ────────────────────────────────────────────────
  const appEnv = get("MINDIT_ENV");
  if (appEnv === "production") ok("env", "MINDIT_ENV=production");
  else
    error(
      "env",
      `MINDIT_ENV must be "production" (got ${appEnv ? `"${appEnv}"` : "unset"})`,
    );

  const appUrlText = get("MINDIT_APP_URL");
  let appUrl: URL | null = null;
  if (!appUrlText) {
    error(
      "app_url",
      "MINDIT_APP_URL is unset; set it to your public https:// URL",
    );
  } else {
    const url = safeUrl(appUrlText);
    if (!url) {
      error("app_url", `MINDIT_APP_URL is not a valid URL: "${appUrlText}"`);
    } else if (url.protocol !== "https:") {
      error(
        "app_url",
        `MINDIT_APP_URL must use https:// in production (got ${url.protocol}//${url.host})`,
      );
    } else if (isLocalHost(hostOf(url))) {
      error(
        "app_url",
        `MINDIT_APP_URL points at localhost (${url.host}); use your public domain`,
      );
    } else {
      appUrl = url;
      ok("app_url", `public app URL ${appUrlText}`);
    }
  }

  const domain = get("MINDIT_DOMAIN").toLowerCase();
  if (domain) {
    const validDomain =
      /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
        domain,
      );
    if (!validDomain) {
      error(
        "domain",
        `MINDIT_DOMAIN="${domain}" is not a bare hostname (use e.g. mindit.example.com, no scheme or path)`,
      );
    } else if (appUrl && hostOf(appUrl) !== domain) {
      error(
        "domain",
        `MINDIT_APP_URL host "${hostOf(appUrl)}" does not match MINDIT_DOMAIN "${domain}" (Caddy serves MINDIT_DOMAIN)`,
      );
    } else {
      ok("domain", `public hostname ${domain}`);
    }
  }

  const cookieSetting = get("MINDIT_COOKIE_SECURE").toLowerCase();
  if (cookieSetting === "false") {
    error(
      "cookie_secure",
      "MINDIT_COOKIE_SECURE=false sends the session cookie over plain HTTP; unset it or set true",
    );
  } else if (cookieSetting && cookieSetting !== "true") {
    warn(
      "cookie_secure",
      `MINDIT_COOKIE_SECURE="${get("MINDIT_COOKIE_SECURE")}" is not true/false; leave it unset to follow MINDIT_APP_URL`,
    );
  } else if (cookieSetting === "true" || appUrlText.startsWith("https://")) {
    ok("cookie_secure", "session cookie is Secure (https)");
  } else {
    warn(
      "cookie_secure",
      "session cookie will not be Secure until MINDIT_APP_URL is https:// or MINDIT_COOKIE_SECURE=true",
    );
  }

  // ── USDC top-ups + Solana cluster ───────────────────────────────────────────
  const treasury = get("MINDIT_TREASURY_WALLET");
  const rpcUrl = get("MINDIT_SOLANA_RPC_URL");
  const mint = get("MINDIT_USDC_MINT");
  const cluster = get("MINDIT_SOLANA_CLUSTER") || "devnet";
  const enableMainnet = get("MINDIT_ENABLE_MAINNET") === "true";
  const paymentsFlag = get("MINDIT_PAYMENTS_ENABLED").toLowerCase();

  if (paymentsFlag && paymentsFlag !== "true" && paymentsFlag !== "false") {
    error(
      "payments",
      `MINDIT_PAYMENTS_ENABLED="${get("MINDIT_PAYMENTS_ENABLED")}" is not true/false; leave it unset to auto-enable when the wallet is configured`,
    );
  }

  let paymentsActive = false;
  if (!treasury && !rpcUrl && !mint && paymentsFlag !== "true") {
    warn(
      "payments",
      "USDC top-ups are disabled (MINDIT_TREASURY_WALLET is unset); users only get trial/simulated credit",
    );
  } else if (paymentsFlag === "false") {
    warn(
      "payments",
      "USDC top-ups are disabled by MINDIT_PAYMENTS_ENABLED=false",
    );
  } else {
    let configured = true;
    const missing = [
      !treasury && "MINDIT_TREASURY_WALLET",
      !rpcUrl && "MINDIT_SOLANA_RPC_URL",
      !mint && "MINDIT_USDC_MINT",
    ].filter((item): item is string => Boolean(item));
    if (missing.length > 0) {
      error(
        "payments",
        `USDC top-ups need ${missing.join(", ")} (or unset all of them to disable top-ups)`,
      );
      configured = false;
    }

    const knownClusters = ["mainnet-beta", "devnet", "testnet", "localnet"];
    if (!knownClusters.includes(cluster)) {
      error(
        "solana_cluster",
        `MINDIT_SOLANA_CLUSTER="${cluster}" is not one of ${knownClusters.join(", ")}`,
      );
      configured = false;
    }

    if (cluster === "mainnet-beta" && !enableMainnet) {
      error(
        "mainnet_gate",
        "MINDIT_SOLANA_CLUSTER=mainnet-beta without MINDIT_ENABLE_MAINNET=true: the app would silently disable USDC top-ups. Set the gate only when you are ready for mainnet.",
      );
      configured = false;
    }
    if (enableMainnet && cluster !== "mainnet-beta") {
      warn(
        "mainnet_gate",
        `MINDIT_ENABLE_MAINNET=true but MINDIT_SOLANA_CLUSTER=${cluster}; the gate has no effect on this cluster`,
      );
    }

    if (treasury) {
      if (!isValidSolanaAddress(treasury)) {
        error(
          "treasury_wallet",
          "MINDIT_TREASURY_WALLET is not a valid Solana address (base58, 32 bytes)",
        );
        configured = false;
      } else {
        ok(
          "treasury_wallet",
          `treasury wallet ${treasury.slice(0, 4)}…${treasury.slice(-4)}`,
        );
      }
    }

    if (mint) {
      if (!isValidSolanaAddress(mint)) {
        error(
          "usdc_mint",
          "MINDIT_USDC_MINT is not a valid Solana address (base58, 32 bytes)",
        );
        configured = false;
      } else if (cluster === "mainnet-beta" && mint === DEVNET_USDC_MINT) {
        error(
          "usdc_mint",
          "MINDIT_USDC_MINT is the DEVNET USDC mint on mainnet-beta — users would pay worthless test tokens",
        );
        configured = false;
      } else if (cluster === "devnet" && mint === MAINNET_USDC_MINT) {
        error(
          "usdc_mint",
          "MINDIT_USDC_MINT is the MAINNET USDC mint on devnet — you would accept real USDC you cannot verify as devnet USDC",
        );
        configured = false;
      } else if (cluster === "mainnet-beta" && mint !== MAINNET_USDC_MINT) {
        warn(
          "usdc_mint",
          "MINDIT_USDC_MINT is not the canonical mainnet USDC mint — double-check it",
        );
      } else if (cluster === "devnet" && mint !== DEVNET_USDC_MINT) {
        warn(
          "usdc_mint",
          "MINDIT_USDC_MINT is not the canonical devnet USDC mint — double-check it",
        );
      } else {
        ok("usdc_mint", `USDC mint matches ${cluster}`);
      }
    }

    if (rpcUrl) {
      const url = safeUrl(rpcUrl);
      if (!url) {
        error("solana_rpc", "MINDIT_SOLANA_RPC_URL is not a valid URL");
        configured = false;
      } else {
        const local = isLocalHost(hostOf(url));
        if (url.protocol !== "https:" && !(local && cluster === "localnet")) {
          error(
            "solana_rpc",
            `MINDIT_SOLANA_RPC_URL must be https:// for ${cluster} (plain http is only allowed on localnet/localhost)`,
          );
          configured = false;
        } else {
          if (
            url.protocol === "https:" &&
            /api\.(mainnet-beta|devnet)\.solana\.com$/i.test(hostOf(url))
          ) {
            warn(
              "solana_rpc",
              "public api.mainnet-beta/api.devnet RPC is heavily rate-limited; use a dedicated RPC provider for real traffic",
            );
          }
          ok("solana_rpc", `Solana RPC ${url.origin}`);
        }
      }
    }

    const decimals = get("MINDIT_USDC_DECIMALS");
    if (decimals && decimals !== "6") {
      error(
        "usdc_decimals",
        "USDC has 6 decimals; MINDIT_USDC_DECIMALS must be 6 (top-ups are disabled otherwise)",
      );
      configured = false;
    }

    const minTopUp = numberOf(get("MINDIT_USDC_MIN_TOPUP_USD"), 1);
    const maxTopUp = numberOf(get("MINDIT_MAX_TOPUP_USDC"), 50);
    if (!Number.isFinite(minTopUp) || minTopUp <= 0) {
      error(
        "topup_bounds",
        "MINDIT_USDC_MIN_TOPUP_USD must be a positive number (USDC)",
      );
      configured = false;
    }
    if (!Number.isFinite(maxTopUp) || maxTopUp <= 0) {
      error(
        "topup_bounds",
        "MINDIT_MAX_TOPUP_USDC must be a positive number (USDC)",
      );
      configured = false;
    } else if (Number.isFinite(minTopUp) && minTopUp > maxTopUp) {
      error(
        "topup_bounds",
        `MINDIT_USDC_MIN_TOPUP_USD (${minTopUp}) is greater than MINDIT_MAX_TOPUP_USDC (${maxTopUp}); top-ups are disabled`,
      );
      configured = false;
    } else if (maxTopUp > 50) {
      warn(
        "topup_bounds",
        `MINDIT_MAX_TOPUP_USDC=${maxTopUp} exceeds the ledger per-top-up cap of $50; larger requests are rejected`,
      );
    } else if (Number.isFinite(minTopUp)) {
      ok("topup_bounds", `top-up range $${minTopUp} – $${maxTopUp}`);
    }

    const ttlRaw = get("MINDIT_PAYMENT_TTL_SECONDS");
    if (ttlRaw) {
      const ttl = Number(ttlRaw);
      if (!Number.isFinite(ttl) || ttl < 60) {
        error(
          "payment_ttl",
          "MINDIT_PAYMENT_TTL_SECONDS must be a number >= 60",
        );
        configured = false;
      } else {
        ok(
          "payment_ttl",
          `payment intents expire after ${ttl}s (late confirmations still settle)`,
        );
      }
    }

    paymentsActive = configured && Boolean(treasury && rpcUrl && mint);
    if (paymentsActive) ok("payments", `USDC top-ups enabled on ${cluster}`);
  }

  // ── trial credit + lab lock ────────────────────────────────────────────────
  const trialRaw = env.MINDIT_TRIAL_CREDIT_USD;
  const trial =
    trialRaw === undefined || trialRaw.trim() === "" ? 1 : Number(trialRaw);
  if (!Number.isFinite(trial) || trial < 0) {
    error(
      "trial_credit",
      "MINDIT_TRIAL_CREDIT_USD must be a non-negative number",
    );
  } else if (trial === 0) {
    ok("trial_credit", "trial credit disabled (MINDIT_TRIAL_CREDIT_USD=0)");
  } else if (paymentsActive) {
    error(
      "trial_credit",
      `MINDIT_TRIAL_CREDIT_USD=${trial} grants simulated free credit to every new browser session while USDC top-ups are live — set it to 0 before accepting USDC`,
    );
  } else {
    warn(
      "trial_credit",
      `MINDIT_TRIAL_CREDIT_USD=${trial} (simulated trial credit; set 0 when selling real USDC credit)`,
    );
  }

  const labWrites = get("MINDIT_LAB_WRITES").toLowerCase();
  if (labWrites === "true") {
    if (paymentsActive) {
      error(
        "lab_writes",
        "MINDIT_LAB_WRITES=true unlocks simulated top-up/reset endpoints while USDC credit is live — unset it or set false",
      );
    } else {
      warn(
        "lab_writes",
        "MINDIT_LAB_WRITES=true leaves the network lab's simulated write/reset endpoints open; set false for a public deployment",
      );
    }
  } else if (labWrites && labWrites !== "false") {
    warn(
      "lab_writes",
      `MINDIT_LAB_WRITES="${get("MINDIT_LAB_WRITES")}" is not true/false; treating it as locked`,
    );
  } else if (labWrites === "false") {
    ok(
      "lab_writes",
      "network lab simulation writes are locked (MINDIT_LAB_WRITES=false)",
    );
  } else if (paymentsActive) {
    ok(
      "lab_writes",
      "network lab simulation writes are locked while USDC top-ups are live",
    );
  } else {
    warn(
      "lab_writes",
      "MINDIT_LAB_WRITES is unset and USDC top-ups are off: the network lab's simulated write/reset endpoints are open. Set false for a public deployment",
    );
  }

  // ── LLM ────────────────────────────────────────────────────────────────────
  const deepseekKey = get("DEEPSEEK_API_KEY");
  const openaiBase = get("MINDIT_OPENAI_BASE_URL");
  const openaiKey = get("MINDIT_OPENAI_API_KEY");
  const hostedLlm = Boolean(deepseekKey || openaiBase);
  const llmDefault = get("MINDIT_LLM_DEFAULT") || "ollama";

  if (!["ollama", "deepseek", "openai-compatible"].includes(llmDefault)) {
    error(
      "llm_default",
      `MINDIT_LLM_DEFAULT="${llmDefault}" is not one of ollama, deepseek, openai-compatible`,
    );
  } else if (llmDefault === "deepseek") {
    if (!deepseekKey)
      error(
        "llm_default",
        "MINDIT_LLM_DEFAULT=deepseek but DEEPSEEK_API_KEY is unset (chat would fail)",
      );
    else ok("llm_default", "default chat provider: DeepSeek");
  } else if (llmDefault === "openai-compatible") {
    if (!openaiBase) {
      error(
        "llm_default",
        "MINDIT_LLM_DEFAULT=openai-compatible but MINDIT_OPENAI_BASE_URL is unset",
      );
    } else if (!safeUrl(openaiBase)) {
      error(
        "llm_default",
        `MINDIT_OPENAI_BASE_URL is not a valid URL: "${openaiBase}"`,
      );
    } else if (!openaiKey) {
      warn(
        "llm_default",
        "MINDIT_OPENAI_API_KEY is unset (fine for a local endpoint, usually required by hosted ones)",
      );
    } else {
      ok(
        "llm_default",
        `default chat provider: ${get("MINDIT_OPENAI_NAME") || "openai-compatible"} (${openaiBase})`,
      );
    }
  } else {
    const ollamaUrl = get("MINDIT_OLLAMA_BASE_URL") || "http://localhost:11434";
    if (!safeUrl(ollamaUrl)) {
      error(
        "llm_ollama",
        `MINDIT_OLLAMA_BASE_URL is not a valid URL: "${ollamaUrl}"`,
      );
    } else if (hostedLlm) {
      warn(
        "llm_ollama",
        `default chat provider is local Ollama (${ollamaUrl}) — make sure it is reachable, or set MINDIT_LLM_DEFAULT=deepseek for hosted chat`,
      );
    } else {
      warn(
        "llm_ollama",
        `only local Ollama is configured (${ollamaUrl}); make sure it is reachable from the app (inside docker "localhost" is the container) and the model is pulled`,
      );
    }
  }

  if (deepseekKey) {
    const dsModel = get("MINDIT_DEEPSEEK_MODEL");
    if (
      !dsModel ||
      dsModel === "deepseek-chat" ||
      dsModel === "deepseek-reasoner"
    ) {
      warn(
        "llm_deepseek_model",
        `MINDIT_DEEPSEEK_MODEL is ${dsModel ? `"${dsModel}"` : "unset (defaults to deepseek-chat)"}; older DeepSeek ids were retired — confirm the current model id in the DeepSeek console (e.g. deepseek-flash)`,
      );
    } else {
      ok("llm_deepseek_model", `DeepSeek model ${dsModel}`);
    }
  }

  // ── image provider ─────────────────────────────────────────────────────────
  const imageProvider = (
    get("MINDIT_IMAGE_PROVIDER") || "pollinations"
  ).toLowerCase();
  const missingKeys = (keys: string[]) => keys.filter((key) => !get(key));
  switch (imageProvider) {
    case "demo":
      warn(
        "image_provider",
        "MINDIT_IMAGE_PROVIDER=demo generates offline gradient placeholders, not real images",
      );
      break;
    case "pollinations":
      if (get("POLLINATIONS_API_KEY"))
        ok("image_provider", "Pollinations image provider (key set)");
      else
        warn(
          "image_provider",
          "Pollinations is keyless: the free tier is 1 image / 45 s / IP — set POLLINATIONS_API_KEY or a keyed provider for multi-user traffic",
        );
      break;
    case "cloudflare": {
      const missing = missingKeys([
        "CLOUDFLARE_ACCOUNT_ID",
        "CLOUDFLARE_API_TOKEN",
      ]);
      if (missing.length)
        error(
          "image_provider",
          `MINDIT_IMAGE_PROVIDER=cloudflare needs ${missing.join(", ")} (without them images silently fall back to demo placeholders)`,
        );
      else ok("image_provider", "Cloudflare Workers AI image provider");
      break;
    }
    case "huggingface": {
      const missing = missingKeys(["HF_TOKEN"]);
      if (missing.length)
        error(
          "image_provider",
          "MINDIT_IMAGE_PROVIDER=huggingface needs HF_TOKEN (without it images silently fall back to demo placeholders)",
        );
      else ok("image_provider", "Hugging Face image provider");
      break;
    }
    case "replicate": {
      const missing = missingKeys(["REPLICATE_API_TOKEN"]);
      if (missing.length)
        error(
          "image_provider",
          "MINDIT_IMAGE_PROVIDER=replicate needs REPLICATE_API_TOKEN (without it images silently fall back to demo placeholders)",
        );
      else ok("image_provider", "Replicate image provider");
      break;
    }
    case "fal": {
      const missing = missingKeys(["FAL_KEY"]);
      if (missing.length)
        error(
          "image_provider",
          "MINDIT_IMAGE_PROVIDER=fal needs FAL_KEY (without it images silently fall back to demo placeholders)",
        );
      else ok("image_provider", "fal image provider");
      break;
    }
    case "together": {
      const missing = missingKeys(["TOGETHER_API_KEY"]);
      if (missing.length)
        error(
          "image_provider",
          "MINDIT_IMAGE_PROVIDER=together needs TOGETHER_API_KEY (without it images silently fall back to demo placeholders)",
        );
      else ok("image_provider", "Together image provider");
      break;
    }
    case "comfyui": {
      const rawUrl = get("MINDIT_COMFYUI_URL") || "http://localhost:8188";
      const url = safeUrl(rawUrl);
      if (!url) {
        error(
          "image_provider",
          `MINDIT_COMFYUI_URL is not a valid URL: "${rawUrl}"`,
        );
      } else if (isLocalHost(hostOf(url))) {
        warn(
          "image_provider",
          `ComfyUI URL ${rawUrl} points at localhost — inside a container that is the container itself. Point it at the GPU host over a private network/tunnel and never expose ComfyUI publicly`,
        );
      } else {
        ok("image_provider", `ComfyUI image provider (${url.origin})`);
      }
      break;
    }
    default:
      error(
        "image_provider",
        `unknown MINDIT_IMAGE_PROVIDER="${get("MINDIT_IMAGE_PROVIDER")}" — it silently falls back to demo placeholders`,
      );
  }

  // ── audio provider ─────────────────────────────────────────────────────────
  const audioProvider = (get("MINDIT_AUDIO_PROVIDER") || "demo").toLowerCase();
  switch (audioProvider) {
    case "demo":
      warn(
        "audio_provider",
        "MINDIT_AUDIO_PROVIDER=demo plays an offline chime, not real speech",
      );
      break;
    case "elevenlabs": {
      const missing = missingKeys(["ELEVENLABS_API_KEY"]);
      if (missing.length)
        error(
          "audio_provider",
          "MINDIT_AUDIO_PROVIDER=elevenlabs needs ELEVENLABS_API_KEY (without it audio silently falls back to the demo chime)",
        );
      else ok("audio_provider", "ElevenLabs audio provider");
      break;
    }
    case "openai-tts":
    case "openai": {
      const hasKey = Boolean(get("MINDIT_TTS_API_KEY") || env.OPENAI_API_KEY);
      if (!hasKey)
        error(
          "audio_provider",
          `MINDIT_AUDIO_PROVIDER=${audioProvider} needs MINDIT_TTS_API_KEY (or OPENAI_API_KEY) (without it audio silently falls back to the demo chime)`,
        );
      else ok("audio_provider", "OpenAI-compatible TTS audio provider");
      break;
    }
    case "replicate": {
      const missing = missingKeys([
        "REPLICATE_API_TOKEN",
        "MINDIT_REPLICATE_AUDIO_MODEL",
      ]);
      if (missing.length)
        error(
          "audio_provider",
          `MINDIT_AUDIO_PROVIDER=replicate needs ${missing.join(", ")} (without them audio silently falls back to the demo chime)`,
        );
      else ok("audio_provider", "Replicate audio provider");
      break;
    }
    default:
      error(
        "audio_provider",
        `unknown MINDIT_AUDIO_PROVIDER="${get("MINDIT_AUDIO_PROVIDER")}" — it silently falls back to the demo chime`,
      );
  }

  // ── pricing, markup, limits ────────────────────────────────────────────────
  const markup = numberOf(get("MINDIT_MARKUP_BPS"), 3000);
  if (!Number.isFinite(markup) || markup < 0) {
    error(
      "markup",
      "MINDIT_MARKUP_BPS must be a non-negative number (3000 = 30%)",
    );
  } else if (markup === 0) {
    warn("markup", "MINDIT_MARKUP_BPS=0 charges provider cost with no margin");
  } else {
    ok("markup", `markup ${markup} bps (${(markup / 100).toFixed(2)}%)`);
  }

  const priceChecks: Array<[string, number, string]> = [
    ["MINDIT_PRICE_INPUT_PER_1M_USD", 0.3, "per 1M input tokens"],
    ["MINDIT_PRICE_OUTPUT_PER_1M_USD", 1.2, "per 1M output tokens"],
    ["MINDIT_PRICE_IMAGE_USD", 0.003, "per image"],
    ["MINDIT_PRICE_AUDIO_PER_1K_CHARS_USD", 0.015, "per 1k audio characters"],
  ];
  let pricingBad = false;
  const priceSummary: string[] = [];
  for (const [key, fallback, label] of priceChecks) {
    const raw = get(key);
    const value = numberOf(raw, fallback);
    if (!Number.isFinite(value) || value < 0) {
      error("pricing", `${key} must be a non-negative number`);
      pricingBad = true;
    } else if (raw === "") {
      warn(
        "pricing",
        `${key} is unset; using sample default ${fallback} ${label} — set your real provider price`,
      );
      pricingBad = true;
    } else if (value === 0) {
      warn("pricing", `${key}=0 makes ${label} free`);
      pricingBad = true;
    } else {
      priceSummary.push(`${label} $${value}`);
    }
  }
  if (!pricingBad) ok("pricing", `prices: ${priceSummary.join(", ")}`);

  const reserveRaw = get("MINDIT_CHAT_RESERVE_OUTPUT_TOKENS");
  if (reserveRaw) {
    const reserve = Number(reserveRaw);
    if (!Number.isFinite(reserve) || reserve <= 0)
      error(
        "reserve_tokens",
        "MINDIT_CHAT_RESERVE_OUTPUT_TOKENS must be a positive number",
      );
    else
      ok(
        "reserve_tokens",
        `pre-flight reserves ${reserve} output tokens per hosted chat request`,
      );
  }

  const rateLimit = numberOf(get("MINDIT_RATE_LIMIT_PER_MINUTE"), 30);
  if (!Number.isFinite(rateLimit) || rateLimit <= 0)
    error(
      "rate_limit",
      "MINDIT_RATE_LIMIT_PER_MINUTE must be a positive number",
    );
  else
    ok(
      "rate_limit",
      `${rateLimit} requests/min per IP per endpoint (in-memory; resets on restart)`,
    );

  const maxChars = numberOf(get("MINDIT_MAX_MESSAGE_CHARS"), 12_000);
  if (!Number.isFinite(maxChars) || maxChars <= 0)
    error("max_chars", "MINDIT_MAX_MESSAGE_CHARS must be a positive number");
  else ok("max_chars", `max message ${maxChars} chars`);

  // ── persistence ────────────────────────────────────────────────────────────
  const dataDir = get("MINDIT_DATA_DIR");
  if (!dataDir) {
    warn(
      "data_dir",
      "MINDIT_DATA_DIR is unset: ledger, payment intents and vault default to <repo>/.mindit. Set a persistent path (the compose profile uses /data on a volume)",
    );
  } else if (!dataDir.startsWith("/")) {
    warn(
      "data_dir",
      `MINDIT_DATA_DIR="${dataDir}" is relative; use an absolute path on a persistent disk/volume`,
    );
  } else {
    ok(
      "data_dir",
      `data directory ${dataDir} (single app process only; back it up)`,
    );
  }

  // ── optional on-chain mirror ───────────────────────────────────────────────
  const anchorRpc = get("MINDIT_ANCHOR_RPC_URL");
  const anchorProgram = get("MINDIT_ANCHOR_PROGRAM_ID");
  const anchorPayer = get("MINDIT_ANCHOR_PAYER_KEYPAIR");
  const anchorCount = [anchorRpc, anchorProgram, anchorPayer].filter(
    Boolean,
  ).length;
  if (anchorCount > 0 && anchorCount < 3) {
    warn(
      "anchor",
      "MINDIT_ANCHOR_* is partially set: on-chain mirroring stays off until RPC URL, program id and payer keypair are all set",
    );
  } else if (anchorCount === 3) {
    if (/mainnet/i.test(anchorRpc)) {
      warn(
        "anchor",
        "MINDIT_ANCHOR_RPC_URL points at mainnet; the Anchor program is only validated on a local validator — prefer devnet/localnet for now",
      );
    } else {
      ok("anchor", `Anchor mirror configured (${anchorProgram})`);
    }
  }

  // ── env file permissions ───────────────────────────────────────────────────
  if (
    options.envFileMode !== undefined &&
    (options.envFileMode & 0o077) !== 0
  ) {
    const mode = (options.envFileMode & 0o777).toString(8);
    warn(
      "env_file_mode",
      `env file mode is ${mode}; restrict it to the deploy user with chmod 600 (it holds API keys and wallet config)`,
    );
  }

  const errors = entries.filter((entry) => entry.level === "error").length;
  const warnings = entries.filter((entry) => entry.level === "warn").length;
  const passed = entries.filter((entry) => entry.level === "ok").length;
  const strict = Boolean(options.strict);
  return {
    entries,
    errors,
    warnings,
    passed,
    strict,
    ok: errors === 0 && (!strict || warnings === 0),
  };
}
