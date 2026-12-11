/**
 * connectionTest.ts — Provider connection testing for the Settings page.
 *
 * Sends a minimal completion through pi-ai using the unsaved form values so a
 * shop can verify a key or endpoint before saving. Ollama first checks that
 * the local server is reachable, which gives a clearer message than a failed
 * completion.
 */

import { completeSimple } from "@mariozechner/pi-ai";
import type { Api, Model } from "@mariozechner/pi-ai";
import { checkOllamaServer } from "./ollamaManagement";
import type { QualityPreference } from "./agentFactory";
import { resolveProviderFromConfig, type AIProviderConfig } from "./providerConfig";
import { debugLog } from "../debugLogger";
import { HOSTED_SERVICES_ENABLED } from "../featureFlags";

export interface ConnectionTestResult {
  ok: boolean;
  error?: string;
  models?: string[];
}

/** Inputs for the optional hosted provider, which authenticates with the cloud account. */
export interface HostedConnectionOptions {
  cloudToken?: string;
  quality?: QualityPreference;
  endpoint?: string;
}

const TEST_CONTEXT = {
  messages: [{ role: "user" as const, content: "Say hello in one word.", timestamp: Date.now() }],
};

async function runTestCompletion(model: Model<Api>, apiKey: string | undefined): Promise<ConnectionTestResult> {
  const response = await completeSimple(model, TEST_CONTEXT, { apiKey, maxTokens: 64 });
  if (response.stopReason === "error") {
    return { ok: false, error: response.errorMessage || "Connection failed" };
  }
  return { ok: true };
}

/**
 * Test the provider described by `config`. Hosted-provider inputs are passed
 * separately because they are not part of the bring-your-own configuration.
 */
export async function testProviderConnection(
  config: AIProviderConfig,
  hosted: HostedConnectionOptions = {},
): Promise<ConnectionTestResult> {
  try {
    if (config.provider === "hosted") return testHostedConnection(hosted);

    const result = resolveProviderFromConfig(config);
    if (!result.ok) return { ok: false, error: result.error };
    const { definition, model, apiKey } = result.resolved;

    if (definition.id === "ollama") {
      const endpoint = model.baseUrl.replace(/\/v1$/, "");
      const server = await checkOllamaServer(endpoint, config.apiKeys.ollama || undefined);
      if (!server.running) {
        return { ok: false, error: `Cannot reach Ollama at ${endpoint}. Is Ollama running?` };
      }
      const completion = await runTestCompletion(model, apiKey);
      if (!completion.ok) return { ok: false, error: completion.error || "Model returned an error" };
      return { ok: true, ...(server.version ? { models: [`Ollama v${server.version}`] } : {}) };
    }

    return runTestCompletion(model, apiKey);
  } catch (err: any) {
    debugLog.ai("ERROR", "Connection test failed", {
      provider: config.provider,
      error: err?.message,
    });
    return { ok: false, error: err?.message || "Connection failed" };
  }
}

async function testHostedConnection(hosted: HostedConnectionOptions): Promise<ConnectionTestResult> {
  if (!HOSTED_SERVICES_ENABLED) {
    return { ok: false, error: "Hosted services are not available in this build." };
  }
  if (!hosted.cloudToken) {
    return { ok: false, error: "No cloud token found. Connect your cloud account in Settings." };
  }
  if (!hosted.endpoint) {
    return { ok: false, error: "Hosted services are not configured." };
  }

  const quality = hosted.quality || "balanced";
  const model: Model<"anthropic-messages"> = {
    id: `bobbinboss-${quality}`,
    name: `Aimbroidery (${quality})`,
    api: "anthropic-messages",
    provider: "anthropic",
    baseUrl: hosted.endpoint,
    reasoning: false,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 64,
    headers: { "X-BB-Quality": quality },
  };

  const completion = await runTestCompletion(model, hosted.cloudToken);
  if (completion.ok) return completion;

  const errorMsg = completion.error || "Connection failed";
  if (errorMsg.includes("401") || errorMsg.includes("unauthorized")) {
    return { ok: false, error: "Invalid cloud token. Reconnect your cloud account." };
  }
  if (errorMsg.includes("403") || errorMsg.includes("forbidden")) {
    return { ok: false, error: "Your cloud account does not include hosted AI access." };
  }
  return { ok: false, error: errorMsg };
}
