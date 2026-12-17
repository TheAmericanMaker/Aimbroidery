/** Paths and helpers shared by the fixture generator and the upgrade test. */
import { resolve } from "node:path";
import { SYNTHETIC_VAULT_KEY } from "./syntheticShop";

export const FIXTURE_DIR = resolve(__dirname, "../../test-data/upgrade");

/** Committed fixture for a release tag, e.g. test-data/upgrade/sqlite-v1.1.3.sql. */
export function fixturePath(tag: string): string {
  return resolve(FIXTURE_DIR, `sqlite-${tag}.sql`);
}

/**
 * Independent AES-256-GCM decryption of an `enc:v1:` value with the synthetic
 * key, using Web Crypto directly (not the app's localEncryption module), so the
 * test also pins the on-disk credential format.
 */
export async function decryptSynthetic(stored: string, key: Uint8Array = SYNTHETIC_VAULT_KEY): Promise<string> {
  if (!stored.startsWith("enc:v1:")) throw new Error("not an enc:v1 value");
  const raw = Uint8Array.from(atob(stored.slice("enc:v1:".length)), (c) => c.charCodeAt(0));
  const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "AES-GCM" }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, cryptoKey, raw.slice(12));
  return new TextDecoder().decode(plain);
}
