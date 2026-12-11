/**
 * providerConfig.ts — Load, save, and resolve the shop's AI provider choice.
 *
 * One AIProviderConfig object backs the Settings page, the agent factory, and
 * the connection test, so all three agree on which model and key are used.
 * API keys are read and written through the credential vault; everything else
 * is plain settings.
 */

import type { Api, Model } from "@mariozechner/pi-ai";
import { settingsRepo } from "../repositories";
import { credentialVault } from "../credentialVault";
import {
  OLLAMA_DEFAULT_ENDPOINT,
  PROVIDERS,
  PROVIDER_BY_ID,
  PROVIDER_ENDPOINT_SETTINGS,
  buildProviderModel,
  isByoProviderType,
  type ByoProviderType,
  type ProviderDefinition,
  type ProviderType,
} from "./providerCatalog";
import { normalizeProviderType } from "./providerSettings";

export interface AIProviderConfig {
  provider: ProviderType | "";
  /** Plaintext API keys per provider (empty string = none). */
  apiKeys: Partial<Record<ByoProviderType, string>>;
  /** Selected model id per provider. */
  models: Partial<Record<ByoProviderType, string>>;
  ollamaEndpoint: string;
  /** Base URL for the OpenAI-compatible provider, e.g. http://localhost:1234/v1 */
  customBaseUrl: string;
}

export interface ResolvedProvider {
  definition: ProviderDefinition;
  model: Model<Api>;
  /** Key to send with requests; Ollama gets a placeholder because the client rejects empty keys. */
  apiKey: string | undefined;
}

export type ProviderResolution = { ok: true; resolved: ResolvedProvider } | { ok: false; error: string };

/** Placeholder accepted by local Ollama servers, which ignore the value. */
const OLLAMA_PLACEHOLDER_KEY = "ollama";

export function emptyProviderConfig(): AIProviderConfig {
  return { provider: "", apiKeys: {}, models: {}, ollamaEndpoint: OLLAMA_DEFAULT_ENDPOINT, customBaseUrl: "" };
}

/** Ollama Cloud was once configured as a remote endpoint; local Ollama now fronts it. */
export function normalizeOllamaEndpoint(endpoint: string | null | undefined): string {
  const value = endpoint?.trim();
  if (!value || value.includes("ollama.com")) return OLLAMA_DEFAULT_ENDPOINT;
  return value.replace(/\/+$/, "");
}

export async function loadAIProviderConfig(): Promise<AIProviderConfig> {
  const plainKeys = [
    "ai_provider",
    PROVIDER_ENDPOINT_SETTINGS.ollama,
    PROVIDER_ENDPOINT_SETTINGS.openaiCompatible,
    ...PROVIDERS.map((p) => p.settings.model),
  ];
  const [plain, secrets] = await Promise.all([
    settingsRepo.getMultiple(plainKeys),
    credentialVault.getMultiple(PROVIDERS.map((p) => p.settings.apiKey)),
  ]);

  const config = emptyProviderConfig();
  config.provider = normalizeProviderType(plain.ai_provider);
  config.ollamaEndpoint = normalizeOllamaEndpoint(plain[PROVIDER_ENDPOINT_SETTINGS.ollama]);
  config.customBaseUrl = plain[PROVIDER_ENDPOINT_SETTINGS.openaiCompatible] ?? "";
  for (const def of PROVIDERS) {
    const key = secrets[def.settings.apiKey];
    if (key) config.apiKeys[def.id] = key;
    const model = plain[def.settings.model];
    if (model) config.models[def.id] = model;
  }
  return config;
}

/**
 * Flatten a config into settings-table entries. Pass the result to
 * `credentialVault.setMultiple`, which encrypts the API-key entries.
 */
export function providerConfigToSettings(config: AIProviderConfig): Record<string, string> {
  const entries: Record<string, string> = {
    ai_provider: config.provider,
    [PROVIDER_ENDPOINT_SETTINGS.ollama]: normalizeOllamaEndpoint(config.ollamaEndpoint),
    [PROVIDER_ENDPOINT_SETTINGS.openaiCompatible]: config.customBaseUrl.trim(),
  };
  for (const def of PROVIDERS) {
    entries[def.settings.apiKey] = config.apiKeys[def.id]?.trim() ?? "";
    entries[def.settings.model] = config.models[def.id]?.trim() ?? "";
  }
  return entries;
}

/** Resolve the model and key for a bring-your-own provider without touching storage. */
export function resolveProviderFromConfig(config: AIProviderConfig): ProviderResolution {
  if (!config.provider) return { ok: false, error: "No AI provider selected" };
  if (!isByoProviderType(config.provider)) {
    return { ok: false, error: "This provider is configured outside the bring-your-own settings" };
  }

  const definition = PROVIDER_BY_ID[config.provider];
  const apiKey = config.apiKeys[definition.id]?.trim() || "";
  const modelId = config.models[definition.id]?.trim() || definition.defaultModel;

  if (definition.requiresApiKey && !apiKey) {
    return { ok: false, error: `${definition.label} needs an API key` };
  }

  if (definition.id === "ollama") {
    const endpoint = normalizeOllamaEndpoint(config.ollamaEndpoint);
    return {
      ok: true,
      resolved: {
        definition,
        model: buildProviderModel(definition, modelId, { baseUrl: `${endpoint}/v1` }),
        apiKey: apiKey || OLLAMA_PLACEHOLDER_KEY,
      },
    };
  }

  if (definition.kind === "custom") {
    const baseUrl = config.customBaseUrl.trim();
    if (!/^https?:\/\//i.test(baseUrl)) {
      return { ok: false, error: "Enter the endpoint's base URL (for example http://localhost:1234/v1)" };
    }
    if (!modelId) return { ok: false, error: "Enter the model id the endpoint serves" };
    return {
      ok: true,
      resolved: {
        definition,
        model: buildProviderModel(definition, modelId, { baseUrl }),
        // Local OpenAI-compatible servers accept any non-empty key.
        apiKey: apiKey || OLLAMA_PLACEHOLDER_KEY,
      },
    };
  }

  return {
    ok: true,
    resolved: { definition, model: buildProviderModel(definition, modelId), apiKey },
  };
}

/** Load the saved config and resolve it; null when nothing usable is configured. */
export async function resolveConfiguredProvider(): Promise<ResolvedProvider | null> {
  const config = await loadAIProviderConfig();
  const result = resolveProviderFromConfig(config);
  return result.ok ? result.resolved : null;
}
