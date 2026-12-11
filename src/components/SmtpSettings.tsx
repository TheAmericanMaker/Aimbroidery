import { useEffect, useState } from "react";
import { Save, Check, Send, Loader2, AlertCircle, CheckCircle, Server } from "lucide-react";
import { credentialVault } from "../lib/credentialVault";
import { testSmtpConnection } from "../lib/email";

const SMTP_KEYS = [
  "smtp_host",
  "smtp_port",
  "smtp_username",
  "smtp_password",
  "smtp_tls",
  "smtp_from_name",
  "smtp_from_email",
] as const;

type SmtpKey = (typeof SMTP_KEYS)[number];

const DEFAULTS: Record<SmtpKey, string> = {
  smtp_host: "",
  smtp_port: "587",
  smtp_username: "",
  smtp_password: "",
  smtp_tls: "starttls",
  smtp_from_name: "",
  smtp_from_email: "",
};

export function SmtpSettings() {
  const [config, setConfig] = useState<Record<SmtpKey, string>>({ ...DEFAULTS });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    (async () => {
      const vals = await credentialVault.getMultiple([...SMTP_KEYS]);
      setConfig((prev) => {
        const next = { ...prev };
        for (const key of SMTP_KEYS) {
          if (vals[key] !== undefined) next[key] = vals[key];
        }
        return next;
      });
    })();
  }, []);

  function set(key: SmtpKey) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setConfig((prev) => ({ ...prev, [key]: e.target.value }));
      setSaved(false);
      setTestResult(null);
    };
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
      const result = await testSmtpConnection({
        host: config.smtp_host,
        port: parseInt(config.smtp_port) || 587,
        username: config.smtp_username,
        password: config.smtp_password,
        tls: config.smtp_tls,
        from_name: config.smtp_from_name,
        from_email: config.smtp_from_email,
      });
      setTestResult(result);
    } catch (err: any) {
      setTestResult({ ok: false, message: err.message || "Connection test failed" });
    } finally {
      setTesting(false);
    }
  }

  const isConfigured = config.smtp_host.trim() !== "" && config.smtp_from_email.trim() !== "";

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-1">
        <Server size={16} className="text-primary" />
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">SMTP Email Server</h3>
      </div>
      <p className="text-xs text-text-muted">
        Configure an SMTP server to send emails directly from the app. Without this, email buttons will open your default mail client instead.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-sm font-medium mb-1">SMTP Host</label>
          <input
            type="text"
            value={config.smtp_host}
            onChange={set("smtp_host")}
            placeholder="smtp.gmail.com"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Port</label>
          <input
            type="number"
            value={config.smtp_port}
            onChange={set("smtp_port")}
            placeholder="587"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Username</label>
          <input
            type="text"
            value={config.smtp_username}
            onChange={set("smtp_username")}
            placeholder="user@gmail.com"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Password</label>
          <input
            type="password"
            value={config.smtp_password}
            onChange={set("smtp_password")}
            placeholder="App password or SMTP password"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Security</label>
          <select
            value={config.smtp_tls}
            onChange={set("smtp_tls")}
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          >
            <option value="starttls">STARTTLS (port 587)</option>
            <option value="tls">TLS/SSL (port 465)</option>
            <option value="none">None (port 25)</option>
          </select>
          {config.smtp_tls === "none" && (
            <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
              Warning: No encryption. Credentials will be sent in plain text. Only use on trusted local networks.
            </p>
          )}
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">From Name</label>
          <input
            type="text"
            value={config.smtp_from_name}
            onChange={set("smtp_from_name")}
            placeholder="Your Business Name"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium mb-1">From Email</label>
          <input
            type="email"
            value={config.smtp_from_email}
            onChange={set("smtp_from_email")}
            placeholder="noreply@yourbusiness.com"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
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
          {saved ? "Saved" : "Save SMTP Settings"}
        </button>
        <button
          onClick={handleTest}
          disabled={testing || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {testing ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
          Test Connection
        </button>
      </div>
    </div>
  );
}
