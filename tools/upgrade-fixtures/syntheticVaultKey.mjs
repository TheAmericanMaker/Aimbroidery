// Single source of the synthetic vault key, shared by the TypeScript fixture
// tooling and the plain-Node materialize script. 32 ASCII bytes = AES-256 key.
// Test-only: it protects nothing but the synthetic fixture credentials.
export const SYNTHETIC_VAULT_KEY_TEXT = "SYNTHETIC-AIMBROIDERY-TEST-KEY!!";
