
export type IntegrationCategory =
  | "communication"
  | "accounting"
  | "ecommerce"
  | "ai"
  | "storage"
  | "search";

export interface ConfigField {
  /** Field identifier — auto-prefixed with `{integrationId}_` for settings storage */
  key: string;
  /** Override the settings key instead of using `{integrationId}_{key}`. Use for legacy keys that don't follow the prefix convention. */
  settingsKey?: string;
  label: string;
  type: "text" | "password" | "number" | "select" | "toggle";
  placeholder?: string;
  defaultValue?: string;
  /** Options for "select" type fields */
  options?: { value: string; label: string }[];
  /** When true, test connection button is disabled if this field is empty */
  required?: boolean;
  helpText?: string;
  /**
   * Conditional display. Field is only shown when the condition is met.
   *
   * - `{ field: "provider", value: "google_custom" }` — exact match
   * - `{ field: "provider", value: "!=" }` — show when field is non-empty
   * - `{ field: "mode", value: "!local" }` — show when field is NOT "local"
   */
  showWhen?: { field: string; value: string };
}

export interface IntegrationDefinition {
  /** Unique identifier, used as settings key prefix (e.g. "web_search") */
  id: string;
  /** Display name shown in the UI */
  name: string;
  /** Short description of what this integration does */
  description: string;
  /** Lucide icon component */
  icon: React.ElementType;
  category: IntegrationCategory;

  /** Form fields rendered by IntegrationSettings */
  configFields: ConfigField[];
  /**
   * Test the connection using the current in-memory config values.
   * Config keys are the short field keys (e.g. "api_key"), not the prefixed settings keys.
   */
  testConnection?: (
    config: Record<string, string>
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Optional hook called after config is saved to settingsRepo */
  onSave?: (config: Record<string, string>) => Promise<void>;
}
