//! url_guard.rs — Allow/deny checks and a guarded HTTP fetch for URLs that
//! come from outside the app's own code.
//!
//! Rationale: several Tauri commands take a URL from the frontend (and, via
//! Customer Finder and the AI assistant, indirectly from third-party search
//! results and fetched pages) and hand it to `reqwest`. Without validation,
//! that text could point the app at loopback admin endpoints, the user's
//! router, or a cloud metadata service (`http://169.254.169.254/`).
//!
//! Two policies are provided:
//!
//! * `validate_ollama_url` — for the Ollama proxy and the Crawl4AI endpoint.
//!   These are deliberately local services, so loopback and RFC1918 LAN
//!   addresses are allowed; public addresses, external names and cloud
//!   metadata addresses are rejected.
//!
//! * `guarded_get` (with `validate_external_fetch_url` as its syntactic
//!   first step) — for fetching arbitrary *public* web pages. It:
//!   1. accepts only `http`/`https`;
//!   2. resolves the host itself and rejects the URL if ANY resolved address
//!      is non-public (loopback, private, link-local, CGNAT, metadata,
//!      unique-local IPv6, and IPv6 forms that embed such an IPv4 address);
//!   3. pins the connection to the addresses it validated, so a DNS answer
//!      that changes between check and connect (rebinding) is not used;
//!   4. never lets `reqwest` follow redirects: each `Location` is resolved
//!      and validated like a new request, up to `MAX_REDIRECTS` hops;
//!   5. bypasses any system HTTP proxy, because a proxy would make its own
//!      DNS decision and defeat the pinning.

use reqwest::header::LOCATION;
use reqwest::Url;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;
use url::Host;

/// Maximum redirect hops `guarded_get` will follow.
pub const MAX_REDIRECTS: usize = 5;

/// Honest User-Agent for pages fetched on the user's behalf.
pub const FETCH_USER_AGENT: &str = concat!(
    "Aimbroidery/",
    env!("CARGO_PKG_VERSION"),
    " (+https://github.com/TheAmericanMaker/Aimbroidery)"
);

/// AWS/OpenStack/GCP-style cloud metadata IPs. 169.254.169.254 is the
/// canonical one (also covered by link-local); alicloud uses 100.100.100.200
/// (also covered by CGNAT). Kept explicit so the intent survives refactors.
const BLOCKED_METADATA_IPS: &[Ipv4Addr] = &[
    Ipv4Addr::new(169, 254, 169, 254),
    Ipv4Addr::new(100, 100, 100, 200),
];

// ── Address classification ────────────────────────────────────────────────

/// True when an IPv4 address must never be fetched as an "external" page.
fn ipv4_is_non_public(ip: &Ipv4Addr) -> bool {
    let o = ip.octets();
    BLOCKED_METADATA_IPS.contains(ip)
        || ip.is_loopback() // 127.0.0.0/8
        || ip.is_private() // 10/8, 172.16/12, 192.168/16
        || ip.is_link_local() // 169.254/16
        || ip.is_broadcast()
        || ip.is_unspecified()
        || ip.is_multicast() // 224/4
        || o[0] == 0 // 0.0.0.0/8 "this network"
        || (o[0] == 100 && (o[1] & 0xC0) == 0x40) // 100.64/10 CGNAT
        || (o[0] == 192 && o[1] == 0 && o[2] == 0) // 192.0.0.0/24 IETF protocol
        || (o[0] == 192 && o[1] == 0 && o[2] == 2) // TEST-NET-1
        || (o[0] == 198 && o[1] == 51 && o[2] == 100) // TEST-NET-2
        || (o[0] == 203 && o[1] == 0 && o[2] == 113) // TEST-NET-3
        || (o[0] == 198 && (o[1] & 0xFE) == 18) // 198.18/15 benchmarking
        || o[0] >= 240 // 240/4 reserved
}

/// If an IPv6 address carries an IPv4 address that the network will actually
/// use (mapped, compatible, NAT64, 6to4), return it.
fn embedded_ipv4(ip: &Ipv6Addr) -> Option<Ipv4Addr> {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return Some(v4); // ::ffff:a.b.c.d
    }
    let s = ip.segments();
    let tail = Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8);
    // ::a.b.c.d (deprecated IPv4-compatible). `::` and `::1` come out as
    // 0.0.0.0 / 0.0.0.1, which are non-public too, so no special case.
    if s[..6].iter().all(|x| *x == 0) {
        return Some(tail);
    }
    // 64:ff9b::/96 well-known NAT64 prefix: the IPv4 address is the last 32 bits.
    if s[0] == 0x0064 && s[1] == 0xff9b && s[2..6].iter().all(|x| *x == 0) {
        return Some(tail);
    }
    // 2002::/16 6to4: the IPv4 address is in segments 1-2.
    if s[0] == 0x2002 {
        return Some(Ipv4Addr::new(
            (s[1] >> 8) as u8,
            s[1] as u8,
            (s[2] >> 8) as u8,
            s[2] as u8,
        ));
    }
    None
}

/// True when an IPv6 address must never be fetched as an "external" page.
fn ipv6_is_non_public(ip: &Ipv6Addr) -> bool {
    if ip.is_loopback() || ip.is_unspecified() || ip.is_multicast() {
        return true;
    }
    if let Some(v4) = embedded_ipv4(ip) {
        return ipv4_is_non_public(&v4);
    }
    let s = ip.segments();
    (s[0] & 0xfe00) == 0xfc00 // fc00::/7 unique local
        || (s[0] & 0xffc0) == 0xfe80 // fe80::/10 link-local
        || (s[0] & 0xffc0) == 0xfec0 // fec0::/10 deprecated site-local
        || (s[0] == 0x2001 && s[1] == 0x0db8) // 2001:db8::/32 documentation
        || (s[0] == 0x2001 && s[1] == 0x0000) // 2001::/32 Teredo (client v4 is obfuscated)
        || (s[0] == 0x0064 && s[1] == 0xff9b && s[2] == 0x0001) // 64:ff9b:1::/48 local-use NAT64 (RFC 8215)
        || (s[0] == 0x0100 && s[1..4].iter().all(|x| *x == 0)) // 100::/64 discard
}

/// True when an address must never be fetched as an "external" page.
pub fn is_non_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => ipv4_is_non_public(&v4),
        IpAddr::V6(v6) => ipv6_is_non_public(&v6),
    }
}

// ── Syntactic checks ───────────────────────────────────────────────────────

fn parse_and_check_scheme(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|e| format!("Invalid URL: {e}"))?;
    match url.scheme() {
        "http" | "https" => Ok(url),
        other => Err(format!("Blocked scheme: {other}. Only http/https allowed.")),
    }
}

/// Names that obviously refer to the local machine or an intranet.
fn is_local_looking_name(host: &str) -> bool {
    let lower = host.trim_end_matches('.').to_ascii_lowercase();
    lower == "localhost"
        || lower.ends_with(".localhost")
        || lower.ends_with(".local")
        || lower.ends_with(".internal")
        || lower.ends_with(".lan")
        || lower.ends_with(".home.arpa")
}

/// Validate a URL that will be forwarded to the Ollama proxy or another
/// deliberately local service (loopback or RFC1918 LAN only).
pub fn validate_ollama_url(raw: &str) -> Result<Url, String> {
    let url = parse_and_check_scheme(raw)?;
    let verdict = match url.host() {
        None => Err("URL is missing a host".to_string()),
        Some(Host::Ipv4(v4)) => check_local_service_v4(v4),
        Some(Host::Ipv6(v6)) => {
            if v6.is_loopback() {
                Ok(())
            } else if let Some(v4) = v6.to_ipv4_mapped() {
                // ::ffff:a.b.c.d is the IPv4 address itself, so it gets the
                // IPv4 rules (::ffff:169.254.169.254 is blocked like the v4
                // form). Other embedding forms (6to4, NAT64, compatible)
                // route off-host and fall through to the rejection below.
                check_local_service_v4(v4)
            } else {
                Err(format!("Ollama proxy rejected non-loopback IPv6: {v6}"))
            }
        }
        Some(Host::Domain(host)) => {
            // Accept only names that look local. Users who run Ollama on a
            // remote DNS name would have to move to an IP or a `.local` name.
            let lower = host.trim_end_matches('.').to_ascii_lowercase();
            if lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") {
                Ok(())
            } else {
                Err(format!(
                    "Ollama proxy rejected external host: {host}. Use localhost, a *.local name, or an RFC1918 IP."
                ))
            }
        }
    };
    verdict.map(|_| url)
}

fn check_local_service_v4(v4: Ipv4Addr) -> Result<(), String> {
    // Same allow-list as 1.1.2: loopback, RFC1918, link-local, CGNAT (e.g.
    // Tailscale 100.x), broadcast and unspecified, minus the metadata IPs.
    if BLOCKED_METADATA_IPS.contains(&v4) {
        return Err(format!("Blocked cloud metadata address: {v4}"));
    }
    let o = v4.octets();
    if v4.is_loopback()
        || v4.is_private()
        || v4.is_link_local()
        || v4.is_broadcast()
        || v4.is_unspecified()
        || (o[0] == 100 && (o[1] & 0xC0) == 0x40)
    {
        Ok(())
    } else {
        Err(format!(
            "Ollama proxy rejected non-private IPv4: {v4} (only loopback and RFC1918 allowed)"
        ))
    }
}

fn check_external_url(raw: &str, blocked: fn(IpAddr) -> bool) -> Result<Url, String> {
    let url = parse_and_check_scheme(raw)?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err(
            "External fetch blocked: URLs with embedded credentials are not allowed".to_string(),
        );
    }
    match url.host() {
        None => Err("URL is missing a host".to_string()),
        Some(Host::Ipv4(v4)) if blocked(IpAddr::V4(v4)) => Err(format!(
            "External fetch blocked: {v4} is not a public address"
        )),
        Some(Host::Ipv6(v6)) if blocked(IpAddr::V6(v6)) => Err(format!(
            "External fetch blocked: {v6} is not a public address"
        )),
        Some(Host::Domain(host)) if is_local_looking_name(host) => Err(format!(
            "External fetch blocked: {host} looks like a local/intranet name"
        )),
        Some(_) => Ok(url),
    }
}

/// Syntactic check for a URL that will be fetched as an external page:
/// http/https only, no non-public IP literal, no local-looking name. This
/// does NOT resolve DNS; `guarded_get` and `resolve_public_addrs` do that.
pub fn validate_external_fetch_url(raw: &str) -> Result<Url, String> {
    check_external_url(raw, is_non_public_ip)
}

// ── Resolution and guarded fetch ───────────────────────────────────────────

async fn resolve_checked(
    url: &Url,
    blocked: fn(IpAddr) -> bool,
) -> Result<Vec<SocketAddr>, String> {
    let port = url
        .port_or_known_default()
        .ok_or("URL has no port and no default for its scheme")?;
    let addrs: Vec<SocketAddr> = match url.host() {
        None => return Err("URL is missing a host".to_string()),
        Some(Host::Ipv4(v4)) => vec![SocketAddr::new(IpAddr::V4(v4), port)],
        Some(Host::Ipv6(v6)) => vec![SocketAddr::new(IpAddr::V6(v6), port)],
        Some(Host::Domain(host)) => tokio::net::lookup_host((host, port))
            .await
            .map_err(|e| format!("Could not resolve {host}: {e}"))?
            .collect(),
    };
    if addrs.is_empty() {
        return Err("Host resolved to no addresses".to_string());
    }
    if let Some(bad) = addrs.iter().find(|a| blocked(a.ip())) {
        return Err(format!(
            "External fetch blocked: {} resolves to non-public address {}",
            url.host_str().unwrap_or_default(),
            bad.ip()
        ));
    }
    Ok(addrs)
}

/// Resolve an external URL's host and fail if any address is non-public.
/// Use this when another service (e.g. Crawl4AI) will do the fetching.
pub async fn resolve_public_addrs(raw: &str) -> Result<Vec<SocketAddr>, String> {
    let url = validate_external_fetch_url(raw)?;
    resolve_checked(&url, is_non_public_ip).await
}

/// GET a public web page safely. See the module docs for the guarantees.
pub async fn guarded_get(raw: &str, timeout: Duration) -> Result<reqwest::Response, String> {
    guarded_get_with(raw, timeout, is_non_public_ip).await
}

async fn guarded_get_with(
    raw: &str,
    timeout: Duration,
    blocked: fn(IpAddr) -> bool,
) -> Result<reqwest::Response, String> {
    let mut url = check_external_url(raw, blocked)?;
    for hop in 0..=MAX_REDIRECTS {
        let addrs = resolve_checked(&url, blocked).await?;

        let mut builder = reqwest::Client::builder()
            .timeout(timeout)
            .user_agent(FETCH_USER_AGENT)
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy();
        if let Some(Host::Domain(host)) = url.host() {
            // Pin the connection to the addresses we just validated.
            builder = builder.resolve_to_addrs(host, &addrs);
        }
        let client = builder
            .build()
            .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

        let resp = client
            .get(url.clone())
            .send()
            .await
            .map_err(|e| format!("Network error: {e}"))?;

        if !resp.status().is_redirection() {
            return Ok(resp);
        }
        let Some(location) = resp.headers().get(LOCATION) else {
            return Ok(resp); // e.g. 304 without Location: hand it back
        };
        if hop == MAX_REDIRECTS {
            return Err(format!("Too many redirects (more than {MAX_REDIRECTS})"));
        }
        let location = location
            .to_str()
            .map_err(|_| "Redirect Location header is not valid text".to_string())?;
        let next = url
            .join(location)
            .map_err(|e| format!("Invalid redirect target: {e}"))?;
        url = check_external_url(next.as_str(), blocked)
            .map_err(|e| format!("Redirect refused: {e}"))?;
    }
    unreachable!("the loop returns on every path")
}

/// Truncate to at most `max_bytes` without splitting a UTF-8 character.
pub fn truncate_on_char_boundary(mut s: String, max_bytes: usize) -> String {
    if s.len() > max_bytes {
        let mut cut = max_bytes;
        while !s.is_char_boundary(cut) {
            cut -= 1;
        }
        s.truncate(cut);
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn non_public(s: &str) -> bool {
        is_non_public_ip(s.parse().unwrap())
    }

    #[test]
    fn ipv4_classes_are_blocked() {
        for ip in [
            "127.0.0.1",
            "127.1.2.3",
            "10.0.0.1",
            "172.16.5.4",
            "192.168.1.1",
            "169.254.169.254",
            "169.254.1.1",
            "100.64.0.1",
            "100.100.100.200",
            "0.0.0.0",
            "0.1.2.3",
            "255.255.255.255",
            "224.0.0.1",
            "240.0.0.1",
            "192.0.2.10",
            "198.18.0.1",
        ] {
            assert!(non_public(ip), "{ip} must be blocked");
        }
        for ip in ["8.8.8.8", "1.1.1.1", "93.184.216.34", "100.128.0.1"] {
            assert!(!non_public(ip), "{ip} is public");
        }
    }

    #[test]
    fn ipv6_classes_are_blocked() {
        for ip in [
            "::1",
            "::",
            "fc00::1",
            "fd12:3456:789a::1",
            "fe80::1",
            "febf::1",
            "fec0::1",
            "ff02::1",
            "2001:db8::1",
            "2001:0:4136:e378::1",
            "100::1",
            // IPv4-mapped
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "::ffff:10.0.0.1",
            "::ffff:192.168.0.1",
            // IPv4-compatible (deprecated)
            "::127.0.0.1",
            "::169.254.169.254",
            // NAT64 with an embedded private v4
            "64:ff9b::127.0.0.1",
            "64:ff9b::a9fe:a9fe",
            "64:ff9b:1::10.0.0.1",
            "64:ff9b:1:a9fe:a9:fe00:808:808",
            // 6to4 of a private v4
            "2002:7f00:1::1",
            "2002:c0a8:101::1",
        ] {
            assert!(non_public(ip), "{ip} must be blocked");
        }
        for ip in [
            "2606:4700:4700::1111",
            "2001:4860:4860::8888",
            "::ffff:8.8.8.8",
            "64:ff9b::808:808",
            "2002:808:808::1",
        ] {
            assert!(!non_public(ip), "{ip} is public");
        }
    }

    #[test]
    fn external_syntax_checks() {
        assert!(validate_external_fetch_url("https://example.com/foo").is_ok());
        assert!(validate_external_fetch_url("http://example.com").is_ok());
        for bad in [
            "http://127.0.0.1",
            "http://2130706433/", // decimal form of 127.0.0.1
            "http://0x7f.1/",
            "http://192.168.1.1",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:a9fe:a9fe]/",
            "http://[fd00::1]/",
            "http://[fe80::1]/",
            "http://localhost/admin",
            "http://localhost./admin",
            "http://router.lan/",
            "http://printer.home.arpa/",
            "file:///etc/hosts",
            "ftp://example.com/",
            "http://user:pw@example.com/",
            "http://user@example.com/",
        ] {
            assert!(
                validate_external_fetch_url(bad).is_err(),
                "{bad} must be rejected"
            );
        }
    }

    #[test]
    fn ollama_allows_localhost_and_lan() {
        assert!(validate_ollama_url("http://localhost:11434").is_ok());
        assert!(validate_ollama_url("http://127.0.0.1:11434/api/tags").is_ok());
        assert!(validate_ollama_url("http://192.168.1.10:11434").is_ok());
        assert!(validate_ollama_url("http://10.0.0.5:11434").is_ok());
        assert!(validate_ollama_url("http://ollama-box.local").is_ok());
        assert!(validate_ollama_url("http://[::1]:11434").is_ok());
        assert!(validate_ollama_url("http://[::ffff:192.168.1.10]:11434").is_ok());
        // Same IPv4 allow-list as 1.1.2, e.g. Tailscale's CGNAT range.
        assert!(validate_ollama_url("http://100.101.102.103:11434").is_ok());
    }

    #[test]
    fn ollama_blocks_public_and_metadata() {
        assert!(validate_ollama_url("http://8.8.8.8:11434").is_err());
        assert!(validate_ollama_url("http://169.254.169.254").is_err());
        assert!(validate_ollama_url("http://[::ffff:169.254.169.254]").is_err());
        assert!(validate_ollama_url("http://[::ffff:8.8.8.8]").is_err());
        assert!(validate_ollama_url("http://[fe80::1]").is_err());
        assert!(validate_ollama_url("http://100.100.100.200").is_err());
        // 6to4 / NAT64 / compatible forms route off-host: not "LAN".
        assert!(validate_ollama_url("http://[2002:c0a8:10a::1]").is_err());
        assert!(validate_ollama_url("http://[64:ff9b::c0a8:10a]").is_err());
        assert!(validate_ollama_url("http://[::192.168.1.10]").is_err());
        assert!(validate_ollama_url("http://evil.example.com").is_err());
        assert!(validate_ollama_url("file:///etc/passwd").is_err());
    }

    #[tokio::test]
    async fn hostname_resolving_to_loopback_is_refused() {
        // `localhost` resolves to 127.0.0.1 / ::1 from the hosts file, with no
        // network needed. Call the resolver directly to skip the name check.
        let url = Url::parse("http://localhost:9/").unwrap();
        let err = resolve_checked(&url, is_non_public_ip).await.unwrap_err();
        assert!(err.contains("non-public"), "{err}");
    }

    #[test]
    fn truncation_respects_char_boundaries() {
        let s = "ab€cd".to_string(); // '€' is 3 bytes at offsets 2..5
        assert_eq!(truncate_on_char_boundary(s.clone(), 3), "ab");
        assert_eq!(truncate_on_char_boundary(s.clone(), 5), "ab€");
        assert_eq!(truncate_on_char_boundary(s.clone(), 100), "ab€cd");
        assert_eq!(truncate_on_char_boundary(s, 0), "");
    }

    // ── Redirect handling against a local test server ──────────────────────

    /// Test policy: the normal rules, except the test server on 127.0.0.1
    /// counts as "public" so the first hop can reach it.
    fn test_policy(ip: IpAddr) -> bool {
        ip != IpAddr::V4(Ipv4Addr::LOCALHOST) && is_non_public_ip(ip)
    }

    async fn start_server() -> (SocketAddr, Arc<AtomicUsize>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let counter = hits.clone();
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                counter.fetch_add(1, Ordering::SeqCst);
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
                    let (status, location, body) = match path.as_str() {
                        "/to-metadata" => (
                            "302 Found",
                            Some("http://169.254.169.254/latest/meta-data/"),
                            "",
                        ),
                        "/to-mapped" => (
                            "301 Moved Permanently",
                            Some("http://[::ffff:127.0.0.1]/"),
                            "",
                        ),
                        "/to-router" => ("307 Temporary Redirect", Some("http://192.168.1.1/"), ""),
                        "/to-localhost-name" => ("302 Found", Some("http://localhost/"), ""),
                        "/to-file" => ("302 Found", Some("file:///etc/passwd"), ""),
                        "/to-creds" => ("302 Found", Some("http://user:pw@example.com/"), ""),
                        "/to-scheme-relative" => ("302 Found", Some("//169.254.169.254/"), ""),
                        "/to-final" => ("302 Found", Some("/final"), ""),
                        "/loop" => ("302 Found", Some("/loop"), ""),
                        "/final" => ("200 OK", None, "hello"),
                        _ => ("404 Not Found", None, ""),
                    };
                    let mut resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n",
                        body.len()
                    );
                    if let Some(l) = location {
                        resp.push_str(&format!("Location: {l}\r\n"));
                    }
                    resp.push_str("\r\n");
                    resp.push_str(body);
                    let _ = sock.write_all(resp.as_bytes()).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        (addr, hits)
    }

    #[tokio::test]
    async fn redirects_to_non_public_targets_are_refused() {
        let (addr, _) = start_server().await;
        for path in [
            "/to-metadata",
            "/to-mapped",
            "/to-router",
            "/to-localhost-name",
            "/to-file",
            "/to-creds",
            "/to-scheme-relative",
        ] {
            let url = format!("http://{addr}{path}");
            let err = guarded_get_with(&url, Duration::from_secs(5), test_policy)
                .await
                .expect_err(path);
            assert!(err.starts_with("Redirect refused"), "{path}: {err}");
        }
    }

    #[tokio::test]
    async fn safe_redirects_are_followed_and_loops_are_capped() {
        let (addr, hits) = start_server().await;
        let resp = guarded_get_with(
            &format!("http://{addr}/to-final"),
            Duration::from_secs(5),
            test_policy,
        )
        .await
        .unwrap();
        assert_eq!(resp.status(), 200);
        assert_eq!(resp.text().await.unwrap(), "hello");

        let before = hits.load(Ordering::SeqCst);
        let err = guarded_get_with(
            &format!("http://{addr}/loop"),
            Duration::from_secs(5),
            test_policy,
        )
        .await
        .unwrap_err();
        assert!(err.contains("Too many redirects"), "{err}");
        let after = hits.load(Ordering::SeqCst);
        assert_eq!(
            after - before,
            MAX_REDIRECTS + 1,
            "one initial request plus MAX_REDIRECTS hops"
        );
    }

    #[tokio::test]
    async fn default_policy_never_connects_to_loopback() {
        let (addr, hits) = start_server().await;
        let err = guarded_get(&format!("http://{addr}/final"), Duration::from_secs(5))
            .await
            .unwrap_err();
        assert!(err.contains("not a public address"), "{err}");
        assert_eq!(hits.load(Ordering::SeqCst), 0);
    }
}
