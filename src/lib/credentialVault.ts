/**
 * Credential Vault — transparent abstraction over local vs cloud credential storage.
 *
 * Credentials are encrypted locally (AES-256-GCM) before storing in
 * the settings table. The encryption key lives in a separate file in AppData.
 *
 * When a hosted account is connected, credentials are also synced to the
 * cloud vault (server-side AES-256-GCM with per-tenant key derivation).
 *
 * Resolves D4.2 (cloud vault), D4.3 (SMTP password), D4.4 (AI keys), and
 * D4.5 (backup passphrase) — sensitive credentials are encrypted at rest.
 * Local-only secrets (LOCAL_ONLY_KEYS, e.g. the PostgreSQL password) are
 * encrypted the same way but are never synced to the hosted vault.
 *
 * Usage: drop-in replacement for settingsRepo.get/set for sensitive keys.
 *   import { credentialVault } from "./credentialVault";
 *   await credentialVault.set("smtp_password", "secret");
 *   const pw = await credentialVault.get("smtp_password");
 */

import { settingsRepo } from "./repositories";

import { debugLog } from "./debugLogger";
import { recordSyncError } from "./syncHealth";
import {
  isCloudAuthEnabled,
  storeVaultCredential,
  retrieveVaultCredentials,
  deleteVaultCredential,
} from "./cloudAuthClient";
import {
  encryptLocal,
  decryptLocal,
  isEncrypted,
  initLocalEncryption,
} from "./localEncryption";
import { HOSTED_SERVICES_ENABLED } from "./featureFlags";
import { AI_API_KEY_SETTINGS } from "./ai/providerCatalog";

// ── Sensitive key whitelist ────────────────────────────────────────────────
// Only these keys get encryption treatment. Everything else stays as plain
// settings. This set is also the list of vault-eligible keys for cloud sync.

const VAULT_ELIGIBLE_KEYS = new Set([
  "smtp_password",
  "imap_password",
  "cloud_backup_access_key",
  "cloud_backup_secret_key",
  "cloud_backup_passphrase",
  // Web search provider key (Serper / SerpAPI / Google Custom Search)
  "web_search_api_key",
  // One key per bring-your-own AI provider (ai_anthropic_key, ai_openai_key, …)
  ...AI_API_KEY_SETTINGS,
]);

/**
 * Secrets that are encrypted in the local vault exactly like
 * VAULT_ELIGIBLE_KEYS but are never sent to, read from, or deleted in the
 * hosted vault. The self-managed PostgreSQL password protects the shop's own
 * network database and has no business leaving the workstation.
 */
const LOCAL_ONLY_KEYS = new Set([
  "db_pg_password",
  // A named AWS login is a workstation choice, never a hosted credential.
  "cloud_backup_aws_profile",
]);

/** Every key that is encrypted at rest in the local settings table. */
const ENCRYPTED_KEYS = new Set([...VAULT_ELIGIBLE_KEYS, ...LOCAL_ONLY_KEYS]);

/**
 * Mapping from local settings key names to the hosted vault's key names.
 * Translation happens only at the cloud sync boundary, so all local reads and
 * writes keep using the original key names.
 */
const LOCAL_TO_CLOUD_KEY: Record<string, string> = {
  ai_anthropic_key: "anthropic_api_key",
  ai_openai_key: "openai_api_key",
  ai_ollama_api_key: "ollama_endpoint",
};

/** Check whether cloud vault sync is available through an active hosted account. */
async function isCloudVaultAvailable(): Promise<boolean> {
  if (!HOSTED_SERVICES_ENABLED) return false;
  return isCloudAuthEnabled();
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Retrieve a credential value.
 *
 * Reads from local settings and decrypts transparently. Handles both
 * encrypted (`enc:v1:...`) and legacy plaintext values. Returns null for an
 * encrypted value this computer's key can't decrypt.
 */
async function get(key: string): Promise<string | null> {
  const stored = await settingsRepo.get(key);
  if (!stored) return null;

  // Decrypt if this is an encrypted key (may be encrypted or legacy plaintext)
  if (ENCRYPTED_KEYS.has(key)) {
    try {
      return await decryptLocal(stored);
    } catch (err) {
      // decryptLocal returns legacy plaintext as-is, so this is an `enc:v1:`
      // value this computer's key can't decrypt (e.g. restored from a full
      // backup made on another computer). Treat it as not set so the user
      // re-enters it; never hand out the ciphertext as the credential.
      console.warn(`[credentialVault] Could not decrypt ${key}; it needs to be re-entered:`, err);
      return null;
    }
  }

  return stored;
}

/**
 * Retrieve multiple credential values at once, decrypting vault-eligible keys.
 * Encrypted values this computer's key can't decrypt are left out.
 */
async function getMultiple(keys: string[]): Promise<Record<string, string>> {
  const raw = await settingsRepo.getMultiple(keys);
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (ENCRYPTED_KEYS.has(key) && value) {
      try {
        result[key] = await decryptLocal(value);
      } catch {
        // Undecryptable `enc:v1:` value: leave it out (reads as not set).
        console.warn(`[credentialVault] Could not decrypt ${key}; it needs to be re-entered`);
      }
    } else {
      result[key] = value;
    }
  }

  return result;
}

/**
 * Store a credential value.
 *
 * Encrypts locally before writing to settings. When cloud auth is active,
 * also syncs the plaintext to the server-side encrypted vault.
 */
async function set(key: string, value: string): Promise<void> {
  // Encrypt vault-eligible keys before local storage.
  // Throw on failure rather than silently persisting plaintext. (fixes D2.1)
  let storedValue = value;
  if (ENCRYPTED_KEYS.has(key) && value) {
    try {
      storedValue = await encryptLocal(value);
    } catch (err) {
      console.error(`[credentialVault] Encryption failed for ${key}:`, err);
      throw new Error(`Failed to encrypt credential "${key}" — value not saved`);
    }
  }

  // Persist locally (offline-first guarantee)
  await settingsRepo.set(key, storedValue);

  // Sync plaintext to cloud vault if eligible (server does its own encryption)
  if (VAULT_ELIGIBLE_KEYS.has(key)) {
    try {
      const cloudAvailable = await isCloudVaultAvailable();
      if (cloudAvailable) {
        const cloudKey = LOCAL_TO_CLOUD_KEY[key] ?? key;
        await storeVaultCredential(cloudKey, value);
      }
    } catch (err) {
      console.warn(`[credentialVault] Cloud sync failed for ${key}:`, err);
      recordSyncError("vault", err);
    }
  }
}

/**
 * Store multiple credentials at once.
 */
async function setMultiple(entries: Record<string, string>): Promise<void> {
  // Encrypt vault-eligible entries
  const toStore: Record<string, string> = {};
  for (const [key, value] of Object.entries(entries)) {
    if (ENCRYPTED_KEYS.has(key) && value) {
      try {
        toStore[key] = await encryptLocal(value);
      } catch (err) {
        console.error(`[credentialVault] Encryption failed for ${key}:`, err);
        throw new Error(`Failed to encrypt credential "${key}" — batch not saved`);
      }
    } else {
      toStore[key] = value;
    }
  }

  // Write all locally
  await settingsRepo.setMultiple(toStore);

  // Sync vault-eligible keys to cloud (plaintext — server encrypts)
  const vaultEntries = Object.entries(entries).filter(([k]) => VAULT_ELIGIBLE_KEYS.has(k));
  if (vaultEntries.length === 0) return;

  try {
    const cloudAvailable = await isCloudVaultAvailable();
    if (cloudAvailable) {
      await Promise.all(
        vaultEntries.map(([k, v]) => storeVaultCredential(LOCAL_TO_CLOUD_KEY[k] ?? k, v)),
      );
    }
  } catch (err) {
    console.warn("[credentialVault] Cloud sync failed for batch:", err);
    recordSyncError("vault", err);
  }
}

/**
 * Remove a credential. Clears locally and from cloud vault if applicable.
 */
async function remove(key: string): Promise<void> {
  await settingsRepo.set(key, "");

  if (VAULT_ELIGIBLE_KEYS.has(key)) {
    try {
      const cloudAvailable = await isCloudVaultAvailable();
      if (cloudAvailable) {
        await deleteVaultCredential(key);
      }
    } catch (err) {
      console.warn(`[credentialVault] Cloud delete failed for ${key}:`, err);
    }
  }
}

/**
 * Pull credentials from cloud vault and merge into local settings (encrypted).
 *
 * Call this on app startup (after cloud auth handshake) to ensure
 * local settings reflect the latest cloud-stored values.
 */
async function syncFromCloud(): Promise<{ synced: number; keys: string[] }> {
  try {
    const cloudAvailable = await isCloudVaultAvailable();
    if (!cloudAvailable) return { synced: 0, keys: [] };

    const keys = Array.from(VAULT_ELIGIBLE_KEYS);
    const cloudValues = await retrieveVaultCredentials(keys);

    const syncedKeys: string[] = [];
    for (const [key, value] of Object.entries(cloudValues)) {
      if (value) {
        // Encrypt before storing locally
        const encrypted = await encryptLocal(value);
        await settingsRepo.set(key, encrypted);
        syncedKeys.push(key);
      }
    }

    return { synced: syncedKeys.length, keys: syncedKeys };
  } catch (err) {
    console.warn("[credentialVault] Cloud sync-from failed:", err);
    recordSyncError("vault", err);
    return { synced: 0, keys: [] };
  }
}

/**
 * Push all vault-eligible local credentials to cloud vault.
 *
 * Call this after initial cloud auth activation to seed the vault
 * with existing local credentials. Decrypts locally before sending.
 */
async function syncToCloud(): Promise<{ synced: number; keys: string[] }> {
  try {
    const cloudAvailable = await isCloudVaultAvailable();
    if (!cloudAvailable) return { synced: 0, keys: [] };

    const keys = Array.from(VAULT_ELIGIBLE_KEYS);
    const localValues = await settingsRepo.getMultiple(keys);

    const syncedKeys: string[] = [];
    for (const [key, rawValue] of Object.entries(localValues)) {
      if (rawValue) {
        // Decrypt locally (handles both encrypted and legacy plaintext)
        const plaintext = await decryptLocal(rawValue);
        const cloudKey = LOCAL_TO_CLOUD_KEY[key] ?? key;
        await storeVaultCredential(cloudKey, plaintext);
        syncedKeys.push(key);
      }
    }

    return { synced: syncedKeys.length, keys: syncedKeys };
  } catch (err) {
    console.warn("[credentialVault] Cloud sync-to failed:", err);
    recordSyncError("vault", err);
    return { synced: 0, keys: [] };
  }
}

/**
 * Migrate any plaintext vault-eligible credentials to encrypted form.
 *
 * Call once at app startup. Safe to call repeatedly — already-encrypted
 * values are skipped. Each value is replaced in place by its ciphertext with a
 * single write, so the plaintext is cleared in the same step. If encryption
 * fails (e.g. the vault key cannot be created or read), nothing is written
 * and the legacy value is left untouched for the next launch to retry.
 */
async function migrateToEncrypted(): Promise<{ migrated: number; keys: string[] }> {
  const keys = Array.from(ENCRYPTED_KEYS);
  const values = await settingsRepo.getMultiple(keys);

  const migratedKeys: string[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value && !isEncrypted(value)) {
      try {
        const encrypted = await encryptLocal(value);
        await settingsRepo.set(key, encrypted);
        migratedKeys.push(key);
      } catch (err) {
        console.error(`[credentialVault] Migration failed for ${key}:`, err);
      }
    }
  }

  if (migratedKeys.length > 0) {
    debugLog.system("INFO", `Migrated ${migratedKeys.length} credentials to encrypted storage`, { keys: migratedKeys });
  }

  return { migrated: migratedKeys.length, keys: migratedKeys };
}

/**
 * Initialize the credential vault. Call early in app startup.
 * Sets up the encryption key and migrates any plaintext credentials.
 */
async function init(): Promise<void> {
  // Let errors propagate — a failed vault init means encryption is not
  // available and callers must not silently fall back to plaintext. (fixes D2.1)
  await initLocalEncryption();
  await migrateToEncrypted();
}

// ── Export as namespace object ──────────────────────────────────────────────

export const credentialVault = {
  get,
  getMultiple,
  set,
  setMultiple,
  remove,
  syncFromCloud,
  syncToCloud,
  migrateToEncrypted,
  init,
  isCloudVaultAvailable,
  VAULT_ELIGIBLE_KEYS,
  LOCAL_ONLY_KEYS,
};
