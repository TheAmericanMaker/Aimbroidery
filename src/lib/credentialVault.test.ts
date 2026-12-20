/**
 * Credential vault reads when a stored value can't be decrypted.
 *
 * After restoring a full backup on another computer (GHSA-72fj-j5w2-7m8m:
 * backups no longer carry the vault key), `enc:v1:` values from the backup
 * can't be decrypted with this computer's key. They must read as "not set"
 * so the user re-enters them, never as the ciphertext itself (which would be
 * sent as a password and re-saved over the original value).
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const settingsRepo = vi.hoisted(() => ({
  get: vi.fn(),
  getMultiple: vi.fn(),
  set: vi.fn(),
  setMultiple: vi.fn(),
}));
const localEncryption = vi.hoisted(() => ({
  encryptLocal: vi.fn(),
  decryptLocal: vi.fn(),
  isEncrypted: vi.fn((v: string) => v.startsWith("enc:v1:")),
  initLocalEncryption: vi.fn(),
}));

vi.mock("./repositories", () => ({ settingsRepo }));
vi.mock("./localEncryption", () => localEncryption);
vi.mock("./debugLogger", () => ({ debugLog: { system: vi.fn() } }));
vi.mock("./syncHealth", () => ({ recordSyncError: vi.fn() }));
vi.mock("./cloudAuthClient", () => ({
  isCloudAuthEnabled: vi.fn(async () => false),
  storeVaultCredential: vi.fn(),
  retrieveVaultCredentials: vi.fn(),
  deleteVaultCredential: vi.fn(),
}));
vi.mock("./featureFlags", () => ({ HOSTED_SERVICES_ENABLED: false }));
vi.mock("./ai/providerCatalog", () => ({ AI_API_KEY_SETTINGS: ["ai_anthropic_key"] }));

import { credentialVault } from "./credentialVault";

const FOREIGN = "enc:v1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  localEncryption.decryptLocal.mockImplementation(async (v: string) => {
    if (v === FOREIGN) throw new Error("OperationError");
    return v.startsWith("enc:v1:") ? "decrypted-synthetic" : v;
  });
});

describe("credentialVault.get", () => {
  it("encrypts the AWS profile selection only on this workstation and never syncs it", async () => {
    const key = "cloud_backup_aws_profile";
    expect(credentialVault.VAULT_ELIGIBLE_KEYS.has(key)).toBe(false);
    expect(credentialVault.LOCAL_ONLY_KEYS.has(key)).toBe(true);
    localEncryption.encryptLocal.mockResolvedValueOnce("enc:v1:protected");
    await credentialVault.setMultiple({ [key]: "shop-test" });
    expect(settingsRepo.setMultiple).toHaveBeenCalledWith({ [key]: "enc:v1:protected" });
    settingsRepo.getMultiple.mockResolvedValueOnce({ [key]: FOREIGN });
    expect(await credentialVault.getMultiple([key])).toEqual({});
  });

  it("returns null, not the ciphertext, for a value this computer's key can't decrypt", async () => {
    settingsRepo.get.mockResolvedValue(FOREIGN);
    await expect(credentialVault.get("smtp_password")).resolves.toBeNull();
  });

  it("still returns decrypted and legacy plaintext values", async () => {
    settingsRepo.get.mockResolvedValueOnce("enc:v1:readable");
    await expect(credentialVault.get("smtp_password")).resolves.toBe("decrypted-synthetic");
    settingsRepo.get.mockResolvedValueOnce("legacy-plain");
    await expect(credentialVault.get("smtp_password")).resolves.toBe("legacy-plain");
  });
});

describe("credentialVault.getMultiple", () => {
  it("leaves out undecryptable values and keeps the rest", async () => {
    settingsRepo.getMultiple.mockResolvedValue({
      smtp_password: FOREIGN,
      imap_password: "enc:v1:readable",
      smtp_host: "mail.example.invalid",
    });
    const result = await credentialVault.getMultiple(["smtp_password", "imap_password", "smtp_host"]);
    expect(result).toEqual({
      imap_password: "decrypted-synthetic",
      smtp_host: "mail.example.invalid",
    });
  });
});
