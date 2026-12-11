/**
 * Cloud Auth Client — HTTP client for an explicitly configured hosted backend.
 *
 * All hosted communication goes through this module. Handles:
 *   - JWT token management (storage, refresh, offline grace)
 *   - Hosted account activation/validation/deactivation
 *   - Error normalization
 *
 * Used by credentialVault.ts, hosted-service settings, and cloudBackup.ts.
 */

import { settingsRepo } from "./repositories";
import type {
  ActivateLicenseRequest,
  ActivateLicenseResponse,
  ValidateLicenseResponse,
  DeactivateLicenseRequest,
} from "../../shared/types";
import {
  getAccountPortalUrl as getConfiguredAccountPortalUrl,
  getCustomerPortalUrl as getConfiguredCustomerPortalUrl,
  getHostedApiEndpoint,
  setHostedApiEndpoint,
} from "./hostedServiceConfig";

const GRACE_PERIOD_MS = 7 * 24 * 60 * 60 * 1000;

let cachedToken: string | null = null;

export async function setCloudEndpoint(endpoint: string): Promise<void> {
  const previousEndpoint = await getHostedApiEndpoint();
  await setHostedApiEndpoint(endpoint);
  const nextEndpoint = await getHostedApiEndpoint();
  if (!nextEndpoint || previousEndpoint !== nextEndpoint) {
    await clearToken();
  }
}

export async function getAccountPortalUrl(path = ""): Promise<string | null> {
  return getConfiguredAccountPortalUrl(path);
}

/**
 * Customer-facing portal URL (the `/cp/*` SPA for order status, proofs, invoices).
 * Separate from the account portal and the embedded LAN portal. The URL must be
 * explicitly configured for a hosted or self-managed deployment.
 */
export async function getCustomerPortalUrl(path = ""): Promise<string | null> {
  return getConfiguredCustomerPortalUrl(path);
}

export async function getDesktopMachineId(): Promise<string> {
  const existing = await settingsRepo.get("cloud_auth_machine_id");
  if (existing) return existing;
  const id = crypto.randomUUID();
  await settingsRepo.set("cloud_auth_machine_id", id);
  return id;
}

// ── Token Management ────────────────────────────────────────────────────────

export async function getToken(): Promise<string | null> {
  if (cachedToken) return cachedToken;
  const token = await settingsRepo.get("cloud_auth_jwt");
  cachedToken = token || null;
  return cachedToken;
}

async function setToken(token: string): Promise<void> {
  cachedToken = token;
  await settingsRepo.set("cloud_auth_jwt", token);
  await settingsRepo.set("cloud_auth_jwt_cached_at", new Date().toISOString());
}

export async function clearToken(): Promise<void> {
  cachedToken = null;
  await settingsRepo.set("cloud_auth_jwt", "");
  await settingsRepo.set("cloud_auth_jwt_cached_at", "");
}

export async function isWithinGracePeriod(): Promise<boolean> {
  const cachedAt = await settingsRepo.get("cloud_auth_jwt_cached_at");
  if (!cachedAt) return false;
  const elapsed = Date.now() - new Date(cachedAt).getTime();
  return elapsed < GRACE_PERIOD_MS;
}

/** Hosted auth requires both an explicit endpoint and a cached cloud JWT. */
export async function isCloudAuthEnabled(): Promise<boolean> {
  const [endpoint, token] = await Promise.all([getHostedApiEndpoint(), getToken()]);
  return !!endpoint && !!token;
}

export interface CloudAuthStatus {
  configured: boolean;
  endpoint: string | null;
  portalUrl: string | null;
  active: boolean;
  lastValidatedAt: string | null;
  cachedAt: string | null;
  withinGracePeriod: boolean;
}

export async function getCloudAuthStatus(): Promise<CloudAuthStatus> {
  const [endpoint, portalUrl, token, lastValidatedAt, cachedAt, withinGracePeriod] = await Promise.all([
    getHostedApiEndpoint(),
    getAccountPortalUrl("/account"),
    getToken(),
    settingsRepo.get("cloud_auth_last_validated_at"),
    settingsRepo.get("cloud_auth_jwt_cached_at"),
    isWithinGracePeriod(),
  ]);

  return {
    configured: !!endpoint,
    endpoint,
    portalUrl,
    active: !!endpoint && !!token,
    lastValidatedAt: lastValidatedAt || null,
    cachedAt: cachedAt || null,
    withinGracePeriod,
  };
}

// ── HTTP Helpers ────────────────────────────────────────────────────────────

interface FetchOptions {
  method: string;
  path: string;
  body?: unknown;
  auth?: boolean;
  contentType?: string;
}

async function cloudFetch<T>(opts: FetchOptions): Promise<{ ok: boolean; data?: T; error?: string; status?: number }> {
  const endpoint = await getHostedApiEndpoint();
  if (!endpoint) {
    return { ok: false, error: "Hosted services are not configured." };
  }

  const url = `${endpoint}${opts.path}`;
  const headers: Record<string, string> = {
    "Content-Type": opts.contentType || "application/json",
  };

  if (opts.auth !== false) {
    const token = await getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(url, {
      method: opts.method,
      headers,
      body: opts.body
        ? (opts.contentType === "application/octet-stream"
            ? opts.body as BodyInit
            : JSON.stringify(opts.body))
        : undefined,
    });

    if (res.ok) {
      const data = await res.json() as T;
      return { ok: true, data };
    }

    const errBody = await res.json().catch(() => ({ error: res.statusText }));
    return { ok: false, error: errBody.error || `HTTP ${res.status}`, status: res.status };
  } catch (err: any) {
    return { ok: false, error: err.message || "Network error" };
  }
}

// ── Hosted Account API ──────────────────────────────────────────────────────

export async function activateLicense(
  licenseKey: string,
  machineId: string,
  appVersion: string,
): Promise<{ success: true; data: ActivateLicenseResponse } | { success: false; error: string }> {
  const result = await cloudFetch<ActivateLicenseResponse>({
    method: "POST",
    path: "/license/activate",
    body: { licenseKey, machineId, appVersion } satisfies ActivateLicenseRequest,
    auth: false,
  });

  if (result.ok && result.data) {
    await setToken(result.data.token);
    return { success: true, data: result.data };
  }

  return { success: false, error: result.error || "Activation failed" };
}

export async function validateLicense(): Promise<{
  success: true;
  data: ValidateLicenseResponse;
} | {
  success: false;
  error: string;
}> {
  const result = await cloudFetch<ValidateLicenseResponse>({
    method: "POST",
    path: "/license/validate",
  });

  if (result.ok && result.data) {
    if (result.data.renewedToken) await setToken(result.data.renewedToken);
    await settingsRepo.set("cloud_auth_last_validated_at", new Date().toISOString());
    return { success: true, data: result.data };
  }

  return { success: false, error: result.error || "Validation failed" };
}

export async function deactivateLicense(machineId: string): Promise<{ success: boolean; error?: string }> {
  const result = await cloudFetch<{ success: boolean }>({
    method: "POST",
    path: "/license/deactivate",
    body: { machineId } satisfies DeactivateLicenseRequest,
  });

  if (result.ok) {
    await clearToken();
    return { success: true };
  }

  return { success: false, error: result.error };
}

// ── Credential Vault API ────────────────────────────────────────────────────

export async function storeVaultCredential(key: string, value: string): Promise<{ success: boolean; error?: string }> {
  const result = await cloudFetch<{ success: boolean }>({
    method: "POST",
    path: "/credentials/store",
    body: { key, value },
  });
  return result.ok ? { success: true } : { success: false, error: result.error };
}

export async function retrieveVaultCredentials(keys: string[]): Promise<Record<string, string>> {
  const result = await cloudFetch<{ values: Record<string, string> }>({
    method: "POST",
    path: "/credentials/retrieve",
    body: { keys },
  });
  return result.ok && result.data ? result.data.values : {};
}

export async function deleteVaultCredential(key: string): Promise<{ success: boolean; error?: string }> {
  const result = await cloudFetch<{ success: boolean }>({
    method: "DELETE",
    path: `/credentials/${key}`,
  });
  return result.ok ? { success: true } : { success: false, error: result.error };
}

// ── Backup API ──────────────────────────────────────────────────────────────

export async function uploadBackupViaServer(encryptedData: ArrayBuffer): Promise<{
  success: boolean;
  objectKey?: string;
  error?: string;
}> {
  const result = await cloudFetch<{ objectKey: string; sizeBytes: number }>({
    method: "POST",
    path: "/backup/ingest",
    body: encryptedData,
    contentType: "application/octet-stream",
  });

  if (result.ok && result.data) {
    return { success: true, objectKey: result.data.objectKey };
  }
  return { success: false, error: result.error };
}

export function resetCloudAuthState(): void {
  cachedToken = null;
}
