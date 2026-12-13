//! ollama_proxy.rs — Proxy HTTP requests to Ollama through the Rust backend.
//!
//! Browser fetch from a Tauri production build (`https://tauri.localhost`) is
//! blocked by Ollama's CORS policy which only allows `http(s)://localhost`.
//! These commands bypass CORS by making the request from the Rust side.
//!
//! The URL is validated against `url_guard::validate_ollama_url` before it
//! reaches reqwest — we accept loopback and RFC1918 private addresses (users
//! sometimes run Ollama on a second LAN machine) but reject public IPs,
//! arbitrary external domains, and cloud metadata services.

use crate::url_guard::validate_ollama_url;
use once_cell::sync::Lazy;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

static HTTP_CLIENT: Lazy<Client> = Lazy::new(|| {
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(120))
        .build()
        .expect("Failed to build HTTP client")
});

#[derive(Deserialize)]
pub struct ProxyRequest {
    pub url: String,
    pub method: Option<String>, // GET, POST, DELETE — default GET
    pub body: Option<String>,   // JSON string
    pub headers: Option<HashMap<String, String>>,
}

#[derive(Serialize)]
pub struct ProxyResponse {
    pub status: u16,
    pub body: String,
    pub ok: bool,
}

/// Generic HTTP proxy for Ollama management calls (server check, model list, pull, delete).
#[tauri::command]
pub async fn ollama_proxy_request(request: ProxyRequest) -> Result<ProxyResponse, String> {
    let url = validate_ollama_url(&request.url)?;
    let method = request.method.unwrap_or_else(|| "GET".to_string());

    let mut req = match method.to_uppercase().as_str() {
        "POST" => HTTP_CLIENT.post(url),
        "DELETE" => HTTP_CLIENT.delete(url),
        _ => HTTP_CLIENT.get(url),
    };

    // Apply headers
    req = req.header("Content-Type", "application/json");
    if let Some(headers) = request.headers {
        for (key, value) in headers {
            req = req.header(&key, &value);
        }
    }

    // Apply body
    if let Some(body) = request.body {
        req = req.body(body);
    }

    let response = req
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;
    let status = response.status().as_u16();
    let ok = response.status().is_success();
    let body = response
        .text()
        .await
        .map_err(|e| format!("Failed to read response: {}", e))?;

    Ok(ProxyResponse { status, body, ok })
}

/// Streaming proxy for Ollama model pull (returns chunks line by line).
/// We collect the full response since Tauri commands can't stream,
/// but this is fine — the pull endpoint returns NDJSON that we forward whole.
#[tauri::command]
pub async fn ollama_proxy_stream(request: ProxyRequest) -> Result<ProxyResponse, String> {
    let url = validate_ollama_url(&request.url)?;
    // Same as ollama_proxy_request but with a longer timeout for model pulls
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(3600))
        .build()
        .map_err(|e| format!("Failed to build client: {}", e))?;

    let method = request.method.unwrap_or_else(|| "POST".to_string());

    let mut req = match method.to_uppercase().as_str() {
        "POST" => client.post(url),
        "DELETE" => client.delete(url),
        _ => client.get(url),
    };

    req = req.header("Content-Type", "application/json");
    if let Some(headers) = request.headers {
        for (key, value) in headers {
            req = req.header(&key, &value);
        }
    }
    if let Some(body) = request.body {
        req = req.body(body);
    }

    let response = req
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;
    let status = response.status().as_u16();
    let ok = response.status().is_success();
    let body = response
        .text()
        .await
        .map_err(|e| format!("Failed to read response: {}", e))?;

    Ok(ProxyResponse { status, body, ok })
}
