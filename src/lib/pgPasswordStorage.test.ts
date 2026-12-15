import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The PostgreSQL password (db_pg_password) must be encrypted at rest in the
// local credential vault, migrated from legacy plaintext on first launch, and
// never synced to the hosted vault. These tests run the real credentialVault
// and the real AES-256-GCM localEncryption module against an in-memory
// settings table and an in-memory AppData filesystem. All values are
// synthetic fixtures.

const mocks = vi.hoisted(() => ({
  settings: new Map<string, string>(),
  files: new Map<string, Uint8Array>(),
  failKeyWrite: false,
  failKeyRead: false,
  cloudEnabled: false,
}));

vi.mock("@tauri-apps/plugin-fs", () => ({
  BaseDirectory: { AppData: 14 },
  exists: vi.fn(async (path: string) => path === "vault" || mocks.files.has(path)),
  mkdir: vi.fn(async () => {}),
  readFile: vi.fn(async (path: string) => {
    if (mocks.failKeyRead) throw new Error("synthetic read failure");
    const data = mocks.files.get(path);
    if (!data) throw new Error(`missing ${path}`);
    return data;
  }),
  writeFile: vi.fn(async (path: string, data: Uint8Array) => {
    if (mocks.failKeyWrite) throw new Error("synthetic write failure");
    mocks.files.set(path, new Uint8Array(data));
  }),
}));

vi.mock("./repositories", () => ({
  settingsRepo: {
    get: vi.fn(async (k: string) => mocks.settings.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => void mocks.settings.set(k, v)),
    getMultiple: vi.fn(async (keys: string[]) =>
      Object.fromEntries(keys.filter((k) => mocks.settings.has(k)).map((k) => [k, mocks.settings.get(k)!])),
    ),
    setMultiple: vi.fn(async (entries: Record<string, string>) => {
      for (const [k, v] of Object.entries(entries)) mocks.settings.set(k, v);
    }),
  },
}));

vi.mock("./featureFlags", () => ({ HOSTED_SERVICES_ENABLED: true }));

vi.mock("./cloudAuthClient", () => ({
  isCloudAuthEnabled: vi.fn(async () => mocks.cloudEnabled),
  storeVaultCredential: vi.fn(async () => {}),
  retrieveVaultCredentials: vi.fn(async (keys: string[]) =>
    Object.fromEntries(keys.map((k) => [k, `cloud-${k}`])),
  ),
  deleteVaultCredential: vi.fn(async () => {}),
}));

vi.mock("./debugLogger", () => ({ debugLog: { system: vi.fn() } }));
vi.mock("./syncHealth", () => ({ recordSyncError: vi.fn() }));

import { credentialVault } from "./credentialVault";
import { clearKeyCache } from "./localEncryption";
import { settingsRepo } from "./repositories";
import {
  deleteVaultCredential,
  retrieveVaultCredentials,
  storeVaultCredential,
} from "./cloudAuthClient";

const PG_KEY = "db_pg_password";
const LEGACY = "synthetic-pg-Pa55!word";

function setCallsFor(key: string) {
  return vi.mocked(settingsRepo.set).mock.calls.filter(([k]) => k === key);
}

describe("PostgreSQL password storage", () => {
  beforeEach(() => {
    mocks.settings = new Map();
    mocks.files = new Map();
    mocks.failKeyWrite = false;
    mocks.failKeyRead = false;
    mocks.cloudEnabled = false;
    clearKeyCache();
    vi.clearAllMocks();
  });

  describe("first-launch migration", () => {
    it("encrypts an existing plaintext password in place and clears the plaintext", async () => {
      mocks.settings.set(PG_KEY, LEGACY);
      mocks.settings.set("db_pg_user", "aimbroidery");

      await credentialVault.init();

      const stored = mocks.settings.get(PG_KEY)!;
      expect(stored).toMatch(/^enc:v1:/);
      expect(stored).not.toContain(LEGACY);
      // Non-secret connection settings are untouched.
      expect(mocks.settings.get("db_pg_user")).toBe("aimbroidery");
      // The real cipher round-trips the original value.
      expect(await credentialVault.get(PG_KEY)).toBe(LEGACY);
    });

    it("is a no-op on repeat launches and leaves the ciphertext byte-identical", async () => {
      mocks.settings.set(PG_KEY, LEGACY);
      const first = await credentialVault.migrateToEncrypted();
      expect(first.keys).toContain(PG_KEY);
      const ciphertext = mocks.settings.get(PG_KEY);

      clearKeyCache(); // simulate an app restart (key reloaded from AppData)
      vi.mocked(settingsRepo.set).mockClear();
      const second = await credentialVault.migrateToEncrypted();
      const third = await credentialVault.migrateToEncrypted();

      expect(second.keys).not.toContain(PG_KEY);
      expect(third.keys).not.toContain(PG_KEY);
      expect(setCallsFor(PG_KEY)).toHaveLength(0);
      expect(mocks.settings.get(PG_KEY)).toBe(ciphertext);
      expect(await credentialVault.get(PG_KEY)).toBe(LEGACY);
    });

    it("leaves an empty (default) password empty", async () => {
      mocks.settings.set(PG_KEY, "");
      const result = await credentialVault.migrateToEncrypted();
      expect(result.keys).not.toContain(PG_KEY);
      expect(mocks.settings.get(PG_KEY)).toBe("");
      expect(await credentialVault.get(PG_KEY)).toBeNull();
    });

    it("preserves the legacy value unchanged and writes nothing when encryption fails", async () => {
      mocks.settings.set(PG_KEY, LEGACY);
      mocks.failKeyWrite = true; // vault key cannot be created → no cipher

      await expect(credentialVault.init()).resolves.toBeUndefined();

      expect(mocks.settings.get(PG_KEY)).toBe(LEGACY);
      expect(setCallsFor(PG_KEY)).toHaveLength(0);
      // The legacy value is still readable so the shop can keep connecting.
      expect(await credentialVault.get(PG_KEY)).toBe(LEGACY);
    });

    it("preserves the legacy value when the existing vault key cannot be read", async () => {
      // Seed a key, then make it unreadable on the next launch.
      await credentialVault.init();
      clearKeyCache();
      mocks.failKeyRead = true;
      mocks.settings.set(PG_KEY, LEGACY);

      const result = await credentialVault.migrateToEncrypted();

      expect(result.keys).not.toContain(PG_KEY);
      expect(mocks.settings.get(PG_KEY)).toBe(LEGACY);
      expect(setCallsFor(PG_KEY)).toHaveLength(0);
    });

    it("migrates on a later launch after an earlier failure", async () => {
      mocks.settings.set(PG_KEY, LEGACY);
      mocks.failKeyWrite = true;
      await credentialVault.init();
      expect(mocks.settings.get(PG_KEY)).toBe(LEGACY);

      // Next launch: filesystem healthy again.
      mocks.failKeyWrite = false;
      clearKeyCache();
      await credentialVault.init();

      expect(mocks.settings.get(PG_KEY)).toMatch(/^enc:v1:/);
      expect(await credentialVault.get(PG_KEY)).toBe(LEGACY);
    });
  });

  describe("saving", () => {
    it("encrypts the password on save", async () => {
      await credentialVault.set(PG_KEY, "synthetic-new-secret");
      expect(mocks.settings.get(PG_KEY)).toMatch(/^enc:v1:/);
      expect(mocks.settings.get(PG_KEY)).not.toContain("synthetic-new-secret");
      expect(await credentialVault.get(PG_KEY)).toBe("synthetic-new-secret");
    });

    it("refuses to save and keeps the previous value when encryption fails", async () => {
      mocks.settings.set(PG_KEY, LEGACY);
      mocks.failKeyWrite = true;

      await expect(credentialVault.set(PG_KEY, "synthetic-new-secret")).rejects.toThrow(/not saved/);

      expect(mocks.settings.get(PG_KEY)).toBe(LEGACY);
      expect(setCallsFor(PG_KEY)).toHaveLength(0);
    });

    it("allows clearing the password", async () => {
      await credentialVault.set(PG_KEY, "synthetic-new-secret");
      await credentialVault.set(PG_KEY, "");
      expect(mocks.settings.get(PG_KEY)).toBe("");
    });
  });

  describe("hosted vault boundary", () => {
    beforeEach(() => {
      mocks.cloudEnabled = true;
    });

    it("never sends the password to the hosted vault on save", async () => {
      await credentialVault.set(PG_KEY, "synthetic-new-secret");
      await credentialVault.setMultiple({ [PG_KEY]: "synthetic-other", smtp_password: "synthetic-smtp" });

      const sentKeys = vi.mocked(storeVaultCredential).mock.calls.map(([k]) => k);
      expect(sentKeys).not.toContain(PG_KEY);
      expect(sentKeys).toContain("smtp_password"); // other secrets still sync
      expect(mocks.settings.get(PG_KEY)).toMatch(/^enc:v1:/);
    });

    it("excludes the password from bulk sync to and from the hosted vault", async () => {
      mocks.settings.set(PG_KEY, LEGACY);
      await credentialVault.migrateToEncrypted();
      const localCiphertext = mocks.settings.get(PG_KEY);

      const pushed = await credentialVault.syncToCloud();
      const pulled = await credentialVault.syncFromCloud();

      expect(pushed.keys).not.toContain(PG_KEY);
      expect(pulled.keys).not.toContain(PG_KEY);
      expect(vi.mocked(storeVaultCredential).mock.calls.map(([k]) => k)).not.toContain(PG_KEY);
      for (const [keys] of vi.mocked(retrieveVaultCredentials).mock.calls) {
        expect(keys).not.toContain(PG_KEY);
      }
      // A hosted value can never overwrite the local password.
      expect(mocks.settings.get(PG_KEY)).toBe(localCiphertext);
    });

    it("does not call the hosted vault when the password is removed", async () => {
      await credentialVault.remove(PG_KEY);
      expect(deleteVaultCredential).not.toHaveBeenCalled();
      expect(mocks.settings.get(PG_KEY)).toBe("");
    });
  });
});

describe("Settings page PostgreSQL password wiring", () => {
  const source = readFileSync(join(process.cwd(), "src/pages/Settings.tsx"), "utf8");

  it("loads the password through the credential vault, not the raw settings map", () => {
    expect(source).not.toMatch(/map\.db_pg_password/);
    expect(source).toMatch(/credentialVault\.get\(\s*"db_pg_password"\s*\)/);
  });

  it("saves the password through the credential vault, never as a plain setting", () => {
    expect(source).not.toMatch(/settingsRepo\.set\(\s*"db_pg_password"/);
    expect(source).toMatch(/credentialVault\.set\(\s*"db_pg_password"/);
  });
});
