import { settingsRepo } from "./repositories";

const HOSTED_SERVICE_KEYS = [
  "cloud_auth_endpoint",
  "ai_hosted_endpoint",
  "ai_bobbinboss_endpoint",
  "account_portal_url",
  "customer_portal_url",
] as const;

const RETIRED_DOMAIN = ["bobbinboss", "com"].join(".");
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export interface HostedServiceConfiguration {
  apiEndpoint: string | null;
  aiEndpoint: string | null;
  accountPortalUrl: string | null;
  customerPortalUrl: string | null;
}

export class HostedServiceConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostedServiceConfigurationError";
  }
}

function isRetiredHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/\.$/, "");
  return normalized === RETIRED_DOMAIN || normalized.endsWith(`.${RETIRED_DOMAIN}`);
}

function normalizeHostedUrl(value: string | null | undefined): string | null {
  const candidate = value?.trim();
  if (!candidate) return null;

  try {
    const url = new URL(candidate);
    const isSecure = url.protocol === "https:";
    const isLoopbackDevelopmentUrl = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);

    if ((!isSecure && !isLoopbackDevelopmentUrl) || url.username || url.password || isRetiredHostname(url.hostname)) {
      return null;
    }

    url.hash = "";
    url.search = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

function appendPath(base: string | null, path: string): string | null {
  if (!base) return null;
  if (!path) return base;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export async function loadHostedServiceConfiguration(): Promise<HostedServiceConfiguration> {
  const values = await settingsRepo.getMultiple([...HOSTED_SERVICE_KEYS]);
  const apiEndpoint = normalizeHostedUrl(values.cloud_auth_endpoint);
  const explicitAiEndpoint = normalizeHostedUrl(values.ai_hosted_endpoint ?? values.ai_bobbinboss_endpoint);

  return {
    apiEndpoint,
    aiEndpoint: explicitAiEndpoint ?? (apiEndpoint ? `${apiEndpoint}/v1` : null),
    accountPortalUrl: normalizeHostedUrl(values.account_portal_url),
    customerPortalUrl: normalizeHostedUrl(values.customer_portal_url),
  };
}

export async function getHostedApiEndpoint(): Promise<string | null> {
  return (await loadHostedServiceConfiguration()).apiEndpoint;
}

export async function getHostedAiEndpoint(): Promise<string | null> {
  return (await loadHostedServiceConfiguration()).aiEndpoint;
}

export async function getAccountPortalUrl(path = ""): Promise<string | null> {
  return appendPath((await loadHostedServiceConfiguration()).accountPortalUrl, path);
}

export async function getCustomerPortalUrl(path = ""): Promise<string | null> {
  return appendPath((await loadHostedServiceConfiguration()).customerPortalUrl, path);
}

export async function setHostedApiEndpoint(endpoint: string): Promise<void> {
  if (!endpoint.trim()) {
    await settingsRepo.set("cloud_auth_endpoint", "");
    return;
  }

  const normalized = normalizeHostedUrl(endpoint);
  if (!normalized) {
    throw new HostedServiceConfigurationError(
      "Enter a valid HTTPS endpoint. HTTP is allowed only for local development.",
    );
  }

  await settingsRepo.set("cloud_auth_endpoint", normalized);
}
