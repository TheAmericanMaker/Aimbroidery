/**
 * ollamaManagement.ts — Ollama server management functions.
 *
 * These are HTTP calls against the Ollama management API (model listing, pulling,
 * deleting, server health, tool support checks). They are completely separate
 * from the chat/LLM provider and are used only by the Settings page and
 * OllamaSettings component.
 *
 * All HTTP calls are routed through the Rust ollama_proxy Tauri commands to
 * bypass CORS restrictions in the production Tauri webview (origin
 * `https://tauri.localhost` is not in Ollama's default allowed origins).
 *
 * Pi-ai does not touch these — they stay as proxied requests.
 */

import { invoke } from "@tauri-apps/api/core";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface OllamaModelInfo {
  name: string;
  size: number;
  parameter_size: string;
  quantization_level: string;
  family: string;
  modified_at: string;
}

export interface PullProgress {
  status: string;
  total?: number;
  completed?: number;
  percent: number;
}

interface ProxyResponse {
  status: number;
  body: string;
  ok: boolean;
}

// ---------------------------------------------------------------------------
// Proxy helper
// ---------------------------------------------------------------------------

async function proxyFetch(
  url: string,
  method: string = "GET",
  body?: string,
  apiKey?: string,
): Promise<ProxyResponse> {
  const headers: Record<string, string> = {};
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  return invoke<ProxyResponse>("ollama_proxy_request", {
    request: { url, method, body, headers: Object.keys(headers).length > 0 ? headers : null },
  });
}

// ---------------------------------------------------------------------------
// Server management functions
// ---------------------------------------------------------------------------

export async function checkOllamaServer(
  endpoint: string,
  apiKey?: string
): Promise<{ running: boolean; version?: string }> {
  const baseUrl = endpoint.replace(/\/+$/, "");
  try {
    const res = await proxyFetch(`${baseUrl}/`, "GET", undefined, apiKey);
    if (!res.ok) return { running: false };
    let version: string | undefined;
    try {
      const vRes = await proxyFetch(`${baseUrl}/api/version`, "GET", undefined, apiKey);
      if (vRes.ok) {
        const data = JSON.parse(vRes.body);
        version = data.version;
      }
    } catch {
      /* version fetch optional */
    }
    return { running: true, version };
  } catch {
    return { running: false };
  }
}

export async function listOllamaModels(
  endpoint: string,
  apiKey?: string
): Promise<OllamaModelInfo[]> {
  const baseUrl = endpoint.replace(/\/+$/, "");
  const res = await proxyFetch(`${baseUrl}/api/tags`, "GET", undefined, apiKey);
  if (!res.ok) throw new Error(`Failed to list models: HTTP ${res.status}`);
  const data = JSON.parse(res.body);
  return (data.models ?? []).map((m: any) => ({
    name: m.name,
    size: m.size ?? 0,
    parameter_size: m.details?.parameter_size ?? "",
    quantization_level: m.details?.quantization_level ?? "",
    family: m.details?.family ?? "",
    modified_at: m.modified_at ?? "",
  }));
}

export async function pullOllamaModel(
  endpoint: string,
  modelName: string,
  onProgress: (progress: PullProgress) => void,
  signal?: AbortSignal,
  apiKey?: string
): Promise<void> {
  const baseUrl = endpoint.replace(/\/+$/, "");

  // Use the streaming proxy — it collects the full NDJSON response
  const headers: Record<string, string> = {};
  if (apiKey) headers["Authorization"] = `Bearer ${apiKey}`;

  const res = await invoke<ProxyResponse>("ollama_proxy_stream", {
    request: {
      url: `${baseUrl}/api/pull`,
      method: "POST",
      body: JSON.stringify({ name: modelName, stream: true }),
      headers: Object.keys(headers).length > 0 ? headers : null,
    },
  });

  if (!res.ok) {
    throw new Error(`Failed to pull model: ${res.body || `HTTP ${res.status}`}`);
  }

  // Parse the collected NDJSON lines
  const lines = res.body.split("\n");
  for (const line of lines) {
    if (signal?.aborted) throw new Error("Aborted");
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      const total = obj.total ?? 0;
      const completed = obj.completed ?? 0;
      const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
      onProgress({ status: obj.status ?? "", total, completed, percent });
    } catch {
      /* skip unparseable lines */
    }
  }
}

export async function deleteOllamaModel(
  endpoint: string,
  modelName: string,
  apiKey?: string
): Promise<void> {
  const baseUrl = endpoint.replace(/\/+$/, "");
  const res = await proxyFetch(
    `${baseUrl}/api/delete`,
    "DELETE",
    JSON.stringify({ name: modelName }),
    apiKey,
  );
  if (!res.ok) {
    throw new Error(`Failed to delete model: ${res.body || `HTTP ${res.status}`}`);
  }
}

/**
 * Check if a specific Ollama model supports tool/function calling.
 */
export async function checkModelToolSupport(
  endpoint: string,
  modelName: string,
  apiKey?: string
): Promise<boolean> {
  if (modelName.endsWith("-cloud")) {
    return true;
  }
  const baseUrl = endpoint.replace(/\/+$/, "");
  try {
    const res = await proxyFetch(
      `${baseUrl}/api/chat`,
      "POST",
      JSON.stringify({
        model: modelName,
        messages: [{ role: "user", content: "hi" }],
        stream: false,
        tools: [
          {
            type: "function",
            function: {
              name: "test",
              description: "test",
              parameters: { type: "object", properties: {} },
            },
          },
        ],
      }),
      apiKey,
    );
    if (!res.ok) {
      if (
        res.body.includes("does not support tools") ||
        res.body.includes("tools are not supported")
      ) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}
