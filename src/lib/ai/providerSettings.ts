import { settingsRepo } from "../repositories";
import { PROVIDERS, type ProviderType } from "./providerCatalog";

export type { ProviderType } from "./providerCatalog";

const LEGACY_HOSTED_PROVIDER = "bobbinboss";
const PROVIDER_TYPES = new Set<ProviderType>([...PROVIDERS.map((p) => p.id), "hosted"]);
const MIGRATION_KEYS = [
  "ai_provider",
  "ai_bobbinboss_quality",
  "ai_bobbinboss_endpoint",
  "ai_hosted_quality",
  "ai_hosted_endpoint",
] as const;

export function normalizeProviderType(value: string | null | undefined): ProviderType | "" {
  if (value === LEGACY_HOSTED_PROVIDER) return "hosted";
  return PROVIDER_TYPES.has(value as ProviderType) ? value as ProviderType : "";
}

export async function migrateLegacyAIProviderSettings(): Promise<void> {
  const values = await settingsRepo.getMultiple([...MIGRATION_KEYS]);
  const updates: Record<string, string> = {};

  if (values.ai_provider === LEGACY_HOSTED_PROVIDER) {
    updates.ai_provider = "hosted";
  }
  if (!("ai_hosted_quality" in values) && values.ai_bobbinboss_quality) {
    updates.ai_hosted_quality = values.ai_bobbinboss_quality;
  }
  if (!("ai_hosted_endpoint" in values) && values.ai_bobbinboss_endpoint) {
    updates.ai_hosted_endpoint = values.ai_bobbinboss_endpoint;
  }

  if (Object.keys(updates).length > 0) {
    await settingsRepo.setMultiple(updates);
  }
}
