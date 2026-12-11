import { Wifi } from "lucide-react";
import type { IntegrationDefinition } from "../types";

export const webSearchIntegration: IntegrationDefinition = {
  id: "web_search",
  name: "Web Search API",
  description: "Enable real-time prospect discovery for Customer Finder",
  icon: Wifi,
  category: "search",

  configFields: [
    {
      key: "provider",
      label: "Search Provider",
      type: "select",
      options: [
        { value: "", label: "Not Configured" },
        { value: "serper", label: "Serper.dev" },
        { value: "serpapi", label: "SerpAPI" },
        { value: "google_custom", label: "Google Custom Search" },
      ],
      helpText:
        "A web search API enables real-time prospect discovery. Without it, the Customer Finder uses AI knowledge only.",
    },
    {
      key: "api_key",
      label: "API Key",
      type: "password",
      required: true,
      showWhen: { field: "provider", value: "!=" },
    },
    {
      key: "engine_id",
      label: "Search Engine ID (cx)",
      type: "text",
      placeholder: "Custom Search Engine ID",
      showWhen: { field: "provider", value: "google_custom" },
    },
    {
      key: "crawl4ai_endpoint",
      settingsKey: "crawl4ai_endpoint",
      label: "Crawl4AI Endpoint (Optional)",
      type: "text",
      placeholder: "http://localhost:11235",
      helpText:
        "Self-hosted Crawl4AI instance for improved website scraping. Provides clean markdown output with JS rendering. Leave empty to use built-in scraping.",
    },
  ],
  testConnection: async (config) => {
    if (!config.provider || !config.api_key) {
      return { ok: false, error: "Provider and API key are required" };
    }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("web_search_query", {
        request: {
          provider: config.provider,
          api_key: config.api_key,
          engine_id: config.engine_id || null,
          query: "test",
          location: null,
          num_results: 1,
        },
      });
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || "Connection failed" };
    }
  },
};
