import type { LLMProvider, ProviderSummary } from "./types";

/**
 * owns the set of enabled providers. the app asks the registry for a provider,
 * never for a concrete adapter.
 */
export class ProviderRegistry {
  private readonly providers = new Map<string, LLMProvider>();

  constructor(providers: LLMProvider[]) {
    for (const provider of providers) this.providers.set(provider.id, provider);
  }

  list(): ProviderSummary[] {
    return [...this.providers.values()].map((provider) => ({
      id: provider.id,
      name: provider.name,
      defaultModel: provider.defaultModel,
      models: provider.models(),
    }));
  }

  has(id: string): boolean {
    return this.providers.has(id);
  }

  get(id?: string): LLMProvider {
    if (id) {
      const provider = this.providers.get(id);
      if (provider) return provider;
      throw new Error(`unknown llm provider "${id}"`);
    }

    const first = this.providers.values().next().value;
    if (!first) throw new Error("no llm providers are configured");
    return first;
  }
}
