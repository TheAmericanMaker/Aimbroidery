/**
 * AIProviderSettings — pick an AI provider and enter its key/model.
 *
 * Purely presentational: the parent owns the AIProviderConfig and the
 * Save/Test buttons so provider choice is saved together with the other AI
 * settings. Model lists come from pi-ai's registry; any id can be typed.
 */

import { useMemo, useState } from "react";
import { CheckCircle, ExternalLink, Eye, EyeOff } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  PROVIDERS,
  getProviderDefinition,
  listRegistryModels,
  type ProviderDefinition,
} from "../lib/ai/providerCatalog";
import type { AIProviderConfig } from "../lib/ai/providerConfig";
import { OllamaSettings } from "./OllamaSettings";

interface Props {
  value: AIProviderConfig;
  onChange: (next: AIProviderConfig) => void;
}

const KIND_BADGE: Record<ProviderDefinition["kind"], string> = {
  local: "Free · runs locally",
  cloud: "Your API key",
  custom: "Your endpoint",
};

export function AIProviderSettings({ value, onChange }: Props) {
  const definition = getProviderDefinition(value.provider);

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-xs font-medium mb-2">Provider</label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {PROVIDERS.map((p) => {
            const selected = value.provider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChange({ ...value, provider: p.id })}
                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                  selected ? "border-primary bg-primary/5" : "border-border hover:border-primary/40 hover:bg-surface-alt"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{p.label}</span>
                  {selected && <CheckCircle size={14} className="text-primary shrink-0" />}
                </div>
                <p className="text-[11px] text-text-muted mt-0.5 leading-snug">{p.tagline}</p>
                <span className="inline-block mt-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-surface-alt text-text-muted">
                  {KIND_BADGE[p.kind]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {definition?.id === "ollama" && (
        <OllamaSettings
          endpoint={value.ollamaEndpoint}
          model={value.models.ollama ?? ""}
          apiKey={value.apiKeys.ollama ?? ""}
          onEndpointChange={(endpoint) => onChange({ ...value, ollamaEndpoint: endpoint })}
          onModelChange={(model) => onChange({ ...value, models: { ...value.models, ollama: model } })}
          onApiKeyChange={(key) => onChange({ ...value, apiKeys: { ...value.apiKeys, ollama: key } })}
        />
      )}

      {definition?.kind === "cloud" && (
        <CloudProviderFields definition={definition} value={value} onChange={onChange} />
      )}

      {definition?.kind === "custom" && (
        <CustomEndpointFields definition={definition} value={value} onChange={onChange} />
      )}

      {definition && definition.kind !== "local" && (
        <p className="text-[11px] text-text-muted">
          Keys are encrypted on this computer and only sent to the provider you select.
        </p>
      )}
    </div>
  );
}

// ── Shared field pieces ──────────────────────────────────────────────────────

function ApiKeyField({
  definition,
  value,
  onChange,
  optional,
}: {
  definition: ProviderDefinition;
  value: string;
  onChange: (key: string) => void;
  optional?: boolean;
}) {
  const [reveal, setReveal] = useState(false);
  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="text-xs font-medium">API Key{optional ? " (optional)" : ""}</label>
        {definition.keyUrl && (
          <button
            type="button"
            onClick={() => openUrl(definition.keyUrl!)}
            className="flex items-center gap-1 text-[11px] text-primary hover:text-primary-hover cursor-pointer"
          >
            <ExternalLink size={11} />
            Get an API key
          </button>
        )}
      </div>
      <div className="relative">
        <input
          type={reveal ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={definition.keyPlaceholder ?? "API key"}
          autoComplete="off"
          spellCheck={false}
          className="w-full border border-border rounded-lg pl-3 pr-9 py-2 text-sm outline-none focus:border-primary font-mono bg-surface"
        />
        <button
          type="button"
          onClick={() => setReveal((r) => !r)}
          className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text cursor-pointer"
          title={reveal ? "Hide key" : "Show key"}
        >
          {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
      </div>
    </div>
  );
}

function CloudProviderFields({
  definition,
  value,
  onChange,
}: {
  definition: ProviderDefinition;
  value: AIProviderConfig;
  onChange: (next: AIProviderConfig) => void;
}) {
  const models = useMemo(() => listRegistryModels(definition), [definition]);
  const currentModel = value.models[definition.id] ?? "";
  const effectiveModel = currentModel || definition.defaultModel;
  const inRegistry = models.some((m) => m.id === effectiveModel);
  const [customModel, setCustomModel] = useState(!inRegistry && !!currentModel);

  const setModel = (model: string) =>
    onChange({ ...value, models: { ...value.models, [definition.id]: model } });

  return (
    <div className="space-y-3">
      <ApiKeyField
        definition={definition}
        value={value.apiKeys[definition.id] ?? ""}
        onChange={(key) => onChange({ ...value, apiKeys: { ...value.apiKeys, [definition.id]: key } })}
      />
      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="text-xs font-medium">Model</label>
          {models.length > 0 && (
            <button
              type="button"
              onClick={() => setCustomModel((c) => !c)}
              className="text-[11px] text-text-muted hover:text-text cursor-pointer"
            >
              {customModel ? "Choose from list" : "Enter a model id"}
            </button>
          )}
        </div>
        {customModel || models.length === 0 ? (
          <input
            type="text"
            value={currentModel}
            onChange={(e) => setModel(e.target.value)}
            placeholder={definition.defaultModel || "model-id"}
            spellCheck={false}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary font-mono bg-surface"
          />
        ) : (
          <select
            value={effectiveModel}
            onChange={(e) => setModel(e.target.value)}
            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface"
          >
            {!inRegistry && <option value={effectiveModel}>{effectiveModel}</option>}
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name === m.id ? m.id : `${m.name} (${m.id})`}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

function CustomEndpointFields({
  definition,
  value,
  onChange,
}: {
  definition: ProviderDefinition;
  value: AIProviderConfig;
  onChange: (next: AIProviderConfig) => void;
}) {
  return (
    <div className="space-y-3">
      <div>
        <label className="block text-xs font-medium mb-1">Base URL</label>
        <input
          type="url"
          value={value.customBaseUrl}
          onChange={(e) => onChange({ ...value, customBaseUrl: e.target.value })}
          placeholder="http://localhost:1234/v1"
          spellCheck={false}
          className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary font-mono bg-surface"
        />
        <p className="text-[11px] text-text-muted mt-1">
          The OpenAI-style endpoint root, usually ending in <code>/v1</code>. Local servers on this computer are reached directly; remote endpoints must use HTTPS.
        </p>
      </div>
      <ApiKeyField
        definition={definition}
        value={value.apiKeys[definition.id] ?? ""}
        onChange={(key) => onChange({ ...value, apiKeys: { ...value.apiKeys, [definition.id]: key } })}
        optional
      />
      <div>
        <label className="block text-xs font-medium mb-1">Model id</label>
        <input
          type="text"
          value={value.models[definition.id] ?? ""}
          onChange={(e) => onChange({ ...value, models: { ...value.models, [definition.id]: e.target.value } })}
          placeholder="exactly as the server names it"
          spellCheck={false}
          className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary font-mono bg-surface"
        />
      </div>
    </div>
  );
}
