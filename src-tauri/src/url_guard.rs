//! url_guard.rs — Conservative allow/deny checks for user-supplied URLs.
//!
//! Rationale: several Tauri commands take a URL from the frontend (and
//! sometimes from AI skills or settings) and hand it to `reqwest`. Without
//! validation, a malicious frontend or a compromised AI tool could request
//! arbitrary URLs — including loopback admin endpoints or cloud metadata
//! services (e.g. `http://169.254.169.254/`). The desktop is less exposed
//! than a server (the attacker needs webview code execution first), but
//! treating the HTTP clients as untrusted inputs is cheap and closes a real
//! pivot path.
//!
//! See docs/AUDIT-2026-04-22.md §2 "SSRF in Ollama proxy and web_search.rs".
//!
//! Two policies are provided:
//!
//! * `validate_ollama_url` — intended for the Ollama proxy. Ollama is almost
//!   always on loopback, but some users run it on a second LAN machine, so
//!   RFC1918 private IPv4 ranges are allowed as well. Any public IPv4 or
//!   arbitrary external domain is rejected; `169.254.*` is always rejected
//!   because AWS/GCP/Azure metadata services live there.
//!
//! * `validate_external_fetch_url` — intended for `fetch_webpage` / search
//!   provider calls. Must be `http://` or `https://` and must NOT resolve to
//!   a loopback, private, link-local, or metadata IP. Hostnames are accepted
//!   (we do not do eager DNS resolution — DNS-rebinding SSRF is a known gap
//!   documented in the audit and out of scope here).

use reqwest::Url;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// AWS/OpenStack/GCP-style cloud metadata IPs. 169.254.169.254 is the
/// canonical one; alicloud uses 100.100.100.200.
const BLOCKED_METADATA_IPS: &[Ipv4Addr] = &[
    Ipv4Addr::new(169, 254, 169, 254),
    Ipv4Addr::new(100, 100, 100, 200),
];

fn ipv4_is_private_or_loopback(ip: &Ipv4Addr) -> bool {
    // Don't rely on `Ipv4Addr::is_private` alone — it misses link-local and
    // carrier-grade NAT. is_loopback covers 127.0.0.0/8.
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_unspecified()
        // Carrier-grade NAT range (RFC 6598): 100.64.0.0/10.
        || (ip.octets()[0] == 100 && (ip.octets()[1] & 0xC0) == 0x40)
}

fn ipv6_is_local(ip: &Ipv6Addr) -> bool {
    ip.is_loopback() || ip.is_unspecified() || ip.is_multicast()
}

fn parse_and_check_scheme(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|e| format!("Invalid URL: {e}"))?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        other => Err(format!("Blocked scheme: {other}. Only http/https allowed.")),
    }
}

/// Validate a URL that will be forwarded to the Ollama proxy.
///
/// Returns the parsed URL on success. The returned URL may be passed
/// directly to reqwest.
pub fn validate_ollama_url(raw: &str) -> Result<Url, String> {
    let url = parse_and_check_scheme(raw)?;
    let host = url.host_str().ok_or("URL is missing a host")?;

    // Block cloud metadata literally, regardless of other checks.
    if let Ok(ip) = host.parse::<IpAddr>() {
        if let IpAddr::V4(v4) = ip {
            if BLOCKED_METADATA_IPS.contains(&v4) {
                return Err(format!("Blocked cloud metadata address: {v4}"));
            }
        }
        return match ip {
            IpAddr::V4(v4) => {
                if ipv4_is_private_or_loopback(&v4) {
                    Ok(url)
                } else {
                    Err(format!(
                        "Ollama proxy rejected non-private IPv4: {v4} (only loopback and RFC1918 allowed)"
                    ))
                }
            }
            IpAddr::V6(v6) => {
                if v6.is_loopback() {
                    Ok(url)
                } else {
                    Err(format!("Ollama proxy rejected non-loopback IPv6: {v6}"))
                }
            }
        };
    }

    // Hostname path. Accept only names that look local. Users who run
    // Ollama on a remote DNS name today would have to move to an IP or a
    // `.local` / `.localhost` name; the audit tracks this as an acceptable
    // trade-off.
    let lower = host.to_ascii_lowercase();
    if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") {
        return Ok(url);
    }
    Err(format!(
        "Ollama proxy rejected external host: {host}. Use localhost, a *.local name, or an RFC1918 IP."
    ))
}

/// Validate a URL that will be fetched as an "external" resource
/// (web_search, fetch_webpage, etc.). Hostnames are allowed as-is; IP
/// literals pointing at loopback / private / link-local / metadata
/// addresses are rejected.
pub fn validate_external_fetch_url(raw: &str) -> Result<Url, String> {
    let url = parse_and_check_scheme(raw)?;
    let host = url.host_str().ok_or("URL is missing a host")?;

    if let Ok(ip) = host.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => {
                if BLOCKED_METADATA_IPS.contains(&v4) {
                    return Err(format!("Blocked cloud metadata address: {v4}"));
                }
                if ipv4_is_private_or_loopback(&v4) {
                    return Err(format!(
                        "External fetch blocked: {v4} is a private/loopback/link-local address"
                    ));
                }
                Ok(url)
            }
            IpAddr::V6(v6) => {
                if ipv6_is_local(&v6) {
                    return Err(format!(
                        "External fetch blocked: {v6} is a local IPv6 address"
                    ));
                }
                Ok(url)
            }
        };
    }

    // Hostname. Reject names that resolve obviously to local targets.
    let lower = host.to_ascii_lowercase();
    if lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
        || lower.ends_with(".lan")
    {
        return Err(format!(
            "External fetch blocked: {host} looks like a local/intranet name"
        ));
    }
    Ok(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ollama_allows_localhost_and_lan() {
        assert!(validate_ollama_url("http://localhost:11434").is_ok());
        assert!(validate_ollama_url("http://127.0.0.1:11434/api/tags").is_ok());
        assert!(validate_ollama_url("http://192.168.1.10:11434").is_ok());
        assert!(validate_ollama_url("http://10.0.0.5:11434").is_ok());
        assert!(validate_ollama_url("http://ollama-box.local").is_ok());
    }

    #[test]
    fn ollama_blocks_public_and_metadata() {
        assert!(validate_ollama_url("http://8.8.8.8:11434").is_err());
        assert!(validate_ollama_url("http://169.254.169.254").is_err());
        assert!(validate_ollama_url("http://evil.example.com").is_err());
        assert!(validate_ollama_url("file:///etc/passwd").is_err());
    }

    #[test]
    fn external_allows_public_https_and_blocks_private() {
        assert!(validate_external_fetch_url("https://example.com/foo").is_ok());
        assert!(validate_external_fetch_url("http://example.com").is_ok());
        assert!(validate_external_fetch_url("http://127.0.0.1").is_err());
        assert!(validate_external_fetch_url("http://192.168.1.1").is_err());
        assert!(validate_external_fetch_url("http://169.254.169.254/latest/meta-data/").is_err());
        assert!(validate_external_fetch_url("http://localhost/admin").is_err());
        assert!(validate_external_fetch_url("file:///etc/hosts").is_err());
    }
}
