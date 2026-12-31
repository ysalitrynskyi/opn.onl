use axum::{
    body::Body,
    extract::{ConnectInfo, State},
    http::{HeaderMap, Method, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use dashmap::DashMap;
use parking_lot::Mutex;
use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

use super::env::env_flag;

/// Rate limiter configuration
#[derive(Clone, Debug)]
pub struct RateLimitConfig {
    /// Maximum requests allowed in the window
    pub max_requests: u32,
    /// Time window duration
    pub window_duration: Duration,
}

impl RateLimitConfig {
    pub fn new(max_requests: u32, window_seconds: u64) -> Self {
        Self {
            max_requests,
            window_duration: Duration::from_secs(window_seconds),
        }
    }
}

/// Rate limiter entry for tracking requests
#[derive(Debug)]
struct RateLimitEntry {
    count: u32,
    window_start: Instant,
}

/// In-memory rate limiter state
#[derive(Debug)]
pub struct RateLimiter {
    entries: DashMap<String, Mutex<RateLimitEntry>>,
    config: RateLimitConfig,
}

impl RateLimiter {
    pub fn new(config: RateLimitConfig) -> Self {
        Self {
            entries: DashMap::new(),
            config,
        }
    }

    /// Check if a request is allowed and increment counter
    pub fn check(&self, key: &str) -> RateLimitResult {
        let now = Instant::now();

        // Get or create entry
        let entry = self.entries.entry(key.to_string()).or_insert_with(|| {
            Mutex::new(RateLimitEntry {
                count: 0,
                window_start: now,
            })
        });

        let mut entry = entry.lock();

        // Reset window if expired
        if now.duration_since(entry.window_start) >= self.config.window_duration {
            entry.count = 0;
            entry.window_start = now;
        }

        // Check limit
        if entry.count >= self.config.max_requests {
            let retry_after = self
                .config
                .window_duration
                .checked_sub(now.duration_since(entry.window_start))
                .unwrap_or(Duration::ZERO);

            // Round up: truncating told per-second clients to retry after 0
            // seconds, i.e. immediately, into the same closed window.
            let retry_after_secs =
                retry_after.as_secs() + u64::from(retry_after.subsec_nanos() > 0);
            return RateLimitResult::Limited {
                retry_after_secs,
                limit: self.config.max_requests,
                remaining: 0,
            };
        }

        // Increment and allow
        entry.count += 1;
        let remaining = self.config.max_requests.saturating_sub(entry.count);

        RateLimitResult::Allowed {
            limit: self.config.max_requests,
            remaining,
        }
    }

    /// Clean up old entries periodically
    pub fn cleanup(&self) {
        let now = Instant::now();
        self.entries.retain(|_, v| {
            let entry = v.lock();
            now.duration_since(entry.window_start) < self.config.window_duration * 2
        });
    }
}

/// Result of rate limit check
#[derive(Debug)]
pub enum RateLimitResult {
    Allowed {
        limit: u32,
        remaining: u32,
    },
    Limited {
        retry_after_secs: u64,
        limit: u32,
        remaining: u32,
    },
}

/// Different rate limit tiers
#[derive(Clone)]
pub struct RateLimiters {
    /// Strict per-IP rate limiter (1 request per second)
    pub per_second: Arc<RateLimiter>,
    /// General API rate limiter (100 requests per minute)
    pub general: Arc<RateLimiter>,
    /// Link creation rate limiter (50 per hour)
    pub link_creation: Arc<RateLimiter>,
    /// Authentication rate limiter (10 per minute)
    pub auth: Arc<RateLimiter>,
    /// Link redirect rate limiter (100 per second per IP - more relaxed for redirects)
    pub redirect: Arc<RateLimiter>,
    /// Password verification rate limiter (5 per minute per IP+code - anti-bruteforce)
    pub password_verify: Arc<RateLimiter>,
    /// Password verification CPU budget shared across every code for one IP.
    /// Prevents bypassing the bcrypt limit by rotating through many short codes.
    pub password_verify_ip: Arc<RateLimiter>,
    /// Contact form limiter (a few per hour per IP). The contact endpoint sends
    /// email, so it must be strict regardless of the general API tier.
    pub contact: Arc<RateLimiter>,
    /// Abuse reports (`POST /report`). Public and unauthenticated, so a small
    /// hourly budget per client, separate from the general API tier.
    pub report: Arc<RateLimiter>,
}

impl Default for RateLimiters {
    fn default() -> Self {
        Self {
            // One page load of the app already sends several requests (the
            // Dashboard: links, settings, profile, sparklines, folders, tags,
            // teams, the live stream), and a click right after it lands in the
            // same second. 10 answered the user's own first click with 429.
            // Sustained use stays bounded by `general`.
            per_second: Arc::new(RateLimiter::new(RateLimitConfig::new(20, 1))),
            general: Arc::new(RateLimiter::new(RateLimitConfig::new(100, 60))),
            // Increased from 50/hour to 100/hour for link creation
            link_creation: Arc::new(RateLimiter::new(RateLimitConfig::new(100, 3600))),
            auth: Arc::new(RateLimiter::new(RateLimitConfig::new(10, 60))),
            redirect: Arc::new(RateLimiter::new(RateLimitConfig::new(100, 1))),
            // Anti-bruteforce: only 5 password attempts per minute per IP+code
            password_verify: Arc::new(RateLimiter::new(RateLimitConfig::new(5, 60))),
            // Bound total bcrypt work even when an attacker rotates link codes.
            password_verify_ip: Arc::new(RateLimiter::new(RateLimitConfig::new(20, 60))),
            // Contact form sends email: cap at 10 per hour per IP.
            contact: Arc::new(RateLimiter::new(RateLimitConfig::new(10, 3600))),
            // Public abuse reports: 5 per hour per client.
            report: Arc::new(RateLimiter::new(RateLimitConfig::new(5, 3600))),
        }
    }
}

impl RateLimiters {
    pub fn new() -> Self {
        Self::default()
    }

    /// Spawn background cleanup task
    pub fn spawn_cleanup_task(limiters: Arc<RateLimiters>) {
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(300)); // 5 minutes
            loop {
                interval.tick().await;
                limiters.per_second.cleanup();
                limiters.general.cleanup();
                limiters.link_creation.cleanup();
                limiters.auth.cleanup();
                limiters.redirect.cleanup();
                limiters.password_verify.cleanup();
                limiters.password_verify_ip.cleanup();
                limiters.contact.cleanup();
                limiters.report.cleanup();
                tracing::debug!("Rate limiter cleanup completed");
            }
        });
    }
}

/// How the client IP is derived when the app runs behind trusted proxies.
///
/// Read once from the environment:
/// - `TRUST_PROXY_HEADERS` — master switch (default `false`). When off, only
///   the socket peer address is used and every forwarding header is ignored.
///   Note: behind a proxy that means all traffic shares the proxy's bucket,
///   so proxied deployments must turn it on.
/// - `REAL_IP_HEADER` — name of the header the trusted edge sets to the real
///   client IP. Defaults to `cf-connecting-ip`: Cloudflare sets it
///   authoritatively at the edge (a client cannot forge it through
///   Cloudflare), and it survives both production paths (tunnel -> backend
///   and tunnel -> nginx -> backend) verbatim. When the edge is not
///   Cloudflare, name a header the operator's proxy overwrites on both paths
///   (for example `x-client-ip`, which the bundled nginx passes through), or
///   set `none`. `x-real-ip` is right only when the nginx that sets it is the
///   one clients reach: the bundled nginx behind another proxy puts that
///   proxy's address there. `none` is the spelling to use: the compose files fall back to the Cloudflare default
///   for an empty value, so an empty one only disables it outside compose.
/// - `TRUSTED_PROXY_HOPS` — `X-Forwarded-For` fallback used when
///   `REAL_IP_HEADER` is unset or absent: how many trailing XFF entries were
///   appended by additional trusted proxies (default 0 = use the right-most
///   entry, i.e. what the proxy directly in front of the app appended). The
///   left-most entries are client-controlled and are never used.
#[derive(Debug, Clone)]
pub struct ClientIpConfig {
    pub trust_proxy_headers: bool,
    pub real_ip_header: Option<String>,
    pub trusted_proxy_hops: usize,
}

/// The real-client-IP header named by `REAL_IP_HEADER`: `None` for `none` (or
/// an empty value), the Cloudflare header when the variable is unset.
fn parse_real_ip_header(raw: Option<&str>) -> Option<String> {
    match raw {
        None => Some("cf-connecting-ip".to_string()),
        Some(v) => {
            let v = v.trim().to_ascii_lowercase();
            if v.is_empty() || v == "none" {
                None
            } else {
                Some(v)
            }
        }
    }
}

impl ClientIpConfig {
    pub fn from_env() -> Self {
        let trust_proxy_headers = env_flag("TRUST_PROXY_HEADERS", false);
        let real_ip_header = parse_real_ip_header(std::env::var("REAL_IP_HEADER").ok().as_deref());
        let trusted_proxy_hops = std::env::var("TRUSTED_PROXY_HOPS")
            .ok()
            .and_then(|v| v.trim().parse::<usize>().ok())
            .unwrap_or(0);
        Self {
            trust_proxy_headers,
            real_ip_header,
            trusted_proxy_hops,
        }
    }
}

#[cfg(not(test))]
fn client_ip_config() -> &'static ClientIpConfig {
    static CONFIG: std::sync::OnceLock<ClientIpConfig> = std::sync::OnceLock::new();
    CONFIG.get_or_init(ClientIpConfig::from_env)
}

/// Unit tests set TRUST_PROXY_HEADERS at run time. With the cached read, the
/// outcome depended on which test happened to reach the middleware first, so
/// the client-identity tests failed whenever another test got there before
/// them. Tests read the environment on every call instead; the leak is a few
/// bytes per request, in test builds only.
#[cfg(test)]
fn client_ip_config() -> &'static ClientIpConfig {
    Box::leak(Box::new(ClientIpConfig::from_env()))
}

/// Parse a single header/XFF token into a canonical IP string.
fn parse_ip(token: &str) -> Option<String> {
    token.trim().parse::<IpAddr>().ok().map(|ip| ip.to_string())
}

/// Collapse a client IP into a rate-limit bucket key.
///
/// IPv6 interface IDs are not a client identity: a typical assignment is a
/// whole /64, so keying the full address lets one subscriber mint unlimited
/// buckets. IPv4-mapped IPv6 (`:ffff:x.x.x.x`) is keyed as IPv4 so dual-stack
/// views of the same client share a bucket. Unparseable input is returned
/// unchanged (the `"unknown"` fallback).
pub fn rate_limit_bucket(ip: &str) -> String {
    match ip.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => v4.to_string(),
        Ok(IpAddr::V6(v6)) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4.to_string();
            }
            let s = v6.segments();
            IpAddr::V6(Ipv6Addr::new(s[0], s[1], s[2], s[3], 0, 0, 0, 0)).to_string()
        }
        Err(_) => ip.to_string(),
    }
}

/// Resolve the real client IP from forwarding headers per `config`.
///
/// Returns `None` when proxy headers are not trusted or no trustworthy value
/// is present — callers fall back to the socket peer (or record no IP).
pub fn client_ip_with(headers: &HeaderMap, config: &ClientIpConfig) -> Option<String> {
    if !config.trust_proxy_headers {
        return None;
    }

    if let Some(name) = &config.real_ip_header
        && let Some(ip) = headers
            .get(name.as_str())
            .and_then(|v| v.to_str().ok())
            .and_then(parse_ip)
    {
        return Some(ip);
    }

    // X-Forwarded-For fallback: count from the RIGHT. Each trusted proxy
    // appends the address of the peer that connected to it, so the trailing
    // entries are trustworthy while the leading ones are whatever the client
    // sent. Reading the first token (the historical behavior here) trusts
    // exactly the spoofable part. If the selected token is not a valid IP the
    // whole chain is rejected rather than scanning further left.
    let mut tokens: Vec<&str> = Vec::new();
    for value in headers.get_all("x-forwarded-for") {
        if let Ok(s) = value.to_str() {
            tokens.extend(s.split(','));
        }
    }
    let idx = tokens.len().checked_sub(1 + config.trusted_proxy_hops)?;
    parse_ip(tokens[idx])
}

/// Resolve the real client IP from forwarding headers using the env-derived
/// config. Used for click analytics / geo / conditional routing as well, so
/// the recorded IP obeys the same trust rules as the rate limiter.
pub fn client_ip_from_headers(headers: &HeaderMap) -> Option<String> {
    client_ip_with(headers, client_ip_config())
}

/// Extract the client IP used as the rate-limit key.
///
/// Trusted forwarding headers first (see [`ClientIpConfig`]), then the real
/// socket peer address (requires serving with `ConnectInfo<SocketAddr>`).
pub fn extract_ip(req: &Request<Body>) -> String {
    if let Some(ip) = client_ip_from_headers(req.headers()) {
        return rate_limit_bucket(&ip);
    }

    if let Some(ConnectInfo(addr)) = req.extensions().get::<ConnectInfo<SocketAddr>>() {
        return rate_limit_bucket(&addr.ip().to_string());
    }

    "unknown".to_string()
}

/// The rate-limit bucket of the requesting client, as [`extract_ip`] derived
/// it. The middleware stores it in the request extensions so a handler that
/// keeps a budget of its own (outgoing mail) keys it by the same client, with
/// the same proxy-trust rules and socket-peer fallback.
#[derive(Clone, Debug)]
pub struct ClientKey(pub String);

/// The `429 Too Many Requests` answer: headers and body shape are documented
/// in the OpenAPI document (`TooManyRequests`).
pub fn too_many_requests(
    retry_after_secs: u64,
    limit: u32,
    remaining: u32,
    message: String,
) -> Response {
    let mut response = (
        StatusCode::TOO_MANY_REQUESTS,
        serde_json::json!({
            "error": "Too many requests",
            "retry_after": retry_after_secs,
            "message": message
        })
        .to_string(),
    )
        .into_response();

    let headers = response.headers_mut();
    headers.insert("X-RateLimit-Limit", limit.to_string().parse().unwrap());
    headers.insert(
        "X-RateLimit-Remaining",
        remaining.to_string().parse().unwrap(),
    );
    headers.insert("Retry-After", retry_after_secs.to_string().parse().unwrap());
    headers.insert("Content-Type", "application/json".parse().unwrap());

    response
}

/// Known top-level API path segments. Anything whose first segment is one of
/// these is a normal API request, never a short-code redirect. Keep in sync with
/// the routes registered in `build_router`.
const API_PREFIXES: &[&str] = &[
    "auth",
    "links",
    "orgs",
    "folders",
    "tags",
    "analytics",
    "admin",
    "contact",
    "report",
    "ws",
    "sse",
    "health",
    "api",
    "swagger-ui",
    "api-docs",
];

/// Classify a request path as a short-code redirect vs a normal API call.
///
/// Redirect routes are `/{code}`, `/{code}/preview` and `/{code}/verify` — their
/// first path segment is the code, which is never one of the known API prefixes.
/// This replaces an earlier first-letter/length heuristic that misfiled ~13% of
/// generated codes and, worse, routed `POST /contact` into the relaxed 100 req/s
/// redirect bucket (an email-flood vector).
fn is_redirect_path(path: &str) -> bool {
    match path.trim_start_matches('/').split('/').next() {
        Some(first) => !first.is_empty() && !API_PREFIXES.contains(&first),
        None => false,
    }
}

/// `POST /report` is the abuse-report API (and stays on the API buckets,
/// including the per-second gate). `GET` and `HEAD /report` are the short
/// code `report`, which may already exist, so they use the redirect budget.
fn is_redirect_request(method: &Method, path: &str) -> bool {
    if path == "/report" {
        return matches!(*method, Method::GET | Method::HEAD);
    }
    is_redirect_path(path)
}

/// The short code a redirect-style path addresses, as the router's `Path`
/// extractor will see it: the first segment, percent-decoded once. `/%61bc`
/// and `/abc` are the same link, so they must be the same rate-limit bucket.
fn route_code(path: &str) -> String {
    let raw = path.split('/').find(|s| !s.is_empty()).unwrap_or("unknown");
    // Invalid UTF-8 is rejected by the extractor before any password is
    // checked, so the raw segment is a fine key for it.
    urlencoding::decode(raw)
        .map(|decoded| decoded.into_owned())
        .unwrap_or_else(|_| raw.to_string())
}

/// Auth API routes are `/auth` and `/auth/...` only. A short code that merely
/// begins with "auth" (`/auth-sale`) is a redirect, not a login attempt.
fn is_auth_path(path: &str) -> bool {
    path == "/auth" || path.starts_with("/auth/")
}

/// The hourly create budget is for creating links: `POST /links` and
/// `POST /links/{id}/clone`. `POST /links/bulk` is charged per URL in the
/// handler, so middleware must not spend an extra token for the request.
/// Management POSTs (pin, health-check, UTM, preview, bulk delete/update)
/// stay on `general`.
fn is_link_creation_path(path: &str) -> bool {
    if path == "/links" {
        return true;
    }
    // Clone's id segment is variable, so equality cannot match it.
    let mut segs = path.trim_start_matches('/').split('/');
    matches!(
        (segs.next(), segs.next(), segs.next(), segs.next()),
        (Some("links"), Some(id), Some("clone"), None) if !id.is_empty()
    )
}

/// Rate limit middleware for general API endpoints
pub async fn rate_limit_middleware(
    State(limiters): State<Arc<RateLimiters>>,
    mut req: Request<Body>,
    next: Next,
) -> Response {
    let ip = extract_ip(&req);
    req.extensions_mut().insert(ClientKey(ip.clone()));
    let path = req.uri().path();

    // Redirects are high-volume and skip the strict per-second gate; everything
    // else (including /contact) is classified by its route, not a path heuristic.
    let is_redirect = is_redirect_request(req.method(), path);

    if !is_redirect
        && let RateLimitResult::Limited {
            retry_after_secs,
            limit,
            remaining,
        } = limiters.per_second.check(&format!("sec:{}", ip))
    {
        return too_many_requests(
            retry_after_secs,
            limit,
            remaining,
            format!("Rate limit: maximum {} requests per second", limit),
        );
    }

    // Choose appropriate limiter based on path
    let result = if path.ends_with("/verify") && req.method() == axum::http::Method::POST {
        // Enforce both a per-code guessing budget and a total per-IP bcrypt
        // budget. Without the latter, rotating codes creates unlimited buckets.
        match limiters
            .password_verify_ip
            .check(&format!("pwverify-ip:{}", ip))
        {
            limited @ RateLimitResult::Limited { .. } => limited,
            RateLimitResult::Allowed { .. } => {
                limiters
                    .password_verify
                    .check(&format!("pwverify:{}:{}", ip, route_code(path)))
            }
        }
    } else if is_auth_path(path) && req.method() == axum::http::Method::POST {
        // Only the POSTs (sign-in, sign-up, password and passkey operations)
        // share the strict auth budget. Pages read /auth/me, /auth/settings,
        // /auth/api-keys and /auth/passkeys on every load; counting those too
        // locked a user out of signing in after a handful of page views.
        limiters.auth.check(&format!("auth:{}", ip))
    } else if is_link_creation_path(path) && req.method() == axum::http::Method::POST {
        limiters.link_creation.check(&format!("create:{}", ip))
    } else if path.starts_with("/contact") && req.method() == axum::http::Method::POST {
        limiters.contact.check(&format!("contact:{}", ip))
    } else if path == "/report" && req.method() == axum::http::Method::POST {
        limiters.report.check(&format!("report:{}", ip))
    } else if is_redirect {
        // Short code redirect - more relaxed
        limiters.redirect.check(&format!("redirect:{}", ip))
    } else {
        limiters.general.check(&format!("general:{}", ip))
    };

    match result {
        RateLimitResult::Allowed { limit, remaining } => {
            let mut response = next.run(req).await;
            // A handler that already answered 429 named the budget that ran out
            // (the same-URL cap, a password sent as `X-Link-Password`). Stamping
            // the budget that allowed the request would hide that.
            if response.status() != StatusCode::TOO_MANY_REQUESTS {
                let headers = response.headers_mut();
                headers.insert("X-RateLimit-Limit", limit.to_string().parse().unwrap());
                headers.insert(
                    "X-RateLimit-Remaining",
                    remaining.to_string().parse().unwrap(),
                );
            }
            response
        }
        RateLimitResult::Limited {
            retry_after_secs,
            limit,
            remaining,
        } => too_many_requests(
            retry_after_secs,
            limit,
            remaining,
            format!(
                "Rate limit exceeded. Please try again in {} seconds.",
                retry_after_secs
            ),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::test_env::set_env;

    #[test]
    fn redirect_classifier_separates_codes_from_api_routes() {
        // Short-code redirect routes: first segment is the code.
        assert!(is_redirect_path("/abc123"));
        assert!(is_redirect_path("/abc123/preview"));
        assert!(is_redirect_path("/abc123/verify"));
        // Regression: codes starting with a/l/o/f/t/w/s/h and long custom codes
        // were misclassified by the old first-letter/length heuristic.
        assert!(is_redirect_path("/link42"));
        assert!(is_redirect_path("/awesome-promo-code-2026"));
        // API routes must never be treated as redirects — /contact especially,
        // since the relaxed redirect bucket was an email-flood vector.
        assert!(!is_redirect_path("/contact"));
        // POST /report is an API route. GET and HEAD follow an existing code.
        assert!(!is_redirect_path("/report"));
        assert!(is_redirect_request(&Method::GET, "/report"));
        assert!(is_redirect_request(&Method::HEAD, "/report"));
        assert!(!is_redirect_request(&Method::POST, "/report"));
        assert!(!is_redirect_request(&Method::PUT, "/report"));
        assert!(is_redirect_request(&Method::GET, "/abc123"));
        assert!(!is_redirect_request(&Method::GET, "/contact"));
        // A code that merely starts with the word is still a redirect.
        assert!(is_redirect_path("/report-me"));
        assert!(!is_redirect_path("/auth/login"));
        assert!(is_redirect_path("/auth-sale"));
        assert!(is_auth_path("/auth"));
        assert!(is_auth_path("/auth/login"));
        assert!(!is_auth_path("/auth-sale"));
        assert!(is_link_creation_path("/links"));
        assert!(!is_link_creation_path("/links/bulk"));
        assert!(is_link_creation_path("/links/1/clone"));
        assert!(!is_link_creation_path("/links/1/clone/extra"));
        assert!(!is_link_creation_path("/links/bulk/delete"));
        assert!(!is_link_creation_path("/links/1/pin"));
        assert!(!is_link_creation_path("/links/health-check"));
        assert!(!is_redirect_path("/links"));
        assert!(!is_redirect_path("/links/bulk"));
        assert!(!is_redirect_path("/admin/stats"));
        assert!(!is_redirect_path("/api/bio/someone"));
        assert!(!is_redirect_path("/health"));
        // Root / empty is not a redirect.
        assert!(!is_redirect_path("/"));
    }

    #[test]
    fn test_rate_limiter_allows_within_limit() {
        let limiter = RateLimiter::new(RateLimitConfig::new(3, 60));

        assert!(matches!(
            limiter.check("test"),
            RateLimitResult::Allowed { remaining: 2, .. }
        ));
        assert!(matches!(
            limiter.check("test"),
            RateLimitResult::Allowed { remaining: 1, .. }
        ));
        assert!(matches!(
            limiter.check("test"),
            RateLimitResult::Allowed { remaining: 0, .. }
        ));
    }

    #[test]
    fn test_rate_limiter_blocks_over_limit() {
        let limiter = RateLimiter::new(RateLimitConfig::new(2, 60));

        limiter.check("test");
        limiter.check("test");

        assert!(matches!(
            limiter.check("test"),
            RateLimitResult::Limited { .. }
        ));
    }

    #[test]
    fn test_rate_limiter_separate_keys() {
        let limiter = RateLimiter::new(RateLimitConfig::new(1, 60));

        assert!(matches!(
            limiter.check("user1"),
            RateLimitResult::Allowed { .. }
        ));
        assert!(matches!(
            limiter.check("user2"),
            RateLimitResult::Allowed { .. }
        ));
        assert!(matches!(
            limiter.check("user1"),
            RateLimitResult::Limited { .. }
        ));
    }

    #[tokio::test]
    async fn password_ip_budget_cannot_be_bypassed_by_rotating_codes() {
        use axum::{Router, middleware, routing::post};

        let limiters = Arc::new(RateLimiters {
            per_second: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
            general: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            link_creation: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
            auth: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            redirect: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
            password_verify: Arc::new(RateLimiter::new(RateLimitConfig::new(100, 60))),
            password_verify_ip: Arc::new(RateLimiter::new(RateLimitConfig::new(2, 60))),
            contact: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
            report: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
        });
        let app = Router::new()
            .route("/:code/verify", post(|| async { "ok" }))
            .layer(middleware::from_fn_with_state(
                limiters,
                rate_limit_middleware,
            ));
        let server = axum_test::TestServer::new(app).unwrap();

        assert_eq!(
            server.post("/first/verify").await.status_code(),
            StatusCode::OK
        );
        assert_eq!(
            server.post("/second/verify").await.status_code(),
            StatusCode::OK
        );
        assert_eq!(
            server.post("/third/verify").await.status_code(),
            StatusCode::TOO_MANY_REQUESTS,
            "different codes must still consume one shared per-IP bcrypt budget"
        );
    }

    /// `/%61bc/verify` reaches the handler as the code `abc`, so it has to spend
    /// the same per-code budget as `/abc/verify`. Keyed on the raw path it got a
    /// fresh bucket per spelling, and the 5-a-minute guess limit became the much
    /// larger per-IP one.
    #[tokio::test]
    async fn password_code_budget_is_shared_by_every_spelling_of_the_code() {
        use axum::{Router, middleware, routing::post};

        let limiters = Arc::new(RateLimiters {
            per_second: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
            general: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            link_creation: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
            auth: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            redirect: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
            password_verify: Arc::new(RateLimiter::new(RateLimitConfig::new(2, 60))),
            password_verify_ip: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            contact: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
            report: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
        });
        let app = Router::new()
            .route("/:code/verify", post(|| async { "ok" }))
            .layer(middleware::from_fn_with_state(
                limiters,
                rate_limit_middleware,
            ));
        let server = axum_test::TestServer::new(app).unwrap();

        assert_eq!(
            server.post("/abcde/verify").await.status_code(),
            StatusCode::OK
        );
        assert_eq!(
            server.post("/%61bcde/verify").await.status_code(),
            StatusCode::OK
        );
        for spelling in [
            "/abcde/verify",
            "/a%62cde/verify",
            "/%61%62%63%64%65/verify",
        ] {
            assert_eq!(
                server.post(spelling).await.status_code(),
                StatusCode::TOO_MANY_REQUESTS,
                "{spelling} must share the budget of /abcde/verify"
            );
        }

        // Control: a different link keeps its own budget.
        assert_eq!(
            server.post("/vwxyz/verify").await.status_code(),
            StatusCode::OK
        );
    }

    #[test]
    fn route_code_is_the_decoded_first_segment() {
        assert_eq!(route_code("/abc/verify"), "abc");
        assert_eq!(route_code("/%61bc/verify"), "abc");
        assert_eq!(route_code("/a%2Fb/verify"), "a/b");
        // Decoded once, like the extractor: %2561 is the literal text %61.
        assert_eq!(route_code("/%2561/verify"), "%61");
        assert_eq!(route_code("/"), "unknown");
        // Not UTF-8 once decoded: keep the raw text rather than panic.
        assert_eq!(route_code("/%ff/verify"), "%ff");
    }

    fn generous_limiters(auth: RateLimiter) -> Arc<RateLimiters> {
        Arc::new(RateLimiters {
            per_second: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
            general: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            link_creation: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
            auth: Arc::new(auth),
            redirect: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
            password_verify: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            password_verify_ip: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
            contact: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
            report: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
        })
    }

    /// Opening a short link spends the redirect budget only: not the
    /// per-second gate, the general budget or (for a code that starts with
    /// "auth") the sign-in budget. Visitors behind one address would otherwise
    /// be refused after a few clicks.
    #[tokio::test]
    async fn opening_a_short_link_spends_only_the_redirect_budget() {
        use axum::{Router, middleware, routing::any};

        let limiter = |max| Arc::new(RateLimiter::new(RateLimitConfig::new(max, 60)));
        let limiters = Arc::new(RateLimiters {
            per_second: limiter(2),
            general: limiter(3),
            auth: limiter(2),
            redirect: limiter(11),
            ..Default::default()
        });
        let app =
            Router::new()
                .fallback(any(|| async { "ok" }))
                .layer(middleware::from_fn_with_state(
                    limiters,
                    rate_limit_middleware,
                ));
        let server = axum_test::TestServer::new(app).unwrap();

        for path in ["/report", "/auth-sale"] {
            for click in 1..=5 {
                let res = server.get(path).await;
                assert_eq!(res.status_code(), 200, "click {click} of {path}");
            }
        }
        for (request, expected) in [(1, 200), (2, 200), (3, 429)] {
            let res = server.get("/links").await;
            assert_eq!(res.status_code(), expected, "API request {request}");
        }
        assert_eq!(server.get("/report").await.status_code(), 200);
        assert_eq!(
            server.get("/auth-sale").await.status_code(),
            429,
            "the twelfth click is past the redirect budget"
        );
    }

    /// Reading the signed-in user's own data must not spend the sign-in budget:
    /// every page load reads /auth/me and /auth/settings, and those used to lock
    /// the user out of POST /auth/login after a few views.
    #[tokio::test]
    async fn auth_reads_do_not_spend_the_sign_in_budget() {
        use axum::{
            Router, middleware,
            routing::{get, post},
        };

        let limiters = generous_limiters(RateLimiter::new(RateLimitConfig::new(2, 60)));
        let app = Router::new()
            .route("/auth/me", get(|| async { "me" }))
            .route("/auth/settings", get(|| async { "settings" }))
            .route("/auth/login", post(|| async { "login" }))
            .layer(middleware::from_fn_with_state(
                limiters,
                rate_limit_middleware,
            ));
        let server = axum_test::TestServer::new(app).unwrap();

        for _ in 0..5 {
            assert_eq!(server.get("/auth/me").await.status_code(), StatusCode::OK);
            assert_eq!(
                server.get("/auth/settings").await.status_code(),
                StatusCode::OK
            );
        }
        assert_eq!(
            server.post("/auth/login").await.status_code(),
            StatusCode::OK
        );
        assert_eq!(
            server.post("/auth/login").await.status_code(),
            StatusCode::OK
        );
        let limited = server.post("/auth/login").await;
        assert_eq!(
            limited.status_code(),
            StatusCode::TOO_MANY_REQUESTS,
            "credential POSTs keep the strict budget"
        );
    }

    /// A limited response never tells the client to retry after 0 seconds:
    /// the remaining window is rounded up, not truncated.
    #[test]
    fn retry_after_rounds_up_to_the_next_second() {
        let limiter = RateLimiter::new(RateLimitConfig::new(1, 1));
        assert!(matches!(
            limiter.check("k"),
            RateLimitResult::Allowed { .. }
        ));
        match limiter.check("k") {
            RateLimitResult::Limited {
                retry_after_secs, ..
            } => assert_eq!(retry_after_secs, 1, "a sub-second remainder is one second"),
            other => panic!("second request in a 1/s window must be limited: {other:?}"),
        }
    }

    mod client_ip_resolution {
        use super::*;
        use axum::http::{HeaderMap, HeaderName, HeaderValue};

        fn cfg(trust: bool, header: Option<&str>, hops: usize) -> ClientIpConfig {
            ClientIpConfig {
                trust_proxy_headers: trust,
                real_ip_header: header.map(str::to_string),
                trusted_proxy_hops: hops,
            }
        }

        fn headers_of(pairs: &[(&str, &str)]) -> HeaderMap {
            let mut map = HeaderMap::new();
            for (name, value) in pairs {
                map.append(
                    name.parse::<HeaderName>().unwrap(),
                    HeaderValue::from_str(value).unwrap(),
                );
            }
            map
        }

        #[test]
        fn trust_off_ignores_all_headers() {
            let headers = headers_of(&[
                ("cf-connecting-ip", "203.0.113.7"),
                ("x-forwarded-for", "203.0.113.7"),
                ("x-real-ip", "203.0.113.7"),
            ]);
            assert_eq!(
                client_ip_with(&headers, &cfg(false, Some("cf-connecting-ip"), 0)),
                None
            );
        }

        #[test]
        fn real_ip_header_wins_over_forged_xff() {
            let headers = headers_of(&[
                ("cf-connecting-ip", "203.0.113.7"),
                ("x-forwarded-for", "6.6.6.6, 203.0.113.7"),
            ]);
            assert_eq!(
                client_ip_with(&headers, &cfg(true, Some("cf-connecting-ip"), 0)),
                Some("203.0.113.7".to_string())
            );
        }

        #[test]
        fn xff_fallback_uses_rightmost_not_first() {
            let headers = headers_of(&[("x-forwarded-for", "6.6.6.6, 203.0.113.7")]);
            assert_eq!(
                client_ip_with(&headers, &cfg(true, Some("cf-connecting-ip"), 0)),
                Some("203.0.113.7".to_string())
            );
        }

        #[test]
        fn trusted_proxy_hops_skip_trailing_proxy_entries() {
            let headers = headers_of(&[("x-forwarded-for", "6.6.6.6, 203.0.113.7, 10.0.0.2")]);
            assert_eq!(
                client_ip_with(&headers, &cfg(true, None, 1)),
                Some("203.0.113.7".to_string())
            );
        }

        #[test]
        fn hops_beyond_chain_yield_none() {
            let headers = headers_of(&[("x-forwarded-for", "203.0.113.7")]);
            assert_eq!(client_ip_with(&headers, &cfg(true, None, 5)), None);
        }

        #[test]
        fn real_ip_header_none_disables_the_header_and_never_trusts_a_spoof() {
            // Unset keeps the Cloudflare default.
            assert_eq!(
                parse_real_ip_header(None).as_deref(),
                Some("cf-connecting-ip")
            );
            // `none` (any case, padded) and an empty value turn it off.
            for off in ["none", "NONE", " None ", "", "  "] {
                assert_eq!(parse_real_ip_header(Some(off)), None, "{off:?}");
            }
            assert_eq!(
                parse_real_ip_header(Some(" X-Real-IP ")).as_deref(),
                Some("x-real-ip")
            );

            // With it off, a client-chosen CF-Connecting-IP is ignored and the
            // right-most X-Forwarded-For entry (the proxy's own) decides.
            let headers = headers_of(&[
                ("cf-connecting-ip", "6.6.6.6"),
                ("x-forwarded-for", "6.6.6.6, 203.0.113.7"),
            ]);
            let config = cfg(true, parse_real_ip_header(Some("none")).as_deref(), 0);
            assert_eq!(
                client_ip_with(&headers, &config),
                Some("203.0.113.7".to_string())
            );
        }

        #[test]
        fn x_real_ip_is_not_implicitly_trusted() {
            let headers = headers_of(&[("x-real-ip", "203.0.113.7")]);
            assert_eq!(
                client_ip_with(&headers, &cfg(true, Some("cf-connecting-ip"), 0)),
                None
            );
        }

        #[test]
        fn real_ip_header_is_configurable() {
            let headers = headers_of(&[("x-real-ip", "203.0.113.7")]);
            assert_eq!(
                client_ip_with(&headers, &cfg(true, Some("x-real-ip"), 0)),
                Some("203.0.113.7".to_string())
            );
        }

        /// What the README tells a self-hoster behind a proxy of their own. The
        /// API host reaches the backend straight from that proxy; short links on
        /// the site host pass through the bundled nginx too, which overwrites
        /// `X-Real-IP` with its peer (the proxy), appends that peer to
        /// `X-Forwarded-For` and leaves every other header alone.
        #[test]
        fn behind_an_own_proxy_only_a_dedicated_header_gives_the_visitor_on_both_paths() {
            const VISITOR: &str = "203.0.113.7";
            const PROXY: &str = "172.18.0.9";
            let api = headers_of(&[
                ("x-client-ip", VISITOR),
                ("x-real-ip", VISITOR),
                ("x-forwarded-for", VISITOR),
            ]);
            let through_nginx = headers_of(&[
                ("x-client-ip", VISITOR),
                ("x-real-ip", PROXY),
                ("x-forwarded-for", "203.0.113.7, 172.18.0.9"),
            ]);
            let seen = |setting: &str, hops: usize| {
                let config = cfg(true, parse_real_ip_header(Some(setting)).as_deref(), hops);
                [&api, &through_nginx].map(|headers| client_ip_with(headers, &config))
            };
            let both = |api: Option<&str>, nginx: Option<&str>| {
                [api.map(str::to_string), nginx.map(str::to_string)]
            };

            assert_eq!(seen("X-Client-IP", 0), both(Some(VISITOR), Some(VISITOR)));
            assert_eq!(seen("x-real-ip", 0), both(Some(VISITOR), Some(PROXY)));
            // No hop count fits both paths either.
            assert_eq!(seen("none", 0), both(Some(VISITOR), Some(PROXY)));
            assert_eq!(seen("none", 1), both(None, Some(VISITOR)));
        }

        #[test]
        fn malformed_values_resolve_to_none_without_panicking() {
            for value in ["", "not-an-ip", "  ,  ,", "999.999.999.999", "1.2.3.4;evil"] {
                let headers =
                    headers_of(&[("cf-connecting-ip", value), ("x-forwarded-for", value)]);
                assert_eq!(
                    client_ip_with(&headers, &cfg(true, Some("cf-connecting-ip"), 0)),
                    None,
                    "value {value:?} must be rejected"
                );
            }

            // Non-UTF-8 header bytes must be skipped, not panic.
            let mut headers = HeaderMap::new();
            headers.append(
                "x-forwarded-for",
                HeaderValue::from_bytes(&[0xff, 0xfe]).unwrap(),
            );
            assert_eq!(client_ip_with(&headers, &cfg(true, None, 0)), None);
        }

        #[test]
        fn multiple_xff_header_lines_use_the_last_appended_token() {
            // Attacker sends their own XFF line; the trusted proxy appends a
            // second one. Wire order is preserved by HeaderMap::append.
            let headers = headers_of(&[
                ("x-forwarded-for", "6.6.6.6, 7.7.7.7"),
                ("x-forwarded-for", "203.0.113.7"),
            ]);
            assert_eq!(
                client_ip_with(&headers, &cfg(true, None, 0)),
                Some("203.0.113.7".to_string())
            );
        }

        #[test]
        fn ipv6_is_canonicalized_for_stable_bucket_keys() {
            let headers = headers_of(&[("cf-connecting-ip", "2001:DB8:0:0:0:0:0:1")]);
            assert_eq!(
                client_ip_with(&headers, &cfg(true, Some("cf-connecting-ip"), 0)),
                Some("2001:db8::1".to_string())
            );
        }
    }

    #[test]
    fn ipv6_rate_limit_bucket_is_the_slash_64_prefix() {
        assert_eq!(
            rate_limit_bucket("2001:db8:1:2::1"),
            rate_limit_bucket("2001:db8:1:2::ffff")
        );
        assert_eq!(rate_limit_bucket("2001:db8:1:2::1"), "2001:db8:1:2::");
        assert_ne!(
            rate_limit_bucket("2001:db8:1:2::1"),
            rate_limit_bucket("2001:db8:1:3::1")
        );
        assert_eq!(rate_limit_bucket("203.0.113.7"), "203.0.113.7");
        assert_eq!(
            rate_limit_bucket("::ffff:203.0.113.7"),
            rate_limit_bucket("203.0.113.7")
        );
    }

    /// Black-box regression tests for the client identity used by the rate
    /// limiter behind the production proxy chain (Cloudflare -> nginx ->
    /// backend, or Cloudflare tunnel -> backend directly for l.opn.onl).
    ///
    /// The tests simulate what the trusted edge actually delivers: Cloudflare
    /// sets `CF-Connecting-IP` authoritatively and *appends* the real client
    /// IP to any `X-Forwarded-For` the client sent. Everything to the left of
    /// that appended token — and any extra headers like `X-Real-IP` on the
    /// direct tunnel path — is attacker-controlled.
    mod client_identity {
        use super::*;
        use axum::{Router, middleware, routing::post};

        async fn spawn_test_server() -> SocketAddr {
            // Matches the production deployment: proxy headers are trusted.
            // REAL_IP_HEADER is left unset so the cf-connecting-ip default
            // applies.
            set_env("TRUST_PROXY_HEADERS", "true");

            let limiters = Arc::new(RateLimiters {
                per_second: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
                general: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
                link_creation: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
                // Tight budget so the tests exhaust it quickly: 2 per minute.
                auth: Arc::new(RateLimiter::new(RateLimitConfig::new(2, 60))),
                redirect: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 1))),
                password_verify: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
                password_verify_ip: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 60))),
                contact: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
                report: Arc::new(RateLimiter::new(RateLimitConfig::new(10_000, 3600))),
            });

            let app = Router::new()
                .route("/auth/login", post(|| async { "ok" }))
                .layer(middleware::from_fn_with_state(
                    limiters,
                    rate_limit_middleware,
                ));

            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            tokio::spawn(async move {
                axum::serve(
                    listener,
                    app.into_make_service_with_connect_info::<SocketAddr>(),
                )
                .await
                .unwrap();
            });
            addr
        }

        #[tokio::test]
        async fn spoofed_forwarding_headers_do_not_change_bucket() {
            let addr = spawn_test_server().await;
            let client = reqwest::Client::new();

            // One real client (203.0.113.7) sends a different forged XFF
            // prefix and X-Real-IP on every request. All four requests must
            // land in the same bucket: 2 allowed, then 429.
            for i in 0..4u16 {
                let forged = format!("{}.{}.{}.{}", i + 1, i + 2, i + 3, i + 4);
                let res = client
                    .post(format!("http://{addr}/auth/login"))
                    .header("cf-connecting-ip", "203.0.113.7")
                    .header("x-forwarded-for", format!("{forged}, 203.0.113.7"))
                    .header("x-real-ip", forged.clone())
                    .send()
                    .await
                    .unwrap();
                if i < 2 {
                    assert_eq!(res.status().as_u16(), 200, "request {i} should be allowed");
                } else {
                    assert_eq!(
                        res.status().as_u16(),
                        429,
                        "request {i}: a forged X-Forwarded-For/X-Real-IP must not move the client to a fresh bucket"
                    );
                }
            }
        }

        #[tokio::test]
        async fn distinct_clients_get_distinct_buckets() {
            let addr = spawn_test_server().await;
            let client = reqwest::Client::new();

            // Two different real clients behind the same proxy chain. Both
            // happen to send the same (forged) XFF prefix; they must still
            // get independent budgets.
            for real in ["203.0.113.10", "203.0.113.11"] {
                for i in 0..2 {
                    let res = client
                        .post(format!("http://{addr}/auth/login"))
                        .header("cf-connecting-ip", real)
                        .header("x-forwarded-for", format!("9.9.9.9, {real}"))
                        .send()
                        .await
                        .unwrap();
                    assert_eq!(
                        res.status().as_u16(),
                        200,
                        "client {real} request {i} must not share a bucket with the other client"
                    );
                }
            }

            // The first client's budget is genuinely spent.
            let res = client
                .post(format!("http://{addr}/auth/login"))
                .header("cf-connecting-ip", "203.0.113.10")
                .header("x-forwarded-for", "9.9.9.9, 203.0.113.10")
                .send()
                .await
                .unwrap();
            assert_eq!(res.status().as_u16(), 429);
        }

        /// A handler that keeps a budget of its own (outgoing mail) reads the
        /// key the middleware stored, so it charges the same client the rate
        /// limiter charged: the trusted header first, the socket peer when
        /// there is none, never a forwarding header the client could forge.
        #[tokio::test]
        async fn handlers_see_the_client_key_the_limiter_used() {
            use axum::Extension;
            set_env("TRUST_PROXY_HEADERS", "true");

            let limiters = generous_limiters(RateLimiter::new(RateLimitConfig::new(10_000, 60)));
            let app = Router::new()
                .route(
                    "/auth/login",
                    post(|Extension(key): Extension<ClientKey>| async move { key.0 }),
                )
                .layer(middleware::from_fn_with_state(
                    limiters,
                    rate_limit_middleware,
                ));
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            tokio::spawn(async move {
                axum::serve(
                    listener,
                    app.into_make_service_with_connect_info::<SocketAddr>(),
                )
                .await
                .unwrap();
            });
            let client = reqwest::Client::new();
            let key_for = |headers: Vec<(&'static str, &'static str)>| {
                let client = client.clone();
                async move {
                    let mut request = client.post(format!("http://{addr}/auth/login"));
                    for (name, value) in headers {
                        request = request.header(name, value);
                    }
                    request.send().await.unwrap().text().await.unwrap()
                }
            };

            assert_eq!(
                key_for(vec![
                    ("cf-connecting-ip", "203.0.113.7"),
                    ("x-forwarded-for", "9.9.9.9, 203.0.113.7"),
                    ("x-real-ip", "9.9.9.9"),
                ])
                .await,
                "203.0.113.7",
                "the trusted header decides, forged forwarding headers do not"
            );
            assert_eq!(
                key_for(vec![("cf-connecting-ip", "2001:db8:1:2::9")]).await,
                "2001:db8:1:2::",
                "IPv6 clients are keyed by their /64, like the limiter"
            );
            assert_eq!(
                key_for(vec![]).await,
                "127.0.0.1",
                "with no trusted header the socket peer is the client"
            );
        }

        #[tokio::test]
        async fn ipv6_interface_ids_in_one_slash_64_share_auth_bucket() {
            let addr = spawn_test_server().await;
            let client = reqwest::Client::new();

            for i in 1..=4u16 {
                let res = client
                    .post(format!("http://{addr}/auth/login"))
                    .header("cf-connecting-ip", format!("2001:db8:1:2::{i}"))
                    .send()
                    .await
                    .unwrap();
                if i <= 2 {
                    assert_eq!(res.status().as_u16(), 200, "request {i} should be allowed");
                } else {
                    assert_eq!(
                        res.status().as_u16(),
                        429,
                        "request {i}: rotating IPv6 interface IDs in one /64 must share the auth bucket"
                    );
                }
            }
        }
    }
}
