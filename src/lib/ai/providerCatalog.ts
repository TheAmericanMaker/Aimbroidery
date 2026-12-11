/**
 * providerCatalog.ts — The AI providers a shop can bring its own account to.
 *
 * Every entry here is "bring your own": the shop runs a local model server or
 * pastes an API key from its own account with the provider. Keys are stored in
 * the encrypted local credential vault (see credentialVault.ts) and are only
 * ever sent to the provider the shop selected.
 *
 * Model lists come from pi-ai's registry when the provider is in it, so new
 * models appear with a dependency bump rather than a code change. Any model id
 * can still be typed by hand; unknown ids fall back to the provider's wire
 * protocol with conservative context defaults.
 *
 * The optional Huginn-operated "hosted" provider is intentionally not in this
 * catalog — it is gated separately by HOSTED_SERVICES_ENABLED.
 */

import { getModels } from "@mariozechner/pi-ai";
import type { Api, KnownProvider, Model } from "@mariozechner/pi-ai";

/** Providers configured with the shop's own account or hardware. */
export type ByoProviderType =
  | "ollama"
  | "anthropic"
  | "openai"
  | "google"
  | "openrouter"
  | "groq"
  | "xai"
  | "mistral"
  | "openai-compatible";

/** All selectable providers, including the optional hosted service. */
export type ProviderType = ByoProviderType | "hosted";

export type ProviderKind = "local" | "cloud" | "custom";

export interface ProviderDefinition {
  id: ByoProviderType;
  /** Customer-facing name. */
  label: string;
  /** One line shown under the label in the picker. */
  tagline: string;
  kind: ProviderKind;
  /** Whether the provider refuses requests without an API key. */
  requiresApiKey: boolean;
  /** pi-ai registry name when the provider's models are catalogued there. */
  registry?: KnownProvider;
  /** Wire protocol used for model ids that are not in the registry. */
  api: Api;
  /** Default base URL; "custom" providers read it from settings instead. */
  baseUrl: string;
  /** Model used until the shop picks one. */
  defaultModel: string;
  /** Settings-table keys; `apiKey` values live in the credential vault. */
  settings: { apiKey: string; model: string };
  keyPlaceholder?: string;
  /** Where the shop creates an API key. */
  keyUrl?: string;
  /** Data-handling sentence shown when the assistant may read shop data. */
  dataNotice: string;
}

export const OLLAMA_DEFAULT_ENDPOINT = "http://localhost:11434";

/** Settings-table keys for endpoints that are not per-provider model/key pairs. */
export const PROVIDER_ENDPOINT_SETTINGS = {
  ollama: "ai_ollama_endpoint",
  openaiCompatible: "ai_custom_base_url",
} as const;

const CLOUD_NOTICE = (name: string) =>
  `Shop data used in a conversation (customer names, order details, pricing, inventory) is sent to ${name}'s servers under your own account and their privacy policy.`;

export const PROVIDERS: readonly ProviderDefinition[] = [
  {
    id: "ollama",
    label: "Ollama",
    tagline: "Free models running on this computer",
    kind: "local",
    requiresApiKey: false,
    api: "openai-completions",
    baseUrl: OLLAMA_DEFAULT_ENDPOINT,
    defaultModel: "llama3.2",
    settings: { apiKey: "ai_ollama_api_key", model: "ai_ollama_model" },
    dataNotice: "Data stays on your local machine with local Ollama models. Ollama cloud models (names ending in -cloud) send conversation data to Ollama's servers.",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    tagline: "Claude models with your Anthropic API key",
    kind: "cloud",
    requiresApiKey: true,
    registry: "anthropic",
    api: "anthropic-messages",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-6",
    settings: { apiKey: "ai_anthropic_key", model: "ai_anthropic_model" },
    keyPlaceholder: "sk-ant-...",
    keyUrl: "https://console.anthropic.com/settings/keys",
    dataNotice: CLOUD_NOTICE("Anthropic"),
  },
  {
    id: "openai",
    label: "OpenAI",
    tagline: "GPT models with your OpenAI API key",
    kind: "cloud",
    requiresApiKey: true,
    registry: "openai",
    api: "openai-completions",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4.1",
    settings: { apiKey: "ai_openai_key", model: "ai_openai_model" },
    keyPlaceholder: "sk-...",
    keyUrl: "https://platform.openai.com/api-keys",
    dataNotice: CLOUD_NOTICE("OpenAI"),
  },
  {
    id: "google",
    label: "Google",
    tagline: "Gemini models with a Google AI Studio key",
    kind: "cloud",
    requiresApiKey: true,
    registry: "google",
    api: "google-generative-ai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    defaultModel: "gemini-2.5-flash",
    settings: { apiKey: "ai_google_key", model: "ai_google_model" },
    keyPlaceholder: "AIza...",
    keyUrl: "https://aistudio.google.com/apikey",
    dataNotice: CLOUD_NOTICE("Google"),
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    tagline: "Hundreds of models behind one API key",
    kind: "cloud",
    requiresApiKey: true,
    registry: "openrouter",
    api: "openai-completions",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "anthropic/claude-sonnet-4.6",
    settings: { apiKey: "ai_openrouter_key", model: "ai_openrouter_model" },
    keyPlaceholder: "sk-or-...",
    keyUrl: "https://openrouter.ai/keys",
    dataNotice: CLOUD_NOTICE("OpenRouter and the upstream model provider"),
  },
  {
    id: "groq",
    label: "Groq",
    tagline: "Fast open-weight models on Groq's cloud",
    kind: "cloud",
    requiresApiKey: true,
    registry: "groq",
    api: "openai-completions",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "llama-3.3-70b-versatile",
    settings: { apiKey: "ai_groq_key", model: "ai_groq_model" },
    keyPlaceholder: "gsk_...",
    keyUrl: "https://console.groq.com/keys",
    dataNotice: CLOUD_NOTICE("Groq"),
  },
  {
    id: "xai",
    label: "xAI",
    tagline: "Grok models with your xAI API key",
    kind: "cloud",
    requiresApiKey: true,
    registry: "xai",
    api: "openai-completions",
    baseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-4-fast",
    settings: { apiKey: "ai_xai_key", model: "ai_xai_model" },
    keyPlaceholder: "xai-...",
    keyUrl: "https://console.x.ai",
    dataNotice: CLOUD_NOTICE("xAI"),
  },
  {
    id: "mistral",
    label: "Mistral",
    tagline: "Mistral models with your Mistral API key",
    kind: "cloud",
    requiresApiKey: true,
    registry: "mistral",
    api: "mistral-conversations",
    baseUrl: "https://api.mistral.ai",
    defaultModel: "mistral-medium-latest",
    settings: { apiKey: "ai_mistral_key", model: "ai_mistral_model" },
    keyUrl: "https://console.mistral.ai/api-keys",
    dataNotice: CLOUD_NOTICE("Mistral"),
  },
  {
    id: "openai-compatible",
    label: "OpenAI-compatible",
    tagline: "Any /v1 endpoint: LM Studio, vLLM, DeepSeek, Together…",
    kind: "custom",
    requiresApiKey: false,
    api: "openai-completions",
    baseUrl: "",
    defaultModel: "",
    settings: { apiKey: "ai_custom_key", model: "ai_custom_model" },
    dataNotice: "Shop data used in a conversation is sent to the endpoint you configured. Check who operates it before enabling shop-data access.",
  },
];

export const PROVIDER_BY_ID: Readonly<Record<ByoProviderType, ProviderDefinition>> = Object.fromEntries(
  PROVIDERS.map((p) => [p.id, p]),
) as Record<ByoProviderType, ProviderDefinition>;

export function getProviderDefinition(id: string | null | undefined): ProviderDefinition | undefined {
  return id ? PROVIDER_BY_ID[id as ByoProviderType] : undefined;
}

export function isByoProviderType(value: string | null | undefined): value is ByoProviderType {
  return !!value && value in PROVIDER_BY_ID;
}

/** Vault-eligible settings keys holding provider API keys. */
export const AI_API_KEY_SETTINGS: readonly string[] = PROVIDERS.map((p) => p.settings.apiKey);

/** Models pi-ai knows for this provider (empty for local/custom providers). */
export function listRegistryModels(def: ProviderDefinition): Model<Api>[] {
  if (!def.registry) return [];
  try {
    return getModels(def.registry) as Model<Api>[];
  } catch {
    return [];
  }
}

export interface BuildModelOptions {
  /** Overrides the definition's base URL (Ollama endpoint, custom endpoint). */
  baseUrl?: string;
}

/**
 * Build the pi-ai Model for a provider + model id. Registry models carry real
 * context windows and pricing; anything else uses the provider's wire protocol
 * with conservative defaults so an unlisted or brand-new model still works.
 */
export function buildProviderModel(
  def: ProviderDefinition,
  modelId: string,
  options: BuildModelOptions = {},
): Model<Api> {
  const id = modelId.trim() || def.defaultModel;
  const baseUrl = (options.baseUrl ?? def.baseUrl).replace(/\/+$/, "");

  const known = listRegistryModels(def).find((m) => m.id === id);
  if (known && !options.baseUrl) return known;

  return {
    id,
    name: id,
    api: known?.api ?? def.api,
    provider: def.registry ?? def.id,
    baseUrl,
    reasoning: known?.reasoning ?? false,
    input: known?.input ?? ["text"],
    cost: known?.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: known?.contextWindow ?? 128_000,
    maxTokens: known?.maxTokens ?? 8192,
  };
}
