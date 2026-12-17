import { describe, expect, it } from "vitest";
import { DeepSeekProvider, OllamaProvider, ProviderRegistry } from "../src";

describe("ProviderRegistry", () => {
  it("lists providers and resolves by id", () => {
    const registry = new ProviderRegistry([
      new OllamaProvider({ model: "llama3.2:1b" }),
      new DeepSeekProvider({ apiKey: "sk-test" }),
    ]);

    expect(registry.list().map((provider) => provider.id)).toEqual(["ollama", "deepseek"]);
    expect(registry.get("deepseek").name).toBe("DeepSeek");
    expect(registry.get().id).toBe("ollama");
  });

  it("throws for an unknown provider", () => {
    const registry = new ProviderRegistry([new OllamaProvider()]);
    expect(() => registry.get("nope")).toThrow('unknown llm provider "nope"');
  });

  it("throws when empty", () => {
    expect(() => new ProviderRegistry([]).get()).toThrow("no llm providers are configured");
  });
});
