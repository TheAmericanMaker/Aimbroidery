import { useEffect, useState } from "react";
import { Save, Check, Loader2, Copy, Power, PowerOff, RefreshCw, Smartphone, Cloud, CloudOff, Upload } from "lucide-react";
import { settingsRepo, portalRepo } from "../lib/repositories";
import { invoke } from "@tauri-apps/api/core";
import { startSync, stopSync, getSyncStatus, fullSync, syncPortalBranding } from "../lib/portalSync";
import { isCloudAuthEnabled } from "../lib/cloudAuthClient";
import { HOSTED_SERVICES_ENABLED } from "../lib/featureFlags";
import { RoleGate } from "./RoleGate";

const PORTAL_KEYS = [
  "portal_enabled",
  "portal_port",
  "portal_shop_name",
  "portal_logo_url",
  "portal_contact_email",
  "portal_contact_phone",
  "portal_brand_color",
  "portal_owner_token",
  "portal_lan_access",
] as const;

type PortalKey = (typeof PORTAL_KEYS)[number];

const DEFAULTS: Record<PortalKey, string> = {
  portal_enabled: "false",
  portal_port: "3847",
  portal_shop_name: "",
  portal_logo_url: "",
  portal_contact_email: "",
  portal_contact_phone: "",
  portal_brand_color: "#2563eb",
  portal_owner_token: "",
  portal_lan_access: "false",
};

interface PortalStatus {
  running: boolean;
  port: number | null;
  local_url: string | null;
  lan_url: string | null;
}

export function PortalSettings() {
  const [config, setConfig] = useState<Record<PortalKey, string>>({ ...DEFAULTS });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [status, setStatus] = useState<PortalStatus | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadSettings();
    checkStatus();
  }, []);

  async function loadSettings() {
    const vals = await settingsRepo.getMultiple([...PORTAL_KEYS]);
    setConfig((prev) => {
      const next = { ...prev };
      for (const key of PORTAL_KEYS) {
        if (vals[key] !== undefined) next[key] = vals[key];
      }
      return next;
    });
  }

  async function checkStatus() {
    try {
      const s = await invoke<PortalStatus>("portal_status");
      setStatus(s);
    } catch {
      setStatus({ running: false, port: null, local_url: null, lan_url: null });
    }
  }

  function set(key: PortalKey) {
    return (e: React.ChangeEvent<HTMLInputElement>) => {
      setConfig((prev) => ({ ...prev, [key]: e.target.value }));
      setSaved(false);
      setError(null);
    };
  }

  async function handleSave() {
    setSaving(true);
    try {
      for (const key of PORTAL_KEYS) {
        await settingsRepo.set(key, config[key]);
      }
      await syncPortalBranding().catch(() => {});
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleStart() {
    setStarting(true);
    setError(null);
    try {
      const port = parseInt(config.portal_port) || 3847;
      const shopName = config.portal_shop_name || "My Embroidery Shop";
      const lanAccess = config.portal_lan_access === "true";
      await invoke("portal_start", { port, shopName, lanAccess });
      await settingsRepo.set("portal_enabled", "true");
      setConfig((prev) => ({ ...prev, portal_enabled: "true" }));
      await checkStatus();
    } catch (err) {
      setError(String(err));
    } finally {
      setStarting(false);
    }
  }

  async function handleStop() {
    setStopping(true);
    setError(null);
    try {
      await invoke("portal_stop");
      await settingsRepo.set("portal_enabled", "false");
      setConfig((prev) => ({ ...prev, portal_enabled: "false" }));
      await checkStatus();
    } catch (err) {
      setError(String(err));
    } finally {
      setStopping(false);
    }
  }

  async function handleGenerateDashboardToken() {
    try {
      const token = await portalRepo.getOrCreateDashboardToken();
      setConfig((prev) => ({ ...prev, portal_owner_token: token }));
      // Don't re-write `portal_owner_token` here — portalRepo already stored
      // both the plaintext and its hash in settings. Setting the plaintext
      // again would leave the hash out of sync.
    } catch (err) {
      setError(String(err));
    }
  }

  async function handleRotateDashboardToken() {
    if (
      !window.confirm(
        "Generate a new dashboard token? The old URL will stop working immediately and you'll need to copy the new one.",
      )
    ) {
      return;
    }
    try {
      const token = await portalRepo.rotateDashboardToken();
      setConfig((prev) => ({ ...prev, portal_owner_token: token }));
    } catch (err) {
      setError(String(err));
    }
  }

  function copyToClipboard(text: string, label: string) {
    navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(null), 2000);
  }

  const isRunning = status?.running ?? false;
  const dashboardUrl = status?.lan_url && config.portal_owner_token
    ? `${status.lan_url}/dashboard/${config.portal_owner_token}`
    : null;

  return (
    <div className="space-y-4">
      {/* Server Status */}
      <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-surface-alt/30">
        <div className={`w-2.5 h-2.5 rounded-full ${isRunning ? "bg-green-500 animate-pulse" : "bg-text-muted/30"}`} />
        <div className="flex-1">
          <div className="text-sm font-medium">
            Portal Server: {isRunning ? "Running" : "Stopped"}
          </div>
          {isRunning && status?.lan_url && (
            <div className="text-xs text-text-muted mt-0.5">
              LAN: {status.lan_url} · Local: {status.local_url}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          {!isRunning ? (
            <button
              onClick={handleStart}
              disabled={starting}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-green-600 text-white rounded hover:bg-green-700 disabled:opacity-50 cursor-pointer"
            >
              {starting ? <Loader2 size={12} className="animate-spin" /> : <Power size={12} />}
              Start Server
            </button>
          ) : (
            <button
              onClick={handleStop}
              disabled={stopping}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50 cursor-pointer"
            >
              {stopping ? <Loader2 size={12} className="animate-spin" /> : <PowerOff size={12} />}
              Stop Server
            </button>
          )}
          <button
            onClick={checkStatus}
            className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-text-muted hover:text-text border border-border rounded cursor-pointer"
          >
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      {/* Configuration */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs text-text-muted block mb-1">Shop Name (shown on portal)</label>
          <input
            type="text"
            value={config.portal_shop_name}
            onChange={set("portal_shop_name")}
            placeholder="My Embroidery Shop"
            className="w-full px-3 py-1.5 text-sm border border-border rounded bg-surface"
          />
        </div>
        <div>
          <label className="text-xs text-text-muted block mb-1">Port</label>
          <input
            type="number"
            value={config.portal_port}
            onChange={set("portal_port")}
            placeholder="3847"
            min={1024}
            max={65535}
            className="w-full px-3 py-1.5 text-sm border border-border rounded bg-surface"
          />
        </div>
        <div>
          <label className="text-xs text-text-muted block mb-1">Portal Accent Color</label>
          <input
            type="color"
            value={config.portal_brand_color || "#2563eb"}
            onChange={set("portal_brand_color")}
            className="w-full h-[34px] px-2 py-1 text-sm border border-border rounded bg-surface"
          />
        </div>
        <div>
          <label className="text-xs text-text-muted block mb-1">Portal Contact Email</label>
          <input
            type="email"
            value={config.portal_contact_email}
            onChange={set("portal_contact_email")}
            placeholder="Defaults to business email"
            className="w-full px-3 py-1.5 text-sm border border-border rounded bg-surface"
          />
        </div>
        <div>
          <label className="text-xs text-text-muted block mb-1">Portal Contact Phone</label>
          <input
            type="tel"
            value={config.portal_contact_phone}
            onChange={set("portal_contact_phone")}
            placeholder="Defaults to business phone"
            className="w-full px-3 py-1.5 text-sm border border-border rounded bg-surface"
          />
        </div>
        <div className="col-span-2">
          <label className="text-xs text-text-muted block mb-1">Public Logo URL (optional)</label>
          <input
            type="url"
            value={config.portal_logo_url}
            onChange={set("portal_logo_url")}
            placeholder="https://example.com/logo.png"
            className="w-full px-3 py-1.5 text-sm border border-border rounded bg-surface"
          />
          <p className="text-xs text-text-muted mt-1">
            The LAN portal can use your uploaded business logo. The cloud portal needs a public logo URL until asset uploads are added.
          </p>
        </div>
        <div>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              checked={config.portal_lan_access === "true"}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  portal_lan_access: e.target.checked ? "true" : "false",
                }))
              }
              className="rounded border-border"
            />
            <span>Share on LAN</span>
          </label>
          <p className="text-xs text-text-muted mt-1">
            When enabled, other devices on your network can access the portal. When disabled, only this computer can reach it.
          </p>
        </div>
      </div>

      {/* Owner Dashboard Token */}
      <div>
        <label className="text-xs text-text-muted block mb-1">Owner Dashboard Token</label>
        <div className="flex gap-2">
          <input
            type="text"
            value={config.portal_owner_token}
            readOnly
            className="flex-1 px-3 py-1.5 text-sm border border-border rounded bg-surface-alt text-text-muted font-mono text-xs"
            placeholder="Click Generate to create a dashboard token"
          />
          {!config.portal_owner_token ? (
            <button
              onClick={handleGenerateDashboardToken}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-primary text-white rounded hover:bg-primary-hover cursor-pointer"
            >
              Generate
            </button>
          ) : (
            <>
              <button
                onClick={() => copyToClipboard(config.portal_owner_token, "dashboard")}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-border rounded hover:bg-surface-alt cursor-pointer"
              >
                {copied === "dashboard" ? <Check size={12} /> : <Copy size={12} />}
                {copied === "dashboard" ? "Copied" : "Copy"}
              </button>
              <RoleGate action="change_settings">
                <button
                  onClick={handleRotateDashboardToken}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-border rounded hover:bg-surface-alt cursor-pointer"
                  title="Generate a new dashboard URL. The old one will stop working."
                >
                  Rotate
                </button>
              </RoleGate>
            </>
          )}
        </div>
        {dashboardUrl && (
          <div className="flex items-center gap-2 mt-2">
            <Smartphone size={12} className="text-primary" />
            <span className="text-xs text-text-muted">Mobile dashboard:</span>
            <button
              onClick={() => copyToClipboard(dashboardUrl, "dashboardUrl")}
              className="text-xs text-primary hover:underline cursor-pointer"
            >
              {dashboardUrl}
            </button>
            {copied === "dashboardUrl" && <span className="text-xs text-green-600">Copied!</span>}
          </div>
        )}
      </div>

      {/* Save button */}
      <div className="flex items-center gap-3">
        <button
          onClick={handleSave}
          disabled={saving}
          className="flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium bg-primary text-white rounded hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
        >
          {saving ? (
            <Loader2 size={14} className="animate-spin" />
          ) : saved ? (
            <Check size={14} />
          ) : (
            <Save size={14} />
          )}
          {saved ? "Saved" : "Save Settings"}
        </button>
      </div>

      {/* Cloud Customer Portal Sync — only in builds that expose hosted services */}
      {HOSTED_SERVICES_ENABLED && <CloudSyncSection />}

      {/* How it works */}
      <div className="text-xs text-text-muted space-y-1 pt-2 border-t border-border">
        <div className="font-medium text-text mb-1">How the Customer Portal works:</div>
        <p><strong>LAN Portal</strong> — Starts a small web server on your local network for the owner dashboard and employee access.</p>
        {HOSTED_SERVICES_ENABLED ? (
          <p><strong>Cloud Portal</strong> — Syncs order/proof/invoice data to the cloud so customers can view their order status, approve proofs, and see invoices from anywhere on the internet. Requires a connected hosted-services account.</p>
        ) : (
          <p><strong>Internet-facing portal</strong> — Planned as an optional hosted service; not available in this release. The LAN portal works without any account.</p>
        )}
        <p>Tokens are unique per order/invoice/proof. Customers only see their own data.</p>
      </div>

      {error && (
        <p className="text-xs text-red-500 mt-1">{error}</p>
      )}
    </div>
  );
}

// ── Cloud Portal Sync Section ───────────────────────────────────────────────

function CloudSyncSection() {
  const [cloudEnabled, setCloudEnabled] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(false);
  const [syncStatus, setSyncStatus] = useState(getSyncStatus());
  const [syncing, setSyncing] = useState(false);
  const [fullSyncResult, setFullSyncResult] = useState<string | null>(null);

  useEffect(() => {
    checkCloudAuth();
    loadSyncSetting();
    const interval = setInterval(() => setSyncStatus(getSyncStatus()), 5000);
    return () => clearInterval(interval);
  }, []);

  async function checkCloudAuth() {
    const enabled = await isCloudAuthEnabled();
    setCloudEnabled(enabled);
  }

  async function loadSyncSetting() {
    const val = await settingsRepo.get("portal_sync_enabled");
    setSyncEnabled(val === "true");
  }

  async function handleToggleSync() {
    const newVal = !syncEnabled;
    setSyncEnabled(newVal);
    await settingsRepo.set("portal_sync_enabled", newVal ? "true" : "false");

    if (newVal) {
      await startSync();
    } else {
      stopSync();
    }
    setSyncStatus(getSyncStatus());
  }

  async function handleFullSync() {
    setSyncing(true);
    setFullSyncResult(null);
    try {
      const result = await fullSync();
      setFullSyncResult(
        `Synced ${result.orders} orders, ${result.proofs} proofs, ${result.invoices} invoices`,
      );
      setTimeout(() => setFullSyncResult(null), 5000);
    } catch (err) {
      setFullSyncResult(`Error: ${String(err)}`);
    } finally {
      setSyncing(false);
      setSyncStatus(getSyncStatus());
    }
  }

  if (!cloudEnabled) {
    return (
      <div className="p-3 rounded-lg border border-border bg-surface-alt/30">
        <div className="flex items-center gap-2 text-sm text-text-muted">
          <CloudOff size={14} />
          <span>Cloud portal sync requires an active cloud connection. Connect your hosted-services account in Settings to enable it.</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 pt-3 border-t border-border">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Cloud size={14} className="text-primary" />
          <span className="text-sm font-medium">Cloud Customer Portal</span>
        </div>
        <button
          onClick={handleToggleSync}
          className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors cursor-pointer ${
            syncEnabled ? "bg-primary" : "bg-text-muted/30"
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
              syncEnabled ? "translate-x-4" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      {syncEnabled && (
        <div className="space-y-2">
          {/* Sync status */}
          <div className="flex items-center gap-3 p-2 rounded border border-border bg-surface-alt/20 text-xs">
            <div className={`w-2 h-2 rounded-full ${syncStatus.enabled ? "bg-green-500" : "bg-text-muted/30"}`} />
            <div className="flex-1">
              <span className="text-text-muted">
                {syncStatus.lastSyncAt
                  ? `Last sync: ${new Date(syncStatus.lastSyncAt).toLocaleTimeString()}`
                  : "No syncs yet"}
                {syncStatus.pendingItems > 0 && ` · ${syncStatus.pendingItems} pending`}
              </span>
              {syncStatus.lastError && (
                <div className="text-red-500 mt-0.5">{syncStatus.lastError}</div>
              )}
            </div>
            <button
              onClick={handleFullSync}
              disabled={syncing}
              className="flex items-center gap-1 px-2 py-1 text-xs border border-border rounded hover:bg-surface-alt cursor-pointer disabled:opacity-50"
            >
              {syncing ? <Loader2 size={10} className="animate-spin" /> : <Upload size={10} />}
              Full Sync
            </button>
          </div>

          {fullSyncResult && (
            <p className={`text-xs ${fullSyncResult.startsWith("Error") ? "text-red-500" : "text-green-600"}`}>
              {fullSyncResult}
            </p>
          )}

          <p className="text-xs text-text-muted">
            When a customer portal URL is explicitly configured, customer-facing links can work outside your LAN. Order status, proof approvals, and invoices sync automatically when data changes.
          </p>
        </div>
      )}
    </div>
  );
}
