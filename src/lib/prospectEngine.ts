import { resolveModel } from "./ai/agentFactory";
import { completeSimple } from "@mariozechner/pi-ai";
import { searchWeb, isWebSearchConfigured, fetchWebpage, fetchWebpageWithMeta, extractTextFromHtml } from "./webSearch";
import { settingsRepo } from "./repositories";
import type { ProspectData } from "./repositories/prospectRepository";
import { debugLog } from "./debugLogger";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProspectSuggestion {
  name: string;
  type: ProspectData["type"];
  location: string | null;
  description: string | null;
  event_name: string | null;
  event_date: string | null;
  website: string | null;
  calendar_feed_url: string | null;
}

export interface ContactSuggestion {
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
}

// ---------------------------------------------------------------------------
// Embroidery-market-aware search queries
// ---------------------------------------------------------------------------

const QUERY_TEMPLATES: Record<string, string[]> = {
  school: [
    "high schools",
    "school district",
    "middle schools elementary schools",
  ],
  sports_team: [
    "youth sports leagues teams",
    "little league baseball softball",
    "travel sports teams",
    "recreational sports leagues",
  ],
  sports_league: [
    "sports leagues organizations",
    "community sports leagues",
  ],
  business: [
    "local businesses",
    "new businesses opening",
    "chamber of commerce",
  ],
  church: [
    "churches religious organizations",
    "church groups ministries",
  ],
  nonprofit: [
    "nonprofit organizations community groups",
    "charity organizations",
  ],
  event: [
    "upcoming events festivals",
    "community events calendar",
    "5K runs charity walks events",
    "trade shows conferences",
  ],
  government: [
    "municipal offices fire departments",
    "police departments parks recreation",
  ],
};

function buildSearchQueries(
  location: string,
  types?: string[]
): string[] {
  const selectedTypes =
    types && types.length > 0
      ? types
      : Object.keys(QUERY_TEMPLATES);

  const queries: string[] = [];
  for (const type of selectedTypes) {
    const templates = QUERY_TEMPLATES[type] || [];
    for (const template of templates) {
      queries.push(`${template} in ${location}`);
    }
  }
  return queries;
}

// ---------------------------------------------------------------------------
// AI Analysis Prompts
// ---------------------------------------------------------------------------

const PROSPECT_ANALYSIS_PROMPT = `You are an assistant for an embroidery shop looking for potential customers.
Analyze the following web search results and identify organizations, teams, events, schools, or businesses that might need custom embroidery services (team uniforms, spirit wear, corporate apparel, event merchandise, branded workwear, etc.).

IMPORTANT RULES for website URLs:
- ALWAYS prefer the organization's OFFICIAL website (their own domain like .edu, .org, .gov, or their own .com)
- NEVER use third-party seller sites (spiritshop.com, customink.com, bsnsports.com, etc.) as the website
- NEVER use social media pages as the website
- If you cannot find an official website from the search results, set website to null
- Look for domains that match the organization name

For each prospect, return a JSON array of objects with these fields:
- name: organization/team/event name (use the official name)
- type: one of "school", "sports_team", "sports_league", "business", "church", "nonprofit", "event", "government", "other"
- location: their location if found
- description: brief description of why they're a good prospect for custom embroidery
- event_name: upcoming event name if applicable (null otherwise)
- event_date: event date if found (null otherwise)
- website: their OFFICIAL website URL only (null if not found — do NOT use third-party sites)

Return ONLY valid JSON. No markdown, no explanation. Return an empty array [] if no good prospects found.`;

const CONTACT_ANALYSIS_PROMPT = `You are an assistant for an embroidery shop looking for contact information.
Analyze the following content from an organization's website and extract contact information.

Look for decision-makers who would handle custom apparel/uniform orders:
- Athletic directors, coaches, booster club presidents (for schools/sports)
- Event coordinators, marketing directors (for events/businesses)
- Office managers, administrators (for churches/nonprofits/government)

Also look for:
- General contact info (main phone, main email, address)
- Calendar pages or RSS/iCal feed URLs

For each contact found, return a JSON array of objects with these fields:
- name: contact person's name (use the actual name found on the page)
- title: their role/title
- email: email address if found (null otherwise)
- phone: phone number if found (null otherwise)

Return ONLY valid JSON. No markdown, no explanation. Return an empty array [] if no contacts found.`;

// ---------------------------------------------------------------------------
// Discover Prospects
// ---------------------------------------------------------------------------

export async function discoverProspects(
  location: string,
  types?: string[],
  radiusMiles?: number
): Promise<ProspectSuggestion[]> {
  debugLog.customerFinder("INFO", `Discovering prospects`, {
    location,
    types: types ?? "all",
    radiusMiles: radiusMiles ?? "unlimited",
  });

  const model = await resolveModel();
  if (!model) {
    debugLog.customerFinder("ERROR", `AI provider not configured`);
    throw new Error(
      "AI provider not configured. Set up an AI provider in Settings to use Customer Finder."
    );
  }

  const webSearchReady = await isWebSearchConfigured();
  const queries = buildSearchQueries(location, types);

  debugLog.customerFinder("DEBUG", `Built ${queries.length} search queries`, {
    webSearchReady,
    queryCount: queries.length,
  });

  // Collect search results
  let allResults = "";

  if (webSearchReady) {
    const queriesToRun = queries.slice(0, 6);
    const searchPromises = queriesToRun.map(async (q) => {
      try {
        debugLog.customerFinder("DEBUG", `Web search: ${q}`);
        const results = await searchWeb(q, location, 5);
        debugLog.customerFinder("DEBUG", `Web search returned ${results.length} results`, { query: q });
        return results
          .map((r) => `Title: ${r.title}\nSnippet: ${r.snippet}\nURL: ${r.link}`)
          .join("\n---\n");
      } catch {
        debugLog.customerFinder("WARN", `Web search failed for query`, { query: q });
        return "";
      }
    });

    const searchResults = await Promise.all(searchPromises);
    allResults = searchResults.filter(Boolean).join("\n===\n");
  }

  if (!allResults) {
    debugLog.customerFinder("INFO", `No web results, using AI knowledge only`);
    allResults = `No web search results available. Please suggest potential embroidery customers in ${location} based on your knowledge. Focus on: ${
      types?.join(", ") || "schools, sports teams, businesses, events, churches, nonprofits"
    }. These should be realistic types of organizations that typically exist in this area.`;
  }

  // Send to AI for analysis
  debugLog.customerFinder("INFO", `Sending to AI for prospect analysis`, {
    contentLength: allResults.length,
  });

  const response = await completeSimple(model, {
    systemPrompt: PROSPECT_ANALYSIS_PROMPT,
    messages: [
      {
        role: "user" as const,
        content: `Location: ${location}${radiusMiles ? ` (within ${radiusMiles} miles)` : ""}\n\nSearch Results:\n${allResults}`,
        timestamp: Date.now(),
      },
    ],
  });

  const responseText = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
  let prospects = parseJsonResponse<ProspectSuggestion[]>(responseText, []);

  debugLog.customerFinder("INFO", `AI returned ${prospects.length} prospects`, {
    prospectNames: prospects.map((p) => p.name),
  });

  // Phase 2: For each prospect without a website, do a targeted search for their official site
  if (webSearchReady && prospects.length > 0) {
    debugLog.customerFinder("INFO", `Enriching prospects with official websites`);
    prospects = await enrichProspectsWithOfficialSites(prospects, location);
  }

  debugLog.customerFinder("INFO", `Prospect discovery complete`, {
    totalProspects: prospects.length,
    location,
  });

  return prospects;
}

/**
 * For prospects missing a website, search for their official site.
 * Then fetch key pages to find calendar feeds and additional info.
 */
async function enrichProspectsWithOfficialSites(
  prospects: ProspectSuggestion[],
  location: string
): Promise<ProspectSuggestion[]> {
  const enriched = await Promise.all(
    prospects.map(async (p) => {
      // Only do site lookup if we don't have a website yet, or it looks like a third-party
      const needsSiteLookup = !p.website || isThirdPartySite(p.website);

      if (needsSiteLookup) {
        try {
          debugLog.customerFinder("DEBUG", `Looking up official site for: ${p.name}`);
          const siteResults = await searchWeb(
            `"${p.name}" ${location} official website`,
            undefined,
            5
          );
          // Find the most likely official site
          const officialSite = findOfficialSite(siteResults, p.name);
          if (officialSite) {
            debugLog.customerFinder("DEBUG", `Found official site for ${p.name}: ${officialSite}`);
            p.website = officialSite;
          }
        } catch {
          debugLog.customerFinder("WARN", `Site lookup failed for: ${p.name}`);
        }
      }

      // If we have an official site, try to find calendar/RSS feeds
      if (p.website && !isThirdPartySite(p.website)) {
        try {
          const pageContent = await fetchWebpage(p.website, 100_000);
          if (pageContent) {
            const feeds = extractFeedsFromHtml(pageContent, p.website);
            if (feeds.calendarFeed) {
              p.calendar_feed_url = feeds.calendarFeed;
            }
          }
        } catch {
          // Non-critical
        }
      }

      return p;
    })
  );

  return enriched;
}

// Third-party sites to filter out
const THIRD_PARTY_DOMAINS = [
  "spiritshop.com", "customink.com", "bsnsports.com", "varsitybrands.com",
  "facebook.com", "twitter.com", "instagram.com", "tiktok.com", "youtube.com",
  "yelp.com", "yellowpages.com", "mapquest.com", "tripadvisor.com",
  "niche.com", "greatschools.org", "usnews.com", "wikipedia.org",
  "maxpreps.com", "hudl.com", "teamsnap.com",
];

function isThirdPartySite(url: string): boolean {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return THIRD_PARTY_DOMAINS.some((d) => hostname.includes(d));
  } catch {
    return false;
  }
}

function findOfficialSite(
  results: { title: string; snippet: string; link: string }[],
  orgName: string
): string | null {
  const nameParts = orgName.toLowerCase().split(/\s+/);

  // Score each result
  const scored = results
    .filter((r) => r.link && !isThirdPartySite(r.link))
    .map((r) => {
      let score = 0;
      const hostname = new URL(r.link).hostname.toLowerCase();

      // Prefer .edu, .org, .gov domains
      if (hostname.endsWith(".edu")) score += 10;
      if (hostname.endsWith(".org")) score += 8;
      if (hostname.endsWith(".gov")) score += 8;
      if (hostname.endsWith(".net")) score += 3;

      // Check if domain contains parts of the org name
      for (const part of nameParts) {
        if (part.length > 2 && hostname.includes(part)) score += 5;
      }

      // Title match
      const titleLower = r.title.toLowerCase();
      if (titleLower.includes("official")) score += 3;
      for (const part of nameParts) {
        if (part.length > 2 && titleLower.includes(part)) score += 2;
      }

      return { url: r.link, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored.length > 0 && scored[0].score > 3 ? scored[0].url : null;
}

/**
 * Extract RSS/iCal feed URLs from HTML by looking at <link> tags and href patterns.
 */
export function extractFeedsFromHtml(
  html: string,
  baseUrl: string
): { calendarFeed: string | null } {
  let calendarFeed: string | null = null;

  // Look for RSS/Atom feed links
  const rssLinkMatch = html.match(
    /<link[^>]*type="application\/(?:rss|atom)\+xml"[^>]*href="([^"]+)"/i
  );
  if (rssLinkMatch) {
    calendarFeed = resolveUrl(rssLinkMatch[1], baseUrl);
  }

  // Look for iCal links
  if (!calendarFeed) {
    const icalMatch = html.match(/href="([^"]*\.ics[^"]*)"/i);
    if (icalMatch) {
      calendarFeed = resolveUrl(icalMatch[1], baseUrl);
    }
  }

  // Look for RSS feed links in href attributes
  if (!calendarFeed) {
    const feedHrefMatch = html.match(/href="([^"]*(?:\/feed|\/rss|rss\.xml|feed\.xml)[^"]*)"/i);
    if (feedHrefMatch) {
      calendarFeed = resolveUrl(feedHrefMatch[1], baseUrl);
    }
  }

  return { calendarFeed };
}

function resolveUrl(url: string, base: string): string {
  try {
    return new URL(url, base).toString();
  } catch {
    return url;
  }
}

// ---------------------------------------------------------------------------
// Find Contacts (enhanced — scrapes the actual org website)
// ---------------------------------------------------------------------------

export async function findContacts(
  orgName: string,
  location?: string | null,
  website?: string | null
): Promise<ContactSuggestion[]> {
  debugLog.customerFinder("INFO", `Finding contacts for: ${orgName}`, {
    orgName,
    location,
    website,
  });

  const model = await resolveModel();
  if (!model) {
    debugLog.customerFinder("ERROR", `AI provider not configured`);
    throw new Error("AI provider not configured.");
  }

  const webSearchReady = await isWebSearchConfigured();
  const contextParts: string[] = [];

  // Strategy 1: If we have the org's website, fetch key pages directly
  if (website && !isThirdPartySite(website)) {
    // Step 1: Fetch the homepage first to discover actual contact/staff links
    const homepageResult = await fetchWebpageWithMeta(website, 100_000);
    const homepageHtml = homepageResult?.content ?? null;
    const homepageIsMarkdown = homepageResult?.isMarkdown ?? false;
    const discoveredLinks = (homepageHtml && !homepageIsMarkdown)
      ? extractContactLinksFromHtml(homepageHtml, website)
      : [];

    if (discoveredLinks.length > 0) {
      debugLog.customerFinder("DEBUG", `Discovered contact-related links from homepage`, {
        links: discoveredLinks,
      });
    }

    // Step 2: Build URL list — discovered links first, then common guesses, deduplicated
    const guessedUrls = generateContactPageUrls(website);
    const seen = new Set<string>();
    const pagesToTry: string[] = [];

    // Add discovered links first (highest confidence — actual links on the site)
    for (const url of discoveredLinks) {
      const normalized = url.replace(/\/+$/, "").toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        pagesToTry.push(url);
      }
    }
    // Then add guessed URLs that weren't already discovered
    for (const url of guessedUrls) {
      const normalized = url.replace(/\/+$/, "").toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        pagesToTry.push(url);
      }
    }

    debugLog.customerFinder("DEBUG", `Fetching up to 6 pages from website`, {
      urls: pagesToTry.slice(0, 6),
    });

    // Step 3: Fetch pages (homepage already fetched, include its content too)
    const pages: string[] = [];

    // Include homepage content
    if (homepageHtml) {
      const homeText = homepageIsMarkdown
        ? homepageHtml.slice(0, 10_000)
        : extractTextFromHtml(homepageHtml, 10_000);
      if (homeText.length > 100) {
        pages.push(`--- Page: ${website} ---\n${homeText}`);
      }
    }

    // Fetch discovered + guessed pages (skip homepage since we already have it)
    const pagePromises = pagesToTry.slice(0, 6).map(async (url) => {
      const result = await fetchWebpageWithMeta(url, 100_000);
      if (result) {
        const text = result.isMarkdown
          ? result.content.slice(0, 10_000)
          : extractTextFromHtml(result.content, 10_000);
        debugLog.customerFinder("DEBUG", `Fetched page: ${url}`, { contentLength: text.length });
        if (text.length > 100) {
          return `--- Page: ${url} ---\n${text}`;
        }
      }
      return null;
    });

    const fetchedPages = (await Promise.all(pagePromises)).filter(Boolean) as string[];
    pages.push(...fetchedPages);

    if (pages.length > 0) {
      contextParts.push("WEBSITE CONTENT:\n" + pages.join("\n\n"));
    }
  }

  // Strategy 2: Web search as supplement
  if (webSearchReady && contextParts.length === 0) {
    const contactQueries = [
      `"${orgName}" contact email phone`,
      `"${orgName}" ${location || ""} staff directory athletic director`,
    ];

    const searchPromises = contactQueries.map(async (q) => {
      try {
        const results = await searchWeb(q, undefined, 5);
        return results
          .map((r) => `Title: ${r.title}\nSnippet: ${r.snippet}\nURL: ${r.link}`)
          .join("\n---\n");
      } catch {
        return "";
      }
    });

    const searchResults = await Promise.all(searchPromises);
    const searchContext = searchResults.filter(Boolean).join("\n===\n");
    if (searchContext) {
      contextParts.push("SEARCH RESULTS:\n" + searchContext);
    }
  }

  if (contextParts.length === 0) {
    contextParts.push(
      `No web data available. Based on your knowledge, suggest likely contact roles for "${orgName}"${
        location ? ` in ${location}` : ""
      } who would handle custom embroidery/apparel orders.`
    );
  }

  debugLog.customerFinder("INFO", `Sending to AI for contact extraction`, {
    orgName,
    contextLength: contextParts.join("").length,
  });

  const response = await completeSimple(model, {
    systemPrompt: CONTACT_ANALYSIS_PROMPT,
    messages: [
      {
        role: "user" as const,
        content: `Organization: ${orgName}${location ? `\nLocation: ${location}` : ""}${website ? `\nWebsite: ${website}` : ""}\n\n${contextParts.join("\n\n")}`,
        timestamp: Date.now(),
      },
    ],
  });

  const contactText = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
  const contacts = parseJsonResponse<ContactSuggestion[]>(contactText, []);

  debugLog.customerFinder("INFO", `Found ${contacts.length} contacts for ${orgName}`, {
    contactNames: contacts.map((c) => c.name),
  });

  return contacts;
}

/**
 * Generate likely contact/staff page URLs from a base website URL.
 * Ordered by priority — contact pages first since they're highest value.
 */
function generateContactPageUrls(website: string): string[] {
  try {
    const base = new URL(website);
    const origin = base.origin;
    return [
      // Contact pages (highest priority)
      `${origin}/contact`,
      `${origin}/contact-us`,
      `${origin}/contactus`,
      // Staff / team pages
      `${origin}/team`,
      `${origin}/staff`,
      `${origin}/our-team`,
      `${origin}/about`,
      `${origin}/about-us`,
      // Athletics / sports
      `${origin}/athletics`,
      `${origin}/departments/athletics`,
    ];
  } catch {
    return [];
  }
}

/**
 * Scan HTML for internal links whose text or href suggests a contact/staff/team page.
 * Returns deduplicated absolute URLs.
 */
function extractContactLinksFromHtml(html: string, baseUrl: string): string[] {
  const linkRe = /<a[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const contactPatterns = /contact|staff|team|directory|about|leadership|people|meet-us|our-team/i;
  const found = new Set<string>();
  let match;

  let origin: string;
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    return [];
  }

  while ((match = linkRe.exec(html)) !== null) {
    const href = match[1].trim();
    const text = match[2].replace(/<[^>]+>/g, "").trim();

    // Check if the link text or URL path looks like a contact/staff page
    if (!contactPatterns.test(href) && !contactPatterns.test(text)) continue;

    // Resolve relative URLs
    let absoluteUrl: string;
    try {
      absoluteUrl = new URL(href, baseUrl).href;
    } catch {
      continue;
    }

    // Only keep links to the same domain
    if (!absoluteUrl.startsWith(origin)) continue;
    // Skip anchors, javascript, mailto, tel
    if (/^(javascript|mailto|tel):/i.test(href)) continue;

    found.add(absoluteUrl);
  }

  return [...found];
}

// ---------------------------------------------------------------------------
// Generate Outreach Email
// ---------------------------------------------------------------------------

export async function generateOutreach(
  prospect: { name: string; type: string; description?: string | null; event_name?: string | null; event_date?: string | null },
  contact: { name: string; title?: string | null; email?: string | null } | null
): Promise<{ subject: string; body: string }> {
  debugLog.customerFinder("INFO", `Generating outreach for: ${prospect.name}`, {
    prospectName: prospect.name,
    prospectType: prospect.type,
    contactName: contact?.name ?? "none",
  });

  const model = await resolveModel();
  if (!model) {
    debugLog.customerFinder("ERROR", `AI provider not configured`);
    throw new Error("AI provider not configured.");
  }

  const [bizName, bizEmail, bizPhone] = await Promise.all([
    settingsRepo.get("business_name"),
    settingsRepo.get("business_email"),
    settingsRepo.get("business_phone"),
  ]);

  const systemPrompt = `You are drafting a professional outreach email for an embroidery shop. The shop offers custom embroidery services including team uniforms, spirit wear, corporate apparel, event merchandise, and branded workwear.

Write a personalized, friendly but professional email that:
1. References the specific organization and why they might need embroidery services
2. Highlights relevant services for their type of organization
3. Includes a clear call to action
4. Is concise (under 200 words)

Return JSON with two fields:
- subject: email subject line
- body: the email body text

Business info for signature:
${bizName ? `Business: ${bizName}` : ""}
${bizEmail ? `Email: ${bizEmail}` : ""}
${bizPhone ? `Phone: ${bizPhone}` : ""}

Return ONLY valid JSON. No markdown.`;

  const details = [
    `Organization: ${prospect.name}`,
    `Type: ${prospect.type}`,
    prospect.description ? `Description: ${prospect.description}` : null,
    prospect.event_name ? `Upcoming Event: ${prospect.event_name}` : null,
    prospect.event_date ? `Event Date: ${prospect.event_date}` : null,
    contact?.name ? `Contact: ${contact.name}` : null,
    contact?.title ? `Contact Title: ${contact.title}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  debugLog.customerFinder("INFO", `AI generating outreach email draft`);

  const response = await completeSimple(model, {
    systemPrompt,
    messages: [
      { role: "user" as const, content: details, timestamp: Date.now() },
    ],
  });

  const outreachText = response.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
  const result = parseJsonResponse<{ subject: string; body: string }>(
    outreachText,
    { subject: `Custom Embroidery Services for ${prospect.name}`, body: "" }
  );

  debugLog.customerFinder("INFO", `Outreach generated for ${prospect.name}`, {
    subject: result.subject,
  });

  return result;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseJsonResponse<T>(content: string, fallback: T): T {
  try {
    let cleaned = content.trim();
    if (cleaned.startsWith("```")) {
      cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
    }
    return JSON.parse(cleaned) as T;
  } catch {
    return fallback;
  }
}
