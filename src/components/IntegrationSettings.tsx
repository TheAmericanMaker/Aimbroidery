import { useEffect, useState } from "react";
import { CheckCircle, XCircle } from "lucide-react";
import type { ConfigField, IntegrationDefinition } from "../lib/integrations/types";
import { registerAllIntegrations, loadIntegrationConfig, saveIntegrationConfig } from "../lib/integrations";

function shouldShowField(
  field: ConfigField,
  config: Record<string, string>
): boolean {
  if (!field.showWhen) return true;
  const { field: dependsOn, value } = field.showWhen;
  const currentValue = config[dependsOn] || "";
  if (value === "!=") return currentValue !== "";
  if (value.startsWith("!")) return currentValue !== value.slice(1);
  return currentValue === value;
}

export function IntegrationSettings({
  integration,
}: {
  integration: IntegrationDefinition;
}) {
  const [config, setConfig] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  useEffect(() => {
    registerAllIntegrations();
    loadIntegrationConfig(integration.id).then(setConfig);
  }, [integration.id]);

  function updateField(key: string, value: string) {
    setConfig((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSave() {
    setSaving(true);
    await saveIntegrationConfig(integration.id, config);
    if (integration.onSave) {
      await integration.onSave(config);
    }
    setSaving(false);
    setResult({ ok: true, message: `${integration.name} settings saved` });
    setTimeout(() => setResult(null), 2000);
  }

  async function handleTest() {
    if (!integration.testConnection) return;
    setTesting(true);
    setResult(null);
    try {
      const res = await integration.testConnection(config);
      setResult({
        ok: res.ok,
        message: res.ok
          ? "Connection successful"
          : res.error || "Connection failed",
      });
    } catch (err: any) {
      setResult({ ok: false, message: err?.message || "Test failed" });
    }
    setTesting(false);
  }

  const hasRequiredEmpty = integration.configFields.some(
    (f) =>
      f.required &&
      shouldShowField(f, config) &&
      !(config[f.key] || "").trim()
  );

  return (
    <div className="space-y-3">
      {integration.configFields.map((field) => {
        if (!shouldShowField(field, config)) return null;

        return (
          <div key={field.key}>
            {field.type === "toggle" ? (
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <button
                  onClick={() =>
                    updateField(
                      field.key,
                      config[field.key] === "true" ? "false" : "true"
                    )
                  }
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                    config[field.key] === "true"
                      ? "bg-primary"
                      : "bg-gray-300 dark:bg-gray-600"
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                      config[field.key] === "true"
                        ? "translate-x-6"
                        : "translate-x-1"
                    }`}
                  />
                </button>
                {field.label}
              </label>
            ) : (
              <label className="block text-sm font-medium mb-1">
                {field.label}
              </label>
            )}

            {field.type === "select" && (
              <select
                value={config[field.key] || ""}
                onChange={(e) => updateField(field.key, e.target.value)}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary bg-surface"
              >
                {field.options?.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}

            {field.type === "text" && (
              <input
                type="text"
                value={config[field.key] || ""}
                onChange={(e) => updateField(field.key, e.target.value)}
                placeholder={field.placeholder}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
              />
            )}

            {field.type === "password" && (
              <input
                type="password"
                value={config[field.key] || ""}
                onChange={(e) => updateField(field.key, e.target.value)}
                placeholder={field.placeholder}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary font-mono"
              />
            )}

            {field.type === "number" && (
              <input
                type="number"
                value={config[field.key] || ""}
                onChange={(e) => updateField(field.key, e.target.value)}
                placeholder={field.placeholder}
                className="w-full px-3 py-2 border border-border rounded-lg text-sm outline-none focus:border-primary"
              />
            )}

            {field.helpText && (
              <p className="text-xs text-text-muted mt-1">{field.helpText}</p>
            )}
          </div>
        );
      })}

      <div className="flex items-center gap-3">
        {integration.testConnection && (
          <button
            onClick={handleTest}
            disabled={testing || hasRequiredEmpty}
            className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm font-medium cursor-pointer disabled:opacity-50"
          >
            {testing ? "Testing..." : "Test Connection"}
          </button>
        )}
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:opacity-90 text-sm font-medium cursor-pointer disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save"}
        </button>
        {result && (
          <span
            className={`flex items-center gap-1 text-xs ${
              result.ok ? "text-success" : "text-danger"
            }`}
          >
            {result.ok ? (
              <CheckCircle size={12} />
            ) : (
              <XCircle size={12} />
            )}
            {result.message}
          </span>
        )}
      </div>
    </div>
  );
}
