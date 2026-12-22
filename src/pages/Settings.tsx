import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Save, Check, Sun, Moon, Monitor, Database, Calculator, FileUp, FileDown, Mail, FolderOpen, Download, ImageIcon, Upload, X, Wand2, Trash2, KeyRound, ExternalLink, Users, UserPlus, ShieldCheck, Shield, User as UserIcon, Bot, CheckCircle, XCircle, Server, Wifi, ChevronDown, ChevronRight, Palette, Scissors, Globe, BookOpen } from "lucide-react";
import { settingsRepo, userRepo } from "../lib/repositories";
import { credentialVault } from "../lib/credentialVault";
import { setTheme, getCurrentTheme, type Theme } from "../lib/theme";
import { createBackup, getLastBackupTime, exportBackup, exportFullBackup, importFullBackup, openAppDataFolder, describeRestoreReport, FULL_BACKUP_EXPORTED_MESSAGE } from "../lib/backup";
import { saveLogoFile, getImageSrc } from "../lib/images";
import { loadDemoData, removeDemoData } from "../lib/demoData";
import { useAppStore } from "../lib/store";
import { openUrl } from "@tauri-apps/plugin-opener";
import { hashPassword, validatePassword } from "../lib/auth";
import type { User } from "../lib/repositories/userRepository";
import { canAccess, type UserRole } from "../lib/permissions";
import { useConfirm } from "../components/ConfirmDialog";
import { debugLog } from "../lib/debugLogger";
import { SmtpSettings } from "../components/SmtpSettings";
import { ImapSettings } from "../components/ImapSettings";
import { CloudBackupSettings } from "../components/CloudBackupSettings";
import { AIProviderSettings } from "../components/AIProviderSettings";
import { testProviderConnection } from "../lib/ai/connectionTest";
import type { QualityPreference } from "../lib/ai/agentFactory";
import { getProviderDefinition } from "../lib/ai/providerCatalog";
import {
  emptyProviderConfig,
  loadAIProviderConfig,
  providerConfigToSettings,
  type AIProviderConfig,
} from "../lib/ai/providerConfig";
import { testPostgresConnection, migrateToPostgres } from "../lib/dataMigration";
import { initDatabase, getActiveBackend } from "../lib/database";

import { IntegrationSettings } from "../components/IntegrationSettings";
import { PortalSettings } from "../components/PortalSettings";
import { webSearchIntegration } from "../lib/integrations/definitions/webSearch";
import { AIUsageCard } from "../components/AIUsageCard";
import {
  getAccountPortalUrl,
  getCloudAuthStatus,
  setCloudEndpoint,
  validateLicense as validateCloudLicense,
  activateLicense as activateCloudLicense,
  deactivateLicense,
  clearToken,
  getDesktopMachineId,
  getToken,
  type CloudAuthStatus,
} from "../lib/cloudAuthClient";
import { getHostedAiEndpoint } from "../lib/hostedServiceConfig";
import { HOSTED_SERVICES_ENABLED } from "../lib/featureFlags";

interface MachineConfig {
  name: string;
  needles: number;
}

const hostedSectionIds = ["hosted-services", "quickbooks"];
const allSectionIds = [
  "hosted-services", "users", "business", "tax", "production", "invoicing",
  "pricing", "email", "thread", "ai", "websearch", "appearance",
  "database", "backup", "cloud-backup", "portal", "quickbooks", "data",
].filter((id) => HOSTED_SERVICES_ENABLED || !hostedSectionIds.includes(id));

function SettingsSection({
  id, title, icon: Icon, isOpen, onToggle, children,
}: {
  id: string; title: string; icon: React.ElementType;
  isOpen: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <div id={`settings-${id}`} className="bg-surface rounded-lg border border-border">
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-2 px-4 py-3 text-left cursor-pointer hover:bg-surface-alt/50 rounded-lg transition-colors"
      >
        {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <Icon size={16} className="text-primary" />
        <h2 className="font-semibold text-sm">{title}</h2>
      </button>
      {isOpen && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}

export function Settings() {
  const confirm = useConfirm();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const pendingEdits = useRef<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [demoResult, setDemoResult] = useState<string | null>(null);
  const [theme, setThemeState] = useState<Theme>(getCurrentTheme());
  const [autoUpdateCheck, setAutoUpdateCheck] = useState(true);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [backupResult, setBackupResult] = useState<string | null>(null);
  const [backupAttention, setBackupAttention] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [machines, setMachines] = useState<MachineConfig[]>([{ name: "", needles: 15 }]);
  const [logoSrc, setLogoSrc] = useState<string>("");
  const [accessKeyInput, setAccessKeyInput] = useState("");
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [cloudSuccess, setCloudSuccess] = useState<string | null>(null);
  const [activating, setActivating] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudAuthStatus | null>(null);
  const [cloudEndpointInput, setCloudEndpointInput] = useState("");
  const [cloudChecking, setCloudChecking] = useState(false);
  const { currentUser } = useAppStore();

  // User management state
  const [userList, setUserList] = useState<User[]>([]);
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUser, setNewUser] = useState({ username: "", display_name: "", password: "", role: "operator" as UserRole, password_hint: "" });
  const [userError, setUserError] = useState<string | null>(null);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editUser, setEditUser] = useState({ username: "", display_name: "", role: "operator" as UserRole, password: "", password_hint: "" });
  const [userSaving, setUserSaving] = useState(false);

  // AI settings state — provider choice, keys, and models live in one config object
  const [aiConfig, setAiConfig] = useState<AIProviderConfig>(emptyProviderConfig);
  const [aiDbAccess, setAiDbAccess] = useState(false);
  const [aiTemperature, setAiTemperature] = useState("0.1");
  const [aiMaxTokens, setAiMaxTokens] = useState("2048");
  const [aiHostedQuality, setAiHostedQuality] = useState<QualityPreference>("balanced");
  // Without hosted services, bring-your-own-key providers are the only option
  // and are shown directly rather than behind an "advanced" toggle.
  const [showAdvancedProviders, setShowAdvancedProviders] = useState(!HOSTED_SERVICES_ENABLED);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiSaving, setAiSaving] = useState(false);
  const [aiCompactionEnabled, setAiCompactionEnabled] = useState(true);
  const [aiCompactionReserveTokens, setAiCompactionReserveTokens] = useState("16384");
  const [aiCompactionKeepRecent, setAiCompactionKeepRecent] = useState("20000");


  // Database connection state
  const [dbBackend, setDbBackend] = useState<"sqlite" | "postgres">("sqlite");
  const [pgHost, setPgHost] = useState("");
  const [pgPort, setPgPort] = useState("5432");
  const [pgDatabase, setPgDatabase] = useState("aimbroidery");
  const [pgUser, setPgUser] = useState("aimbroidery");
  const [pgPassword, setPgPassword] = useState("");
  const [dbTestResult, setDbTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [dbTesting, setDbTesting] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationResult, setMigrationResult] = useState<string | null>(null);
  const [migrationLog, setMigrationLog] = useState<string[]>([]);

  // Gate user management on the documented RBAC table instead of a bare role literal.
  const showUserManagement = canAccess(currentUser?.role ?? "operator", "manage_users");

  // Accordion state
  const [openSections, setOpenSections] = useState<Set<string>>(new Set());
  function toggleSection(id: string) {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const allExpanded = openSections.size === allSectionIds.length;
  function expandAll() { setOpenSections(new Set(allSectionIds)); }
  function collapseAll() { setOpenSections(new Set()); }

  // Deep link: /settings?section=ai opens that section and scrolls to it
  const [searchParams] = useSearchParams();
  useEffect(() => {
    const section = searchParams.get("section");
    if (!section || !allSectionIds.includes(section)) return;
    setOpenSections((prev) => new Set([...prev, section]));
    const timer = setTimeout(
      () => document.getElementById(`settings-${section}`)?.scrollIntoView({ behavior: "smooth", block: "start" }),
      100,
    );
    return () => clearTimeout(timer);
  }, [searchParams]);

  useEffect(() => {
    loadSettings();
    if (HOSTED_SERVICES_ENABLED) refreshCloudStatus();
    getLastBackupTime().then(setLastBackup);
    if (showUserManagement) loadUsers();
  }, [showUserManagement]);

  async function loadUsers() {
    const users = await userRepo.getAll();
    setUserList(users);
  }

  async function handleAddUser() {
    if (!newUser.username.trim() || !newUser.display_name.trim() || !newUser.password.trim()) {
      setUserError("All fields are required");
      return;
    }
    const passwordValidation = validatePassword(newUser.password);
    if (!passwordValidation.valid) {
      setUserError(passwordValidation.error);
      return;
    }
    setUserSaving(true);
    setUserError(null);
    try {
      const existing = await userRepo.getByUsername(newUser.username.trim());
      if (existing) {
        setUserError("Username already taken");
        setUserSaving(false);
        return;
      }
      const hash = await hashPassword(newUser.password);
      await userRepo.create({
        username: newUser.username.trim(),
        display_name: newUser.display_name.trim(),
        password_hash: hash,
        role: newUser.role,
        password_hint: newUser.password_hint.trim() || undefined,
      });
      setNewUser({ username: "", display_name: "", password: "", role: "operator", password_hint: "" });
      setShowAddUser(false);
      await loadUsers();
    } catch (err: any) {
      setUserError(err?.message || "Failed to add user");
    }
    setUserSaving(false);
  }

  async function handleUpdateUser(id: number) {
    if (editUser.password.trim()) {
      const passwordValidation = validatePassword(editUser.password);
      if (!passwordValidation.valid) {
        setUserError(passwordValidation.error);
        return;
      }
    }
    setUserSaving(true);
    setUserError(null);
    try {
      const updates: { username?: string; display_name?: string; role?: UserRole; password_hash?: string; password_hint?: string } = {};
      if (editUser.username.trim()) {
        const trimmed = editUser.username.trim();
        const existing = await userRepo.getByUsername(trimmed);
        if (existing && existing.id !== id) {
          setUserError("Username already taken");
          setUserSaving(false);
          return;
        }
        updates.username = trimmed;
      }
      if (editUser.display_name.trim()) updates.display_name = editUser.display_name.trim();
      if (editUser.role) updates.role = editUser.role;
      if (editUser.password.trim()) updates.password_hash = await hashPassword(editUser.password);
      updates.password_hint = editUser.password_hint.trim() || "";
      await userRepo.update(id, updates);
      setEditingUserId(null);
      await loadUsers();
    } catch (err: any) {
      setUserError(err?.message || "Failed to update user");
    }
    setUserSaving(false);
  }

  async function handleToggleActive(user: User) {
    if (user.id === currentUser?.id) return;
    if (user.is_active) {
      await userRepo.deactivate(user.id);
    } else {
      await userRepo.activate(user.id);
    }
    await loadUsers();
  }

  async function loadSettings() {
    const map = await settingsRepo.getAll();
    setSettings(map);
    if (map.theme) setThemeState(map.theme as Theme);
    setAutoUpdateCheck(map.auto_update_check !== "false");

    const names = (map.machine_names || "").split(",").map((n) => n.trim()).filter(Boolean);
    const counts = (map.machine_needle_counts || "").split(",").map((n) => parseInt(n.trim()) || 15);
    if (names.length > 0) {
      setMachines(names.map((name, i) => ({ name, needles: counts[i] ?? 15 })));
    }

    if (map.business_logo_path) {
      const src = await getImageSrc(map.business_logo_path);
      setLogoSrc(src);
    } else {
      setLogoSrc("");
    }

    // Load AI provider settings — API keys are decrypted via credentialVault
    const providerConfig = await loadAIProviderConfig();
    // A persisted hosted selection from an older build is treated as unconfigured
    // when hosted services are not part of this build.
    if (!HOSTED_SERVICES_ENABLED && providerConfig.provider === "hosted") providerConfig.provider = "";
    setAiConfig(providerConfig);
    setAiDbAccess(map.ai_db_access === "true");
    if (map.ai_temperature) setAiTemperature(map.ai_temperature);
    if (map.ai_max_tokens) setAiMaxTokens(map.ai_max_tokens);
    const hostedQuality = map.ai_hosted_quality || map.ai_bobbinboss_quality;
    if (hostedQuality) setAiHostedQuality(hostedQuality as QualityPreference);
    // Auto-expand the bring-your-own section if such a provider was previously selected
    if (providerConfig.provider && providerConfig.provider !== "hosted") setShowAdvancedProviders(true);
    // Compaction settings
    setAiCompactionEnabled(map.ai_compaction_enabled !== "false");
    if (map.ai_compaction_reserve_tokens) setAiCompactionReserveTokens(map.ai_compaction_reserve_tokens);
    if (map.ai_compaction_keep_recent) setAiCompactionKeepRecent(map.ai_compaction_keep_recent);

    // Load DB connection settings
    if (map.db_backend) setDbBackend(map.db_backend as "sqlite" | "postgres");
    if (map.db_pg_host) setPgHost(map.db_pg_host);
    if (map.db_pg_port) setPgPort(map.db_pg_port);
    if (map.db_pg_database) setPgDatabase(map.db_pg_database);
    if (map.db_pg_user) setPgUser(map.db_pg_user);
    // The PostgreSQL password is encrypted in the local credential vault.
    const storedPgPassword = await credentialVault.get("db_pg_password");
    if (storedPgPassword) setPgPassword(storedPgPassword);
  }

  async function refreshCloudStatus() {
    const status = await getCloudAuthStatus();
    setCloudStatus(status);
    setCloudEndpointInput(status.endpoint ?? "");
  }

  async function handleAiSave() {
    setAiSaving(true);
    await credentialVault.setMultiple({
      ...providerConfigToSettings(aiConfig),
      ai_db_access: aiDbAccess ? "true" : "false",
      ai_temperature: aiTemperature,
      ai_max_tokens: aiMaxTokens,
      ai_hosted_quality: aiHostedQuality,
      ai_compaction_enabled: aiCompactionEnabled ? "true" : "false",
      ai_compaction_reserve_tokens: aiCompactionReserveTokens,
      ai_compaction_keep_recent: aiCompactionKeepRecent,
    });
    setAiSaving(false);
    setAiTestResult({ ok: true, message: "AI settings saved" });
    setTimeout(() => setAiTestResult(null), 2000);
  }

  async function handleAiTest() {
    setAiTesting(true);
    setAiTestResult(null);
    try {
      const hosted = aiConfig.provider === "hosted" && HOSTED_SERVICES_ENABLED
        ? await Promise.all([getToken(), getHostedAiEndpoint()]).then(([cloudToken, endpoint]) => ({
            cloudToken: cloudToken || undefined,
            endpoint: endpoint || undefined,
            quality: aiHostedQuality as QualityPreference,
          }))
        : {};
      const result = await testProviderConnection(aiConfig, hosted);
      setAiTestResult({ ok: result.ok, message: result.ok ? "Connection successful" : result.error || "Connection failed" });
    } catch (err: any) {
      setAiTestResult({ ok: false, message: err?.message || "Test failed" });
    }
    setAiTesting(false);
  }

  // Panels such as Cloud Backup save independently. Never write their old
  // destinations, credentials or schedule timestamps back from the page snapshot.
  function editSettings(changes: Record<string, string>) {
    pendingEdits.current = { ...pendingEdits.current, ...changes };
    setSettings((s) => ({ ...s, ...changes }));
    setSaved(false);
  }

  function updateMachines(newMachines: MachineConfig[]) {
    setMachines(newMachines);
    editSettings({
      machine_names: newMachines.map((m) => m.name).join(", "),
      machine_needle_counts: newMachines.map((m) => m.needles.toString()).join(", "),
    });
  }

  async function handleThemeChange(t: Theme) {
    setThemeState(t);
    await setTheme(t);
  }

  function set(key: string) {
    return (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      editSettings({ [key]: e.target.value });
    };
  }

  async function handleSave() {
    const edits = pendingEdits.current;
    setSaving(true);
    try {
      await settingsRepo.setMultiple(edits);
      // Don't discard newer edits made while the write was in flight.
      if (pendingEdits.current !== edits) return;
      pendingEdits.current = {};
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } finally {
      setSaving(false);
    }
  }

  async function handleUploadLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const filePath = await saveLogoFile(file);
      await settingsRepo.setMultiple({ business_logo_path: filePath });
      setSettings((s) => ({ ...s, business_logo_path: filePath }));
      const src = await getImageSrc(filePath);
      setLogoSrc(src);
    } catch (err) {
      debugLog.system("ERROR", "Failed to upload logo", { error: String(err) });
    }
    e.target.value = "";
  }

  async function handleRemoveLogo() {
    await settingsRepo.setMultiple({ business_logo_path: "" });
    setSettings((s) => ({ ...s, business_logo_path: "" }));
    setLogoSrc("");
  }

  const providerDefinition = getProviderDefinition(aiConfig.provider);

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">Settings</h1>
        <button
          onClick={allExpanded ? collapseAll : expandAll}
          className="text-xs text-text-muted hover:text-text cursor-pointer"
        >
          {allExpanded ? "Collapse All" : "Expand All"}
        </button>
      </div>

      <div className="space-y-2">
        {/* Hosted Services / Cloud Account */}
        {HOSTED_SERVICES_ENABLED && (
          <SettingsSection id="hosted-services" title="Hosted Services" icon={KeyRound} isOpen={openSections.has("hosted-services")} onToggle={() => toggleSection("hosted-services")}>
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <KeyRound size={20} className="text-primary" />
                <div>
                  <div className="text-sm font-medium">Cloud Account</div>
                  <div className="text-xs text-text-muted">
                    {cloudStatus?.active
                      ? "Your cloud account is active."
                      : cloudStatus?.configured
                        ? "Connect a cloud account to activate optional hosted services."
                        : "Hosted services are not configured."}
                  </div>
                </div>
                <span className={`ml-auto text-xs px-2.5 py-1 rounded-full font-medium ${
                  cloudStatus?.active
                    ? "bg-success/15 text-success"
                    : "bg-border text-text-muted"
                }`}>
                  {cloudStatus?.active ? "Active" : cloudStatus?.configured ? "Not connected" : "Not configured"}
                </span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={accessKeyInput}
                  onChange={(e) => {
                    setAccessKeyInput(e.target.value);
                    setCloudError(null);
                    setCloudSuccess(null);
                  }}
                  placeholder="Enter access key"
                  className="flex-1 border border-border rounded-lg px-3 py-2 text-sm font-mono outline-none focus:border-primary"
                />
                <button
                  onClick={async () => {
                    if (!accessKeyInput.trim()) return;
                    setActivating(true);
                    setCloudError(null);
                    setCloudSuccess(null);
                    try {
                      const machineId = await getDesktopMachineId();
                      const result = await activateCloudLicense(accessKeyInput.trim(), machineId, "desktop-dev");
                      if (result.success) {
                        setCloudSuccess("Cloud account activated successfully!");
                        setAccessKeyInput("");
                      } else {
                        setCloudError(result.error || "Activation failed");
                      }
                    } catch (err: any) {
                      setCloudError(err?.message || "Activation failed");
                    }
                    setActivating(false);
                    await refreshCloudStatus();
                  }}
                  disabled={activating || !cloudStatus?.configured || !accessKeyInput.trim()}
                  className="bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium disabled:opacity-50 cursor-pointer"
                >
                  {activating ? "Activating..." : "Activate"}
                </button>
              </div>

              {cloudError && <p className="text-xs text-danger">{cloudError}</p>}
              {cloudSuccess && <p className="text-xs text-success">{cloudSuccess}</p>}

              <div className="flex items-center gap-3">
                {cloudStatus?.portalUrl && (
                  <>
                    <button
                      onClick={async () => {
                        const url = await getAccountPortalUrl("/billing");
                        if (url) await openUrl(url);
                      }}
                      className="flex items-center gap-1.5 text-sm text-primary hover:text-primary-hover cursor-pointer"
                    >
                      <ExternalLink size={14} />
                      Manage billing
                    </button>
                    <button
                      onClick={async () => {
                        const url = await getAccountPortalUrl("/account");
                        if (url) await openUrl(url);
                      }}
                      className="flex items-center gap-1.5 text-sm text-primary hover:text-primary-hover cursor-pointer"
                    >
                      <ExternalLink size={14} />
                      Account portal
                    </button>
                  </>
                )}
                {cloudStatus?.active && (
                  <button
                    onClick={async () => {
                      if (!(await confirm({ title: "Disconnect cloud account?", message: "Hosted services will stop working.", confirmLabel: "Disconnect", variant: "warning" }))) return;
                      try {
                        const machineId = await getDesktopMachineId();
                        await deactivateLicense(machineId);
                      } catch (err) {
                        debugLog.system("WARN", "Deactivation call failed", { error: String(err) });
                      } finally {
                        // Disconnect locally even when the hosted service is unreachable.
                        await clearToken();
                      }
                      setAccessKeyInput("");
                      setCloudSuccess(null);
                      await refreshCloudStatus();
                    }}
                    className="text-xs text-text-muted hover:text-danger cursor-pointer"
                  >
                    Disconnect
                  </button>
                )}
              </div>

              <div className="border border-border rounded-lg p-3 bg-surface-alt/40 space-y-3">
                <div className="flex items-center gap-2">
                  <Server size={16} className="text-primary" />
                  <div>
                    <div className="text-sm font-medium">Cloud endpoint</div>
                    <div className="text-xs text-text-muted">
                      {cloudStatus?.active
                        ? `Active${cloudStatus.lastValidatedAt ? ` - last checked ${new Date(cloudStatus.lastValidatedAt).toLocaleString()}` : ""}`
                        : cloudStatus?.configured
                          ? "Configured but not connected"
                          : "Hosted services are not configured"}
                    </div>
                  </div>
                  <span className={`ml-auto text-xs px-2 py-1 rounded-full ${cloudStatus?.active ? "bg-success/15 text-success" : "bg-border text-text-muted"}`}>
                    {cloudStatus?.active ? "Cloud active" : "Offline/local"}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={cloudEndpointInput}
                    onChange={(e) => setCloudEndpointInput(e.target.value)}
                    placeholder="https://your-hosted-service.example"
                    className="flex-1 border border-border rounded-lg px-3 py-2 text-xs outline-none focus:border-primary"
                  />
                  <button
                    onClick={async () => {
                      setCloudError(null);
                      setCloudSuccess(null);
                      try {
                        await setCloudEndpoint(cloudEndpointInput);
                        await refreshCloudStatus();
                        setCloudSuccess(cloudEndpointInput.trim() ? "Hosted endpoint saved." : "Hosted endpoint cleared.");
                      } catch (err) {
                        setCloudError(err instanceof Error ? err.message : "Invalid hosted endpoint");
                      }
                    }}
                    className="border border-border px-3 py-2 rounded-lg text-xs hover:bg-surface-alt"
                  >
                    Save endpoint
                  </button>
                </div>
                <div className="flex gap-2 flex-wrap">
                  <button
                    onClick={async () => {
                      setCloudChecking(true);
                      const result = await validateCloudLicense();
                      setCloudSuccess(result.success ? "Cloud validation successful." : null);
                      setCloudError(result.success ? null : result.error);
                      await refreshCloudStatus();
                      setCloudChecking(false);
                    }}
                    disabled={!cloudStatus?.active || cloudChecking}
                    className="border border-border px-3 py-2 rounded-lg text-xs hover:bg-surface-alt disabled:opacity-50"
                  >
                    {cloudChecking ? "Checking..." : "Revalidate"}
                  </button>
                </div>
                <p className="text-xs text-text-muted">
                  Optional hosted services require a connected cloud account. Local features are always available.
                </p>
              </div>
            </div>
          </SettingsSection>
        )}

        {/* User Management — only shown to owners with RBAC permission */}
        {showUserManagement && (
          <SettingsSection id="users" title="User Management" icon={Users} isOpen={openSections.has("users")} onToggle={() => toggleSection("users")}>
              <div className="flex items-center justify-end mb-3">
                <button
                  onClick={() => { setShowAddUser(!showAddUser); setUserError(null); }}
                  className="flex items-center gap-1.5 text-sm text-primary hover:text-primary-hover cursor-pointer"
                >
                  <UserPlus size={14} />
                  Add User
                </button>
              </div>

              {showAddUser && (
                <div className="border border-border rounded-lg p-4 mb-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Username</label>
                      <input
                        type="text"
                        value={newUser.username}
                        onChange={(e) => setNewUser((u) => ({ ...u, username: e.target.value }))}
                        placeholder="jsmith"
                        className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Display Name</label>
                      <input
                        type="text"
                        value={newUser.display_name}
                        onChange={(e) => setNewUser((u) => ({ ...u, display_name: e.target.value }))}
                        placeholder="Jane Smith"
                        className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium mb-1">Password</label>
                      <input
                        type="password"
                        value={newUser.password}
                        onChange={(e) => setNewUser((u) => ({ ...u, password: e.target.value }))}
                        className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium mb-1">Role</label>
                      <select
                        value={newUser.role}
                        onChange={(e) => setNewUser((u) => ({ ...u, role: e.target.value as UserRole }))}
                        className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary bg-surface"
                      >
                        <option value="operator">Operator</option>
                        <option value="manager">Manager</option>
                        <option value="owner">Owner</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Password Hint <span className="font-normal text-text-muted">(shown at login if forgotten)</span></label>
                    <input
                      type="text"
                      value={newUser.password_hint}
                      onChange={(e) => setNewUser((u) => ({ ...u, password_hint: e.target.value }))}
                      placeholder="e.g. My pet's name + birth year"
                      className="w-full border border-border rounded px-3 py-2 text-sm outline-none focus:border-primary"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleAddUser}
                      disabled={userSaving}
                      className="bg-primary text-white px-4 py-1.5 rounded text-sm font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer"
                    >
                      {userSaving ? "Adding..." : "Add User"}
                    </button>
                    <button
                      onClick={() => setShowAddUser(false)}
                      className="text-sm text-text-muted hover:text-text cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {userError && <p className="text-xs text-danger mb-2">{userError}</p>}

              <div className="space-y-2">
                {userList.map((user) => {
                  const isEditing = editingUserId === user.id;
                  const RoleIcon = user.role === "owner" ? ShieldCheck : user.role === "manager" ? Shield : UserIcon;
                  const isSelf = user.id === currentUser?.id;
                  return (
                    <div key={user.id} className={`border border-border rounded-lg px-4 py-3 ${!user.is_active ? "opacity-50" : ""}`}>
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="block text-xs font-medium mb-1">Username</label>
                              <input
                                type="text"
                                value={editUser.username}
                                onChange={(e) => setEditUser((u) => ({ ...u, username: e.target.value }))}
                                placeholder="Username (for login)"
                                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium mb-1">Display Name</label>
                              <input
                                type="text"
                                value={editUser.display_name}
                                onChange={(e) => setEditUser((u) => ({ ...u, display_name: e.target.value }))}
                                placeholder="Display name"
                                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-medium mb-1">Role</label>
                              <select
                                value={editUser.role}
                                onChange={(e) => setEditUser((u) => ({ ...u, role: e.target.value as UserRole }))}
                                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary bg-surface"
                                disabled={isSelf}
                              >
                                <option value="operator">Operator</option>
                                <option value="manager">Manager</option>
                                <option value="owner">Owner</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs font-medium mb-1">New Password <span className="font-normal text-text-muted">(optional)</span></label>
                              <input
                                type="password"
                                value={editUser.password}
                                onChange={(e) => setEditUser((u) => ({ ...u, password: e.target.value }))}
                                placeholder="Leave blank to keep current"
                                className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary"
                              />
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-medium mb-1">Password Hint <span className="font-normal text-text-muted">(shown at login if forgotten)</span></label>
                            <input
                              type="text"
                              value={editUser.password_hint}
                              onChange={(e) => setEditUser((u) => ({ ...u, password_hint: e.target.value }))}
                              placeholder="e.g. My pet's name + birth year"
                              className="w-full border border-border rounded px-2 py-1.5 text-sm outline-none focus:border-primary"
                            />
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleUpdateUser(user.id)}
                              disabled={userSaving}
                              className="text-sm text-primary hover:text-primary-hover cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              onClick={() => setEditingUserId(null)}
                              className="text-sm text-text-muted hover:text-text cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-3">
                            <RoleIcon size={16} className="text-text-muted" />
                            <div>
                              <div className="text-sm font-medium">
                                {user.display_name}
                                {isSelf && <span className="text-xs text-text-muted ml-1.5">(you)</span>}
                              </div>
                              <div className="text-xs text-text-muted">@{user.username} &middot; {user.role}</div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => {
                                setEditingUserId(user.id);
                                setEditUser({ username: user.username, display_name: user.display_name, role: user.role, password: "", password_hint: user.password_hint || "" });
                              }}
                              className="text-xs text-primary hover:text-primary-hover cursor-pointer"
                            >
                              Edit
                            </button>
                            {!isSelf && (
                              <button
                                onClick={() => handleToggleActive(user)}
                                className={`text-xs cursor-pointer ${user.is_active ? "text-text-muted hover:text-danger" : "text-success hover:text-success"}`}
                              >
                                {user.is_active ? "Deactivate" : "Activate"}
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {userList.length === 0 && (
                  <p className="text-xs text-text-muted">No users configured yet.</p>
                )}
              </div>
          </SettingsSection>
        )}

        <SettingsSection id="business" title="Business Information" icon={ImageIcon} isOpen={openSections.has("business")} onToggle={() => toggleSection("business")}>
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium mb-1">Business Name</label>
              <input type="text" value={settings.business_name || ""} onChange={set("business_name")}
                placeholder="Your business name"
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Address</label>
              <textarea value={settings.business_address || ""} onChange={set("business_address")}
                placeholder="Business address" rows={2}
                className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary resize-none" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Phone</label>
                <input type="tel" value={settings.business_phone || ""} onChange={set("business_phone")}
                  placeholder="(555) 555-5555"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Email</label>
                <input type="email" value={settings.business_email || ""} onChange={set("business_email")}
                  placeholder="email@business.com"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Business Logo</label>
              <p className="text-xs text-text-muted mb-2">Appears on printed invoices and quotes</p>
              <div className="flex items-center gap-4">
                {logoSrc ? (
                  <img src={logoSrc} alt="Business logo" className="max-h-16 max-w-[200px] object-contain border border-border rounded p-1" />
                ) : (
                  <div className="w-16 h-16 border-2 border-dashed border-border rounded flex items-center justify-center text-text-muted">
                    <ImageIcon size={24} />
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  <label className="flex items-center gap-1.5 text-sm text-primary hover:text-primary-hover cursor-pointer">
                    <Upload size={14} />
                    {logoSrc ? "Change Logo" : "Upload Logo"}
                    <input type="file" className="hidden" accept="image/png,image/jpeg,image/svg+xml,image/webp" onChange={handleUploadLogo} />
                  </label>
                  {logoSrc && (
                    <button onClick={handleRemoveLogo} className="flex items-center gap-1.5 text-sm text-danger hover:text-danger/80 cursor-pointer">
                      <X size={14} />
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection id="tax" title="Tax & Numbering" icon={Calculator} isOpen={openSections.has("tax")} onToggle={() => toggleSection("tax")}>
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Default Tax Rate</label>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={settings.default_tax_rate != null ? parseFloat(settings.default_tax_rate) * 100 : 6}
                    onChange={(e) => {
                      const pct = Math.min(100, Math.max(0, parseFloat(e.target.value) || 0));
                      editSettings({ default_tax_rate: (pct / 100).toString() });
                    }}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                  <span className="text-sm text-text-muted">%</span>
                </div>
                <p className="text-xs text-text-muted mt-1">Enter a percentage, e.g. 6 for 6% (Michigan rate)</p>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Invoice Prefix</label>
                <input type="text" value={settings.invoice_number_prefix || ""} onChange={set("invoice_number_prefix")}
                  placeholder="INV-"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Order Prefix</label>
                <input type="text" value={settings.order_number_prefix || ""} onChange={set("order_number_prefix")}
                  placeholder="e.g., ORD-"
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
              </div>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection id="production" title="Production" icon={Scissors} isOpen={openSections.has("production")} onToggle={() => toggleSection("production")}>
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-sm font-medium">Machines</label>
                <button
                  onClick={() => updateMachines([...machines, { name: "", needles: 15 }])}
                  className="text-xs text-primary hover:text-primary-hover cursor-pointer"
                >
                  + Add Machine
                </button>
              </div>
              <div className="space-y-2">
                <div className="grid grid-cols-[1fr_100px_28px] gap-2 mb-1">
                  <span className="text-xs text-text-muted">Machine Name</span>
                  <span className="text-xs text-text-muted">Needles/Head</span>
                  <span />
                </div>
                {machines.map((m, i) => (
                  <div key={i} className="grid grid-cols-[1fr_100px_28px] gap-2 items-center">
                    <input
                      type="text"
                      value={m.name}
                      placeholder={`Machine ${i + 1}`}
                      onChange={(e) => {
                        const updated = [...machines];
                        updated[i] = { ...updated[i], name: e.target.value };
                        updateMachines(updated);
                      }}
                      className="border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                    />
                    <input
                      type="number"
                      min="1"
                      max="32"
                      value={m.needles}
                      onChange={(e) => {
                        const updated = [...machines];
                        updated[i] = { ...updated[i], needles: parseInt(e.target.value) || 15 };
                        updateMachines(updated);
                      }}
                      className="border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary text-center"
                    />
                    <button
                      onClick={() => updateMachines(machines.filter((_, j) => j !== i))}
                      className="text-text-muted hover:text-danger text-xs cursor-pointer"
                      title="Remove machine"
                    >
                      ✕
                    </button>
                  </div>
                ))}
                {machines.length === 0 && (
                  <p className="text-xs text-text-muted">No machines configured — click "+ Add Machine"</p>
                )}
              </div>
              <p className="text-xs text-text-muted mt-2">Needles/Head controls the needle grid in the thread profile editor (default: 15)</p>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection id="invoicing" title="Invoicing" icon={FileUp} isOpen={openSections.has("invoicing")} onToggle={() => toggleSection("invoicing")}>
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1">Card Processing Fee</label>
                <div className="flex items-center gap-1">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={settings.card_processing_fee_rate != null && settings.card_processing_fee_rate !== "" ? parseFloat(settings.card_processing_fee_rate) * 100 : 0}
                    onChange={(e) => {
                      const pct = Math.min(100, Math.max(0, parseFloat(e.target.value) || 0));
                      editSettings({ card_processing_fee_rate: (pct / 100).toString() });
                    }}
                    className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary"
                  />
                  <span className="text-sm text-text-muted">%</span>
                </div>
                <p className="text-xs text-text-muted mt-1">
                  Enter a percentage, e.g. 3 for 3%. Set 0 to disable.
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Payment Window (days)</label>
                <input type="number" min="1" value={settings.payment_window_days || "15"} onChange={set("payment_window_days")}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                <p className="text-xs text-text-muted mt-1">Shown as "Net X" on invoices</p>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">Late Fee ($/month)</label>
                <input type="number" step="0.01" min="0" value={settings.late_fee_amount || "15"} onChange={set("late_fee_amount")}
                  className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary" />
                <p className="text-xs text-text-muted mt-1">Printed on invoices. Set 0 to hide.</p>
              </div>
            </div>
          </div>
        </SettingsSection>

        <SettingsSection id="pricing" title="Pricing" icon={Calculator} isOpen={openSections.has("pricing")} onToggle={() => toggleSection("pricing")}>
          <Link to="/settings/pricing"
            className="flex items-center gap-3 border border-border rounded-lg px-4 py-3 hover:bg-surface-alt transition-colors">
            <Calculator size={18} className="text-primary" />
            <div>
              <div className="text-sm font-medium">Pricing Templates</div>
              <div className="text-xs text-text-muted">Configure pricing rules based on stitch count, colors, quantity, and placement</div>
            </div>
          </Link>
        </SettingsSection>

        <SettingsSection id="email" title="Email" icon={Mail} isOpen={openSections.has("email")} onToggle={() => toggleSection("email")}>
          <SmtpSettings />

          <div className="mt-6">
            <ImapSettings />
          </div>

          <div className="mt-4">
            <Link to="/settings/email-templates"
              className="flex items-center gap-3 border border-border rounded-lg px-4 py-3 hover:bg-surface-alt transition-colors">
              <Mail size={18} className="text-primary" />
              <div>
                <div className="text-sm font-medium">Email Templates</div>
                <div className="text-xs text-text-muted">Customize the subject and body of proof and order notification emails</div>
              </div>
            </Link>
          </div>
        </SettingsSection>

        {/* Inventory Settings */}
        <SettingsSection id="thread" title="Thread Consumption" icon={Scissors} isOpen={openSections.has("thread")} onToggle={() => toggleSection("thread")}>
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={settings.auto_deduct_on_complete !== "false"}
                onChange={(e) => {
                  const val = e.target.checked ? "true" : "false";
                  setSettings((s) => ({ ...s, auto_deduct_on_complete: val }));
                  settingsRepo.set("auto_deduct_on_complete", val);
                }}
                className="cursor-pointer"
              />
              Auto-deduct thread inventory when orders are completed
            </label>
            <p className="text-xs text-text-muted ml-5">When enabled, thread consumption is automatically estimated from stitch counts and deducted from inventory when an order moves to "Completed" status.</p>

            <div className="grid grid-cols-3 gap-4 mt-2">
              <div>
                <label className="block text-xs font-medium mb-1">Top thread (m per 1K stitches)</label>
                <input
                  type="number" step="0.1" min="0"
                  value={settings.thread_consumption_rate_per_1k || "5.0"}
                  onChange={(e) => {
                    setSettings((s) => ({ ...s, thread_consumption_rate_per_1k: e.target.value }));
                    settingsRepo.set("thread_consumption_rate_per_1k", e.target.value);
                  }}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm"
                />
                <p className="text-xs text-text-muted mt-0.5">Industry avg: 5.0m (Madeira/Coats)</p>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Bobbin thread (m per 1K stitches)</label>
                <input
                  type="number" step="0.1" min="0"
                  value={settings.bobbin_consumption_rate_per_1k || "2.3"}
                  onChange={(e) => {
                    setSettings((s) => ({ ...s, bobbin_consumption_rate_per_1k: e.target.value }));
                    settingsRepo.set("bobbin_consumption_rate_per_1k", e.target.value);
                  }}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm"
                />
                <p className="text-xs text-text-muted mt-0.5">Industry avg: 2.3m</p>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Waste factor (%)</label>
                <input
                  type="number" step="1" min="0" max="50"
                  value={Math.round(parseFloat(settings.thread_waste_factor || "0.12") * 100)}
                  onChange={(e) => {
                    const pct = (parseInt(e.target.value) || 0) / 100;
                    setSettings((s) => ({ ...s, thread_waste_factor: pct.toString() }));
                    settingsRepo.set("thread_waste_factor", pct.toString());
                  }}
                  className="w-full border border-border rounded px-2 py-1.5 text-sm"
                />
                <p className="text-xs text-text-muted mt-0.5">Standard: 10-15% for trim/breaks</p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Default spool size (meters)</label>
              <input
                type="number" step="100" min="100"
                value={settings.default_spool_size_meters || "1000"}
                onChange={(e) => {
                  setSettings((s) => ({ ...s, default_spool_size_meters: e.target.value }));
                  settingsRepo.set("default_spool_size_meters", e.target.value);
                }}
                className="w-48 border border-border rounded px-2 py-1.5 text-sm"
              />
              <p className="text-xs text-text-muted mt-0.5">Used when a spool doesn't have a size specified. Common: 1000m, 5000m</p>
            </div>
          </div>
        </SettingsSection>

        {/* AI Assistant Settings */}
        <SettingsSection id="ai" title="AI Assistant" icon={Bot} isOpen={openSections.has("ai")} onToggle={() => toggleSection("ai")}>
              <div className="space-y-4">
                {/* Aimbroidery AI — Primary Option (hosted builds only) */}
                {HOSTED_SERVICES_ENABLED && (
                  <div>
                    <button
                      onClick={() => {
                        if (!cloudStatus?.active) return;
                        setAiConfig((c) => ({ ...c, provider: "hosted" }));
                        setAiTestResult(null);
                        setShowAdvancedProviders(false);
                      }}
                      disabled={!cloudStatus?.active}
                      className={`w-full text-left p-4 rounded-lg border-2 transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${
                        aiConfig.provider === "hosted"
                          ? "border-primary bg-primary/5"
                          : "border-border enabled:hover:border-primary/40 enabled:hover:bg-surface-alt"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Bot size={20} className="text-primary" />
                          <span className="text-sm font-semibold">Aimbroidery AI</span>
                          <span className="text-[10px] bg-primary/10 text-primary px-1.5 py-0.5 rounded-full font-semibold">Recommended</span>
                        </div>
                        {aiConfig.provider === "hosted" && <CheckCircle size={16} className="text-primary" />}
                      </div>
                      <p className="text-xs text-text-muted mt-1">
                        {cloudStatus?.active
                          ? "Connected through your configured hosted service."
                          : "Configure and connect Hosted Services before selecting this provider."}
                      </p>
                    </button>
                  </div>
                )}

                {/* Aimbroidery AI Quality Preference */}
                {aiConfig.provider === "hosted" && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium mb-2">Response Quality</label>
                      <div className="grid grid-cols-3 gap-2">
                        {([
                          { value: "fast" as QualityPreference, label: "Fast", desc: "Quick answers, lower cost" },
                          { value: "balanced" as QualityPreference, label: "Balanced", desc: "Best for most tasks" },
                          { value: "powerful" as QualityPreference, label: "Powerful", desc: "Complex reasoning" },
                        ]).map(({ value, label, desc }) => (
                          <button
                            key={value}
                            onClick={() => setAiHostedQuality(value)}
                            className={`p-3 rounded-lg text-left border transition-colors cursor-pointer ${
                              aiHostedQuality === value
                                ? "border-primary bg-primary/5"
                                : "border-border hover:bg-surface-alt"
                            }`}
                          >
                            <span className="text-sm font-medium block">{label}</span>
                            <span className="text-[11px] text-text-muted">{desc}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* AI Database Access Toggle */}
                {aiConfig.provider && (
                  <div className="border border-border rounded-lg p-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <label className="text-sm font-medium">Allow AI to access shop data</label>
                        <p className="text-xs text-text-muted mt-0.5">
                          Let the AI look up customers, orders, designs, inventory, and invoices to answer questions.
                        </p>
                      </div>
                      <button
                        onClick={() => setAiDbAccess(!aiDbAccess)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${
                          aiDbAccess ? "bg-primary" : "bg-gray-300 dark:bg-gray-600"
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                            aiDbAccess ? "translate-x-6" : "translate-x-1"
                          }`}
                        />
                      </button>
                    </div>
                    {aiDbAccess && aiConfig.provider === "hosted" && (
                      <p className="mt-2 text-xs text-text-muted">
                        Your data is processed through your configured hosted service.
                      </p>
                    )}
                    {aiDbAccess && providerDefinition && (
                      providerDefinition.kind === "local" && !(aiConfig.models.ollama ?? "").endsWith("-cloud") ? (
                        <p className="mt-2 text-xs text-text-muted">
                          Data stays on your local machine when using Ollama.
                        </p>
                      ) : (
                        <div className="mt-3 bg-warning-light border border-yellow-300 dark:border-yellow-700 rounded p-2.5">
                          <p className="text-xs text-status-yellow-text dark:text-yellow-200">{providerDefinition.dataNotice}</p>
                        </div>
                      )
                    )}
                  </div>
                )}

                {aiConfig.provider && (
                  <div className="space-y-3 border-t border-border pt-4 mt-4">
                    <h4 className="text-sm font-medium text-text-muted">Tuning</h4>
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-xs text-text-muted block mb-1">Temperature ({aiTemperature})</label>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.1"
                          value={aiTemperature}
                          onChange={(e) => setAiTemperature(e.target.value)}
                          className="w-full"
                        />
                        <div className="flex justify-between text-[10px] text-text-muted">
                          <span>Precise</span>
                          <span>Creative</span>
                        </div>
                      </div>
                      <div>
                        <label className="text-xs text-text-muted block mb-1">Max Response Tokens</label>
                        <select
                          value={aiMaxTokens}
                          onChange={(e) => setAiMaxTokens(e.target.value)}
                          className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface"
                        >
                          <option value="1024">1,024</option>
                          <option value="2048">2,048 (Default)</option>
                          <option value="4096">4,096</option>
                          <option value="8192">8,192</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}

                {/* Compaction Settings */}
                {aiConfig.provider && (
                  <div className="space-y-3 border-t border-border pt-4 mt-4">
                    <h4 className="text-sm font-medium text-text-muted">Context Compaction</h4>
                    <p className="text-xs text-text-muted">
                      When conversations grow long, the AI summarizes older messages to stay within context limits.
                    </p>
                    <div className="flex items-center justify-between">
                      <label className="text-sm">Auto-compact long conversations</label>
                      <button
                        onClick={() => setAiCompactionEnabled(!aiCompactionEnabled)}
                        className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer ${
                          aiCompactionEnabled ? "bg-primary" : "bg-border"
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                            aiCompactionEnabled ? "translate-x-5" : ""
                          }`}
                        />
                      </button>
                    </div>
                    {aiCompactionEnabled && (
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="text-xs text-text-muted block mb-1">Reserve Tokens</label>
                          <input
                            type="number"
                            min="4096"
                            max="65536"
                            step="1024"
                            value={aiCompactionReserveTokens}
                            onChange={(e) => setAiCompactionReserveTokens(e.target.value)}
                            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface"
                          />
                          <p className="text-[10px] text-text-muted mt-1">Tokens reserved for system prompt + response</p>
                        </div>
                        <div>
                          <label className="text-xs text-text-muted block mb-1">Keep Recent Tokens</label>
                          <input
                            type="number"
                            min="4096"
                            max="65536"
                            step="1024"
                            value={aiCompactionKeepRecent}
                            onChange={(e) => setAiCompactionKeepRecent(e.target.value)}
                            className="w-full border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-primary bg-surface"
                          />
                          <p className="text-[10px] text-text-muted mt-1">Recent tokens preserved without summarization</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Bring your own provider */}
                <div className="border-t border-border pt-3 space-y-3">
                  {HOSTED_SERVICES_ENABLED && (
                    <button
                      onClick={() => setShowAdvancedProviders(!showAdvancedProviders)}
                      className="flex items-center gap-1.5 text-xs text-text-muted hover:text-text cursor-pointer transition-colors"
                    >
                      {showAdvancedProviders ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <span className="font-medium">Use your own provider or API key</span>
                    </button>
                  )}

                  {showAdvancedProviders && (
                    <AIProviderSettings
                      value={aiConfig}
                      onChange={(next) => { setAiConfig(next); setAiTestResult(null); }}
                    />
                  )}

                  {aiConfig.provider && (
                    <div className="flex items-center gap-3">
                      <button
                        onClick={handleAiTest}
                        disabled={aiTesting}
                        className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
                      >
                        {aiTesting ? "Testing..." : "Test Connection"}
                      </button>
                      <button
                        onClick={handleAiSave}
                        disabled={aiSaving}
                        className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:opacity-90 text-sm font-medium cursor-pointer disabled:opacity-50"
                      >
                        {aiSaving ? "Saving..." : "Save AI Settings"}
                      </button>
                      {aiTestResult && (
                        <span className={`flex items-center gap-1 text-xs ${aiTestResult.ok ? "text-success" : "text-danger"}`}>
                          {aiTestResult.ok ? <CheckCircle size={12} /> : <XCircle size={12} />}
                          {aiTestResult.message}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Usage & Credits Card (hosted provider only) */}
                {HOSTED_SERVICES_ENABLED && <AIUsageCard />}

              </div>
        </SettingsSection>

        {/* Web Search Settings (Customer Finder) */}
        <SettingsSection id="websearch" title="Web Search API (Customer Finder)" icon={Wifi} isOpen={openSections.has("websearch")} onToggle={() => toggleSection("websearch")}>
            <IntegrationSettings integration={webSearchIntegration} />
        </SettingsSection>

        <SettingsSection id="appearance" title="Appearance" icon={Palette} isOpen={openSections.has("appearance")} onToggle={() => toggleSection("appearance")}>
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium mb-2">Theme</label>
              <div className="flex gap-2">
                {([
                  { value: "light" as Theme, icon: Sun, label: "Light" },
                  { value: "dark" as Theme, icon: Moon, label: "Dark" },
                  { value: "system" as Theme, icon: Monitor, label: "System" },
                ]).map(({ value, icon: Icon, label }) => (
                  <button
                    key={value}
                    onClick={() => handleThemeChange(value)}
                    className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium cursor-pointer border transition-colors ${
                      theme === value
                        ? "bg-primary text-white border-primary"
                        : "border-border hover:bg-surface-alt"
                    }`}
                  >
                    <Icon size={16} />
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {/* Auto-update check toggle */}
            <div className="flex items-center justify-between pt-2">
              <div>
                <label className="text-sm font-medium">Check for updates</label>
                <p className="text-xs text-text-muted mt-0.5">Automatically check for new versions on startup (once per day)</p>
              </div>
              <button
                onClick={async () => {
                  const next = !autoUpdateCheck;
                  setAutoUpdateCheck(next);
                  await settingsRepo.set("auto_update_check", next ? "true" : "false");
                }}
                className={`relative w-10 h-5 rounded-full transition-colors cursor-pointer ${
                  autoUpdateCheck ? "bg-primary" : "bg-border"
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                    autoUpdateCheck ? "translate-x-5" : ""
                  }`}
                />
              </button>
            </div>
          </div>
        </SettingsSection>

        {/* Database Connection */}
        <SettingsSection id="database" title="Database Connection" icon={Server} isOpen={openSections.has("database")} onToggle={() => toggleSection("database")}>
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium mb-2">Mode</label>
              <div className="flex gap-2">
                {([["sqlite", "Local (SQLite)"], ["postgres", "Network (PostgreSQL)"]] as const).map(([value, label]) => (
                  <button
                    key={value}
                    onClick={() => setDbBackend(value)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium cursor-pointer border transition-colors ${
                      dbBackend === value
                        ? "bg-primary text-white border-primary"
                        : "border-border hover:bg-surface-alt"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-text-muted mt-1">
                {dbBackend === "sqlite"
                  ? "Single workstation. Data stored locally on this computer."
                  : "Multiple workstations share one PostgreSQL database over your local network."}
              </p>
            </div>

            {dbBackend === "postgres" && (
              <div className="bg-surface-alt rounded-lg border border-border p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Host</label>
                    <input
                      type="text"
                      value={pgHost}
                      onChange={(e) => setPgHost(e.target.value)}
                      placeholder="192.168.1.100"
                      className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Port</label>
                    <input
                      type="text"
                      value={pgPort}
                      onChange={(e) => setPgPort(e.target.value)}
                      placeholder="5432"
                      className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Database Name</label>
                  <input
                    type="text"
                    value={pgDatabase}
                    onChange={(e) => setPgDatabase(e.target.value)}
                    placeholder="aimbroidery"
                    className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium mb-1">Username</label>
                    <input
                      type="text"
                      value={pgUser}
                      onChange={(e) => setPgUser(e.target.value)}
                      placeholder="aimbroidery"
                      className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Password</label>
                    <input
                      type="password"
                      value={pgPassword}
                      onChange={(e) => setPgPassword(e.target.value)}
                      className="w-full border border-border rounded px-3 py-2 text-sm bg-surface"
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3 flex-wrap">
                  <button
                    onClick={async () => {
                      setDbTesting(true);
                      setDbTestResult(null);
                      const result = await testPostgresConnection({
                        backend: "postgres",
                        pgHost, pgPort: Number(pgPort), pgDatabase, pgUser, pgPassword,
                      });
                      setDbTestResult({
                        ok: result.ok,
                        message: result.ok ? "Connection successful!" : `Connection failed: ${result.error}`,
                      });
                      setDbTesting(false);
                    }}
                    disabled={dbTesting || !pgHost}
                    className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
                  >
                    <Wifi size={14} />
                    {dbTesting ? "Testing..." : "Test Connection"}
                  </button>

                  <button
                    onClick={async () => {
                      // Save PG settings. The password goes through the
                      // credential vault (encrypted locally, never synced to
                      // the hosted vault); if it cannot be encrypted nothing
                      // is written in plaintext and the switch is abandoned.
                      // The password is saved first so an encryption failure
                      // leaves every stored connection setting unchanged.
                      try {
                        await credentialVault.set("db_pg_password", pgPassword);
                        await settingsRepo.set("db_backend", "postgres");
                        await settingsRepo.set("db_pg_host", pgHost);
                        await settingsRepo.set("db_pg_port", pgPort);
                        await settingsRepo.set("db_pg_database", pgDatabase);
                        await settingsRepo.set("db_pg_user", pgUser);
                      } catch (err: unknown) {
                        setDbTestResult({
                          ok: false,
                          message: `Could not save connection settings: ${err instanceof Error ? err.message : String(err)}`,
                        });
                        return;
                      }

                      // Switch the active database
                      try {
                        await initDatabase({
                          backend: "postgres",
                          pgHost, pgPort: Number(pgPort), pgDatabase, pgUser, pgPassword,
                        });
                        setDbTestResult({ ok: true, message: "Switched to PostgreSQL! App is now using the network database." });
                      } catch (err: unknown) {
                        setDbTestResult({
                          ok: false,
                          message: `Failed to switch: ${err instanceof Error ? err.message : String(err)}`,
                        });
                      }
                    }}
                    disabled={!pgHost || !dbTestResult?.ok}
                    className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg text-sm cursor-pointer disabled:opacity-50"
                  >
                    <Server size={14} />
                    Connect & Switch
                  </button>
                </div>

                {dbTestResult && (
                  <p className={`text-xs ${dbTestResult.ok ? "text-success" : "text-danger"}`}>
                    {dbTestResult.message}
                  </p>
                )}

                {/* Migrate Data */}
                <div className="border-t border-border pt-3 mt-3">
                  <h3 className="text-xs font-semibold mb-2">Migrate Data from SQLite</h3>
                  <p className="text-xs text-text-muted mb-2">
                    Copy all your existing local data to the PostgreSQL database. Run this once when first setting up multi-workstation mode.
                  </p>
                  <button
                    onClick={async () => {
                      setMigrating(true);
                      setMigrationResult(null);
                      setMigrationLog([]);
                      const result = await migrateToPostgres(
                        { backend: "postgres", pgHost, pgPort: Number(pgPort), pgDatabase, pgUser, pgPassword },
                        (progress) => {
                          setMigrationLog((prev) => [...prev,
                            progress.error
                              ? `  ✗ ${progress.table}: ${progress.error}`
                              : `  ✓ ${progress.table}: ${progress.rowCount} rows`,
                          ]);
                        },
                      );
                      setMigrationResult(
                        result.success
                          ? `Migration complete! ${result.totalRows} rows across ${result.tablesmigrated} tables.`
                          : `Migration finished with ${result.errors.length} error(s).`,
                      );
                      setMigrating(false);
                    }}
                    disabled={migrating || !pgHost}
                    className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
                  >
                    <Upload size={14} />
                    {migrating ? "Migrating..." : "Migrate SQLite → PostgreSQL"}
                  </button>
                  {migrationLog.length > 0 && (
                    <pre className="text-xs text-text-muted mt-2 bg-surface border border-border rounded p-2 max-h-40 overflow-y-auto">
                      {migrationLog.join("\n")}
                    </pre>
                  )}
                  {migrationResult && (
                    <p className={`text-xs mt-1 ${migrationResult.includes("error") ? "text-danger" : "text-success"}`}>
                      {migrationResult}
                    </p>
                  )}
                </div>
              </div>
            )}

            {dbBackend === "sqlite" && getActiveBackend() === "postgres" && (
              <button
                onClick={async () => {
                  await settingsRepo.set("db_backend", "sqlite");
                  await initDatabase({ backend: "sqlite" });
                  setDbTestResult({ ok: true, message: "Switched back to local SQLite database." });
                }}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer"
              >
                <Database size={14} />
                Switch Back to Local
              </button>
            )}
          </div>
        </SettingsSection>

        <SettingsSection id="backup" title="Database Backup" icon={Database} isOpen={openSections.has("backup")} onToggle={() => toggleSection("backup")}>
          <div className="space-y-3">
            <div>
              <label className="block text-sm font-medium mb-2">Auto-Backup Interval</label>
              <div className="flex gap-2">
                {["manual", "daily", "weekly"].map((interval) => (
                  <button
                    key={interval}
                    onClick={() => editSettings({ backup_interval: interval })}
                    className={`px-4 py-2 rounded-lg text-sm font-medium cursor-pointer border transition-colors ${
                      (settings.backup_interval || "manual") === interval
                        ? "bg-primary text-white border-primary"
                        : "border-border hover:bg-surface-alt"
                    }`}
                  >
                    {interval.charAt(0).toUpperCase() + interval.slice(1)}
                  </button>
                ))}
              </div>
              <p className="text-xs text-text-muted mt-1">
                Local SQLite only, not PostgreSQL. Up to 10 copies are kept on this computer.
                Database copies can miss recent changes. Use Full Export (Zip) for recovery.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">Monthly Report PDF</label>
              <div className="flex gap-2">
                {["off", "monthly"].map((opt) => (
                  <button
                    key={opt}
                    onClick={() => editSettings({ report_schedule: opt })}
                    className={`px-4 py-2 rounded-lg text-sm font-medium cursor-pointer border transition-colors ${
                      (settings.report_schedule || "off") === opt
                        ? "bg-primary text-white border-primary"
                        : "border-border hover:bg-surface-alt"
                    }`}
                  >
                    {opt === "off" ? "Off" : "Monthly"}
                  </button>
                ))}
              </div>
              <p className="text-xs text-text-muted mt-1">
                Auto-generates a PDF summary of the previous month on app startup
              </p>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <button
                onClick={() => openAppDataFolder()}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer"
              >
                <FolderOpen size={14} />
                Open App Data Folder
              </button>
              <button
                onClick={async () => {
                  setBackingUp(true);
                  setBackupResult(null);
                  setBackupAttention(false);
                  try {
                    const name = await createBackup();
                    setBackupAttention(true);
                    setBackupResult(`Local SQLite copy: ${name}. It may omit recent changes and does not include artwork or stitch files.`);
                    const t = await getLastBackupTime();
                    setLastBackup(t);
                  } catch (err) {
                    setBackupResult(`Backup failed: ${err}`);
                  }
                  setBackingUp(false);
                }}
                disabled={backingUp}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
              >
                <Database size={14} />
                {backingUp ? "Backing up..." : "Backup Now"}
              </button>
              <button
                onClick={async () => {
                  setExporting(true);
                  setBackupResult(null);
                  setBackupAttention(false);
                  try {
                    const success = await exportBackup();
                    if (success) {
                      setBackupAttention(true);
                      setBackupResult("Local SQLite file copied without its write-ahead log. Recent changes may be missing. Restore from Backup requires a ZIP.");
                    }
                  } catch (err) {
                    setBackupResult(`Export failed: ${err}`);
                  }
                  setExporting(false);
                }}
                disabled={exporting}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
              >
                <Download size={14} />
                {exporting ? "Exporting..." : "Export Database"}
              </button>
                            <button
                onClick={async () => {
                  setZipping(true);
                  setBackupResult(null);
                  setBackupAttention(false);
                  try {
                    const success = await exportFullBackup();
                    if (success) setBackupResult(FULL_BACKUP_EXPORTED_MESSAGE);
                  } catch (err) {
                    setBackupResult(`Export failed: ${err}`);
                  }
                  setZipping(false);
                }}
                disabled={zipping}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
              >
                <Download size={14} />
                {zipping ? "Exporting..." : "Full Export (Zip)"}
              </button>
              <button
                onClick={async () => {
                  setRestoring(true);
                  setBackupResult(null);
                  setBackupAttention(false);
                  try {
                    const report = await importFullBackup();
                    if (report) {
                      const { message, needsAttention } = describeRestoreReport(report);
                      setBackupResult(`${message} Restart the app to load restored data.`);
                      setBackupAttention(needsAttention);
                    }
                  } catch (err) {
                    setBackupResult(`Restore failed: ${err}`);
                  }
                  setRestoring(false);
                }}
                disabled={restoring}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
              >
                <Upload size={14} />
                {restoring ? "Restoring..." : "Restore from Backup"}
              </button>

            </div>
            {lastBackup && (
              <span className="text-xs text-text-muted">
                Last backup: {new Date(lastBackup).toLocaleString()}
              </span>
            )}
            <p className="text-xs text-text-muted">
              Full Export saves a local SQLite snapshot and available app files, including managed artwork and stitch files.
              Protect the unencrypted ZIP off this computer. Back up externally linked files and PostgreSQL separately.
              Restore overwrites matching data. On a new computer, re-enter credentials and check the approved design and stitch file before production.
            </p>
            {backupResult && (
              <p className={`text-xs ${backupResult.includes("failed") ? "text-danger" : backupAttention ? "text-warning" : "text-success"}`}>
                {backupResult}
              </p>
            )}
          </div>
        </SettingsSection>

        <SettingsSection id="cloud-backup" title="Cloud Backup" icon={Upload} isOpen={openSections.has("cloud-backup")} onToggle={() => toggleSection("cloud-backup")}>
          <CloudBackupSettings />
        </SettingsSection>

        <SettingsSection id="portal" title="Customer Portal" icon={Globe} isOpen={openSections.has("portal")} onToggle={() => toggleSection("portal")}>
          <PortalSettings />
        </SettingsSection>

        {HOSTED_SERVICES_ENABLED && (
          <SettingsSection id="quickbooks" title="QuickBooks" icon={BookOpen} isOpen={openSections.has("quickbooks")} onToggle={() => toggleSection("quickbooks")}>
            <Link to="/settings/quickbooks"
              className="flex items-center gap-3 border border-border rounded-lg px-4 py-3 hover:bg-surface-alt transition-colors">
              <BookOpen size={18} className="text-primary" />
              <div>
                <div className="text-sm font-medium">QuickBooks Online Integration</div>
                <div className="text-xs text-text-muted">Connect to QuickBooks Online to sync customers, invoices, and payments</div>
              </div>
            </Link>
          </SettingsSection>
        )}

        <SettingsSection id="data" title="Data" icon={FileDown} isOpen={openSections.has("data")} onToggle={() => toggleSection("data")}>
          <div className="flex gap-3">
            <Link to="/settings/import"
              className="flex-1 flex items-center gap-3 border border-border rounded-lg px-4 py-3 hover:bg-surface-alt transition-colors">
              <FileUp size={18} className="text-primary" />
              <div>
                <div className="text-sm font-medium">Import Data</div>
                <div className="text-xs text-text-muted">Import customers or orders from CSV</div>
              </div>
            </Link>
            <Link to="/settings/export"
              className="flex-1 flex items-center gap-3 border border-border rounded-lg px-4 py-3 hover:bg-surface-alt transition-colors">
              <FileDown size={18} className="text-primary" />
              <div>
                <div className="text-sm font-medium">Export Data</div>
                <div className="text-xs text-text-muted">Export customers, orders, or designs to CSV</div>
              </div>
            </Link>
          </div>
          <div className="mt-3">
            <div className="text-xs text-text-muted mb-2">Demo Data</div>
            <div className="flex gap-3">
              <button
                onClick={async () => {
                  setLoadingDemo(true);
                  setDemoResult(null);
                  try {
                    await loadDemoData();
                    setDemoResult("Demo data loaded successfully!");
                  } catch (err: any) {
                    setDemoResult(err?.message || "Failed to load demo data");
                  }
                  setLoadingDemo(false);
                }}
                disabled={loadingDemo}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm cursor-pointer disabled:opacity-50"
              >
                <Wand2 size={14} />
                {loadingDemo ? "Loading..." : "Load Demo Data"}
              </button>
              <button
                onClick={async () => {
                  if (!(await confirm({ title: "Remove demo data?", message: "All demo customers, orders, and designs will be permanently deleted. This cannot be undone.", confirmLabel: "Remove", variant: "danger" }))) return;
                  setLoadingDemo(true);
                  setDemoResult(null);
                  try {
                    await removeDemoData();
                    setDemoResult("Demo data removed.");
                  } catch (err: any) {
                    setDemoResult(err?.message || "Failed to remove demo data");
                  }
                  setLoadingDemo(false);
                }}
                disabled={loadingDemo}
                className="flex items-center gap-2 border border-border px-4 py-2 rounded-lg hover:bg-surface-alt text-sm text-danger cursor-pointer disabled:opacity-50"
              >
                <Trash2 size={14} />
                Remove Demo Data
              </button>
            </div>
            {demoResult && (
              <p className={`text-xs mt-2 ${demoResult.includes("Failed") || demoResult.includes("already") || demoResult.includes("No demo") ? "text-danger" : "text-success"}`}>
                {demoResult}
              </p>
            )}
          </div>
        </SettingsSection>

        <div className="flex justify-end pt-4">
          <button onClick={handleSave} disabled={saving}
            className="flex items-center gap-2 bg-primary text-white px-4 py-2 rounded-lg hover:bg-primary-hover text-sm font-medium cursor-pointer">
            {saved ? <><Check size={14} /> Saved!</> : <><Save size={14} /> Save Settings</>}
          </button>
        </div>
      </div>
    </div>
  );
}
