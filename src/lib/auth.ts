import bcrypt from "bcryptjs";

const SALT_ROUNDS = 10;
const TRUSTED_WORKSTATION_USER_KEY = "trusted_workstation_user_id";

interface StorageReader {
  getItem(key: string): string | null;
}

interface StorageWriter extends StorageReader {
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, SALT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export interface OwnerCredentials {
  username: string;
  displayName: string;
  password: string;
  confirmPassword: string;
}

export type CredentialValidation =
  | { valid: true }
  | { valid: false; error: string };

export function validatePassword(password: string): CredentialValidation {
  return password.length >= 12
    ? { valid: true }
    : { valid: false, error: "Password must be at least 12 characters." };
}

export function validateOwnerCredentials(credentials: OwnerCredentials): CredentialValidation {
  if (!credentials.username.trim()) return { valid: false, error: "Username is required." };
  if (!credentials.displayName.trim()) return { valid: false, error: "Display name is required." };
  const passwordValidation = validatePassword(credentials.password);
  if (!passwordValidation.valid) return passwordValidation;
  if (credentials.password !== credentials.confirmPassword) {
    return { valid: false, error: "Passwords do not match." };
  }
  return { valid: true };
}

export function readTrustedWorkstationUserId(storage: StorageReader): number | null {
  const value = Number(storage.getItem(TRUSTED_WORKSTATION_USER_KEY));
  return Number.isInteger(value) && value > 0 ? value : null;
}

export function getTrustedWorkstationUserId(): number | null {
  return typeof localStorage === "undefined" ? null : readTrustedWorkstationUserId(localStorage);
}

export function setTrustedWorkstationUserId(userId: number | null): void {
  if (typeof localStorage === "undefined") return;
  const storage: StorageWriter = localStorage;
  if (userId === null) storage.removeItem(TRUSTED_WORKSTATION_USER_KEY);
  else storage.setItem(TRUSTED_WORKSTATION_USER_KEY, String(userId));
}
