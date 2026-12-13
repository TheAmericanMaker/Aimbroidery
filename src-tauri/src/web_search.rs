use crate::url_guard::{guarded_get, resolve_public_addrs, truncate_on_char_boundary};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Deserialize)]
pub struct WebSearchRequest {
    pub provider: String, // "serpapi" or "google_custom"
    pub api_key: String,
    pub engine_id: Option<String>, // only for google_custom
    pub query: String,
    pub location: Option<String>,
    pub num_results: Option<u32>,
}

#[derive(Serialize)]
pub struct WebSearchResponse {
    pub ok: bool,
    pub data: Option<String>, // raw JSON string from the API
    pub error: Option<String>,
}

#[derive(Deserialize)]
pub struct FetchWebpageRequest {
    pub url: String,
    pub max_length: Option<usize>,
}

#[derive(Serialize)]
pub struct FetchWebpageResponse {
    pub ok: bool,
    pub html: Option<String>,
    pub error: Option<String>,
}

// ---------------------------------------------------------------------------
// Location Autocomplete (SerpAPI locations endpoint — free, no API key needed)
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct LocationAutocompleteRequest {
    pub query: String,
    pub limit: Option<u32>,
}

#[derive(Serialize, Clone)]
pub struct LocationSuggestion {
    pub name: String,
    pub canonical_name: String,
}

#[derive(Serialize)]
pub struct LocationAutocompleteResponse {
    pub ok: bool,
    pub suggestions: Vec<LocationSuggestion>,
    pub error: Option<String>,
}

#[tauri::command]
pub async fn location_autocomplete(
    request: LocationAutocompleteRequest,
) -> LocationAutocompleteResponse {
    let limit = request.limit.unwrap_or(5);
    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(3))
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return LocationAutocompleteResponse {
                ok: false,
                suggestions: vec![],
                error: Some(format!("Failed to create HTTP client: {}", e)),
            };
        }
    };

    let result = client
        .get("https://serpapi.com/locations.json")
        .query(&[("q", request.query.as_str()), ("limit", &limit.to_string())])
        .send()
        .await;

    match result {
        Ok(resp) => {
            if resp.status().is_success() {
                match resp.json::<Vec<Value>>().await {
                    Ok(items) => {
                        let suggestions: Vec<LocationSuggestion> = items
                            .into_iter()
                            .filter_map(|item| {
                                let name = item.get("name")?.as_str()?.to_string();
                                let canonical = item
                                    .get("canonical_name")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or(name.as_str())
                                    .to_string();
                                Some(LocationSuggestion {
                                    name,
                                    canonical_name: canonical,
                                })
                            })
                            .collect();
                        LocationAutocompleteResponse {
                            ok: true,
                            suggestions,
                            error: None,
                        }
                    }
                    Err(e) => LocationAutocompleteResponse {
                        ok: false,
                        suggestions: vec![],
                        error: Some(format!("Failed to parse locations response: {}", e)),
                    },
                }
            } else {
                LocationAutocompleteResponse {
                    ok: false,
                    suggestions: vec![],
                    error: Some(format!(
                        "SerpAPI locations error ({})",
                        resp.status().as_u16()
                    )),
                }
            }
        }
        Err(e) => LocationAutocompleteResponse {
            ok: false,
            suggestions: vec![],
            error: Some(format!("Network error: {}", e)),
        },
    }
}

// ---------------------------------------------------------------------------
// Web Search
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn web_search_query(request: WebSearchRequest) -> WebSearchResponse {
    match request.provider.as_str() {
        "serpapi" => search_serpapi(request).await,
        "google_custom" => search_google_custom(request).await,
        "serper" => search_serper(request).await,
        _ => WebSearchResponse {
            ok: false,
            data: None,
            error: Some(format!("Unknown search provider: {}", request.provider)),
        },
    }
}

/// Fetch a webpage's HTML content (bypasses CORS).
/// Used to scrape organization websites for contact info, calendars, etc.
///
/// The URL can come from third-party search results or from links on pages
/// fetched earlier, so it is untrusted. `url_guard::guarded_get` resolves the
/// host, refuses non-public addresses, pins the connection to the validated
/// addresses, and re-validates every redirect hop.
#[tauri::command]
pub async fn fetch_webpage(request: FetchWebpageRequest) -> FetchWebpageResponse {
    let resp = match guarded_get(&request.url, std::time::Duration::from_secs(10)).await {
        Ok(r) => r,
        Err(e) => {
            return FetchWebpageResponse {
                ok: false,
                html: None,
                error: Some(e),
            }
        }
    };

    if !resp.status().is_success() {
        return FetchWebpageResponse {
            ok: false,
            html: None,
            error: Some(format!("HTTP {}", resp.status().as_u16())),
        };
    }
    match resp.text().await {
        Ok(body) => FetchWebpageResponse {
            ok: true,
            html: Some(truncate_on_char_boundary(
                body,
                request.max_length.unwrap_or(200_000),
            )),
            error: None,
        },
        Err(e) => FetchWebpageResponse {
            ok: false,
            html: None,
            error: Some(format!("Failed to read response: {}", e)),
        },
    }
}

async fn search_serpapi(req: WebSearchRequest) -> WebSearchResponse {
    let num = req.num_results.unwrap_or(10);
    let client = reqwest::Client::new();

    let mut params = vec![
        ("api_key".to_string(), req.api_key),
        ("q".to_string(), req.query),
        ("engine".to_string(), "google".to_string()),
        ("num".to_string(), num.to_string()),
    ];
    if let Some(loc) = req.location {
        if !loc.is_empty() {
            params.push(("location".to_string(), loc));
        }
    }

    let result = client
        .get("https://serpapi.com/search.json")
        .query(&params)
        .send()
        .await;

    match result {
        Ok(resp) => {
            if resp.status().is_success() {
                match resp.text().await {
                    Ok(body) => WebSearchResponse {
                        ok: true,
                        data: Some(body),
                        error: None,
                    },
                    Err(e) => WebSearchResponse {
                        ok: false,
                        data: None,
                        error: Some(format!("Failed to read response body: {}", e)),
                    },
                }
            } else {
                let status = resp.status().as_u16();
                let body = resp.text().await.unwrap_or_default();
                WebSearchResponse {
                    ok: false,
                    data: None,
                    error: Some(format!("SerpAPI error ({}): {}", status, body)),
                }
            }
        }
        Err(e) => WebSearchResponse {
            ok: false,
            data: None,
            error: Some(format!("Network error: {}", e)),
        },
    }
}

async fn search_serper(req: WebSearchRequest) -> WebSearchResponse {
    let num = req.num_results.unwrap_or(10);
    let client = reqwest::Client::new();

    let mut body = serde_json::json!({
        "q": req.query,
        "num": num,
    });
    if let Some(ref loc) = req.location {
        if !loc.is_empty() {
            body["location"] = serde_json::Value::String(loc.clone());
        }
    }

    let result = client
        .post("https://google.serper.dev/search")
        .header("X-API-KEY", &req.api_key)
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await;

    match result {
        Ok(resp) => {
            if resp.status().is_success() {
                match resp.text().await {
                    Ok(body) => WebSearchResponse {
                        ok: true,
                        data: Some(body),
                        error: None,
                    },
                    Err(e) => WebSearchResponse {
                        ok: false,
                        data: None,
                        error: Some(format!("Failed to read response body: {}", e)),
                    },
                }
            } else {
                let status = resp.status().as_u16();
                let body = resp.text().await.unwrap_or_default();
                WebSearchResponse {
                    ok: false,
                    data: None,
                    error: Some(format!("Serper error ({}): {}", status, body)),
                }
            }
        }
        Err(e) => WebSearchResponse {
            ok: false,
            data: None,
            error: Some(format!("Network error: {}", e)),
        },
    }
}

async fn search_google_custom(req: WebSearchRequest) -> WebSearchResponse {
    let engine_id = match req.engine_id {
        Some(ref id) if !id.is_empty() => id.clone(),
        _ => {
            return WebSearchResponse {
                ok: false,
                data: None,
                error: Some("Google Custom Search requires a Search Engine ID (cx).".to_string()),
            }
        }
    };

    let num_str = req.num_results.unwrap_or(10).min(10).to_string();
    let q = match req.location {
        Some(ref loc) if !loc.is_empty() => format!("{} {}", req.query, loc),
        _ => req.query.clone(),
    };

    let client = reqwest::Client::new();
    let params = vec![
        ("key", req.api_key.as_str()),
        ("cx", engine_id.as_str()),
        ("q", q.as_str()),
        ("num", num_str.as_str()),
    ];

    let result = client
        .get("https://www.googleapis.com/customsearch/v1")
        .query(&params)
        .send()
        .await;

    match result {
        Ok(resp) => {
            if resp.status().is_success() {
                match resp.text().await {
                    Ok(body) => WebSearchResponse {
                        ok: true,
                        data: Some(body),
                        error: None,
                    },
                    Err(e) => WebSearchResponse {
                        ok: false,
                        data: None,
                        error: Some(format!("Failed to read response body: {}", e)),
                    },
                }
            } else {
                let status = resp.status().as_u16();
                let body = resp.text().await.unwrap_or_default();
                WebSearchResponse {
                    ok: false,
                    data: None,
                    error: Some(format!("Google Custom Search error ({}): {}", status, body)),
                }
            }
        }
        Err(e) => WebSearchResponse {
            ok: false,
            data: None,
            error: Some(format!("Network error: {}", e)),
        },
    }
}

// ---------------------------------------------------------------------------
// Crawl4AI — self-hosted web scraping that returns clean markdown
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
pub struct Crawl4AIRequest {
    pub endpoint: String, // e.g. "http://localhost:11235"
    pub url: String,
    pub max_length: Option<usize>,
}

#[derive(Serialize)]
pub struct Crawl4AIResponse {
    pub ok: bool,
    pub markdown: Option<String>,
    pub error: Option<String>,
}

/// Fetch a webpage via Crawl4AI and return clean markdown content.
///
/// Two URL checks apply here:
/// * the Crawl4AI `endpoint` is a user-configured self-hosted service, so
///   it is validated with the Ollama-style local-service policy (loopback
///   or RFC1918 LAN only).
/// * the target `url` is a page-to-scrape, so it is validated with the
///   external-fetch policy (no loopback / private / metadata IPs).
#[tauri::command]
pub async fn fetch_webpage_crawl4ai(request: Crawl4AIRequest) -> Crawl4AIResponse {
    if let Err(e) = crate::url_guard::validate_ollama_url(&request.endpoint) {
        return Crawl4AIResponse {
            ok: false,
            markdown: None,
            error: Some(format!("Crawl4AI endpoint rejected: {e}")),
        };
    }
    // Crawl4AI does the fetching itself: it does its own DNS lookup and
    // follows redirects. We can only (a) refuse targets that are, or resolve
    // to, non-public addresses before sending them, and (b) drop the result if
    // Crawl4AI reports that it ended up on a non-public URL. A DNS answer that
    // changes between our check and Crawl4AI's fetch is NOT covered, so run
    // Crawl4AI on a network that cannot reach sensitive services.
    if let Err(e) = resolve_public_addrs(&request.url).await {
        return Crawl4AIResponse {
            ok: false,
            markdown: None,
            error: Some(format!("Crawl4AI target url rejected: {e}")),
        };
    }

    let client = match reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    {
        Ok(c) => c,
        Err(e) => {
            return Crawl4AIResponse {
                ok: false,
                markdown: None,
                error: Some(format!("Failed to create HTTP client: {}", e)),
            };
        }
    };

    let crawl_url = format!("{}/crawl", request.endpoint.trim_end_matches('/'));

    let body = serde_json::json!({
        "urls": [request.url],
        "word_count_threshold": 10,
        "exclude_external_links": true,
        "process_iframes": false,
    });

    let result = client
        .post(&crawl_url)
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await;

    match result {
        Ok(resp) => {
            if resp.status().is_success() {
                match resp.json::<Value>().await {
                    Ok(data) => {
                        // Crawl4AI returns { results: [{ markdown: "...", redirected_url: "..." }] }
                        if let Some(final_url) = crawl4ai_final_url(&data) {
                            if final_url != request.url {
                                if let Err(e) = resolve_public_addrs(&final_url).await {
                                    return Crawl4AIResponse {
                                        ok: false,
                                        markdown: None,
                                        error: Some(format!(
                                            "Crawl4AI result dropped: it was redirected to a blocked address ({e})"
                                        )),
                                    };
                                }
                            }
                        }
                        let markdown = data
                            .get("results")
                            .and_then(|r| r.as_array())
                            .and_then(|arr| arr.first())
                            .and_then(|item| {
                                // Try "markdown" field first, then "markdown_v2.raw_markdown"
                                item.get("markdown")
                                    .or_else(|| {
                                        item.get("markdown_v2").and_then(|v| v.get("raw_markdown"))
                                    })
                                    .and_then(|v| v.as_str())
                            })
                            .unwrap_or("")
                            .to_string();

                        let trimmed = truncate_on_char_boundary(
                            markdown,
                            request.max_length.unwrap_or(100_000),
                        );

                        if trimmed.is_empty() {
                            Crawl4AIResponse {
                                ok: false,
                                markdown: None,
                                error: Some("Crawl4AI returned empty content".to_string()),
                            }
                        } else {
                            Crawl4AIResponse {
                                ok: true,
                                markdown: Some(trimmed),
                                error: None,
                            }
                        }
                    }
                    Err(e) => Crawl4AIResponse {
                        ok: false,
                        markdown: None,
                        error: Some(format!("Failed to parse Crawl4AI response: {}", e)),
                    },
                }
            } else {
                let status = resp.status().as_u16();
                let err_body = resp.text().await.unwrap_or_default();
                Crawl4AIResponse {
                    ok: false,
                    markdown: None,
                    error: Some(format!("Crawl4AI error ({}): {}", status, err_body)),
                }
            }
        }
        Err(e) => Crawl4AIResponse {
            ok: false,
            markdown: None,
            error: Some(format!("Network error: {}", e)),
        },
    }
}

/// The URL Crawl4AI says it finally fetched, if it reports one.
fn crawl4ai_final_url(data: &Value) -> Option<String> {
    let item = data.get("results")?.as_array()?.first()?;
    item.get("redirected_url")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::crawl4ai_final_url;

    #[test]
    fn crawl4ai_final_url_is_read_from_the_first_result() {
        let data = serde_json::json!({
            "results": [{ "markdown": "x", "redirected_url": "http://169.254.169.254/" }]
        });
        assert_eq!(
            crawl4ai_final_url(&data).as_deref(),
            Some("http://169.254.169.254/")
        );
        assert_eq!(
            crawl4ai_final_url(&serde_json::json!({ "results": [{}] })),
            None
        );
        assert_eq!(crawl4ai_final_url(&serde_json::json!({})), None);
    }
}
