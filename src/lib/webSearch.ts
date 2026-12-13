import { invoke } from "@tauri-apps/api/core";
import { settingsRepo } from "./repositories";
import { credentialVault } from "./credentialVault";
import { recordSyncError } from "./syncHealth";
import {
  GoogleCustomResponse as GoogleCustomResponseSchema,
  SerpApiResponse as SerpApiResponseSchema,
  SerperResponse as SerperResponseSchema,
  safeParse,
} from "./schemas/webSearch";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface WebSearchResult {
  title: string;
  snippet: string;
  link: string;
  source: string;
}

export interface WebSearchConfig {
  provider: "serpapi" | "google_custom" | "serper" | "";
  apiKey: string;
  engineId: string;
}

interface Crawl4AIResponse {
  ok: boolean;
  markdown: string | null;
  error: string | null;
}

interface WebSearchResponse {
  ok: boolean;
  data: string | null;
  error: string | null;
}

interface FetchWebpageResponse {
  ok: boolean;
  html: string | null;
  error: string | null;
}

export interface LocationSuggestion {
  name: string;
  canonical_name: string;
}

interface LocationAutocompleteResponse {
  ok: boolean;
  suggestions: LocationSuggestion[];
  error: string | null;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export async function getSearchConfig(): Promise<WebSearchConfig> {
  const [provider, apiKey, engineId] = await Promise.all([
    settingsRepo.get("web_search_provider"),
    credentialVault.get("web_search_api_key"),
    settingsRepo.get("web_search_engine_id"),
  ]);
  return {
    provider: (provider as WebSearchConfig["provider"]) || "",
    apiKey: apiKey || "",
    engineId: engineId || "",
  };
}

export async function isWebSearchConfigured(): Promise<boolean> {
  const config = await getSearchConfig();
  return !!config.provider && !!config.apiKey;
}

// ---------------------------------------------------------------------------
// Location Autocomplete (SerpAPI locations endpoint — free, no API key)
// ---------------------------------------------------------------------------

export async function fetchLocationSuggestions(
  query: string,
  limit = 5
): Promise<LocationSuggestion[]> {
  try {
    const response = await invoke<LocationAutocompleteResponse>(
      "location_autocomplete",
      { request: { query, limit } }
    );
    if (!response.ok) return [];
    return response.suggestions;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Search (via Rust backend to avoid CORS)
// ---------------------------------------------------------------------------

export async function searchWeb(
  searchQuery: string,
  location?: string,
  numResults = 10
): Promise<WebSearchResult[]> {
  const config = await getSearchConfig();

  if (!config.provider || !config.apiKey) {
    return [];
  }

  const response = await invoke<WebSearchResponse>("web_search_query", {
    request: {
      provider: config.provider,
      api_key: config.apiKey,
      engine_id: config.engineId || null,
      query: searchQuery,
      location: location || null,
      num_results: numResults,
    },
  });

  if (!response.ok || !response.data) {
    throw new Error(response.error || "Web search failed");
  }

  const data = JSON.parse(response.data);

  // Parse results based on provider
  switch (config.provider) {
    case "serpapi":
      return parseSerpApiResults(data);
    case "google_custom":
      return parseGoogleCustomResults(data);
    case "serper":
      return parseSerperResults(data);
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Test connection
// ---------------------------------------------------------------------------

export async function testSearchConnection(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const config = await getSearchConfig();

  if (!config.provider || !config.apiKey) {
    return { ok: false, error: "Web search provider or API key not configured." };
  }

  try {
    const response = await invoke<WebSearchResponse>("web_search_query", {
      request: {
        provider: config.provider,
        api_key: config.apiKey,
        engine_id: config.engineId || null,
        query: "test",
        location: null,
        num_results: 1,
      },
    });

    if (!response.ok) {
      return { ok: false, error: response.error || "Connection failed" };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Unknown error" };
  }
}

// ---------------------------------------------------------------------------
// Result parsers
// ---------------------------------------------------------------------------

function parseSerpApiResults(data: unknown): WebSearchResult[] {
  const parsed = safeParse(SerpApiResponseSchema, data);
  if (!parsed.ok) {
    recordSyncError("startup", `SerpAPI response shape drift: ${parsed.error}`);
    return [];
  }
  const body = parsed.value;
  const results: WebSearchResult[] = [];

  // Organic results
  if (body.organic_results) {
    for (const item of body.organic_results) {
      results.push({
        title: item.title || "",
        snippet: item.snippet || "",
        link: item.link || "",
        source: "serpapi",
      });
    }
  }

  // Local results (maps)
  const places = body.local_results?.places;
  if (places) {
    for (const place of places) {
      results.push({
        title: place.title || "",
        snippet: [place.type, place.address, place.phone]
          .filter(Boolean)
          .join(" | "),
        link: place.website || place.links?.website || "",
        source: "serpapi_local",
      });
    }
  }

  // Events
  if (body.events_results) {
    for (const event of body.events_results) {
      results.push({
        title: event.title || "",
        snippet: [
          event.date?.when,
          event.address ? event.address.join(", ") : undefined,
          event.description,
        ]
          .filter(Boolean)
          .join(" | "),
        link: event.link || "",
        source: "serpapi_events",
      });
    }
  }

  return results;
}

function parseGoogleCustomResults(data: unknown): WebSearchResult[] {
  const parsed = safeParse(GoogleCustomResponseSchema, data);
  if (!parsed.ok) {
    recordSyncError(
      "startup",
      `Google Custom Search response shape drift: ${parsed.error}`,
    );
    return [];
  }
  const results: WebSearchResult[] = [];
  if (parsed.value.items) {
    for (const item of parsed.value.items) {
      results.push({
        title: item.title || "",
        snippet: item.snippet || "",
        link: item.link || "",
        source: "google_custom",
      });
    }
  }
  return results;
}

function parseSerperResults(data: unknown): WebSearchResult[] {
  const parsed = safeParse(SerperResponseSchema, data);
  if (!parsed.ok) {
    recordSyncError("startup", `Serper response shape drift: ${parsed.error}`);
    return [];
  }
  const body = parsed.value;
  const results: WebSearchResult[] = [];

  // Organic results
  if (body.organic) {
    for (const item of body.organic) {
      results.push({
        title: item.title || "",
        snippet: item.snippet || "",
        link: item.link || "",
        source: "serper",
      });
    }
  }

  // Places / local results (maps)
  if (body.places) {
    for (const place of body.places) {
      results.push({
        title: place.title || "",
        snippet: [place.category, place.address, place.phoneNumber]
          .filter(Boolean)
          .join(" | "),
        link: place.website || "",
        source: "serper_local",
      });
    }
  }

  // News results
  if (body.news) {
    for (const item of body.news) {
      results.push({
        title: item.title || "",
        snippet: [item.date, item.snippet].filter(Boolean).join(" | "),
        link: item.link || "",
        source: "serper_news",
      });
    }
  }

  return results;
}

// ---------------------------------------------------------------------------
// Webpage fetcher (via Rust backend, bypasses CORS)
// ---------------------------------------------------------------------------

export interface FetchResult {
  content: string;
  isMarkdown: boolean;
}

/**
 * Fetch a webpage. If Crawl4AI is configured, uses it and returns clean markdown.
 * Otherwise falls back to direct reqwest fetch returning raw HTML.
 */
export async function fetchWebpage(
  url: string,
  maxLength = 100_000
): Promise<string | null> {
  const result = await fetchWebpageWithMeta(url, maxLength);
  return result?.content ?? null;
}

/**
 * Fetch a webpage with metadata about the content format.
 * Returns { content, isMarkdown } so callers can skip extractTextFromHtml when content is already markdown.
 */
export async function fetchWebpageWithMeta(
  url: string,
  maxLength = 100_000
): Promise<FetchResult | null> {
  // Try Crawl4AI first if configured
  const crawl4aiEndpoint = await settingsRepo.get("crawl4ai_endpoint");
  if (crawl4aiEndpoint) {
    try {
      const response = await invoke<Crawl4AIResponse>("fetch_webpage_crawl4ai", {
        request: { endpoint: crawl4aiEndpoint, url, max_length: maxLength },
      });
      if (response.ok && response.markdown) {
        return { content: response.markdown, isMarkdown: true };
      }
    } catch {
      // Fall through to direct fetch
    }
  }

  // Fallback: direct reqwest fetch (raw HTML)
  try {
    const response = await invoke<FetchWebpageResponse>("fetch_webpage", {
      request: { url, max_length: maxLength },
    });
    if (!response.ok || !response.html) return null;
    return { content: response.html, isMarkdown: false };
  } catch {
    return null;
  }
}

/**
 * Extract meaningful text content from HTML, stripping boilerplate.
 *
 * Strategy:
 * 1. Remove script, style, and non-content blocks (nav, header, footer, menus)
 * 2. Try to extract from <main>, <article>, or role="main" if present
 * 3. Extract mailto/tel links as structured contact info
 * 4. Fall back to full body with boilerplate removed
 * 5. Deduplicate repeated lines (nav menus that appear multiple times)
 */
export function extractTextFromHtml(html: string, maxChars = 15_000): string {
  let text = html;

  // Remove script, style, noscript, and SVG blocks
  text = text.replace(/<script[\s\S]*?<\/script>/gi, "");
  text = text.replace(/<style[\s\S]*?<\/style>/gi, "");
  text = text.replace(/<noscript[\s\S]*?<\/noscript>/gi, "");
  text = text.replace(/<svg[\s\S]*?<\/svg>/gi, "");

  // Remove nav, header, footer elements (biggest source of junk)
  text = text.replace(/<nav[\s\S]*?<\/nav>/gi, "");
  text = text.replace(/<header[\s\S]*?<\/header>/gi, "");
  text = text.replace(/<footer[\s\S]*?<\/footer>/gi, "");
  text = text.replace(/<aside[\s\S]*?<\/aside>/gi, "");

  // Remove common boilerplate by id/class patterns
  text = text.replace(/<[^>]*(class|id)\s*=\s*["'][^"']*(menu|sidebar|breadcrumb|cookie|banner|popup|modal|social-share|share-buttons|widget|gallery|carousel|slider|lightbox|photo-tour)["'][^>]*>[\s\S]*?<\/[a-z]+>/gi, "");

  // Extract mailto/tel links as structured info before stripping tags
  const contactInfo: string[] = [];
  const mailtoRe = /href="mailto:([^"?]+)"/gi;
  const telRe = /href="tel:([^"]+)"/gi;
  let match;
  while ((match = mailtoRe.exec(text)) !== null) {
    contactInfo.push(`Email: ${match[1]}`);
  }
  while ((match = telRe.exec(text)) !== null) {
    contactInfo.push(`Phone: ${match[1]}`);
  }

  // Remove image-only containers (figure, picture) — no useful text
  text = text.replace(/<figure[\s\S]*?<\/figure>/gi, "");
  text = text.replace(/<picture[\s\S]*?<\/picture>/gi, "");

  // Try to extract content from semantic content areas first
  let contentText = "";
  const mainMatch = text.match(/<main[\s\S]*?<\/main>/i)
    || text.match(/<article[\s\S]*?<\/article>/i)
    || text.match(/<[^>]*role\s*=\s*["']main["'][\s\S]*?<\/[a-z]+>/i);

  const source = mainMatch ? mainMatch[0] : text;

  // Extract href from remaining links before stripping tags
  contentText = source.replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, "$2 ($1)");
  // Strip remaining tags
  contentText = contentText.replace(/<[^>]+>/g, " ");
  // Decode common HTML entities
  contentText = contentText
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ");
  // Collapse whitespace
  contentText = contentText.replace(/\s+/g, " ").trim();
  // Remove image gallery noise patterns
  contentText = contentText.replace(/\s*(Click to see a larger version|Skip to (end|start) of gallery|Load More)\s*(\([^)]*\))?\s*/gi, " ");
  contentText = contentText.replace(/\s+/g, " ").trim();

  // Deduplicate repeated lines (nav fragments that survived)
  const lines = contentText.split(/\.\s+|\n/).filter((l) => l.trim().length > 0);
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const line of lines) {
    const key = line.trim().toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(line.trim());
    }
  }
  contentText = deduped.join(". ");

  // Prepend extracted contact info
  if (contactInfo.length > 0) {
    const uniqueContacts = [...new Set(contactInfo)].join("\n");
    contentText = `EXTRACTED CONTACT INFO:\n${uniqueContacts}\n\nPAGE CONTENT:\n${contentText}`;
  }

  // Truncate
  if (contentText.length > maxChars) {
    contentText = contentText.slice(0, maxChars) + "...";
  }
  return contentText;
}
