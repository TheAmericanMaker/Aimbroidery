import { useEffect, useRef, useState } from "react";
import {
  Save, Check, Cloud, Loader2, AlertCircle, CheckCircle, Upload, Download,
  RefreshCw, Clock,
} from "lucide-react";
import { credentialVault } from "../lib/credentialVault";
import {
  CLOUD_KEYS,
  saveCloudSettings,
  cloudConfigFromSettings,
  validAwsProfile,
  testCloudConnection,
  uploadCloudBackup,
  listCloudBackups,
  restoreCloudBackup,
  getCloudBackupHistory,
  formatBytes,
  describeCoverage,
  type RecoveryCoverage,
  type CloudBackupEntry,
  type CloudBackupResult,
  type CloudBackupLogEntry,
} from "../lib/cloudBackup";

const FORM_KEYS = [...CLOUD_KEYS, "cloud_backup_schedule"] as const;
type CloudKey = (typeof FORM_KEYS)[number];

const DEFAULTS: Record<CloudKey, string> = {
  cloud_backup_auth: "keys",
  cloud_backup_aws_profile: "",
  cloud_backup_endpoint: "",
  cloud_backup_region: "us-east-1",
  cloud_backup_bucket: "",
  cloud_backup_access_key: "",
  cloud_backup_secret_key: "",
  cloud_backup_passphrase: "",
  cloud_backup_schedule: "manual",
};

function Omissions({ coverage }: { coverage?: RecoveryCoverage }) {
  if (!coverage || !(coverage.missing.length || coverage.external.length)) return null;
  return (
    <details className="text-xs text-warning" open>
      <summary className="cursor-pointer">Not included — recover these files separately</summary>
      <ul className="mt-1 max-h-28 overflow-y-auto break-all">
        {coverage.missing.map(path => <li key={path}>Missing: {path}</li>)}
        {coverage.external.map(path => <li key={path}>External: {path}</li>)}
      </ul>
    </details>
  );
}

export function CloudBackupSettings() {
  const [config, setConfig] = useState<Record<CloudKey, string>>({ ...DEFAULTS });
  const [loading, setLoading] = useState(true);
  const [formError, setFormError] = useState("");
  const [listError, setListError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [uploading, setUploading] = useState<"database" | "recovery" | null>(null);
  const [uploadResult, setUploadResult] = useState<CloudBackupResult | null>(null);
  const [confirmUpload, setConfirmUpload] = useState(false);
  const [review, setReview] = useState<{
    coverage: RecoveryCoverage;
    finish: (approve: boolean) => void;
  } | null>(null);
  const [remoteBackups, setRemoteBackups] = useState<CloudBackupEntry[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [history, setHistory] = useState<CloudBackupLogEntry[]>([]);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<string | null>(null);
  const [restoreResult, setRestoreResult] = useState<CloudBackupResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const pendingRestore = useRef<AbortController | null>(null);
  const busy = loading || saving || testing || !!uploading || loadingRemote || restoring !== null || !!restoreResult?.success;

  useEffect(() => {
    loadSettings();
    loadHistory();
    return () => pendingRestore.current?.abort();
  }, []);

  async function loadSettings() {
    try {
      const vals = await credentialVault.getMultiple([...FORM_KEYS]);
      const next = { ...DEFAULTS };
      for (const key of FORM_KEYS) {
        if (vals[key] !== undefined) next[key] = vals[key];
      }
      if (!next.cloud_backup_auth) next.cloud_backup_auth = "keys";
      setConfig(next);
      setLoading(false);
    } catch {
      setFormError("Could not load backup settings. Reopen Settings to try again.");
    }
  }

  async function loadHistory() {
    try {
      const h = await getCloudBackupHistory();
      setHistory(h);
    } catch { /* ignore */ }
  }

  function set(key: CloudKey) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      const value = e.target.value;
      setConfig(prev => ({ ...prev, [key]: value }));
      setListError("");
      setFormError("");
      setDirty(true);
      setRemoteBackups([]);
      setConfirmRestore(null);
      setConfirmUpload(false);
      setUploadResult(null);
      setRestoreResult(null);
      setSaved(false);
      setTestResult(null);
    };
  }

  const login = config.cloud_backup_auth === "aws-login";
  const selected = login
    ? { ...config, cloud_backup_endpoint: "", cloud_backup_access_key: "", cloud_backup_secret_key: "" }
    : { ...config, cloud_backup_aws_profile: "" };
  const destination = cloudConfigFromSettings(selected);
  const incomplete = !["keys", "aws-login"].includes(config.cloud_backup_auth);

  async function handleSave() {
    setSaving(true);
    try {
      await saveCloudSettings(selected);
      setConfig(selected);
      setDirty(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch {
      setFormError("Could not save all settings. Save again before relying on scheduled backups.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    if (!destination) return;
    setTesting(true);
    setTestResult(null);
    try {
      const result = await testCloudConnection(destination);
      setTestResult(result);
    } catch (err: any) {
      setTestResult({ ok: false, message: err.message || "Test failed" });
    } finally {
      setTesting(false);
    }
  }

  async function handleBackupNow(format: "database" | "recovery") {
    setConfirmUpload(false);
    setConfirmRestore(null);
    if (!destination) return;
    setUploading(format);
    setUploadResult(null);
    setRestoreResult(null);
    try {
      const result = await uploadCloudBackup(format === "database" ? "database" : { recovery: destination });
      setUploadResult(result);
      loadHistory();
      if (result.success) {
        handleRefreshRemote();
      }
    } catch (err) {
      setUploadResult({ success: false, message: String(err), object_key: null, size_bytes: null });
    } finally {
      setUploading(null);
    }
  }

  async function handleRefreshRemote() {
    setListError("");
    setLoadingRemote(true);
    setConfirmRestore(null);
    try {
      const backups = await listCloudBackups();
      setRemoteBackups(backups);
    } catch (error) {
      setRemoteBackups([]);
      setListError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingRemote(false);
    }
  }

  async function handleRestore(objectKey: string) {
    setConfirmUpload(false);
    const controller = new AbortController();
    pendingRestore.current = controller;
    setRestoreResult(null);
    setUploadResult(null);
    setTestResult(null);
    setRestoring(objectKey);
    try {
      const result = await restoreCloudBackup(objectKey, controller.signal, coverage =>
        new Promise<boolean>(resolve => {
          controller.signal.addEventListener("abort", () => resolve(false), { once: true });
          setReview({ coverage, finish: approve => { setReview(null); resolve(approve); } });
        }),
      );
      setRestoreResult(result);
    } finally {
      pendingRestore.current = null;
      setRestoring(null);
      setConfirmRestore(null);
    }
  }

  const isConfigured = destination !== null;
  const badProfile = login && !validAwsProfile(config.cloud_backup_aws_profile);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 mb-1">
        <Cloud size={16} className="text-primary" />
        <h3 className="text-sm font-semibold text-text-muted uppercase tracking-wide">
          Cloud Backup
        </h3>
      </div>
      <p className="text-xs text-text-muted">
        Cloud Backup Now and scheduled backups encrypt only the local SQLite database.
        Choose Upload Recovery to include managed artwork and stitch files once.
        Neither option includes externally linked files, the vault key or PostgreSQL data.
      </p>

      {/* Configuration Form */}
      <fieldset disabled={busy} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="sm:col-span-2 text-sm font-medium">
          Storage credentials
          <select aria-label="Storage credentials" value={config.cloud_backup_auth} onChange={set("cloud_backup_auth")}
            className="mt-1 w-full border border-border rounded px-3 py-2 text-sm bg-surface">
            {incomplete && <option value={config.cloud_backup_auth} disabled>Select credentials again</option>}
            <option value="keys">Access keys (S3-compatible storage)</option>
            <option value="aws-login">Amazon S3 — temporary AWS login</option>
          </select>
        </label>
        {login ? (
          <div className="sm:col-span-2 space-y-1">
            <label className="block text-sm font-medium">
              AWS profile name
              <input aria-label="AWS profile name" autoComplete="off" spellCheck={false} maxLength={128}
                value={config.cloud_backup_aws_profile} onChange={set("cloud_backup_aws_profile")}
                placeholder="shop-backup" className="mt-1 w-full border border-border rounded px-3 py-2 text-sm bg-surface" />
            </label>
            <p className="text-xs text-text-muted">
              Use a dedicated, non-root AWS CLI login and a bucket in the same AWS account. Sign in outside the app. Never paste a session token here.
            </p>
            {badProfile ? (
              <p className="text-xs text-warning">Enter a named profile (not default). Start with a letter or number; use only letters, numbers, dots, underscores and hyphens.</p>
            ) : (
              <p className="text-xs text-text-muted">Sign in: <code>aws login --profile {config.cloud_backup_aws_profile}</code>. Scheduled backups require an active session.</p>
            )}
            {(config.cloud_backup_endpoint || config.cloud_backup_access_key || config.cloud_backup_secret_key) && (
              <p className="text-xs text-warning">Saving this choice removes the previous endpoint and access keys from these settings.</p>
            )}
          </div>
        ) : (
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
        )}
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
        {!login && <>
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
        </>}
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
          <label className="block text-sm font-medium mb-1">Auto Cloud Backup (database only)</label>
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
      </fieldset>
      {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
      {listError && <p role="alert" className="text-sm text-danger">{listError}</p>}
      {dirty && <p className="text-xs text-text-muted">Save settings before uploading or listing backups.</p>}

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
        <div role="status" className={`text-sm break-words ${!uploadResult.success ? "text-danger" : uploadResult.needsAttention ? "text-warning" : "text-success"}`}>
          {!uploadResult.success && "Upload failed: "}{uploadResult.message}
          {uploadResult.size_bytes != null && ` (${formatBytes(uploadResult.size_bytes)})`}
          <Omissions coverage={uploadResult.recovery} />
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        <button
          onClick={handleSave}
          disabled={busy || incomplete || badProfile}
          className="inline-flex items-center gap-2 bg-primary text-white px-4 py-2 rounded text-sm hover:bg-primary-hover disabled:opacity-50"
        >
          {saved ? <Check size={14} /> : <Save size={14} />}
          {saved ? "Saved" : "Save Settings"}
        </button>
        <button
          onClick={handleTest}
          disabled={busy || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {testing ? <Loader2 size={14} className="animate-spin" /> : <Cloud size={14} />}
          Test Connection
        </button>
        <button
          onClick={() => handleBackupNow("database")}
          disabled={busy || dirty || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {uploading === "database" ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          Cloud Backup Now
        </button>
        <button
          onClick={() => { setConfirmRestore(null); setConfirmUpload(true); }}
          disabled={busy || dirty || !isConfigured || confirmUpload}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {uploading === "recovery" ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
          Upload Recovery
        </button>
        <button
          onClick={handleRefreshRemote}
          disabled={busy || dirty || !isConfigured}
          className="inline-flex items-center gap-2 border border-border px-4 py-2 rounded text-sm hover:bg-surface-alt disabled:opacity-50"
        >
          {loadingRemote ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          View Cloud Backups
        </button>
      </div>

      {confirmUpload && (
        <div className="space-y-2 rounded border border-border p-3 text-sm break-words">
          <p>Upload one encrypted recovery package to <strong>{config.cloud_backup_bucket}</strong> ({login ? `AWS profile ${config.cloud_backup_aws_profile}, ${destination?.region}` : config.cloud_backup_endpoint || "AWS S3"})?
            This sends shop records, messages, file references and available managed artwork and stitch files. Service credential settings are excluded.
            Keep the passphrase separately. Maximum 128 MiB. Your schedule won’t change.</p>
          <button disabled={busy} onClick={() => handleBackupNow("recovery")} className="bg-primary text-white rounded px-3 py-2">Confirm Recovery Upload</button>
          <button disabled={busy} onClick={() => setConfirmUpload(false)} className="ml-2 px-3 py-2">Cancel</button>
        </div>
      )}
      {review && (
        <div role="group" aria-label="Review recovery" className="space-y-2 rounded border border-border p-3 text-sm break-words">
          <p className="font-medium">{restoring?.split("/").pop()}</p>
          <p>{describeCoverage(review.coverage)}</p>
          <Omissions coverage={review.coverage} />
          <p>Replace the local SQLite database and settings? Files will go into a new folder. Close other instances first.
            This clears trusted sign-in. After restart, sign in to the restored shop, reconnect storage and check the approved files before sewing.</p>
          <button onClick={() => review.finish(true)} className="rounded bg-warning text-warning-foreground px-3 py-2">Replace Local Shop</button>
          <button onClick={() => review.finish(false)} className="ml-2 px-3 py-2">Cancel</button>
        </div>
      )}
      {restoreResult && (
        <p role="status" className={`text-sm break-words ${!restoreResult.success ? "text-danger" : restoreResult.needsAttention ? "text-warning" : "text-success"}`}>
          {restoreResult.message}
        </p>
      )}
      <Omissions coverage={restoreResult?.recovery} />

      {/* Remote Backups List */}
      {remoteBackups.length > 0 && (
        <div>
          <h4 className="text-sm font-medium mb-2">Cloud Backups</h4>
          {confirmRestore && (
            <p className="text-sm text-warning mb-2">
              Replace this computer’s SQLite database and settings? Artwork and stitch files will not be restored.
              Close other instances first. Stay here until restore finishes, then restart and re-enter any unavailable credentials.
            </p>
          )}
          <div className="border border-border rounded divide-y divide-border max-h-48 overflow-y-auto">
            {remoteBackups.map((b) => (
              <div key={b.key} className="flex items-center justify-between px-3 py-2 text-xs">
                <div>
                  <span className="block font-medium">{b.key.endsWith(".recovery.enc") ? "Recovery package" : "Database only"}</span>
                  <span className="font-mono break-all">{b.key.split("/").pop()}</span>
                  <span className="text-text-muted ml-2">{formatBytes(b.size_bytes)}</span>
                  {b.last_modified && (
                    <span className="text-text-muted ml-2">{b.last_modified}</span>
                  )}
                </div>
                {b.key.endsWith(".recovery.enc") ? (
                  <button
                    disabled={busy || confirmUpload}
                    onClick={() => { setConfirmRestore(null); handleRestore(b.key); }}
                    className="shrink-0 border border-border px-2 py-1 rounded hover:bg-surface-alt disabled:opacity-50"
                  >
                    {restoring === b.key ? "Working…" : "Review Recovery"}
                  </button>
                ) : confirmRestore === b.key ? (
                  <div className="flex gap-1">
                    <button
                      onClick={() => handleRestore(b.key)}
                      disabled={busy}
                      className="px-2 py-1 bg-warning text-warning-foreground rounded text-xs hover:brightness-110 disabled:opacity-50"
                    >
                      {restoring === b.key ? "Restoring..." : "Confirm"}
                    </button>
                    <button
                      onClick={() => setConfirmRestore(null)}
                      disabled={busy}
                      className="px-2 py-1 border border-border rounded text-xs hover:bg-surface-alt"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => { setConfirmUpload(false); setConfirmRestore(b.key); }}
                    disabled={busy}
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
                  {h.status === "success" && !h.error_message ? (
                    <CheckCircle size={12} className="text-success" />
                  ) : (
                    <AlertCircle size={12} className={h.status === "success" ? "text-warning" : "text-danger"} />
                  )}
                  <div className="break-all">
                    <span className="font-mono">{h.object_key.split("/").pop()}</span>
                    {h.status === "success" && h.error_message && <p className="text-warning break-normal">{h.error_message}</p>}
                    {h.status === "failed" && <p className="text-danger break-normal">Backup failed. Check your storage settings and sign-in.</p>}
                  </div>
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
