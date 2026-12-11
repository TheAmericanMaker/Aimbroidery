//! portal_limits.rs — Per-IP rate limiting for the customer portal.
//!
//! The portal HTTP server exposes token-guarded endpoints that customers hit
//! directly. Without a rate limiter, an attacker can:
//!   * enumerate the token space on GET endpoints
//!   * spam the proof approve/reject endpoints (downstream notifications,
//!     automation rules) even with a valid token
//!   * brute-force the 128-bit owner dashboard token
//!
//! The limiter here is deliberately simple — an in-memory sliding window per
//! IP address. It is not cluster-aware, which is fine because the portal
//! server runs in a single Tauri process. Three tiers are provided:
//!
//!   * `reads` — token JSON reads (order/invoice/proof). 30 requests / minute.
//!   * `mutations` — proof approve/reject. 5 requests / minute.
//!   * `dashboard` — owner dashboard endpoint. 20 requests / minute.
//!
//! Tiers are intentionally generous for legitimate customers refreshing a
//! page or polling, but tight enough to slow brute-force attempts to a
//! negligible rate. A motivated attacker rotating IPs would defeat this, but
//! that is a much higher bar than today's "no throttling at all".
//!
//! See docs/AUDIT-2026-04-22.md §2 "Portal has no rate limiting".

use axum::{
    extract::{ConnectInfo, Request, State},
    http::StatusCode,
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Single sliding-window limiter for one "tier" (reads, mutations, …).
#[derive(Clone)]
pub struct RateTier {
    inner: Arc<Mutex<HashMap<IpAddr, Vec<Instant>>>>,
    window: Duration,
    max_requests: usize,
}

impl RateTier {
    fn new(window: Duration, max_requests: usize) -> Self {
        Self {
            inner: Arc::new(Mutex::new(HashMap::new())),
            window,
            max_requests,
        }
    }

    /// Record a hit from `ip`. Returns true if allowed, false if rate-limited.
    fn check(&self, ip: IpAddr) -> bool {
        let mut map = match self.inner.lock() {
            Ok(g) => g,
            // A poisoned mutex means another thread panicked while holding
            // the lock. Fail-open rather than block every request forever.
            Err(p) => p.into_inner(),
        };
        let now = Instant::now();
        let cutoff = now.checked_sub(self.window).unwrap_or(now);
        // Opportunistic cleanup: every insertion also prunes stale IPs with
        // empty vectors so the map doesn't grow unbounded.
        if map.len() > 1024 {
            map.retain(|_, ts| ts.iter().any(|&t| t >= cutoff));
        }
        let entries = map.entry(ip).or_default();
        entries.retain(|&t| t >= cutoff);
        if entries.len() >= self.max_requests {
            return false;
        }
        entries.push(now);
        true
    }
}

/// Collection of limiters used by the portal. Cheap to clone (Arc internally).
#[derive(Clone)]
pub struct PortalLimiters {
    pub reads: RateTier,
    pub mutations: RateTier,
    pub dashboard: RateTier,
}

impl Default for PortalLimiters {
    fn default() -> Self {
        let minute = Duration::from_secs(60);
        Self {
            reads: RateTier::new(minute, 30),
            mutations: RateTier::new(minute, 5),
            dashboard: RateTier::new(minute, 20),
        }
    }
}

/// Middleware wrapper for the "read" tier. Apply to order/invoice/proof GETs.
pub async fn reads_middleware(
    State(limiters): State<PortalLimiters>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    apply(&limiters.reads, addr.ip(), req, next).await
}

/// Middleware wrapper for the "mutation" tier. Apply to proof approve/reject.
pub async fn mutations_middleware(
    State(limiters): State<PortalLimiters>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    apply(&limiters.mutations, addr.ip(), req, next).await
}

/// Middleware wrapper for the owner dashboard tier.
pub async fn dashboard_middleware(
    State(limiters): State<PortalLimiters>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    req: Request,
    next: Next,
) -> Response {
    apply(&limiters.dashboard, addr.ip(), req, next).await
}

async fn apply(tier: &RateTier, ip: IpAddr, req: Request, next: Next) -> Response {
    if tier.check(ip) {
        next.run(req).await
    } else {
        (
            StatusCode::TOO_MANY_REQUESTS,
            [
                (axum::http::header::CONTENT_TYPE, "application/json"),
                (axum::http::header::RETRY_AFTER, "60"),
            ],
            r#"{"error":"rate_limited","message":"Too many requests. Please try again in a minute."}"#,
        )
            .into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;

    fn ip(a: u8, b: u8, c: u8, d: u8) -> IpAddr {
        IpAddr::V4(Ipv4Addr::new(a, b, c, d))
    }

    #[test]
    fn allows_under_limit() {
        let tier = RateTier::new(Duration::from_secs(60), 3);
        let src = ip(127, 0, 0, 1);
        assert!(tier.check(src));
        assert!(tier.check(src));
        assert!(tier.check(src));
    }

    #[test]
    fn blocks_over_limit() {
        let tier = RateTier::new(Duration::from_secs(60), 3);
        let src = ip(127, 0, 0, 1);
        for _ in 0..3 {
            assert!(tier.check(src));
        }
        assert!(!tier.check(src));
    }

    #[test]
    fn independent_per_ip() {
        let tier = RateTier::new(Duration::from_secs(60), 2);
        let a = ip(10, 0, 0, 1);
        let b = ip(10, 0, 0, 2);
        assert!(tier.check(a));
        assert!(tier.check(a));
        assert!(!tier.check(a));
        // b is unaffected
        assert!(tier.check(b));
        assert!(tier.check(b));
        assert!(!tier.check(b));
    }
}
