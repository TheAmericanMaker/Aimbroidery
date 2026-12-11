import { useEffect, useState } from "react";
import { Save, Check, Loader2, AlertCircle, CheckCircle, Inbox } from "lucide-react";
import { credentialVault } from "../lib/credentialVault";
import { testImapConnection } from "../lib/mailbox";

const IMAP_KEYS = [
  "imap_host",
  "imap_port",
  "imap_username",
  "imap_password",
  "imap_tls",
] as const;

type ImapKey = (typeof IMAP_KEYS)[number];

const DEFAULTS: Record<ImapKey, string> = {
  imap_host: "",
  imap_port: "993",
  imap_username: "",
  imap_password: "",
  imap_tls: "true",
};

const PROVIDER_PRESETS: { label: string; host: string; port: string }[] = [
  { label: "Gmail", host: "imap.gmail.com", port: "993" },
  { label: "Outlook", host: "outlook.office365.com", port: "993" },
  { label: "Yahoo", host: "imap.mail.yahoo.com", port: "993" },
];

export function ImapSettings() {
  const [config, setConfig] = useState<Record<ImapKey, string>>({ ...DEFAULTS });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    (async () => {
      const vals = await credentialVault.getMultiple([...IMAP_KEYS]);
      setConfig((prev) => {
        const next = { ...prev };
        for (const key of IMAP_KEYS) {
          if (vals[key] !== undefined) next[key] = vals[key];
        }
        return next;
      });
    })();
  }, []);

  function set(key: ImapKey) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setConfig((prev) => ({ ...prev, [key]: e.target.value }));
      setSaved(false);
      setTestResult(null);
    };
  }

  function applyPreset(preset: (typeof PROVIDER_PRESETS)[number]) {
    setConfig((prev) => ({
      ...prev,
      imap_host: preset.host,
      imap_port: preset.port,
      imap_tls: "true",
    }));
    setSaved(false);
    setTestResult(null);
  }

  async function handleSave() {
    setSaving(true);
    try {
      await credentialVault.setMultiple(config);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testImapConnection({
        host: config.imap_host,
        port: parseInt(config.imap_port) || 993,
        username: config.imap_username,
        password: config.imap_password,
        tls: config.imap_tls !== "false",
      });
      setTestResult({ ok: result.success, message: result.message });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Connection test failed";
      setTestResult({ ok: false, message: msg });
    } finally {
      setTesting(false);
    }
  }

  const isConfigured = config.imap_host.trim() !== "";

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-1">
        <Inbox size={16} className="text-primary" />
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">IMAP Email Server</h3>
      </div>
      <p className="text-xs text-text-muted">
        Configure an IMAP server to receive and view emails directly in the app. This enables the Mailbox feature.
      </p>

      <div className="flex gap-2 flex-wrap">
        {PROVIDER_PRESETS.map((p) => (
          <button
            key={p.label}
            onClick={() => applyPreset(p)}
            className="text-xs border border-border rounded px-2 py-1 hover:bg-surface-alt"
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-medium mb-1">IMAP Host</label>
          <input
            type="text"
            value={config.imap_host}
            onChange={set("imap_host")}
            placeholder="imap.gmail.com"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Port</label>
          <input
            type="number"
            value={config.imap_port}
            onChange={set("imap_port")}
            placeholder="993"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Username</label>
          <input
            type="text"
            value={config.imap_username}
            onChange={set("imap_username")}
            placeholder="user@gmail.com"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Password</label>
          <input
            type="password"
            value={config.imap_password}
            onChange={set("imap_password")}
            placeholder="App password"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Use TLS</label>
          <select
            value={config.imap_tls}
            onChange={set("imap_tls")}
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          >
            <option value="true">Yes (recommended)</option>
            <option value="false">No</option>
          </select>
          {config.imap_tls === "false" && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
              Warning: No encryption. Credentials will be sent in plain text. Only use on trusted local networks.
            </p>
          )}
        </div>
      </div>

      {testResult && (
        <div
          className={`flex items-center gap-2 text-sm px-3 py-2 rounded ${
            testResult.ok
              ? "bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400"
              : "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400"
          }`}
        >
          {testResult.ok ? <CheckCircle size={14} /> : <AlertCircle size={14} />}
          {testResult.message}
        </div>
      )}

      <div className="flex gap-2">
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded text-sm hover:bg-primary-hover disabled:opacity-50"
        >
          {saved ? <Check size={14} /> : <Save size={14} />}
          {saved ? "Saved" : "Save IMAP Settings"}
        </button>
        <button
          onClick={handleTest}
          disabled={testing || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {testing ? <Loader2 size={14} className="animate-spin" /> : <Inbox size={14} />}
          Test Connection
        </button>
      </div>
    </div>
  );
}
