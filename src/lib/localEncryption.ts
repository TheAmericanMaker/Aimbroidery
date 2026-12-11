/**
 * Local Credential Encryption — AES-256-GCM via Web Crypto API.
 *
 * Provides at-rest encryption for sensitive credentials stored in the local
 * SQLite settings table when the cloud vault is unavailable.
 *
 * Encryption key lifecycle:
 *   - A 256-bit random key is generated on first use and stored in a separate
 *     file (`vault.key`) in AppData, away from the database file.
 *   - The key never leaves the local machine.
 *   - If the key file is lost, encrypted credentials become unrecoverable
 *     (user must re-enter them).
 *
 * Storage format:
 *   Encrypted values are stored as `enc:v1:<base64(iv + ciphertext + tag)>`
 *   Plain (legacy) values lack the `enc:` prefix and are returned as-is,
 *   enabling transparent migration.
 *
 * Resolves defects D4.3 (SMTP), D4.4 (AI keys), D4.5 (backup passphrase).
 */

import {
  exists,
  readFile,
  writeFile,
  mkdir,
  BaseDirectory,
} from "@tauri-apps/plugin-fs";

// ── Constants ────────────────────────────────────────────────────────────────

const KEY_DIR = "vault";
const KEY_FILE = "vault/vault.key";
const ENC_PREFIX = "enc:v1:";
const IV_BYTES = 12; // 96-bit IV for AES-GCM
const KEY_BYTES = 32; // 256-bit key

// ── In-memory key cache ──────────────────────────────────────────────────────

let cachedKey: CryptoKey | null = null;

// ── Key management ───────────────────────────────────────────────────────────

/**
 * Load or generate the local encryption key.
 * The raw key bytes are stored in `{AppData}/vault/vault.key`.
 */
async function getOrCreateKey(): Promise<CryptoKey> {
  if (cachedKey) return cachedKey;

  let rawKey: Uint8Array;

  const keyExists = await exists(KEY_FILE, { baseDir: BaseDirectory.AppData });

  if (keyExists) {
    rawKey = await readFile(KEY_FILE, { baseDir: BaseDirectory.AppData });
  } else {
    // Generate a new random key
    rawKey = crypto.getRandomValues(new Uint8Array(KEY_BYTES));

    // Ensure directory exists
    const dirExists = await exists(KEY_DIR, { baseDir: BaseDirectory.AppData });
    if (!dirExists) {
      await mkdir(KEY_DIR, { baseDir: BaseDirectory.AppData, recursive: true });
    }

    await writeFile(KEY_FILE, rawKey, { baseDir: BaseDirectory.AppData });
  }

  // Import as CryptoKey for WebCrypto operations
  cachedKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "AES-GCM" },
    false, // not extractable
    ["encrypt", "decrypt"],
  );

  return cachedKey;
}

// ── Encrypt / Decrypt ────────────────────────────────────────────────────────

/**
 * Encrypt a plaintext string, returning the `enc:v1:...` storage format.
 * Returns empty string for empty/null input.
 */
export async function encryptLocal(plaintext: string): Promise<string> {
  if (!plaintext) return "";

  const key = await getOrCreateKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const encoded = new TextEncoder().encode(plaintext);

  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded,
  );

  // Pack: iv (12 bytes) + ciphertext+tag (variable)
  const packed = new Uint8Array(IV_BYTES + cipherBuf.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(cipherBuf), IV_BYTES);

  // Base64-encode and prefix
  const b64 = btoa(String.fromCharCode(...packed));
  return ENC_PREFIX + b64;
}

/**
 * Decrypt a value from the settings store.
 *
 * - If it starts with `enc:v1:`, decrypt it.
 * - Otherwise, return it as-is (legacy plaintext).
 * - Returns empty string for empty/null input.
 */
export async function decryptLocal(stored: string): Promise<string> {
  if (!stored) return "";

  // Legacy plaintext — return as-is
  if (!stored.startsWith(ENC_PREFIX)) return stored;

  const key = await getOrCreateKey();
  const b64 = stored.slice(ENC_PREFIX.length);

  // Decode base64
  const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  // Unpack: iv (12 bytes) + ciphertext+tag
  const iv = raw.slice(0, IV_BYTES);
  const ciphertext = raw.slice(IV_BYTES);

  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext,
  );

  return new TextDecoder().decode(plainBuf);
}

/**
 * Check whether a stored value is already encrypted.
 */
export function isEncrypted(value: string): boolean {
  return value.startsWith(ENC_PREFIX);
}

/**
 * Initialize the encryption subsystem (pre-load or generate the key).
 * Call this early in app startup so the first encrypt/decrypt is fast.
 */
export async function initLocalEncryption(): Promise<void> {
  try {
    await getOrCreateKey();
  } catch (err) {
    console.error("[localEncryption] Failed to initialize encryption key:", err);
    // Non-fatal — encryption/decryption will attempt key load on demand
  }
}

/**
 * Clear the cached key (for testing or key rotation).
 */
export function clearKeyCache(): void {
  cachedKey = null;
}
