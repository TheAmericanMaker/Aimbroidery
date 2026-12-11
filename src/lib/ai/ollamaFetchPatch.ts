/**
 * ollamaFetchPatch.ts — Intercept browser fetch() calls to Ollama endpoints
 * and route them through the Rust ollama_proxy Tauri command.
 *
 * Problem: In a Tauri v2 production build, the webview origin is
 * `https://tauri.localhost`. Ollama's CORS policy only allows `http(s)://localhost`.
 * This means all fetch() calls to Ollama (including those made internally by pi-ai's
 * completeSimple) are blocked by CORS.
 *
 * Solution: Monkey-patch globalThis.fetch to intercept requests whose URL matches
 * an Ollama endpoint (default http://localhost:11434) and proxy them through the
 * Rust backend which is not subject to CORS.
 *
 * Call `installOllamaFetchPatch()` once at app startup (e.g. in main.tsx).
 */

import { invoke } from "@tauri-apps/api/core";

interface ProxyResponse {
  status: number;
  body: string;
  ok: boolean;
}

/** Endpoints dynamically added at runtime (e.g. custom Ollama URL from settings) */
const dynamicEndpoints = new Set<string>();

let installed = false;

/**
 * Register an additional local endpoint to proxy through Rust.
 * Call this when the user configures a custom Ollama URL in settings.
 */
export function addOllamaProxyEndpoint(endpoint: string): void {
  dynamicEndpoints.add(endpoint.replace(/\/+$/, ""));
}

export function installOllamaFetchPatch(): void {
  if (installed) return;
  installed = true;

  // Only patch when running inside a Tauri webview (not plain browser via `pnpm dev`)
  if (!(window as any).__TAURI_INTERNALS__) return;

  const originalFetch = globalThis.fetch;

  globalThis.fetch = async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    // Proxy any http://localhost or http://127.0.0.1 request that isn't the Vite
    // dev server (port 1420) or the Tauri asset protocol.  This covers Ollama at
    // the default port 11434, any custom Ollama port, and the OpenAI-compat
    // /v1 sub-path.
    const isLocalHttp = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url);
    const isDevServer = url.startsWith("http://localhost:1420");
    const isDynamic = [...dynamicEndpoints].some((p) => url.startsWith(p));
    const isOllama = (isLocalHttp && !isDevServer) || isDynamic;
    if (!isOllama) {
      return originalFetch(input, init);
    }

    // Route through Rust proxy
    const method = init?.method || "GET";
    let body: string | undefined;
    if (init?.body) {
      body = typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body as ArrayBuffer);
    }

    // Extract headers
    const headers: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => { headers[k] = v; });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) headers[k] = v;
      } else {
        Object.assign(headers, init.headers);
      }
    }

    try {
      const proxyResponse = await invoke<ProxyResponse>("ollama_proxy_request", {
        request: {
          url,
          method,
          body: body || null,
          headers: Object.keys(headers).length > 0 ? headers : null,
        },
      });

      // Convert proxy response to a standard Response object
      return new Response(proxyResponse.body, {
        status: proxyResponse.status,
        statusText: proxyResponse.ok ? "OK" : "Error",
        headers: { "Content-Type": "application/json" },
      });
    } catch (err: any) {
      // Network-level failure — simulate a fetch error
      throw new TypeError(`Failed to fetch (proxied): ${err?.message || err}`);
    }
  };
}
