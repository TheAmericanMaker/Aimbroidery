import { useEffect, useState } from "react";
import {
  Save, Check, Cloud, Loader2, AlertCircle, CheckCircle, Upload, Download,
  RefreshCw, Clock,
} from "lucide-react";
import { credentialVault } from "../lib/credentialVault";
import {
  testCloudConnection,
  uploadCloudBackup,
  listCloudBackups,
  restoreCloudBackup,
  getCloudBackupHistory,
  formatBytes,
  type CloudBackupEntry,
  type CloudBackupLogEntry,
} from "../lib/cloudBackup";

const CLOUD_KEYS = [
  "cloud_backup_endpoint",
  "cloud_backup_region",
  "cloud_backup_bucket",
  "cloud_backup_access_key",
  "cloud_backup_secret_key",
  "cloud_backup_passphrase",
  "cloud_backup_schedule",
] as const;

type CloudKey = (typeof CLOUD_KEYS)[number];

const DEFAULTS: Record<CloudKey, string> = {
  cloud_backup_endpoint: "",
  cloud_backup_region: "us-east-1",
  cloud_backup_bucket: "",
  cloud_backup_access_key: "",
  cloud_backup_secret_key: "",
  cloud_backup_passphrase: "",
  cloud_backup_schedule: "manual",
};

export function CloudBackupSettings() {
  const [config, setConfig] = useState<Record<CloudKey, string>>({ ...DEFAULTS });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<string | null>(null);
  const [remoteBackups, setRemoteBackups] = useState<CloudBackupEntry[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [history, setHistory] = useState<CloudBackupLogEntry[]>([]);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);

  useEffect(() => {
    loadSettings();
    loadHistory();
  }, []);

  async function loadSettings() {
    const vals = await credentialVault.getMultiple([...CLOUD_KEYS]);
    setConfig((prev) => {
      const next = { ...prev };
      for (const key of CLOUD_KEYS) {
        if (vals[key] !== undefined) next[key] = vals[key];
      }
      return next;
    });
  }

  async function loadHistory() {
    try {
      const h = await getCloudBackupHistory();
      setHistory(h);
    } catch { /* ignore */ }
  }

  function set(key: CloudKey) {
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
      const result = await testCloudConnection({
        endpoint: config.cloud_backup_endpoint,
        region: config.cloud_backup_region,
        bucket: config.cloud_backup_bucket,
        access_key: config.cloud_backup_access_key,
        secret_key: config.cloud_backup_secret_key,
      });
      setTestResult(result);
    } catch (err: any) {
      setTestResult({ ok: false, message: err.message || "Test failed" });
    } finally {
      setTesting(false);
    }
  }

  async function handleBackupNow() {
    setUploading(true);
    setUploadResult(null);
    try {
      const result = await uploadCloudBackup();
      setUploadResult(
        result.success
          ? `Backup uploaded (${formatBytes(result.size_bytes || 0)})`
          : `Upload failed: ${result.message}`
      );
      if (result.success) {
        loadHistory();
        handleRefreshRemote();
      }
    } catch (err: any) {
      setUploadResult(`Upload failed: ${err.message}`);
    } finally {
      setUploading(false);
    }
  }

  async function handleRefreshRemote() {
    setLoadingRemote(true);
    try {
      const backups = await listCloudBackups();
      setRemoteBackups(backups);
    } catch { /* ignore */ }
    setLoadingRemote(false);
  }

  async function handleRestore(objectKey: string) {
    setRestoring(objectKey);
    try {
      const result = await restoreCloudBackup(objectKey);
      if (result.success) {
        setUploadResult("Restore successful — please restart the app to use the restored data");
      } else {
        setUploadResult(`Restore failed: ${result.message}`);
      }
    } catch (err: any) {
      setUploadResult(`Restore failed: ${err.message}`);
    } finally {
      setRestoring(null);
      setConfirmRestore(null);
    }
  }

  const isConfigured =
    config.cloud_backup_bucket.trim() !== "" &&
    config.cloud_backup_access_key.trim() !== "" &&
    config.cloud_backup_passphrase.trim() !== "";

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-1">
        <Cloud size={16} className="text-primary" />
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">
          Cloud Backup
        </h3>
      </div>
      <p className="text-xs text-text-muted">
        Encrypt and upload database backups to S3-compatible storage (AWS S3, Backblaze B2, Wasabi).
        Backups are AES-256 encrypted with your passphrase before upload.
      </p>

      {/* Configuration Form */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium mb-1">S3 Endpoint URL</label>
          <input
            type="text"
            value={config.cloud_backup_endpoint}
            onChange={set("cloud_backup_endpoint")}
            placeholder="https://s3.us-west-000.backblazeb2.com (leave blank for AWS)"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
          <p className="text-xs text-text-muted mt-0.5">Leave empty for AWS S3. For Backblaze/Wasabi, enter the endpoint URL.</p>
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Region</label>
          <input
            type="text"
            value={config.cloud_backup_region}
            onChange={set("cloud_backup_region")}
            placeholder="us-east-1"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Bucket Name</label>
          <input
            type="text"
            value={config.cloud_backup_bucket}
            onChange={set("cloud_backup_bucket")}
            placeholder="my-backups"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Access Key</label>
          <input
            type="text"
            value={config.cloud_backup_access_key}
            onChange={set("cloud_backup_access_key")}
            placeholder="AKIAIOSFODNN7EXAMPLE"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Secret Key</label>
          <input
            type="password"
            value={config.cloud_backup_secret_key}
            onChange={set("cloud_backup_secret_key")}
            placeholder="Secret access key"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-sm font-medium mb-1">Encryption Passphrase</label>
          <input
            type="password"
            value={config.cloud_backup_passphrase}
            onChange={set("cloud_backup_passphrase")}
            placeholder="Strong passphrase for AES-256 encryption"
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          />
          <p className="text-xs text-text-muted mt-0.5">
            This passphrase encrypts your backups. You MUST remember it to restore data. We cannot recover it.
          </p>
        </div>
        <div>
          <label className="block text-sm font-medium mb-1">Auto Cloud Backup</label>
          <select
            value={config.cloud_backup_schedule}
            onChange={set("cloud_backup_schedule")}
            className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
          >
            <option value="manual">Manual only</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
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

      {uploadResult && (
        <div
          className={`flex items-center gap-2 text-sm px-3 py-2 rounded ${
            uploadResult.includes("failed")
              ? "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400"
              : "bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400"
          }`}
        >
          {uploadResult.includes("failed") ? <AlertCircle size={14} /> : <CheckCircle size={14} />}
          {uploadResult}
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded text-sm hover:bg-primary-hover disabled:opacity-50"
        >
          {saved ? <Check size={14} /> : <Save size={14} />}
          {saved ? "Saved" : "Save Settings"}
        </button>
        <button
          onClick={handleTest}
          disabled={testing || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {testing ? <Loader2 size={14} className="animate-spin" /> : <Cloud size={14} />}
          Test Connection
        </button>
        <button
          onClick={handleBackupNow}
          disabled={uploading || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          {uploading ? "Uploading..." : "Cloud Backup Now"}
        </button>
        <button
          onClick={handleRefreshRemote}
          disabled={loadingRemote || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {loadingRemote ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          View Cloud Backups
        </button>
      </div>

      {/* Remote Backups List */}
      {remoteBackups.length > 0 && (
        <div>
          <h4 className="text-sm font-medium mb-2">Cloud Backups</h4>
          <div className="border border-border rounded divide-y divide-border max-h-48 overflow-y-auto">
            {remoteBackups.map((b) => (
              <div key={b.key} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <span className="font-mono">{b.key.split("/").pop()}</span>
                  <span className="text-text-muted ml-2">{formatBytes(b.size_bytes)}</span>
                  {b.last_modified && (
                    <span className="text-text-muted ml-2">{b.last_modified}</span>
                  )}
                </div>
                {confirmRestore === b.key ? (
                  <div className="flex gap-1">
                    <button
                      onClick={() => handleRestore(b.key)}
                      disabled={restoring !== null}
                      className="px-2 py-1 bg-warning text-warning-foreground rounded text-xs hover:brightness-110 disabled:opacity-50"
                    >
                      {restoring === b.key ? "Restoring..." : "Confirm"}
                    </button>
                    <button
                      onClick={() => setConfirmRestore(null)}
                      className="px-2 py-1 border border-border rounded text-xs hover:bg-surface-alt"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setConfirmRestore(b.key)}
                    disabled={restoring !== null}
                    className="inline-flex items-center gap-1 px-2 py-1 border border-border rounded text-xs hover:bg-surface-alt disabled:opacity-50"
                  >
                    <Download size={10} /> Restore
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Backup History */}
      {history.length > 0 && (
        <div>
          <h4 className="text-sm font-medium mb-2 flex items-center gap-1">
            <Clock size={12} /> Recent Backup History
          </h4>
          <div className="border border-border rounded divide-y divide-border max-h-36 overflow-y-auto">
            {history.map((h) => (
              <div key={h.id} className="flex items-center justify-between px-3 py-1.5 text-xs">
                <div className="flex items-center gap-2">
                  {h.status === "success" ? (
                    <CheckCircle size={12} className="text-success" />
                  ) : (
                    <AlertCircle size={12} className="text-danger" />
                  )}
                  <span className="font-mono">{h.object_key.split("/").pop()}</span>
                  <span className="text-text-muted">{formatBytes(h.size_bytes)}</span>
                </div>
                <span className="text-text-muted">
                  {new Date(h.created_at).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
