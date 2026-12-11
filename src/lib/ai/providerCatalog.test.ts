import { describe, expect, it } from "vitest";
import { getProviders } from "@mariozechner/pi-ai";
import {
  AI_API_KEY_SETTINGS,
  PROVIDERS,
  PROVIDER_BY_ID,
  buildProviderModel,
  isByoProviderType,
  listRegistryModels,
} from "./providerCatalog";

describe("AI provider catalog", () => {
  it("uses unique settings keys and ids for every provider", () => {
    const ids = PROVIDERS.map((p) => p.id);
    const keys = PROVIDERS.flatMap((p) => [p.settings.apiKey, p.settings.model]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(keys).size).toBe(keys.length);
    expect(AI_API_KEY_SETTINGS).toEqual(PROVIDERS.map((p) => p.settings.apiKey));
  });

  it("keeps the legacy settings names so existing installations keep their keys", () => {
    expect(PROVIDER_BY_ID.anthropic.settings).toEqual({ apiKey: "ai_anthropic_key", model: "ai_anthropic_model" });
    expect(PROVIDER_BY_ID.openai.settings).toEqual({ apiKey: "ai_openai_key", model: "ai_openai_model" });
    expect(PROVIDER_BY_ID.ollama.settings).toEqual({ apiKey: "ai_ollama_api_key", model: "ai_ollama_model" });
  });

  it("only references registries that pi-ai ships", () => {
    const known = new Set<string>(getProviders());
    for (const p of PROVIDERS) {
      if (p.registry) expect(known.has(p.registry), p.id).toBe(true);
    }
  });

  it("lists registry models for cloud providers and none for local/custom ones", () => {
    expect(listRegistryModels(PROVIDER_BY_ID.anthropic).length).toBeGreaterThan(0);
    expect(listRegistryModels(PROVIDER_BY_ID.google).length).toBeGreaterThan(0);
    expect(listRegistryModels(PROVIDER_BY_ID.ollama)).toEqual([]);
    expect(listRegistryModels(PROVIDER_BY_ID["openai-compatible"])).toEqual([]);
  });

  it("returns the registry entry for a known model id", () => {
    const def = PROVIDER_BY_ID.anthropic;
    const model = buildProviderModel(def, def.defaultModel);
    expect(model.id).toBe(def.defaultModel);
    expect(model.api).toBe("anthropic-messages");
    expect(model.contextWindow).toBeGreaterThan(100_000);
  });

  it("falls back to the provider's wire protocol for an unlisted model id", () => {
    const model = buildProviderModel(PROVIDER_BY_ID.openai, "gpt-brand-new");
    expect(model).toMatchObject({
      id: "gpt-brand-new",
      api: "openai-completions",
      provider: "openai",
      baseUrl: "https://api.openai.com/v1",
      contextWindow: 128_000,
    });
  });

  it("honours a base URL override and strips trailing slashes", () => {
    const model = buildProviderModel(PROVIDER_BY_ID["openai-compatible"], "local-model", {
      baseUrl: "http://localhost:1234/v1/",
    });
    expect(model.baseUrl).toBe("http://localhost:1234/v1");
    expect(model.provider).toBe("openai-compatible");
  });

  it("recognises catalog ids and rejects the hosted provider", () => {
    expect(isByoProviderType("groq")).toBe(true);
    expect(isByoProviderType("hosted")).toBe(false);
    expect(isByoProviderType("")).toBe(false);
  });
});
