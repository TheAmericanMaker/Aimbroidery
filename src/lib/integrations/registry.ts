import type { IntegrationCategory, IntegrationDefinition } from "./types";
import { credentialVault } from "../credentialVault";

const integrations: IntegrationDefinition[] = [];


export function registerIntegration(definition: IntegrationDefinition): void {
  integrations.push(definition);
}

export function getIntegration(id: string): IntegrationDefinition | undefined {
  return integrations.find((i) => i.id === id);
}

export function getAllIntegrations(): IntegrationDefinition[] {
  return [...integrations];
}

/** All registered local integrations are available in the open-source app. */
export function getAvailableIntegrations(): IntegrationDefinition[] {
  return [...integrations];
}


export function getIntegrationsByCategory(
  category: IntegrationCategory
): IntegrationDefinition[] {
  return integrations.filter((i) => i.category === category);
}

/** Resolve the settings key for a config field */
function resolveKey(integrationId: string, field: { key: string; settingsKey?: string }): string {
  return field.settingsKey || `${integrationId}_${field.key}`;
}

/**
 * Load config for an integration from settings.
 * Returns short field keys (e.g. "api_key"), not prefixed settings keys.
 * Goes through the credential vault so vault-eligible keys (such as
 * web_search_api_key) are decrypted; other keys pass through unchanged.
 */
export async function loadIntegrationConfig(
  id: string
): Promise<Record<string, string>> {
  const integration = getIntegration(id);
  if (!integration) return {};

  const settingsKeys = integration.configFields.map((f) =>
    resolveKey(id, f)
  );
  const raw = await credentialVault.getMultiple(settingsKeys);

  const config: Record<string, string> = {};
  for (const field of integration.configFields) {
    const settingsKey = resolveKey(id, field);
    config[field.key] = raw[settingsKey] || field.defaultValue || "";
  }
  return config;
}

/**
 * Save config for an integration to settings.
 * Accepts short field keys (e.g. "api_key") and translates to prefixed settings keys.
 * Vault-eligible keys are encrypted before they are written.
 */
export async function saveIntegrationConfig(
  id: string,
  config: Record<string, string>
): Promise<void> {
  const integration = getIntegration(id);
  if (!integration) return;

  const toSave: Record<string, string> = {};
  for (const field of integration.configFields) {
    const settingsKey = resolveKey(id, field);
    toSave[settingsKey] = config[field.key] || "";
  }
  await credentialVault.setMultiple(toSave);
}
