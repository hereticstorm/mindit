import { describe, expect, it } from "vitest";
import {
  DEVNET_USDC_MINT,
  MAINNET_USDC_MINT,
  isValidSolanaAddress,
  runPreflight,
  type PreflightResult,
} from "../src/lib/preflight";

const TREASURY = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

function goodEnv(): Record<string, string> {
  return {
    MINDIT_ENV: "production",
    MINDIT_APP_URL: "https://mindit.example",
    MINDIT_DOMAIN: "mindit.example",
    MINDIT_COOKIE_SECURE: "true",
    MINDIT_TRIAL_CREDIT_USD: "0",
    MINDIT_LAB_WRITES: "false",
    MINDIT_SOLANA_CLUSTER: "devnet",
    MINDIT_SOLANA_RPC_URL: "https://devnet.helius-rpc.com/?api-key=test",
    MINDIT_USDC_MINT: DEVNET_USDC_MINT,
    MINDIT_TREASURY_WALLET: TREASURY,
    MINDIT_PAYMENT_TTL_SECONDS: "900",
    MINDIT_USDC_MIN_TOPUP_USD: "1",
    MINDIT_MAX_TOPUP_USDC: "50",
    MINDIT_LLM_DEFAULT: "deepseek",
    DEEPSEEK_API_KEY: "sk-test",
    MINDIT_DEEPSEEK_MODEL: "deepseek-flash",
    MINDIT_IMAGE_PROVIDER: "cloudflare",
    CLOUDFLARE_ACCOUNT_ID: "account",
    CLOUDFLARE_API_TOKEN: "token",
    MINDIT_AUDIO_PROVIDER: "elevenlabs",
    ELEVENLABS_API_KEY: "eleven",
    MINDIT_MARKUP_BPS: "3000",
    MINDIT_PRICE_INPUT_PER_1M_USD: "0.15",
    MINDIT_PRICE_OUTPUT_PER_1M_USD: "0.6",
    MINDIT_PRICE_IMAGE_USD: "0.005",
    MINDIT_PRICE_AUDIO_PER_1K_CHARS_USD: "0.015",
    MINDIT_DATA_DIR: "/data",
  };
}

function codes(result: PreflightResult, level: "error" | "warn"): string[] {
  return result.entries
    .filter((entry) => entry.level === level)
    .map((entry) => entry.code);
}

describe("preflight", () => {
  it("validates Solana base58 addresses", () => {
    expect(isValidSolanaAddress(TREASURY)).toBe(true);
    expect(isValidSolanaAddress(MAINNET_USDC_MINT)).toBe(true);
    expect(isValidSolanaAddress(DEVNET_USDC_MINT)).toBe(true);
    expect(isValidSolanaAddress("11111111111111111111111111111111")).toBe(true);
    expect(isValidSolanaAddress("not-a-wallet")).toBe(false);
    expect(isValidSolanaAddress("0OIl" + "1".repeat(40))).toBe(false);
    expect(isValidSolanaAddress("")).toBe(false);
  });

  it("passes a complete, safe production configuration with no warnings", () => {
    const result = runPreflight(goodEnv());
    expect(result.errors).toBe(0);
    expect(codes(result, "warn")).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("catches dev defaults left on for production", () => {
    const env = {
      ...goodEnv(),
      MINDIT_ENV: "development",
      MINDIT_APP_URL: "http://localhost:3000",
      MINDIT_DOMAIN: "",
      MINDIT_COOKIE_SECURE: "false",
    };
    const result = runPreflight(env);
    expect(result.ok).toBe(false);
    expect(codes(result, "error")).toEqual(
      expect.arrayContaining(["env", "app_url", "cookie_secure"]),
    );
  });

  it("requires MINDIT_DOMAIN and MINDIT_APP_URL to agree", () => {
    const result = runPreflight({
      ...goodEnv(),
      MINDIT_DOMAIN: "other.example",
    });
    expect(result.ok).toBe(false);
    expect(codes(result, "error")).toContain("domain");
  });

  it("rejects a mainnet cluster without the explicit mainnet gate", () => {
    const env = {
      ...goodEnv(),
      MINDIT_SOLANA_CLUSTER: "mainnet-beta",
      MINDIT_SOLANA_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=test",
      MINDIT_USDC_MINT: MAINNET_USDC_MINT,
      MINDIT_ENABLE_MAINNET: "false",
    };
    const result = runPreflight(env);
    expect(codes(result, "error")).toContain("mainnet_gate");
    // gate off means top-ups are not live: trial credit is not an error in this config
    expect(codes(result, "error")).not.toContain("trial_credit");
  });

  it("accepts a gated mainnet config with the canonical mint", () => {
    const env = {
      ...goodEnv(),
      MINDIT_SOLANA_CLUSTER: "mainnet-beta",
      MINDIT_SOLANA_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=test",
      MINDIT_USDC_MINT: MAINNET_USDC_MINT,
      MINDIT_ENABLE_MAINNET: "true",
    };
    const result = runPreflight(env);
    expect(codes(result, "error")).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("rejects cluster/mint mismatches in both directions", () => {
    const devnetWithMainnetMint = runPreflight({
      ...goodEnv(),
      MINDIT_USDC_MINT: MAINNET_USDC_MINT,
    });
    expect(codes(devnetWithMainnetMint, "error")).toContain("usdc_mint");

    const mainnetWithDevnetMint = runPreflight({
      ...goodEnv(),
      MINDIT_SOLANA_CLUSTER: "mainnet-beta",
      MINDIT_ENABLE_MAINNET: "true",
      MINDIT_SOLANA_RPC_URL: "https://mainnet.helius-rpc.com/?api-key=test",
      MINDIT_USDC_MINT: DEVNET_USDC_MINT,
    });
    expect(codes(mainnetWithDevnetMint, "error")).toContain("usdc_mint");
  });

  it("rejects invalid treasury wallets and incomplete payment config", () => {
    const badWallet = runPreflight({
      ...goodEnv(),
      MINDIT_TREASURY_WALLET: "not-a-wallet",
    });
    expect(codes(badWallet, "error")).toContain("treasury_wallet");

    const missingRpc = runPreflight({
      ...goodEnv(),
      MINDIT_SOLANA_RPC_URL: "",
    });
    expect(codes(missingRpc, "error")).toContain("payments");
  });

  it("blocks trial credit and lab writes when USDC top-ups are live", () => {
    const result = runPreflight({
      ...goodEnv(),
      MINDIT_TRIAL_CREDIT_USD: "1",
      MINDIT_LAB_WRITES: "true",
    });
    expect(result.ok).toBe(false);
    expect(codes(result, "error")).toEqual(
      expect.arrayContaining(["trial_credit", "lab_writes"]),
    );
  });

  it("warns (not errors) about trial credit and lab writes when payments are disabled", () => {
    const env = goodEnv();
    delete env.MINDIT_TREASURY_WALLET;
    delete env.MINDIT_SOLANA_RPC_URL;
    delete env.MINDIT_USDC_MINT;
    env.MINDIT_TRIAL_CREDIT_USD = "1";
    delete env.MINDIT_LAB_WRITES;
    const result = runPreflight(env);
    expect(codes(result, "error")).toEqual([]);
    expect(codes(result, "warn")).toEqual(
      expect.arrayContaining(["payments", "trial_credit", "lab_writes"]),
    );
  });

  it("requires provider keys so images and audio do not silently fall back to demo", () => {
    const env = goodEnv();
    delete env.CLOUDFLARE_API_TOKEN;
    delete env.ELEVENLABS_API_KEY;
    const result = runPreflight(env);
    expect(result.ok).toBe(false);
    expect(codes(result, "error")).toEqual(
      expect.arrayContaining(["image_provider", "audio_provider"]),
    );
  });

  it("warns about keyless Pollinations instead of erroring", () => {
    const env: Record<string, string> = { ...goodEnv(), MINDIT_IMAGE_PROVIDER: "pollinations" };
    delete env.CLOUDFLARE_ACCOUNT_ID;
    delete env.CLOUDFLARE_API_TOKEN;
    const result = runPreflight(env);
    expect(codes(result, "error")).toEqual([]);
    expect(codes(result, "warn")).toContain("image_provider");
  });

  it("requires the default chat provider to be configured", () => {
    const env = goodEnv();
    delete env.DEEPSEEK_API_KEY;
    const result = runPreflight(env);
    expect(codes(result, "error")).toContain("llm_default");
  });

  it("warns about retired-looking DeepSeek model ids", () => {
    const result = runPreflight({
      ...goodEnv(),
      MINDIT_DEEPSEEK_MODEL: "deepseek-chat",
    });
    expect(codes(result, "warn")).toContain("llm_deepseek_model");
  });

  it("warns about world-readable env files and strict mode fails on warnings", () => {
    const loose = runPreflight(goodEnv(), { envFileMode: 0o644 });
    expect(codes(loose, "warn")).toContain("env_file_mode");
    expect(loose.ok).toBe(true);

    const strict = runPreflight(goodEnv(), {
      envFileMode: 0o644,
      strict: true,
    });
    expect(strict.errors).toBe(0);
    expect(strict.ok).toBe(false);

    const locked = runPreflight(goodEnv(), { envFileMode: 0o600 });
    expect(codes(locked, "warn")).not.toContain("env_file_mode");
    expect(locked.ok).toBe(true);
  });

  it("warns about unset pricing instead of silently using sample prices", () => {
    const env = goodEnv();
    delete env.MINDIT_PRICE_INPUT_PER_1M_USD;
    const result = runPreflight(env);
    expect(codes(result, "error")).toEqual([]);
    expect(codes(result, "warn")).toContain("pricing");
  });
});
