//! Library target for the opn.onl backend.
//!
//! Everything the binary (`src/main.rs`) wires together lives here so that
//! integration tests in `tests/` can import the real router, state, and
//! handlers instead of stubbing them. `build_router` must stay byte-for-byte
//! equivalent to what the binary serves: same routes, same middleware order
//! (read-only API keys → https_redirect → rate limit → CORS → tracing →
//! security headers).

pub mod entity;
pub mod handlers;
pub mod openapi;
pub mod utils;

use axum::{
    Router,
    body::Body,
    http::Request,
    middleware,
    response::{IntoResponse, Redirect},
    routing::{delete, get, post, put},
};
use sea_orm::DatabaseConnection;
use std::sync::Arc;
use tower_http::cors::{AllowHeaders, AllowOrigin, Any, CorsLayer};
use tower_http::trace::TraceLayer;

use handlers::websocket::WsState;
use utils::cache::RedisCache;
use utils::env::{env_flag, normalize_public_base};
use utils::rate_limiter::{RateLimiters, rate_limit_middleware};
use utils::{BackupService, ClickBuffer, EmailService};

#[derive(Clone)]
pub struct AppState {
    pub db: DatabaseConnection,
    pub ws_state: Option<Arc<WsState>>,
    pub redis_cache: Option<Arc<RedisCache>>,
    pub email_service: Option<Arc<EmailService>>,
    pub click_buffer: Arc<ClickBuffer>,
    pub backup: Arc<BackupService>,
    /// Shared rate limiters. The same instance backs both the global rate-limit
    /// middleware and in-handler checks (e.g. the redirect password path), so a
    /// handler that classifies differently than the middleware can still enforce
    /// the right limiter.
    pub rate_limiters: Arc<RateLimiters>,
    /// `REQUIRE_EMAIL_VERIFICATION`, read once at startup. Default true, which
    /// is the hosted behaviour. A self-hosted instance with no SMTP sets it
    /// false; guards go through [`handlers::verification_satisfied`] so they
    /// cannot forget the switch. The stored `email_verified` column is not it.
    pub require_email_verification: bool,
}

impl AppState {
    /// Minimal state for integration tests: no Redis, email, or WebSocket
    /// fan-out; a real ClickBuffer (without the background flush task) and an
    /// unconfigured BackupService.
    pub async fn for_tests(db: DatabaseConnection) -> Self {
        Self {
            db,
            ws_state: None,
            redis_cache: None,
            email_service: None,
            click_buffer: Arc::new(ClickBuffer::new()),
            backup: Arc::new(BackupService::new().await),
            rate_limiters: Arc::new(RateLimiters::new()),
            // Not the process environment: tests run in parallel, and a
            // developer's `.env` must not flip the suite. Production reads the
            // variable once in `main`.
            require_email_verification: true,
        }
    }
}

/// True when no account can ever become verified: the requirement is on and
/// SMTP is not configured. `main` logs that once at startup.
pub fn accounts_cannot_be_verified(
    require_email_verification: bool,
    email_configured: bool,
) -> bool {
    require_email_verification && !email_configured
}

pub fn warn_accounts_cannot_be_verified(require_email_verification: bool, email_configured: bool) {
    if accounts_cannot_be_verified(require_email_verification, email_configured) {
        tracing::warn!(
            "accounts cannot be verified; set REQUIRE_EMAIL_VERIFICATION=false or configure SMTP"
        );
    }
}

/// Middleware to redirect HTTP to HTTPS in production
pub async fn https_redirect(req: Request<Body>, next: axum::middleware::Next) -> impl IntoResponse {
    if !env_flag("FORCE_HTTPS", false) {
        return next.run(req).await;
    }

    // The container health probe asks over plain HTTP from inside the compose
    // network, with no proxy in front to set X-Forwarded-Proto. Redirecting it
    // answers 308, which `curl -f` counts as success, so the probe would stay
    // green with the database down. The endpoint is read-only and its reply is
    // the same one a TLS-terminated caller gets.
    if req.uri().path() == "/health" {
        return next.run(req).await;
    }

    // Check X-Forwarded-Proto header (set by reverse proxy)
    let is_https = req
        .headers()
        .get("x-forwarded-proto")
        .and_then(|h| h.to_str().ok())
        .map(|proto| proto == "https")
        .unwrap_or(false);

    if is_https {
        next.run(req).await
    } else {
        let request_host = req.headers().get("host").and_then(|h| h.to_str().ok());
        let host = https_redirect_host(
            std::env::var("BASE_URL").ok().as_deref(),
            std::env::var("FRONTEND_URL").ok().as_deref(),
            request_host,
        );
        let path = req
            .uri()
            .path_and_query()
            .map(|pq| pq.as_str())
            .unwrap_or("/");
        let redirect_url = format!("https://{host}{path}");

        Redirect::permanent(&redirect_url).into_response()
    }
}

/// Host for a FORCE_HTTPS `Location`. Prefer `BASE_URL`, then `FRONTEND_URL`,
/// so a client-supplied Host cannot mint `https://evil.example/...`. Fall back
/// to the request Host only when neither public URL is set, so a self-hoster
/// with neither configured still gets a working redirect.
pub fn https_redirect_host(
    base_url: Option<&str>,
    frontend_url: Option<&str>,
    request_host: Option<&str>,
) -> String {
    for candidate in [base_url, frontend_url].into_iter().flatten() {
        if let Some(host) = host_from_public_url(candidate) {
            return host;
        }
    }
    request_host
        .map(str::trim)
        .filter(|h| !h.is_empty())
        .unwrap_or("localhost")
        .to_string()
}

fn host_from_public_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    if trimmed.is_empty() {
        return None;
    }
    let with_scheme = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    with_scheme
        .parse::<axum::http::Uri>()
        .ok()
        .and_then(|u| u.authority().map(|a| a.as_str().to_string()))
}

/// Ensure at least one admin who can sign in exists in the system
/// If there is none, promote the first enabled user to admin
pub async fn ensure_admin_exists(db: &DatabaseConnection) {
    use entity::users;
    use sea_orm::{
        ActiveModelTrait, ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder, Set,
    };

    tracing::info!("Checking for admin users...");

    // Count total users first
    let total_users = match users::Entity::find()
        .filter(users::Column::DeletedAt.is_null())
        .count(db)
        .await
    {
        Ok(count) => count,
        Err(e) => {
            tracing::error!("✗ Could not count the users, admin check skipped: {}", e);
            return;
        }
    };

    tracing::info!("Total users in system: {}", total_users);

    if total_users == 0 {
        tracing::info!("No users in the system yet - first registered user will be admin");
        return;
    }

    // Check if any admin can sign in. A disabled admin is not one: an instance
    // whose only admin was disabled would otherwise never get another.
    let admin_count = match users::Entity::find()
        .filter(users::Column::IsAdmin.eq(true))
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_null())
        .count(db)
        .await
    {
        Ok(count) => count,
        // Not zero: promoting somebody on it would make an ordinary account an
        // admin for good. An instance that really has none gets one at the
        // next start.
        Err(e) => {
            tracing::error!(
                "✗ Could not count the admins, nobody was promoted. Restart to check again: {}",
                e
            );
            return;
        }
    };

    tracing::info!("Current admin count: {}", admin_count);

    if admin_count > 0 {
        tracing::info!(
            "✓ Found {} admin(s) in the system - no action needed",
            admin_count
        );
        return;
    }

    tracing::warn!("⚠ No admin users found! Promoting first user to admin...");

    // The oldest account that can actually sign in. A disabled account promoted
    // here would leave the instance exactly as admin-less as before.
    let first_user_result = users::Entity::find()
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_null())
        .order_by_asc(users::Column::Id)
        .one(db)
        .await;

    match first_user_result {
        Ok(Some(user)) => {
            let user_id = user.id;
            tracing::info!(
                "Found first user: ID {} (is_admin: {})",
                user_id,
                user.is_admin
            );

            if user.is_admin {
                tracing::info!("User is already admin - count query may have had an issue");
                return;
            }

            let mut active_user: users::ActiveModel = user.into();
            active_user.is_admin = Set(true);

            match active_user.update(db).await {
                Ok(_) => {
                    tracing::info!("✓ Successfully promoted user {} to admin", user_id);

                    // Verify the update worked
                    if let Ok(Some(verify)) = users::Entity::find_by_id(user_id).one(db).await {
                        if verify.is_admin {
                            tracing::info!("✓ Verified: user {} is now admin", user_id);
                        } else {
                            tracing::error!(
                                "✗ Verification failed: user {} is still not admin!",
                                user_id
                            );
                        }
                    }
                }
                Err(e) => {
                    tracing::error!("✗ Failed to promote user {} to admin: {}", user_id, e);
                }
            }
        }
        Ok(None) => {
            tracing::warn!(
                "No enabled user to promote among {} live users; every account is disabled",
                total_users
            );
        }
        Err(e) => {
            tracing::error!("✗ Database error while finding first user: {}", e);
        }
    }
}

/// Warn at startup if live accounts share an email address that differs only by
/// letter case or domain encoding. The migration that folded addresses leaves
/// such accounts alone (merging them is the operator's call), so they can
/// outlive it. Only the number is logged, never the addresses.
pub async fn warn_on_email_case_collisions(db: &DatabaseConnection) {
    match utils::email_domain_policy::count_email_case_collisions(db).await {
        Ok(0) => {}
        Ok(groups) => tracing::warn!(
            groups,
            "{groups} email address(es) are registered to more than one live account under \
             spellings that differ only by letter case or domain encoding; sign-in uses the \
             exact-spelling match, otherwise the oldest account. Search the admin user list \
             for the address to resolve them"
        ),
        Err(e) => tracing::error!("Failed to check for email case collisions: {}", e),
    }
}

/// Build the CORS layer. Restricts allowed origins to the configured
/// FRONTEND_URL / BASE_URL; only falls back to permissive `Any` when neither is
/// set (local development), since allowing any origin in production lets any
/// site call authenticated and server-side-fetch endpoints cross-origin.
pub fn build_cors() -> CorsLayer {
    use axum::http::HeaderValue;
    let mut origins: Vec<HeaderValue> = Vec::new();
    for var in ["FRONTEND_URL", "BASE_URL"] {
        if let Ok(val) = std::env::var(var)
            && let Some(trimmed) = normalize_public_base(&val)
            && let Ok(hv) = trimmed.parse::<HeaderValue>()
            && !origins.contains(&hv)
        {
            origins.push(hv);
        }
    }

    // `Access-Control-Allow-Headers: *` does not cover `Authorization` under the
    // Fetch spec (current engines tolerate it; the spec says they need not), so
    // echo the headers a preflight asks for instead. And expose the headers the
    // app reads: on the split-origin deployment the app is cross-origin to the
    // API, and without this the browser hides Retry-After (and the
    // X-Total-Count its link lists page by) from it.
    let layer = CorsLayer::new()
        .allow_methods(Any)
        .allow_headers(AllowHeaders::mirror_request())
        .expose_headers([
            axum::http::header::RETRY_AFTER,
            axum::http::HeaderName::from_static("x-ratelimit-limit"),
            axum::http::HeaderName::from_static("x-ratelimit-remaining"),
            handlers::links::X_TOTAL_COUNT,
        ]);
    if origins.is_empty() {
        tracing::warn!(
            "CORS: FRONTEND_URL/BASE_URL not set - allowing any origin (development mode)"
        );
        layer.allow_origin(Any)
    } else {
        tracing::info!("CORS: restricting allowed origins to {:?}", origins);
        layer.allow_origin(AllowOrigin::list(origins))
    }
}

/// How long `/health` waits for Redis to answer a PING. The container probe
/// runs every few seconds with its own timeout, so a stuck Redis must not
/// stall the answer for longer than this.
const HEALTH_REDIS_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(500);

/// Health check endpoint.
///
/// The database is the only hard dependency: unreachable, the answer is 503
/// `unhealthy`. Redis, e-mail and backups are optional, so none of them can
/// fail the probe. A configured Redis that does not answer a PING shows as
/// `"redis": "disconnected"` and turns `status` into `degraded`, still 200:
/// redirects keep working from the database, while edits that must clear a
/// cached redirect fail until Redis is back, which is worth seeing.
pub async fn health_check(
    axum::extract::State(state): axum::extract::State<AppState>,
) -> axum::response::Response {
    use axum::http::StatusCode;

    // Check database connection
    let db_ok = sea_orm::DbConn::ping(&state.db).await.is_ok();

    if db_ok {
        let email_configured = state
            .email_service
            .as_ref()
            .is_some_and(|e| e.is_configured());
        let backup_configured = state.backup.is_configured();
        let redis = match &state.redis_cache {
            None => "disabled",
            Some(cache) if cache.ping(HEALTH_REDIS_TIMEOUT).await => "connected",
            Some(_) => "disconnected",
        };
        let status = serde_json::json!({
            "status": if redis == "disconnected" { "degraded" } else { "healthy" },
            // Which release is serving, so a deploy can be checked from outside.
            "version": env!("CARGO_PKG_VERSION"),
            "database": "connected",
            "redis": redis,
            "email": if email_configured { "configured" } else { "disabled" },
            "backup": if backup_configured { "configured" } else { "disabled" }
        });
        (StatusCode::OK, axum::Json(status)).into_response()
    } else {
        let status = serde_json::json!({
            "status": "unhealthy",
            "database": "disconnected"
        });
        (StatusCode::SERVICE_UNAVAILABLE, axum::Json(status)).into_response()
    }
}

/// Build the complete application router — the single source of truth for
/// routes and middleware, shared by the binary and the integration tests.
///
/// Middleware order (outermost last): with_state → read-only API keys →
/// https_redirect → rate limit → CORS → tracing → security headers. Do not
/// reorder the existing layers.
///
/// The read-only check is the innermost layer, after rate limiting and the
/// HTTPS redirect. A refused write still spends its rate-limit budget, and a
/// request that is about to be redirected does not look the key up. It queries
/// the database only for a non-GET/HEAD/OPTIONS request whose bearer token is
/// an `opn_` key; reads, JWTs and anonymous calls do not.
pub fn build_router(app_state: AppState) -> Router {
    // Rate limiters live for as long as the router; the cleanup task holds its
    // own Arc and just prunes stale entries every 5 minutes. Shared with handlers
    // via AppState so in-handler checks hit the same limiter instances.
    let rate_limiters = app_state.rate_limiters.clone();
    RateLimiters::spawn_cleanup_task(rate_limiters.clone());
    // The scope check needs the database. Captured here so the layer can sit
    // inside `with_state` without taking the state the router owns.
    let api_key_scope_state = app_state.clone();

    Router::new()
        // API Documentation (includes /api-docs/openapi.json and /swagger-ui)
        .merge(openapi::swagger_routes())
        // Authentication routes
        .route("/auth/register", post(handlers::auth::register))
        .route("/auth/login", post(handlers::auth::login))
        .route("/auth/verify-email", post(handlers::auth::verify_email))
        .route(
            "/auth/resend-verification",
            post(handlers::auth::resend_verification),
        )
        .route(
            "/auth/forgot-password",
            post(handlers::auth::forgot_password),
        )
        .route("/auth/reset-password", post(handlers::auth::reset_password))
        .route(
            "/auth/change-password",
            post(handlers::auth::change_password),
        )
        .route("/auth/delete-account", post(handlers::auth::delete_account))
        .route("/auth/settings", get(handlers::auth::get_app_settings))
        .route("/auth/me", get(handlers::auth::get_current_user))
        .route("/auth/profile", put(handlers::auth::update_profile))
        .route("/auth/bio", put(handlers::bio::update_bio_settings))
        .route("/auth/bio/order", put(handlers::bio::update_bio_order))
        .route(
            "/auth/api-keys",
            get(handlers::api_keys::list_api_keys).post(handlers::api_keys::create_api_key),
        )
        .route(
            "/auth/api-keys/:id",
            delete(handlers::api_keys::delete_api_key),
        )
        .route(
            "/auth/passkey/register/start",
            post(handlers::passkeys::register_start),
        )
        .route(
            "/auth/passkey/register/finish",
            post(handlers::passkeys::register_finish),
        )
        .route(
            "/auth/passkey/login/start",
            post(handlers::passkeys::login_start),
        )
        .route(
            "/auth/passkey/login/finish",
            post(handlers::passkeys::login_finish),
        )
        .route("/auth/passkeys", get(handlers::passkeys::list_passkeys))
        .route(
            "/auth/passkey/delete",
            post(handlers::passkeys::delete_passkey),
        )
        .route(
            "/auth/passkey/rename",
            post(handlers::passkeys::rename_passkey),
        )
        // Link routes
        .route(
            "/links",
            get(handlers::links::get_user_links).post(handlers::links::create_link),
        )
        .route("/links/bulk", post(handlers::links::bulk_create_links))
        .route(
            "/links/bulk/delete",
            post(handlers::links::bulk_delete_links),
        )
        .route(
            "/links/bulk/update",
            post(handlers::links::bulk_update_links),
        )
        .route("/links/export", get(handlers::links::export_links_csv))
        .route(
            "/links/check-code",
            get(handlers::links::check_code_availability),
        )
        .route(
            "/links/health-check",
            post(handlers::links::check_url_health),
        )
        .route("/links/build-utm", post(handlers::links::build_utm_url))
        .route("/links/sparklines", get(handlers::links::get_sparklines))
        .route(
            "/links/preview-metadata",
            post(handlers::links::get_link_preview_metadata),
        )
        .route(
            "/links/:id",
            get(handlers::links::get_link)
                .put(handlers::links::update_link)
                .delete(handlers::links::delete_link),
        )
        .route("/links/:id/qr", get(handlers::links::get_qr_code))
        .route("/links/:id/clone", post(handlers::links::clone_link))
        .route("/links/:id/pin", post(handlers::links::toggle_pin))
        .route("/links/:id/stats", get(handlers::analytics::get_link_stats))
        .route(
            "/links/:id/clicks/realtime",
            get(handlers::analytics::get_realtime_clicks),
        )
        .route(
            "/links/:id/tags",
            post(handlers::tags::add_tags_to_link).delete(handlers::tags::remove_tags_from_link),
        )
        .route(
            "/links/:id/rules",
            get(handlers::links::get_routing_rules).put(handlers::links::replace_routing_rules),
        )
        // Analytics routes
        .route(
            "/analytics/dashboard",
            get(handlers::analytics::get_dashboard_stats),
        )
        // Organization routes
        .route(
            "/orgs",
            get(handlers::organizations::get_user_organizations)
                .post(handlers::organizations::create_organization),
        )
        .route(
            "/orgs/:org_id",
            get(handlers::organizations::get_organization)
                .put(handlers::organizations::update_organization)
                .delete(handlers::organizations::delete_organization),
        )
        .route(
            "/orgs/:org_id/members",
            get(handlers::organizations::get_organization_members)
                .post(handlers::organizations::invite_member),
        )
        .route(
            "/orgs/:org_id/members/:member_id",
            put(handlers::organizations::update_member_role)
                .delete(handlers::organizations::remove_member),
        )
        .route(
            "/orgs/:org_id/leave",
            post(handlers::organizations::leave_organization),
        )
        .route(
            "/orgs/:org_id/transfer-ownership",
            post(handlers::organizations::transfer_ownership),
        )
        .route(
            "/orgs/:org_id/audit",
            get(handlers::organizations::get_audit_log),
        )
        // Folder routes
        .route(
            "/folders",
            get(handlers::folders::get_folders).post(handlers::folders::create_folder),
        )
        .route(
            "/folders/:folder_id",
            get(handlers::folders::get_folder)
                .put(handlers::folders::update_folder)
                .delete(handlers::folders::delete_folder),
        )
        .route(
            "/folders/:folder_id/links",
            get(handlers::folders::get_folder_links).post(handlers::folders::move_links_to_folder),
        )
        // Tag routes
        .route(
            "/tags",
            get(handlers::tags::get_tags).post(handlers::tags::create_tag),
        )
        .route(
            "/tags/:tag_id",
            get(handlers::tags::get_tag)
                .put(handlers::tags::update_tag)
                .delete(handlers::tags::delete_tag),
        )
        .route("/tags/:tag_id/links", get(handlers::tags::get_links_by_tag))
        // Contact form
        .route("/contact", post(handlers::contact::send_contact_message))
        // POST /report is the abuse intake. GET and HEAD still redirect: a
        // short code named "report" may already exist, and nginx proxies
        // /report here. The static route has no `{code}` param, so the
        // handler below supplies it. New aliases are rejected in validate_alias.
        .route(
            "/report",
            get(handlers::links::redirect_report_code).post(handlers::reports::submit_report),
        )
        // Admin routes (protected)
        .route("/admin/stats", get(handlers::admin::get_admin_stats))
        .route("/admin/activity", get(handlers::admin::get_admin_activity))
        .route("/admin/users", get(handlers::admin::get_all_users))
        .route(
            "/admin/users/:user_id",
            delete(handlers::admin::delete_user),
        )
        .route(
            "/admin/users/:user_id/hard",
            delete(handlers::admin::hard_delete_user),
        )
        .route(
            "/admin/users/:user_id/restore",
            post(handlers::admin::restore_user),
        )
        .route(
            "/admin/users/:user_id/enable",
            post(handlers::admin::enable_user),
        )
        .route(
            "/admin/users/:user_id/make-admin",
            post(handlers::admin::make_admin),
        )
        .route(
            "/admin/users/:user_id/remove-admin",
            post(handlers::admin::remove_admin),
        )
        .route(
            "/admin/users/:user_id/verify-email",
            post(handlers::admin::admin_verify_email),
        )
        .route("/admin/links", get(handlers::admin::get_all_links))
        .route("/admin/reports", get(handlers::admin::list_reports))
        .route(
            "/admin/reports/:id/resolve",
            post(handlers::admin::resolve_report),
        )
        .route(
            "/admin/links/bulk/delete",
            post(handlers::admin::admin_bulk_delete_links),
        )
        .route(
            "/admin/links/bulk/restore",
            post(handlers::admin::admin_bulk_restore_links),
        )
        .route(
            "/admin/links/:link_id",
            delete(handlers::admin::admin_delete_link),
        )
        .route(
            "/admin/links/:link_id/restore",
            post(handlers::admin::admin_restore_link),
        )
        .route(
            "/admin/links/:link_id/block-domain",
            post(handlers::admin::admin_block_domain_from_link),
        )
        .route("/admin/orgs", get(handlers::admin::get_all_orgs))
        .route(
            "/admin/backup",
            get(handlers::admin::list_backups).post(handlers::admin::create_backup),
        )
        .route(
            "/admin/backup/cleanup/:keep_count",
            delete(handlers::admin::cleanup_backups),
        )
        .route(
            "/admin/blocked/links",
            get(handlers::admin::get_blocked_links).post(handlers::admin::block_link),
        )
        .route(
            "/admin/blocked/links/:id",
            delete(handlers::admin::unblock_link),
        )
        .route(
            "/admin/blocked/domains",
            get(handlers::admin::get_blocked_domains).post(handlers::admin::block_domain),
        )
        .route(
            "/admin/blocked/domains/:id",
            delete(handlers::admin::unblock_domain),
        )
        .route(
            "/admin/blocked/email-domains",
            get(handlers::admin::get_blocked_email_domains)
                .post(handlers::admin::block_email_domain),
        )
        .route(
            "/admin/blocked/email-domains/:id",
            delete(handlers::admin::unblock_email_domain),
        )
        // WebSocket for real-time updates
        .route("/ws", get(handlers::websocket::ws_handler))
        .route("/sse", get(handlers::websocket::sse_handler))
        // Health check
        .route("/health", get(health_check))
        // Server-side avatar proxy so a public-bio visitor's browser never
        // connects to the (user-supplied) external avatar host directly.
        // Registered before /api/bio/:username so the static path is unambiguous.
        .route("/api/bio/avatar", get(handlers::links::proxy_bio_avatar))
        .route("/api/bio/:username", get(handlers::bio::get_public_bio))
        // Redirect route (must be last to not conflict with other routes)
        .route("/:code/verify", post(handlers::links::verify_link_password))
        .route("/:code/preview", get(handlers::links::preview_link))
        .route("/:code", get(handlers::links::redirect_link))
        // State
        .with_state(app_state)
        // Innermost on purpose: see `build_router`. A new write handler cannot
        // forget the read-only rule, because the key is refused before the handler.
        .layer(middleware::from_fn_with_state(
            api_key_scope_state,
            handlers::links::reject_read_only_api_key_writes,
        ))
        // HTTPS redirect middleware
        .layer(middleware::from_fn(https_redirect))
        // Rate limiting middleware
        .layer(middleware::from_fn_with_state(
            rate_limiters,
            rate_limit_middleware,
        ))
        // CORS (origins restricted to FRONTEND_URL/BASE_URL when configured)
        .layer(build_cors())
        // Tracing
        .layer(http_trace_layer())
        // Outermost, so 429s, CORS preflights and HTTPS redirects carry the
        // headers too.
        .layer(middleware::from_fn(security_headers))
}

/// Headers every API response carries. The frontend's nginx adds its own to
/// the pages it serves, but the API host (l.opn.onl in production) is reached
/// directly and sent none. HSTS goes only on requests that arrived over HTTPS
/// behind the proxy (`X-Forwarded-Proto: https`); a plain-HTTP self-host gets
/// no HSTS, which browsers would ignore there anyway.
pub async fn security_headers(
    req: Request<Body>,
    next: axum::middleware::Next,
) -> axum::response::Response {
    use axum::http::{HeaderValue, header};

    let over_https = req
        .headers()
        .get("x-forwarded-proto")
        .and_then(|h| h.to_str().ok())
        == Some("https");
    let mut response = next.run(req).await;
    let headers = response.headers_mut();
    headers
        .entry(header::X_CONTENT_TYPE_OPTIONS)
        .or_insert(HeaderValue::from_static("nosniff"));
    headers
        .entry(header::X_FRAME_OPTIONS)
        .or_insert(HeaderValue::from_static("DENY"));
    if over_https {
        headers
            .entry(header::STRICT_TRANSPORT_SECURITY)
            .or_insert(HeaderValue::from_static(
                "max-age=63072000; includeSubDomains",
            ));
    }
    response
}

fn http_trace_layer() -> TraceLayer<
    tower_http::classify::SharedClassifier<tower_http::classify::ServerErrorsAsFailures>,
    RedactingMakeSpan,
> {
    TraceLayer::new_for_http().make_span_with(RedactingMakeSpan)
}

/// Subscriber auth for `/ws` and `/sse` is `?token=<jwt>`. The default HTTP
/// trace span logs `request.uri()`, so the raw JWT would land in
/// `logs/opn-onl.log` at `tower_http=debug`. Redact it before the span is
/// created. Browser WebSocket clients cannot set `Authorization`, so the
/// query param itself stays supported.
#[derive(Clone, Copy, Debug)]
struct RedactingMakeSpan;

impl<B> tower_http::trace::MakeSpan<B> for RedactingMakeSpan {
    fn make_span(&mut self, request: &Request<B>) -> tracing::Span {
        tracing::debug_span!(
            "request",
            method = %request.method(),
            uri = %redact_request_uri(&request.uri().to_string()),
            version = ?request.version(),
        )
    }
}

/// Replace `token=` and `unlock=` query values so a trace/log line cannot
/// replay a session or open a password-protected link.
pub fn redact_request_uri(uri: &str) -> String {
    let parsed = match uri.parse::<axum::http::Uri>() {
        Ok(parsed) => parsed,
        Err(_) => return uri.to_string(),
    };
    let Some(query) = parsed.query() else {
        return uri.to_string();
    };
    let redacted = query
        .split('&')
        .map(|pair| match pair.split_once('=') {
            Some((key, _))
                if key.eq_ignore_ascii_case("token") || key.eq_ignore_ascii_case("unlock") =>
            {
                format!("{key}=REDACTED")
            }
            _ => pair.to_string(),
        })
        .collect::<Vec<_>>()
        .join("&");
    match (parsed.scheme_str(), parsed.authority()) {
        (Some(scheme), Some(auth)) => {
            format!("{scheme}://{auth}{}?{redacted}", parsed.path())
        }
        _ => format!("{}?{redacted}", parsed.path()),
    }
}

#[cfg(test)]
mod verification_switch_tests {
    use super::accounts_cannot_be_verified;

    #[test]
    fn only_a_required_check_without_smtp_leaves_accounts_unverifiable() {
        assert!(accounts_cannot_be_verified(true, false));
        assert!(!accounts_cannot_be_verified(true, true));
        assert!(!accounts_cannot_be_verified(false, false));
        assert!(!accounts_cannot_be_verified(false, true));
    }
}
