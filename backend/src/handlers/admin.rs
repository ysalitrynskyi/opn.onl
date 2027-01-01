use axum::{
    Json,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use chrono::{Duration, Utc};
use sea_orm::sea_query::Expr;
use sea_orm::sea_query::extension::postgres::PgExpr;
use sea_orm::*;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use utoipa::{IntoParams, ToSchema};

use super::json_error;
use crate::AppState;
use crate::entity::{
    abuse_reports, api_keys, blocked_domains, blocked_email_domains, blocked_links, click_events,
    links, org_members, organizations, passkeys, routing_rules, users,
};
use crate::utils::backup::is_automatic_backup;
use crate::utils::decode_jwt;
use crate::utils::email_domain_policy::{
    EmailDomainRejection, blocked_email_domain, count_email_case_collisions, email_domain,
    is_reserved_email_domain, normalize_email,
};
use crate::utils::time::utc_rfc3339;
use crate::utils::url_policy::{
    canonical_blocked_url, domain_matches, normalize_domain_input, normalize_hostname,
};
use crate::utils::validation::{
    MAX_IDS_PER_REQUEST, check_no_nul, ilike_pattern, validation_error_message,
};
use validator::{Validate, ValidationError};

/// A failed count or page is a 500. An empty 200 would show the admin an
/// account that has nothing, when the database could not be read.
fn list_failed(what: &str, error: DbErr) -> Response {
    tracing::error!("Failed to list {what}: {error}");
    json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error")
}

/// Clamp pagination params: 1-based page, 1..=100 per_page (default 25).
fn clamp_pagination(page: Option<u64>, per_page: Option<u64>) -> (u64, u64) {
    let page = page.unwrap_or(1).max(1);
    let per_page = per_page.unwrap_or(25).clamp(1, 100);
    (page, per_page)
}

/// Postgres `SUM(bigint)` returns `numeric`, which SeaORM will not decode as
/// `i64`. Cast so the admin aggregates keep the i64 API. A sum past 2^63-1
/// makes the CAST fail rather than wrap.
fn sum_click_count_as_bigint() -> sea_orm::sea_query::SimpleExpr {
    Expr::cust("CAST(SUM(\"click_count\") AS BIGINT)")
}

/// A `WHERE` fragment matching links whose destination is suspicious — a
/// dangerous file extension at the end of the path, a raw IPv4/bracketed IPv6
/// host, or a name reserved for tests and examples. The same three rules as
/// `url_policy::suspicion_reason`, which labels the rows. Built entirely
/// from the static extension list (no user input), so embedding it as raw SQL is injection-safe. Kept in SQL so the "suspicious
/// only" filter and the suspicious count both stay correct under pagination
/// instead of loading every row to test in Rust.
fn suspicious_sql_condition() -> Condition {
    let alt = crate::utils::url_policy::dangerous_extensions().join("|");
    // Case-insensitive: dangerous extension at the end of the PATH (after the
    // host's first '/'), trailing slashes aside, its dot plain or encoded.
    // Anchoring to the path is essential — otherwise a plain `.com` / `.run`
    // domain in the host would match. Only the last segment counts: a
    // folder called `tools.run` is not a file.
    let ext_re = format!(
        "links.original_url ~* '^https?://[^/?#]+/[^?#]*(\\.|%2e)({})(/|%2f)*([?#]|$)'",
        alt
    );
    // Case-insensitive: host is a bare IPv4 or bracketed IPv6 literal.
    let ip_re = "links.original_url ~* '^https?://([^/?#@]*@)?(\\[[0-9a-f:]+\\]|[0-9]{1,3}(\\.[0-9]{1,3}){3})([:/?#]|$)'";
    // The names of `url_policy::is_reserved_hostname`, after an optional user part.
    let reserved_re = "links.original_url ~* '^https?://([^/?#@]*@)?(([^/?#:@]+\\.)?example\\.(com|net|org)|[^/?#:@]+\\.(example|test|invalid))\\.?(:[0-9]*)?([/?#]|$)'";
    Condition::any()
        .add(Expr::cust(ext_re))
        .add(Expr::cust(ip_re))
        .add(Expr::cust(reserved_re))
}

#[derive(Serialize, ToSchema)]
pub struct AdminResponse {
    pub success: bool,
    pub message: String,
}

#[derive(Deserialize, ToSchema)]
#[allow(dead_code)]
pub struct DeleteUserRequest {
    pub user_id: i32,
    pub hard_delete: Option<bool>,
}

#[derive(Serialize, ToSchema)]
pub struct BackupResponse {
    pub success: bool,
    pub filename: Option<String>,
    pub message: String,
}

/// How often backups are taken without anyone asking, and how many the prune
/// after each one leaves. Absent from a response when scheduled backups are off.
#[derive(Serialize, ToSchema)]
pub struct BackupScheduleInfo {
    pub interval_hours: u32,
    pub keep: usize,
}

#[derive(Serialize, ToSchema)]
pub struct BackupListResponse {
    /// Automatic and manual backups together, newest first.
    pub backups: Vec<String>,
    /// The names in `backups` that the schedule took. The schedule's retention
    /// only ever deletes these.
    pub automatic: Vec<String>,
    /// `null` when scheduled backups are off (`BACKUP_INTERVAL_HOURS=0`).
    pub schedule: Option<BackupScheduleInfo>,
}

/// Check if user is admin
async fn require_admin(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<i32, (StatusCode, Json<AdminResponse>)> {
    let auth_header = headers
        .get("authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "));

    let token = auth_header.ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            Json(AdminResponse {
                success: false,
                message: "Unauthorized".to_string(),
            }),
        )
    })?;

    let claims = decode_jwt(token).map_err(|_| {
        (
            StatusCode::UNAUTHORIZED,
            Json(AdminResponse {
                success: false,
                message: "Invalid token".to_string(),
            }),
        )
    })?;

    // Check if user is admin. Exclude soft-deleted users so a deleted admin's
    // still-valid token cannot keep authorizing /admin/* actions.
    let user = users::Entity::find_by_id(claims.user_id)
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_null())
        .one(&state.db)
        .await
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Database error".to_string(),
                }),
            )
        })?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                Json(AdminResponse {
                    success: false,
                    message: "User not found".to_string(),
                }),
            )
        })?;

    // Honor JWT revocation on the admin surface too. A password change/reset
    // bumps the user's token_version to invalidate outstanding JWTs; every other
    // auth path checks this (see get_user_id_from_header). Without it a stolen or
    // pre-reset admin token would keep authorizing /admin/* actions for the full
    // token lifetime even after the admin reset their password to lock it out.
    if user.token_version != claims.token_version {
        return Err((
            StatusCode::UNAUTHORIZED,
            Json(AdminResponse {
                success: false,
                message: "Token has been revoked".to_string(),
            }),
        ));
    }

    if !user.is_admin {
        return Err((
            StatusCode::FORBIDDEN,
            Json(AdminResponse {
                success: false,
                message: "Admin access required".to_string(),
            }),
        ));
    }

    Ok(claims.user_id)
}

/// Lock every live admin row until `txn` ends, disabled admins included.
///
/// Whoever takes an admin away has to do this first, before locking any other
/// user row. The fixed order (by id) makes such requests queue rather than
/// deadlock, and the one that waited sees what the one before it left.
pub(crate) async fn lock_live_admins(
    txn: &DatabaseTransaction,
) -> Result<Vec<users::Model>, DbErr> {
    users::Entity::find()
        .filter(users::Column::IsAdmin.eq(true))
        .filter(users::Column::DeletedAt.is_null())
        .order_by_asc(users::Column::Id)
        .lock_exclusive()
        .all(txn)
        .await
}

/// [`lock_live_admins`] for an admin acting on another one. `require_admin`
/// ran before the lock, and the caller may have been removed since: two admins
/// removing each other would leave none. No handler lets an admin remove
/// themselves this way, so a caller who still is one is the one that is left.
async fn lock_admins_as(
    txn: &DatabaseTransaction,
    caller: i32,
) -> Result<Vec<users::Model>, (StatusCode, Json<AdminResponse>)> {
    let refusal = |status: StatusCode, message: &str| {
        let message = message.to_string();
        let body = AdminResponse {
            success: false,
            message,
        };
        (status, Json(body))
    };
    let admins = lock_live_admins(txn).await.map_err(|error| {
        tracing::error!("Failed to lock the admin accounts: {error}");
        refusal(StatusCode::INTERNAL_SERVER_ERROR, "Database error")
    })?;
    if admins
        .iter()
        .any(|admin| admin.id == caller && admin.disabled_at.is_none())
    {
        Ok(admins)
    } else {
        Err(refusal(StatusCode::FORBIDDEN, "Admin access required"))
    }
}

/// Purge any cached redirect entries pointing at a now-blocked exact URL, so the
/// block takes effect immediately instead of after the cache TTL.
async fn invalidate_cache_for_url(state: &AppState, url: &str) {
    let cache = match &state.redis_cache {
        Some(c) => c,
        None => return,
    };
    let matches = links::Entity::find()
        .filter(links::Column::OriginalUrl.eq(url))
        .filter(links::Column::DeletedAt.is_null())
        .all(&state.db)
        .await
        .unwrap_or_default();
    for l in matches {
        let _ = cache.invalidate_link(&l.code).await;
    }
}

fn url_matches_domain(url: &str, domain: &str) -> bool {
    url::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|host| domain_matches(domain, host)))
        .unwrap_or(false)
}

/// Rows read, and ids bound in one `UPDATE`, per round trip when a block is
/// applied to existing rows. Keeps memory and bind parameters constant however
/// many rows a domain covers (one statement binds at most 65,535).
const BLOCK_CASCADE_BATCH: u64 = 1_000;

/// Soft-delete every live link whose destination host is `domain` or one of its
/// subdomains and return their codes. The host comes from `Url::parse`
/// (IDNA, percent-decoding, IPv4 forms), which SQL cannot reproduce, so the
/// match runs in Rust over the live links one `BLOCK_CASCADE_BATCH` at a time,
/// in id order.
async fn soft_disable_links_for_domain<C: ConnectionTrait>(
    db: &C,
    domain: &str,
) -> Result<Vec<String>, DbErr> {
    let deleted_at = Utc::now().naive_utc();
    let mut codes = Vec::new();
    let mut after_id = 0;
    loop {
        let batch: Vec<(i32, String, String)> = links::Entity::find()
            .select_only()
            .column(links::Column::Id)
            .column(links::Column::Code)
            .column(links::Column::OriginalUrl)
            .filter(links::Column::DeletedAt.is_null())
            .filter(links::Column::Id.gt(after_id))
            .order_by_asc(links::Column::Id)
            .limit(BLOCK_CASCADE_BATCH)
            .into_tuple()
            .all(db)
            .await?;
        let Some((last_id, _, _)) = batch.last() else {
            break;
        };
        after_id = *last_id;

        let (ids, batch_codes): (Vec<i32>, Vec<String>) = batch
            .into_iter()
            .filter(|(_, _, url)| url_matches_domain(url, domain))
            .map(|(id, code, _)| (id, code))
            .unzip();
        if ids.is_empty() {
            continue;
        }

        links::Entity::update_many()
            .col_expr(links::Column::DeletedAt, Expr::value(deleted_at))
            .filter(links::Column::Id.is_in(ids))
            .exec(db)
            .await?;
        codes.extend(batch_codes);
    }
    Ok(codes)
}

fn email_matches_domain(email: &str, domain: &str) -> bool {
    crate::utils::email_domain_policy::email_domain(email)
        .map(|email_domain| domain_matches(domain, &email_domain))
        .unwrap_or(false)
}

/// SQL pre-filter for `email_matches_domain`: a superset of the addresses it accepts.
fn email_may_match_domain(domain: &str) -> Condition {
    let mut narrowed =
        Condition::any().add(Expr::col(users::Column::Email).ilike(ilike_pattern(domain)));
    if domain.split('.').any(|label| label.starts_with("xn--")) {
        narrowed = narrowed.add(Expr::cust("octet_length(email) <> char_length(email)"));
    }
    narrowed
}

fn user_matches_email_domain(user: &users::Model, domain: &str) -> bool {
    email_matches_domain(&user.email, domain)
}

/// The domain an admin's input names: the part after the `@` of a full address,
/// else the input itself, in the same lower-case punycode spelling that
/// registration compares against.
fn normalize_email_domain_input(input: &str) -> Option<String> {
    let domain =
        crate::utils::email_domain_policy::email_domain(input).unwrap_or_else(|| input.to_string());
    normalize_domain_input(&domain)
}

/// Refuse block targets that cannot be what the admin meant. A block covers the
/// named domain and every subdomain, so a bare top-level name (`com`) would take
/// down every site under it, and a wildcard is not a syntax the matcher knows: it
/// would be stored, match nothing and still report success.
fn check_domain_block_target(domain: &str) -> Result<(), String> {
    if domain.contains('*') {
        return Err(
            "Wildcards are not supported. A block on a domain already covers all of its subdomains, so enter the domain without '*.'"
                .to_string(),
        );
    }
    let is_name = matches!(url::Host::parse(domain), Ok(url::Host::Domain(_)));
    if is_name && !domain.contains('.') {
        return Err(format!(
            "'{domain}' is a single-label name, and a block covers every subdomain of it. Enter a full domain such as evil.org"
        ));
    }
    Ok(())
}

/// Disable every live, enabled, non-admin user whose email domain is `domain` or
/// one of its subdomains and return their ids. Admins must remain able to
/// unblock the domain; the caller is also refused earlier in
/// `block_email_domain` if their own address matches.
///
/// The `ILIKE` only narrows what is read: the domain has to appear in the
/// address, whatever the case. An internationalised domain is the exception,
/// because accounts registered before domains were compared as punycode can
/// carry its Unicode spelling, which the punycode pattern never matches; those
/// are the addresses with a multi-byte character. Exact matching stays in Rust
/// (`email_matches_domain`, shared with the block check), a
/// `BLOCK_CASCADE_BATCH` of users at a time, in id order.
async fn disable_users_for_email_domain<C: ConnectionTrait>(
    db: &C,
    domain: &str,
    admin_id: i32,
    reason: Option<&str>,
) -> Result<Vec<i32>, DbErr> {
    let disabled_at = Utc::now().naive_utc();
    let disabled_reason = reason
        .filter(|value| !value.trim().is_empty())
        .map(|value| value.to_string())
        .unwrap_or_else(|| format!("Email domain {domain} blocked by admin"));

    let mut disabled_ids = Vec::new();
    let mut after_id = 0;
    loop {
        let batch: Vec<(i32, String)> = users::Entity::find()
            .select_only()
            .column(users::Column::Id)
            .column(users::Column::Email)
            .filter(users::Column::DeletedAt.is_null())
            .filter(users::Column::DisabledAt.is_null())
            .filter(users::Column::IsAdmin.eq(false))
            .filter(email_may_match_domain(domain))
            .filter(users::Column::Id.gt(after_id))
            .order_by_asc(users::Column::Id)
            .limit(BLOCK_CASCADE_BATCH)
            .into_tuple()
            .all(db)
            .await?;
        let Some((last_id, _)) = batch.last() else {
            break;
        };
        after_id = *last_id;

        let ids: Vec<i32> = batch
            .into_iter()
            .filter(|(_, email)| email_matches_domain(email, domain))
            .map(|(id, _)| id)
            .collect();
        if ids.is_empty() {
            continue;
        }

        users::Entity::update_many()
            .col_expr(users::Column::DisabledAt, Expr::value(disabled_at))
            .col_expr(
                users::Column::DisabledReason,
                Expr::value(disabled_reason.clone()),
            )
            .col_expr(users::Column::DisabledBy, Expr::value(admin_id))
            .col_expr(
                users::Column::TokenVersion,
                Expr::col(users::Column::TokenVersion).add(1),
            )
            .filter(users::Column::Id.is_in(ids.clone()))
            .exec(db)
            .await?;
        disabled_ids.extend(ids);
    }
    Ok(disabled_ids)
}

/// Purge cached redirects of every link that stops serving because its owner
/// was just disabled: their personal links, and every link of an org they own
/// (org links answer to the org's owner, whoever created them).
async fn invalidate_cache_for_owners(state: &AppState, user_ids: &[i32]) {
    if state.redis_cache.is_none() {
        return;
    }
    // Chunked: a domain block can disable more users than one statement has
    // bind parameters for.
    for owners in user_ids.chunks(BLOCK_CASCADE_BATCH as usize) {
        let owned_orgs = sea_orm::sea_query::Query::select()
            .column(organizations::Column::Id)
            .from(organizations::Entity)
            .and_where(organizations::Column::OwnerId.is_in(owners.iter().copied()))
            .to_owned();
        let codes = links::Entity::find()
            .select_only()
            .column(links::Column::Code)
            .filter(links::Column::DeletedAt.is_null())
            .filter(
                Condition::any()
                    .add(
                        Condition::all()
                            .add(links::Column::UserId.is_in(owners.iter().copied()))
                            .add(links::Column::OrgId.is_null()),
                    )
                    .add(links::Column::OrgId.in_subquery(owned_orgs)),
            )
            .into_tuple::<String>()
            .all(&state.db)
            .await
            .unwrap_or_default();
        crate::handlers::links::invalidate_cached_codes(state, &codes).await;
    }
}

/// Soft delete a user (admin only)
#[utoipa::path(
    delete,
    path = "/admin/users/{user_id}",
    params(
        ("user_id" = i32, Path, description = "User ID to delete")
    ),
    responses(
        (status = 200, description = "User deleted successfully", body = AdminResponse),
        (status = 400, description = "User is already deleted"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "User not found"),
        (status = 409, description = "User still owns organizations with other members"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn delete_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<i32>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    // SECURITY: Prevent admin from deleting themselves
    if admin_id == user_id {
        return (
            StatusCode::FORBIDDEN,
            Json(AdminResponse {
                success: false,
                message: "Cannot delete your own account".to_string(),
            }),
        )
            .into_response();
    }

    let user = match users::Entity::find_by_id(user_id).one(&state.db).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(AdminResponse {
                    success: false,
                    message: "User not found".to_string(),
                }),
            )
                .into_response();
        }
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response();
        }
    };

    if user.deleted_at.is_some() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "User already deleted".to_string(),
            }),
        )
            .into_response();
    }

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response();
        }
    };

    if user.is_admin
        && let Err(refused) = lock_admins_as(&txn, admin_id).await
    {
        let _ = txn.rollback().await;
        return refused.into_response();
    }

    let user = match users::Entity::find_by_id(user_id)
        .lock_exclusive()
        .one(&txn)
        .await
    {
        Ok(Some(user)) if user.deleted_at.is_none() => user,
        Ok(Some(_)) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::BAD_REQUEST,
                Json(AdminResponse {
                    success: false,
                    message: "User already deleted".to_string(),
                }),
            )
                .into_response();
        }
        _ => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response();
        }
    };

    // Check ownership in the same transaction as deletion so cleanup is
    // all-or-nothing and no partial soft deletion can escape.
    let split = match crate::handlers::organizations::split_owned_orgs(&txn, user_id).await {
        Ok(split) => split,
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response();
        }
    };
    if !split.blocking.is_empty() {
        let _ = txn.rollback().await;
        let slugs: Vec<&str> = split.blocking.iter().map(|o| o.slug.as_str()).collect();
        return (
            StatusCode::CONFLICT,
            Json(AdminResponse {
                success: false,
                message: format!(
                    "User {} still owns organizations with other members: {}. Transfer ownership or delete them first.",
                    user_id,
                    slugs.join(", ")
                ),
            }),
        )
            .into_response();
    }

    let mut cached_codes = match links::Entity::find()
        .filter(links::Column::UserId.eq(user_id))
        .filter(links::Column::OrgId.is_null())
        .filter(links::Column::DeletedAt.is_null())
        .all(&txn)
        .await
    {
        Ok(links) => links.into_iter().map(|link| link.code).collect::<Vec<_>>(),
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response();
        }
    };

    let deleted_at = Utc::now().naive_utc();
    let next_token_version = match user.token_version.checked_add(1) {
        Some(version) => version,
        None => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response();
        }
    };

    let result = async {
        let mut active_user: users::ActiveModel = user.into();
        active_user.deleted_at = Set(Some(deleted_at));
        active_user.token_version = Set(next_token_version);
        active_user.update(&txn).await?;

        // Organization links belong to the team, not their original creator.
        // Stamp one exact timestamp so restore can identify only this cascade.
        links::Entity::update_many()
            .col_expr(links::Column::DeletedAt, Expr::value(deleted_at))
            .filter(links::Column::UserId.eq(user_id))
            .filter(links::Column::OrgId.is_null())
            .filter(links::Column::DeletedAt.is_null())
            .exec(&txn)
            .await?;

        // An org with no other live member has nobody left to manage it, so
        // its links go down with its owner (same stamp, same restore rule).
        let solo_org_codes = crate::handlers::organizations::soft_delete_solo_org_links(
            &txn,
            &split.solo,
            deleted_at,
        )
        .await?;

        api_keys::Entity::delete_many()
            .filter(api_keys::Column::UserId.eq(user_id))
            .exec(&txn)
            .await?;
        passkeys::Entity::delete_many()
            .filter(passkeys::Column::UserId.eq(user_id))
            .exec(&txn)
            .await?;

        Ok::<Vec<String>, sea_orm::DbErr>(solo_org_codes)
    }
    .await;

    match result {
        Ok(solo_org_codes) => cached_codes.extend(solo_org_codes),
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response();
        }
    }

    if txn.commit().await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to delete user".to_string(),
            }),
        )
            .into_response();
    }

    crate::handlers::links::invalidate_cached_codes(&state, &cached_codes).await;

    // After the commit, so this request does not rewrite every click of the
    // account inside the delete transaction. The daily retention task retries
    // personal-link click PII of deleted users if this pass does not finish.
    if let Err(error) = crate::utils::privacy::purge_click_pii_for_user(&state.db, user_id).await {
        tracing::error!(
            "User soft-deleted but click PII scrub failed; the daily retention task will retry: {error}"
        );
    }

    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message: format!("User {} soft deleted", user_id),
        }),
    )
        .into_response()
}

/// Why [`hard_delete_user_in`] removed nothing. The caller rolls back.
pub(crate) enum HardDeleteError {
    /// No such user.
    NotFound,
    /// The user owns organizations that still have other live members.
    OwnsOrganizations(Vec<organizations::Model>),
    /// A delete was refused, most likely by the `owner_id` ON DELETE RESTRICT
    /// FK because the user (re)gained an organization concurrently.
    Conflict(DbErr),
    /// The ownership check itself failed.
    Db(DbErr),
}

/// Remove a user and everything that hangs off them, inside `txn`; the caller
/// commits. Shared by the admin hard delete and the retention purge of
/// soft-deleted accounts, so both keep the same invariants.
///
/// Orgs the user owns: ones with other members block the deletion (ownership
/// must be transferred first); solo orgs die with the account. Checked inside
/// the transaction so a concurrent invite/transfer can't slip between check
/// and delete; the owner_id ON DELETE RESTRICT FK is the final backstop either
/// way.
///
/// `db` is the pool, not `txn`. Click rows of the links this delete removes
/// are cleared on the pool first, in short batches, so `txn` does not cascade
/// millions of `click_events` in one transaction. A crash after those batches
/// and before the commit leaves the account in place with some clicks already
/// gone; the next attempt finishes the rest. Clicks that arrive in the gap
/// go with the link rows through `ON DELETE CASCADE`.
pub(crate) async fn hard_delete_user_in(
    db: &DatabaseConnection,
    txn: &DatabaseTransaction,
    user_id: i32,
) -> Result<(), HardDeleteError> {
    let email = users::Entity::find_by_id(user_id)
        .select_only()
        .column(users::Column::Email)
        .into_tuple::<String>()
        .one(txn)
        .await
        .map_err(HardDeleteError::Db)?
        .ok_or(HardDeleteError::NotFound)?;

    let split = crate::handlers::organizations::split_owned_orgs(txn, user_id)
        .await
        .map_err(HardDeleteError::Db)?;
    if !split.blocking.is_empty() {
        return Err(HardDeleteError::OwnsOrganizations(split.blocking));
    }

    // Only the links this delete actually removes. Organization links that
    // will be reassigned to the org owner keep their click history.
    crate::utils::account_purge::delete_personal_link_clicks(
        db,
        user_id,
        crate::utils::account_purge::CLICK_DELETE_BATCH,
    )
    .await
    .map_err(HardDeleteError::Db)?;
    for org in &split.solo {
        crate::utils::account_purge::delete_org_link_clicks(
            db,
            org.id,
            crate::utils::account_purge::CLICK_DELETE_BATCH,
        )
        .await
        .map_err(HardDeleteError::Db)?;
    }

    let result = async {
        for org in &split.solo {
            crate::handlers::organizations::purge_organization(txn, org.id).await?;
        }

        // Organization links belong to the team. What a caller may do is their
        // current membership (`link_access`), not `user_id == caller`.
        // `fk-link-user_id` is ON DELETE CASCADE, so the creator FK must
        // leave this user before the row is removed or those org links (and
        // their click history) die with the account. Reassign to the org
        // owner rather than NULL: an org always has an owner. The creator's
        // bio opt-in must not move with the row. A public bio lists the
        // owner's own links where `bio_visible` is set, so leaving the label
        // and position would publish this link on the owner's page. Remaining
        // rows here cannot be in orgs this user owns (solo orgs were purged
        // above; orgs with other members blocked the delete).
        links::Entity::update_many()
            .col_expr(
                links::Column::UserId,
                Expr::cust(
                    "(SELECT owner_id FROM organizations WHERE organizations.id = links.org_id)",
                ),
            )
            .col_expr(links::Column::BioVisible, Expr::value(false))
            .col_expr(links::Column::BioLabel, Expr::value(Option::<String>::None))
            .col_expr(links::Column::BioPosition, Expr::value(Option::<i32>::None))
            .filter(links::Column::UserId.eq(user_id))
            .filter(links::Column::OrgId.is_not_null())
            .exec(txn)
            .await?;

        // Personal links (and their click_events / link_tags via cascade).
        // Their short codes are retired first: once the rows are gone nothing
        // else keeps the codes from being claimed by someone else.
        crate::utils::retired_codes::retire_personal_codes(txn, user_id).await?;
        links::Entity::delete_many()
            .filter(links::Column::UserId.eq(user_id))
            .filter(links::Column::OrgId.is_null())
            .exec(txn)
            .await?;

        // Invite entries in other organizations' audit logs name the user by
        // address. They stay (who did what, when), the address does not.
        crate::utils::privacy::scrub_audit_email(txn, &email).await?;

        users::Entity::delete_by_id(user_id).exec(txn).await
    }
    .await;

    match result {
        Ok(res) if res.rows_affected > 0 => Ok(()),
        Ok(_) => Err(HardDeleteError::NotFound),
        Err(e) => Err(HardDeleteError::Conflict(e)),
    }
}

/// Hard delete a user (admin only, use with caution)
#[utoipa::path(
    delete,
    path = "/admin/users/{user_id}/hard",
    params(
        ("user_id" = i32, Path, description = "User ID to permanently delete")
    ),
    responses(
        (status = 200, description = "User permanently deleted", body = AdminResponse),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "User not found"),
        (status = 409, description = "User still owns organizations with other members"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn hard_delete_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<i32>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    // SECURITY: Prevent admin from hard deleting themselves
    if admin_id == user_id {
        return (
            StatusCode::FORBIDDEN,
            Json(AdminResponse {
                success: false,
                message: "Cannot permanently delete your own account".to_string(),
            }),
        )
            .into_response();
    }

    let demoted = match demote_for_hard_delete(&state.db, admin_id, user_id).await {
        Ok(demoted) => demoted,
        Err(refused) => return *refused,
    };
    let response = hard_delete_ordinary_user(&state.db, user_id).await;
    if demoted && !response.status().is_success() {
        // The account is still there, so it is what it was before.
        let restored = users::Entity::update_many()
            .col_expr(users::Column::IsAdmin, Expr::value(true))
            .filter(users::Column::Id.eq(user_id))
            .exec(&state.db)
            .await;
        if let Err(error) = restored {
            tracing::error!("Failed to make user {user_id} an admin again: {error}");
        }
    }
    response
}

/// First step of the hard delete of an admin: decide it under the admin locks
/// and leave an ordinary account. Removing a long click history can take
/// minutes, and holding the locks for that would stall every other admin.
/// `false` when the target is not a live admin and nothing changed.
///
/// If the server stops before the delete is done, the account stays as an
/// ordinary one, and the next attempt finishes it.
async fn demote_for_hard_delete(
    db: &DatabaseConnection,
    admin_id: i32,
    user_id: i32,
) -> Result<bool, Box<Response>> {
    let failed = |_: DbErr| Box::new(hard_delete_failed());
    let live_admin = users::Entity::find_by_id(user_id)
        .filter(users::Column::IsAdmin.eq(true))
        .filter(users::Column::DeletedAt.is_null())
        .one(db)
        .await
        .map_err(failed)?;
    if live_admin.is_none() {
        return Ok(false);
    }

    // Every early return drops `txn`, which rolls it back.
    let txn = db.begin().await.map_err(failed)?;
    let admins = lock_admins_as(&txn, admin_id)
        .await
        .map_err(|refused| Box::new(refused.into_response()))?;
    if !admins.iter().any(|admin| admin.id == user_id) {
        return Ok(false);
    }
    let split = crate::handlers::organizations::split_owned_orgs(&txn, user_id)
        .await
        .map_err(failed)?;
    if !split.blocking.is_empty() {
        return Err(Box::new(still_owns_organizations(user_id, &split.blocking)));
    }
    users::Entity::update_many()
        .col_expr(users::Column::IsAdmin, Expr::value(false))
        .filter(users::Column::Id.eq(user_id))
        .exec(&txn)
        .await
        .map_err(failed)?;
    txn.commit().await.map_err(failed)?;
    Ok(true)
}

fn hard_delete_failed() -> Response {
    admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to delete user")
}

fn still_owns_organizations(user_id: i32, blocking: &[organizations::Model]) -> Response {
    let slugs: Vec<&str> = blocking.iter().map(|o| o.slug.as_str()).collect();
    admin_error(
        StatusCode::CONFLICT,
        format!(
            "User {} still owns organizations with other members: {}. Transfer ownership or delete them first.",
            user_id,
            slugs.join(", ")
        ),
    )
}

/// Second step: the delete itself, of an account that is not a live admin.
async fn hard_delete_ordinary_user(db: &DatabaseConnection, user_id: i32) -> Response {
    let txn = match db.begin().await {
        Ok(txn) => txn,
        Err(_) => return hard_delete_failed(),
    };

    // The row stays locked until the end, so nobody can make the account an
    // admin while it is being removed: it could then remove the other admins
    // and disappear as the last one.
    match users::Entity::find_by_id(user_id)
        .lock_exclusive()
        .one(&txn)
        .await
    {
        Ok(Some(user)) if user.is_admin && user.deleted_at.is_none() => {
            let _ = txn.rollback().await;
            return admin_error(
                StatusCode::CONFLICT,
                "This user was just made an admin. Please try again",
            );
        }
        Ok(_) => {}
        Err(_) => {
            let _ = txn.rollback().await;
            return hard_delete_failed();
        }
    }

    match hard_delete_user_in(db, &txn, user_id).await {
        Ok(()) => {
            if txn.commit().await.is_err() {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(AdminResponse {
                        success: false,
                        message: "Failed to delete user".to_string(),
                    }),
                )
                    .into_response();
            }
            (
                StatusCode::OK,
                Json(AdminResponse {
                    success: true,
                    message: format!(
                        "User {} permanently deleted with all associated data",
                        user_id
                    ),
                }),
            )
                .into_response()
        }
        Err(HardDeleteError::NotFound) => {
            let _ = txn.rollback().await;
            (
                StatusCode::NOT_FOUND,
                Json(AdminResponse {
                    success: false,
                    message: "User not found".to_string(),
                }),
            )
                .into_response()
        }
        Err(HardDeleteError::OwnsOrganizations(blocking)) => {
            let _ = txn.rollback().await;
            still_owns_organizations(user_id, &blocking)
        }
        Err(HardDeleteError::Db(_)) => {
            let _ = txn.rollback().await;
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to delete user".to_string(),
                }),
            )
                .into_response()
        }
        Err(HardDeleteError::Conflict(_)) => {
            let _ = txn.rollback().await;
            // Most likely the owner_id RESTRICT FK: the user (re)gained an
            // organization concurrently. Surface it as a conflict rather
            // than a generic failure.
            (StatusCode::CONFLICT, Json(AdminResponse {
                success: false,
                message: format!(
                    "Failed to delete user {}: the user may still own an organization. Transfer ownership and retry.",
                    user_id
                ),
            })).into_response()
        }
    }
}

/// Restore a soft-deleted user (admin only). A user whose email domain was
/// blocked while the account was deleted comes back disabled.
#[utoipa::path(
    post,
    path = "/admin/users/{user_id}/restore",
    params(
        ("user_id" = i32, Path, description = "User ID to restore")
    ),
    responses(
        (status = 200, description = "User restored, left disabled when their email domain is blocked", body = AdminResponse),
        (status = 400, description = "User is not deleted"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "User not found"),
        (status = 409, description = "Email address is now registered to another account"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn restore_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<i32>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    let user = match users::Entity::find_by_id(user_id).one(&state.db).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(AdminResponse {
                    success: false,
                    message: "User not found".to_string(),
                }),
            )
                .into_response();
        }
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to restore user".to_string(),
                }),
            )
                .into_response();
        }
    };

    if user.deleted_at.is_none() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "User is not deleted".to_string(),
            }),
        )
            .into_response();
    }

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to restore user".to_string(),
                }),
            )
                .into_response();
        }
    };

    let user = match users::Entity::find_by_id(user_id)
        .lock_exclusive()
        .one(&txn)
        .await
    {
        Ok(Some(user)) if user.deleted_at.is_some() => user,
        Ok(Some(_)) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::BAD_REQUEST,
                Json(AdminResponse {
                    success: false,
                    message: "User is not deleted".to_string(),
                }),
            )
                .into_response();
        }
        _ => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to restore user".to_string(),
                }),
            )
                .into_response();
        }
    };
    let account_deleted_at = user.deleted_at.expect("checked above");
    let next_token_version = match user.token_version.checked_add(1) {
        Some(version) => version,
        None => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to restore user".to_string(),
                }),
            )
                .into_response();
        }
    };

    // A domain blocked while the account was deleted never disabled it: the
    // block only reaches live accounts. Bringing it back must not undo the
    // block, so it returns disabled, the way the block would have left it.
    // Admins are exempt, as they are from the block itself, so one can always
    // get back in to lift it. An account that was already disabled keeps its
    // own reason.
    let blocked_domain = if user.is_admin || user.disabled_at.is_some() {
        None
    } else {
        let blocked = match email_domain(&user.email) {
            Some(domain) => blocked_email_domain(&txn, &domain).await,
            None => Ok(None),
        };
        match blocked {
            Ok(blocked) => blocked.map(|blocked| blocked.domain),
            Err(_) => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(AdminResponse {
                        success: false,
                        message: "Failed to restore user".to_string(),
                    }),
                )
                    .into_response();
            }
        }
    };

    let result = async {
        // Back among the live accounts the address is folded like every other,
        // so lookups and the unique index see it in its canonical form.
        let folded_email = normalize_email(&user.email);
        let mut active_user: users::ActiveModel = user.into();
        active_user.email = Set(folded_email);
        active_user.deleted_at = Set(None);
        active_user.token_version = Set(next_token_version);
        if let Some(domain) = &blocked_domain {
            active_user.disabled_at = Set(Some(Utc::now().naive_utc()));
            active_user.disabled_reason =
                Set(Some(format!("Email domain {domain} blocked by admin")));
            active_user.disabled_by = Set(Some(admin_id));
        }
        active_user.update(&txn).await?;

        // Accounts deleted before credential cleanup was added may still have
        // rows here. Delete them again so restore cannot revive legacy factors.
        api_keys::Entity::delete_many()
            .filter(api_keys::Column::UserId.eq(user_id))
            .exec(&txn)
            .await?;
        passkeys::Entity::delete_many()
            .filter(passkeys::Column::UserId.eq(user_id))
            .exec(&txn)
            .await?;

        // Restore only the links stamped by this exact account-deletion
        // cascade: the user's personal links and the links of organizations
        // they own (the ones that went down with them as a solo org). Older
        // takedowns and links deleted later stay deleted.
        let owned_orgs = sea_orm::sea_query::Query::select()
            .column(organizations::Column::Id)
            .from(organizations::Entity)
            .and_where(organizations::Column::OwnerId.eq(user_id))
            .to_owned();
        links::Entity::update_many()
            .col_expr(
                links::Column::DeletedAt,
                Expr::value(Option::<chrono::NaiveDateTime>::None),
            )
            .filter(links::Column::DeletedAt.eq(account_deleted_at))
            .filter(
                Condition::any()
                    .add(
                        Condition::all()
                            .add(links::Column::UserId.eq(user_id))
                            .add(links::Column::OrgId.is_null()),
                    )
                    .add(links::Column::OrgId.in_subquery(owned_orgs)),
            )
            .exec(&txn)
            .await?;

        Ok::<(), sea_orm::DbErr>(())
    }
    .await;

    if let Err(err) = result {
        let _ = txn.rollback().await;
        // The address was registered again after this account was deleted, and
        // the live-email unique index refuses a second account holding it.
        if matches!(
            err.sql_err(),
            Some(sea_orm::SqlErr::UniqueConstraintViolation(_))
        ) {
            return (
                StatusCode::CONFLICT,
                Json(AdminResponse {
                    success: false,
                    message: "Cannot restore this user: their email address is now registered to another account"
                        .to_string(),
                }),
            )
                .into_response();
        }
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to restore user".to_string(),
            }),
        )
            .into_response();
    }

    if txn.commit().await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to restore user".to_string(),
            }),
        )
            .into_response();
    }

    let message = match blocked_domain {
        Some(domain) => format!(
            "User {user_id} restored but left disabled: the email domain {domain} is blocked. Enable the user once the block is removed"
        ),
        None => format!("User {user_id} restored"),
    };
    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message,
        }),
    )
        .into_response()
}

/// Re-enable a disabled user after the relevant email-domain block has been removed.
#[utoipa::path(
    post,
    path = "/admin/users/{user_id}/enable",
    params(
        ("user_id" = i32, Path, description = "User ID to enable")
    ),
    responses(
        (status = 200, description = "User enabled successfully", body = AdminResponse),
        (status = 400, description = "User is deleted or not disabled"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "User not found"),
        (status = 409, description = "User email domain remains blocked"),
        (status = 503, description = "The email domain could not be checked; try again", body = AdminResponse),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn enable_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let user = match users::Entity::find_by_id(user_id).one(&state.db).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            return (
                StatusCode::NOT_FOUND,
                Json(AdminResponse {
                    success: false,
                    message: "User not found".to_string(),
                }),
            )
                .into_response();
        }
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to enable user".to_string(),
                }),
            )
                .into_response();
        }
    };

    if user.deleted_at.is_some() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Restore the deleted user before enabling".to_string(),
            }),
        )
            .into_response();
    }

    if user.disabled_at.is_none() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "User is not disabled".to_string(),
            }),
        )
            .into_response();
    }

    let domain =
        crate::utils::email_domain_policy::ensure_email_domain_allowed(&state.db, &user.email)
            .await;
    if let Err(unverified @ EmailDomainRejection::Unverified) = &domain {
        return admin_error(unverified.status(), unverified.public_message());
    }
    if domain.is_err() {
        return (
            StatusCode::CONFLICT,
            Json(AdminResponse {
                success: false,
                message: "User email domain is still blocked".to_string(),
            }),
        )
            .into_response();
    }

    let next_token_version = match user.token_version.checked_add(1) {
        Some(version) => version,
        None => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to enable user".to_string(),
                }),
            )
                .into_response();
        }
    };

    let mut active_user: users::ActiveModel = user.into();
    active_user.disabled_at = Set(None);
    active_user.disabled_reason = Set(None);
    active_user.disabled_by = Set(None);
    active_user.token_version = Set(next_token_version);

    if active_user.update(&state.db).await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to enable user".to_string(),
            }),
        )
            .into_response();
    }

    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message: format!("User {} enabled", user_id),
        }),
    )
        .into_response()
}

/// Create a database backup (admin only)
#[utoipa::path(
    post,
    path = "/admin/backup",
    responses(
        (status = 200, description = "Backup created successfully", body = BackupResponse),
        (status = 403, description = "Admin access required"),
        (status = 409, description = "A backup is already running", body = BackupResponse),
        (status = 503, description = "Backup service not configured"),
        (status = 500, description = "Backup failed"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn create_backup(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    if !state.backup.is_configured() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(BackupResponse {
                success: false,
                filename: None,
                message: "Backup service not configured".to_string(),
            }),
        )
            .into_response();
    }

    match state.backup.create_backup().await {
        Ok(filename) => (
            StatusCode::OK,
            Json(BackupResponse {
                success: true,
                filename: Some(filename),
                message: "Backup created successfully".to_string(),
            }),
        )
            .into_response(),
        Err(error) => {
            if matches!(error, crate::utils::backup::BackupRejected::Busy) {
                tracing::warn!("Manual backup refused: a backup is already running");
            }
            let status = StatusCode::from_u16(error.http_status())
                .unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
            (
                status,
                Json(BackupResponse {
                    success: false,
                    filename: None,
                    message: error.client_message(),
                }),
            )
                .into_response()
        }
    }
}

/// List available backups, newest first, and the automatic backup schedule (admin only)
#[utoipa::path(
    get,
    path = "/admin/backup",
    responses(
        (status = 200, description = "List of backups", body = BackupListResponse),
        (status = 403, description = "Admin access required"),
        (status = 503, description = "Backup service not configured"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn list_backups(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    if !state.backup.is_configured() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(AdminResponse {
                success: false,
                message: "Backup service not configured".to_string(),
            }),
        )
            .into_response();
    }

    match state.backup.list_backups().await {
        Ok(backups) => (
            StatusCode::OK,
            Json(BackupListResponse {
                automatic: backups
                    .iter()
                    .filter(|name| is_automatic_backup(name))
                    .cloned()
                    .collect(),
                backups,
                schedule: state.backup.schedule().map(|schedule| BackupScheduleInfo {
                    interval_hours: schedule.interval_hours,
                    keep: schedule.keep,
                }),
            }),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: format!("Failed to list backups: {}", e),
            }),
        )
            .into_response(),
    }
}

/// Delete all but the newest backups, automatic and manual counted together (admin only)
#[utoipa::path(
    delete,
    path = "/admin/backup/cleanup/{keep_count}",
    params(
        ("keep_count" = usize, Path, description = "Number of recent backups to keep, at least 1")
    ),
    responses(
        (status = 200, description = "Old backups cleaned up", body = AdminResponse),
        (status = 400, description = "keep_count is 0", body = AdminResponse),
        (status = 403, description = "Admin access required"),
        (status = 503, description = "Backup service not configured"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn cleanup_backups(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(keep_count): Path<usize>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    // Zero would delete every backup, the one that could still restore the
    // database included.
    if keep_count == 0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "keep must be at least 1".to_string(),
            }),
        )
            .into_response();
    }

    if !state.backup.is_configured() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(AdminResponse {
                success: false,
                message: "Backup service not configured".to_string(),
            }),
        )
            .into_response();
    }

    match state.backup.cleanup_old_backups(keep_count).await {
        Ok(deleted) => (
            StatusCode::OK,
            Json(AdminResponse {
                success: true,
                message: format!("Cleaned up {} old backups", deleted),
            }),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: format!("Cleanup failed: {}", e),
            }),
        )
            .into_response(),
    }
}

/// Make a user an admin (admin only)
#[utoipa::path(
    post,
    path = "/admin/users/{user_id}/make-admin",
    params(
        ("user_id" = i32, Path, description = "User ID to make admin")
    ),
    responses(
        (status = 200, description = "User is now admin", body = AdminResponse),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "User not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn make_admin(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to update user".to_string(),
                }),
            )
                .into_response();
        }
    };
    let user = users::Entity::find_by_id(user_id)
        .filter(users::Column::DeletedAt.is_null())
        .lock_exclusive()
        .one(&txn)
        .await
        .unwrap_or(None);

    if let Some(user) = user {
        let next_token_version = match user.token_version.checked_add(1) {
            Some(version) => version,
            None => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(AdminResponse {
                        success: false,
                        message: "Failed to update user".to_string(),
                    }),
                )
                    .into_response();
            }
        };
        let mut active_user: users::ActiveModel = user.into();
        active_user.is_admin = Set(true);
        active_user.token_version = Set(next_token_version);

        if active_user.update(&txn).await.is_err() {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to update user".to_string(),
                }),
            )
                .into_response();
        }
        if txn.commit().await.is_err() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to update user".to_string(),
                }),
            )
                .into_response();
        }

        return (
            StatusCode::OK,
            Json(AdminResponse {
                success: true,
                message: format!("User {} is now an admin", user_id),
            }),
        )
            .into_response();
    }

    let _ = txn.rollback().await;
    (
        StatusCode::NOT_FOUND,
        Json(AdminResponse {
            success: false,
            message: "User not found".to_string(),
        }),
    )
        .into_response()
}

/// Remove admin status from a user (admin only)
#[utoipa::path(
    post,
    path = "/admin/users/{user_id}/remove-admin",
    params(
        ("user_id" = i32, Path, description = "User ID to remove admin from")
    ),
    responses(
        (status = 200, description = "Admin status removed", body = AdminResponse),
        (status = 400, description = "User is not an admin"),
        (status = 403, description = "Admin access required or cannot demote self"),
        (status = 404, description = "User not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn remove_admin(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<i32>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    // SECURITY: Prevent admin from demoting themselves
    if admin_id == user_id {
        return (
            StatusCode::FORBIDDEN,
            Json(AdminResponse {
                success: false,
                message: "Cannot remove your own admin status".to_string(),
            }),
        )
            .into_response();
    }

    let failed = || admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to update user");
    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => return failed(),
    };
    let admins = match lock_admins_as(&txn, admin_id).await {
        Ok(admins) => admins,
        Err(refused) => {
            let _ = txn.rollback().await;
            return refused.into_response();
        }
    };

    let Some(user) = admins.into_iter().find(|admin| admin.id == user_id) else {
        let known = users::Entity::find_by_id(user_id)
            .filter(users::Column::DeletedAt.is_null())
            .one(&txn)
            .await;
        let _ = txn.rollback().await;
        return match known {
            Ok(Some(_)) => admin_error(StatusCode::BAD_REQUEST, "User is not an admin"),
            Ok(None) => admin_error(StatusCode::NOT_FOUND, "User not found"),
            Err(_) => failed(),
        };
    };

    let mut active_user: users::ActiveModel = user.into();
    active_user.is_admin = Set(false);
    if active_user.update(&txn).await.is_err() {
        let _ = txn.rollback().await;
        return failed();
    }
    if txn.commit().await.is_err() {
        return failed();
    }

    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message: format!("Admin status removed from user {}", user_id),
        }),
    )
        .into_response()
}

// ==================== BLOCKED LINKS/DOMAINS ====================

#[derive(Deserialize, ToSchema)]
pub struct BlockLinkRequest {
    pub url: String,
    pub reason: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct BlockDomainRequest {
    pub domain: String,
    pub reason: Option<String>,
}

#[derive(Deserialize, ToSchema)]
pub struct BlockEmailDomainRequest {
    pub domain: String,
    pub reason: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct BlockedLinkResponse {
    pub id: i32,
    pub url: String,
    pub reason: Option<String>,
    pub blocked_by: Option<i32>,
    pub created_at: String,
}

#[derive(Serialize, ToSchema)]
pub struct BlockedDomainResponse {
    pub id: i32,
    pub domain: String,
    pub reason: Option<String>,
    pub blocked_by: Option<i32>,
    pub created_at: String,
    /// Links this block deleted. Only in the answer to a new block: the count
    /// is not stored, so the list leaves it out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub affected_links: Option<u64>,
}

#[derive(Serialize, ToSchema)]
pub struct BlockedEmailDomainResponse {
    pub id: i32,
    pub domain: String,
    pub reason: Option<String>,
    pub blocked_by: Option<i32>,
    pub created_at: String,
    /// Accounts this block disabled. Only in the answer to a new block: the
    /// count is not stored, so the list leaves it out.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub affected_users: Option<u64>,
}

#[derive(Serialize, ToSchema)]
pub struct AdminStatsResponse {
    pub total_users: i64,
    pub active_users: i64,
    pub verified_users: i64,
    pub admin_users: i64,
    pub total_links: i64,
    pub active_links: i64,
    pub total_clicks: i64,
    pub total_orgs: i64,
    pub users_today: i64,
    pub links_today: i64,
    pub clicks_today: i64,
    pub blocked_links_count: i64,
    pub blocked_domains_count: i64,
    pub blocked_email_domains_count: i64,
    pub disabled_users_count: i64,
    /// Live (non-deleted) links whose destination trips the abuse heuristic.
    pub suspicious_links_count: i64,
    /// Email addresses held by more than one live account, the spellings
    /// differing only by letter case (or, for a Unicode domain, by its
    /// encoding). Such accounts are never merged automatically; search the
    /// user list for the address to find them.
    pub email_case_collisions: u64,
    /// Abuse reports still waiting for an admin (`status = open`).
    pub open_reports: i64,
}

#[derive(Serialize, ToSchema)]
pub struct AdminUserResponse {
    pub id: i32,
    pub email: String,
    pub display_name: Option<String>,
    pub is_admin: bool,
    pub email_verified: bool,
    pub created_at: String,
    pub deleted_at: Option<String>,
    /// When a deleted account is removed for good and can no longer be
    /// restored. Absent for live accounts, and when the purge is disabled
    /// (`ACCOUNT_PURGE_DAYS=0`).
    pub purge_at: Option<String>,
    pub disabled_at: Option<String>,
    pub disabled_reason: Option<String>,
    pub disabled_by: Option<i32>,
    pub bio_username: Option<String>,
    pub bio_enabled: bool,
    pub links_count: i64,
    pub total_clicks: i64,
    pub api_keys_count: i64,
    pub passkeys_count: i64,
    pub orgs_owned: i64,
}

#[derive(Serialize, ToSchema)]
pub struct AdminUsersListResponse {
    pub users: Vec<AdminUserResponse>,
    pub total: u64,
    pub page: u64,
    pub per_page: u64,
}

#[derive(Deserialize, IntoParams)]
pub struct AdminUsersQuery {
    /// 1-based page number (default 1)
    pub page: Option<u64>,
    /// Items per page, 1-100 (default 25)
    pub per_page: Option<u64>,
    /// Substring match on email, display name, or bio username
    pub search: Option<String>,
    /// Filter: all (default) | active | deleted | disabled | admins | unverified
    pub status: Option<String>,
    /// Sort order for created_at: desc (default) | asc
    pub order: Option<String>,
}

/// Get admin dashboard stats
#[utoipa::path(
    get,
    path = "/admin/stats",
    responses(
        (status = 200, description = "Admin stats", body = AdminStatsResponse),
        (status = 403, description = "Admin access required"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_admin_stats(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    match admin_stats(&state.db).await {
        Ok(stats) => (StatusCode::OK, Json(stats)).into_response(),
        Err(error) => {
            // A zero here would tell the admin that nothing waits for them.
            tracing::error!("Failed to load admin stats: {error}");
            json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error")
        }
    }
}

async fn admin_stats(db: &DatabaseConnection) -> Result<AdminStatsResponse, DbErr> {
    let day_ago = (Utc::now() - Duration::hours(24)).naive_utc();

    let total_users = users::Entity::find().count(db).await? as i64;
    let active_users = users::Entity::find()
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_null())
        .count(db)
        .await? as i64;
    let verified_users = users::Entity::find()
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::EmailVerified.eq(true))
        .count(db)
        .await? as i64;
    let admin_users = users::Entity::find()
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::IsAdmin.eq(true))
        .count(db)
        .await? as i64;
    let users_today = users::Entity::find()
        .filter(users::Column::CreatedAt.gte(day_ago))
        .count(db)
        .await? as i64;

    let total_links = links::Entity::find().count(db).await? as i64;
    let active_links = links::Entity::find()
        .filter(links::Column::DeletedAt.is_null())
        .count(db)
        .await? as i64;
    let links_today = links::Entity::find()
        .filter(links::Column::CreatedAt.gte(day_ago))
        .count(db)
        .await? as i64;

    // Aggregate in SQL — loading every link row to sum click counts does not
    // survive a table with millions of rows.
    let total_clicks: i64 = links::Entity::find()
        .select_only()
        .column_as(sum_click_count_as_bigint(), "total")
        .into_tuple::<Option<i64>>()
        .one(db)
        .await?
        .flatten()
        .unwrap_or(0);

    let clicks_today = click_events::Entity::find()
        .filter(click_events::Column::CreatedAt.gte(day_ago))
        .count(db)
        .await? as i64;

    let total_orgs = organizations::Entity::find().count(db).await? as i64;
    let blocked_links_count = blocked_links::Entity::find().count(db).await? as i64;
    let blocked_domains_count = blocked_domains::Entity::find().count(db).await? as i64;
    let blocked_email_domains_count = blocked_email_domains::Entity::find().count(db).await? as i64;
    let disabled_users_count = users::Entity::find()
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_not_null())
        .count(db)
        .await? as i64;

    let suspicious_links_count = links::Entity::find()
        .filter(links::Column::DeletedAt.is_null())
        .filter(suspicious_sql_condition())
        .count(db)
        .await? as i64;

    let email_case_collisions = count_email_case_collisions(db).await?;
    let open_reports = abuse_reports::Entity::find()
        .filter(abuse_reports::Column::Status.eq("open"))
        .count(db)
        .await? as i64;

    Ok(AdminStatsResponse {
        total_users,
        active_users,
        verified_users,
        admin_users,
        total_links,
        active_links,
        total_clicks,
        total_orgs,
        users_today,
        links_today,
        clicks_today,
        blocked_links_count,
        blocked_domains_count,
        blocked_email_domains_count,
        disabled_users_count,
        suspicious_links_count,
        email_case_collisions,
        open_reports,
    })
}

enum BlockDestination {
    Created(blocked_links::Model),
    AlreadyBlocked,
    InvalidUrl,
    Failed,
}

/// Insert one blocked-links row the way `POST /admin/blocked/links` does.
///
/// The stored URL is the canonical form. Cache invalidation uses `raw_url`,
/// the exact string the caller supplied, because that is what
/// `invalidate_cache_for_url` compares to `links.original_url`. An
/// already-blocked URL does not invalidate: that matches the 409 the public
/// block endpoint returns.
async fn block_destination(
    state: &AppState,
    raw_url: &str,
    reason: Option<String>,
    admin_id: i32,
) -> BlockDestination {
    let Some(url) = canonical_blocked_url(raw_url) else {
        return BlockDestination::InvalidUrl;
    };

    let existing = blocked_links::Entity::find()
        .filter(blocked_links::Column::Url.eq(&url))
        .one(&state.db)
        .await
        .ok()
        .flatten();
    if existing.is_some() {
        return BlockDestination::AlreadyBlocked;
    }

    let blocked = blocked_links::ActiveModel {
        url: Set(url),
        reason: Set(reason),
        blocked_by: Set(Some(admin_id)),
        ..Default::default()
    };

    match blocked.insert(&state.db).await {
        Ok(result) => {
            invalidate_cache_for_url(state, raw_url).await;
            BlockDestination::Created(result)
        }
        Err(_) => BlockDestination::Failed,
    }
}

/// Block a URL (admin only)
#[utoipa::path(
    post,
    path = "/admin/blocked/links",
    request_body = BlockLinkRequest,
    responses(
        (status = 201, description = "URL blocked; the response carries the canonical form that was stored", body = BlockedLinkResponse),
        (status = 400, description = "Not an http(s) URL"),
        (status = 403, description = "Admin access required"),
        (status = 409, description = "URL already blocked"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn block_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<BlockLinkRequest>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    match block_destination(&state, &payload.url, payload.reason, admin_id).await {
        BlockDestination::InvalidUrl => (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Enter a full http(s) URL, such as https://evil.org/page".to_string(),
            }),
        )
            .into_response(),
        BlockDestination::AlreadyBlocked => (
            StatusCode::CONFLICT,
            Json(AdminResponse {
                success: false,
                message: "URL is already blocked".to_string(),
            }),
        )
            .into_response(),
        BlockDestination::Failed => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to block URL".to_string(),
            }),
        )
            .into_response(),
        BlockDestination::Created(result) => (
            StatusCode::CREATED,
            Json(BlockedLinkResponse {
                id: result.id,
                url: result.url,
                reason: result.reason,
                blocked_by: result.blocked_by,
                created_at: utc_rfc3339(result.created_at),
            }),
        )
            .into_response(),
    }
}

/// Get all blocked links (admin only)
#[utoipa::path(
    get,
    path = "/admin/blocked/links",
    responses(
        (status = 200, description = "List of blocked links", body = Vec<BlockedLinkResponse>),
        (status = 403, description = "Admin access required"),
        (status = 500, description = "Database error"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_blocked_links(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let blocked = match blocked_links::Entity::find()
        .order_by_desc(blocked_links::Column::CreatedAt)
        .all(&state.db)
        .await
    {
        Ok(rows) => rows,
        Err(error) => return list_failed("blocked links", error),
    };

    let responses: Vec<BlockedLinkResponse> = blocked
        .into_iter()
        .map(|b| BlockedLinkResponse {
            id: b.id,
            url: b.url,
            reason: b.reason,
            blocked_by: b.blocked_by,
            created_at: utc_rfc3339(b.created_at),
        })
        .collect();

    (StatusCode::OK, Json(responses)).into_response()
}

/// Unblock a URL (admin only)
#[utoipa::path(
    delete,
    path = "/admin/blocked/links/{id}",
    params(
        ("id" = i32, Path, description = "Blocked link ID")
    ),
    responses(
        (status = 200, description = "URL unblocked", body = AdminResponse),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "Blocked URL not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn unblock_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let result = blocked_links::Entity::delete_by_id(id)
        .exec(&state.db)
        .await;

    match result {
        Ok(res) if res.rows_affected > 0 => (
            StatusCode::OK,
            Json(AdminResponse {
                success: true,
                message: "URL unblocked".to_string(),
            }),
        )
            .into_response(),
        _ => (
            StatusCode::NOT_FOUND,
            Json(AdminResponse {
                success: false,
                message: "Blocked URL not found".to_string(),
            }),
        )
            .into_response(),
    }
}

/// Block a domain (admin only)
#[utoipa::path(
    post,
    path = "/admin/blocked/domains",
    request_body = BlockDomainRequest,
    responses(
        (status = 201, description = "Domain blocked; the response carries the normalized domain that was stored", body = BlockedDomainResponse),
        (status = 400, description = "Invalid domain, a wildcard, or a single-label name such as `com`"),
        (status = 403, description = "Admin access required"),
        (status = 409, description = "Domain already blocked"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn block_domain(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<BlockDomainRequest>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    let Some(domain) = normalize_domain_input(&payload.domain) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Invalid domain".to_string(),
            }),
        )
            .into_response();
    };
    if let Err(message) = check_domain_block_target(&domain) {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message,
            }),
        )
            .into_response();
    }

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to block domain".to_string(),
                }),
            )
                .into_response();
        }
    };

    let existing = blocked_domains::Entity::find()
        .filter(blocked_domains::Column::Domain.eq(&domain))
        .one(&txn)
        .await
        .ok()
        .flatten();

    if existing.is_some() {
        let _ = txn.rollback().await;
        return (
            StatusCode::CONFLICT,
            Json(AdminResponse {
                success: false,
                message: "Domain is already blocked".to_string(),
            }),
        )
            .into_response();
    }

    let blocked = blocked_domains::ActiveModel {
        domain: Set(domain.clone()),
        reason: Set(payload.reason.clone()),
        blocked_by: Set(Some(admin_id)),
        ..Default::default()
    };

    let result = match blocked.insert(&txn).await {
        Ok(result) => result,
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to block domain".to_string(),
                }),
            )
                .into_response();
        }
    };

    let affected_codes = match soft_disable_links_for_domain(&txn, &domain).await {
        Ok(codes) => codes,
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to disable matching links".to_string(),
                }),
            )
                .into_response();
        }
    };

    if txn.commit().await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to block domain".to_string(),
            }),
        )
            .into_response();
    }

    crate::handlers::links::invalidate_cached_codes(&state, &affected_codes).await;

    (
        StatusCode::CREATED,
        Json(BlockedDomainResponse {
            id: result.id,
            domain: result.domain,
            reason: result.reason,
            blocked_by: result.blocked_by,
            created_at: utc_rfc3339(result.created_at),
            affected_links: Some(affected_codes.len() as u64),
        }),
    )
        .into_response()
}

/// Get all blocked domains (admin only)
#[utoipa::path(
    get,
    path = "/admin/blocked/domains",
    responses(
        (status = 200, description = "List of blocked domains", body = Vec<BlockedDomainResponse>),
        (status = 403, description = "Admin access required"),
        (status = 500, description = "Database error"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_blocked_domains(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let blocked = match blocked_domains::Entity::find()
        .order_by_desc(blocked_domains::Column::CreatedAt)
        .all(&state.db)
        .await
    {
        Ok(rows) => rows,
        Err(error) => return list_failed("blocked domains", error),
    };

    let responses: Vec<BlockedDomainResponse> = blocked
        .into_iter()
        .map(|b| BlockedDomainResponse {
            id: b.id,
            domain: b.domain,
            reason: b.reason,
            blocked_by: b.blocked_by,
            created_at: utc_rfc3339(b.created_at),
            affected_links: None,
        })
        .collect();

    (StatusCode::OK, Json(responses)).into_response()
}

/// Unblock a domain (admin only)
#[utoipa::path(
    delete,
    path = "/admin/blocked/domains/{id}",
    params(
        ("id" = i32, Path, description = "Blocked domain ID")
    ),
    responses(
        (status = 200, description = "Domain unblocked", body = AdminResponse),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "Blocked domain not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn unblock_domain(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let result = blocked_domains::Entity::delete_by_id(id)
        .exec(&state.db)
        .await;

    match result {
        Ok(res) if res.rows_affected > 0 => (
            StatusCode::OK,
            Json(AdminResponse {
                success: true,
                message: "Domain unblocked".to_string(),
            }),
        )
            .into_response(),
        _ => (
            StatusCode::NOT_FOUND,
            Json(AdminResponse {
                success: false,
                message: "Blocked domain not found".to_string(),
            }),
        )
            .into_response(),
    }
}

/// Block an email domain and disable matching existing users. A disabled
/// user's links and bio page stop serving until the user is re-enabled.
#[utoipa::path(
    post,
    path = "/admin/blocked/email-domains",
    request_body = BlockEmailDomainRequest,
    responses(
        (status = 201, description = "Email domain blocked; the response carries the normalized domain that was stored", body = BlockedEmailDomainResponse),
        (status = 400, description = "Invalid email domain, a wildcard, a single-label name such as `com`, or block would disable the acting admin"),
        (status = 403, description = "Admin access required"),
        (status = 409, description = "Email domain already blocked"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn block_email_domain(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<BlockEmailDomainRequest>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    let Some(domain) = normalize_email_domain_input(&payload.domain) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Invalid email domain".to_string(),
            }),
        )
            .into_response();
    };
    if let Err(message) = check_domain_block_target(&domain) {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message,
            }),
        )
            .into_response();
    }

    if is_reserved_email_domain(&domain) {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Email domain is already blocked by reserved-domain policy".to_string(),
            }),
        )
            .into_response();
    }

    let admin_user = match users::Entity::find_by_id(admin_id).one(&state.db).await {
        Ok(Some(user)) => user,
        _ => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to block email domain".to_string(),
                }),
            )
                .into_response();
        }
    };
    if user_matches_email_domain(&admin_user, &domain) {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: format!(
                    "Blocking this domain would disable the acting admin account {}",
                    admin_user.email
                ),
            }),
        )
            .into_response();
    }

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to block email domain".to_string(),
                }),
            )
                .into_response();
        }
    };

    let existing = blocked_email_domains::Entity::find()
        .filter(blocked_email_domains::Column::Domain.eq(&domain))
        .one(&txn)
        .await
        .ok()
        .flatten();

    if existing.is_some() {
        let _ = txn.rollback().await;
        return (
            StatusCode::CONFLICT,
            Json(AdminResponse {
                success: false,
                message: "Email domain is already blocked".to_string(),
            }),
        )
            .into_response();
    }

    let blocked = blocked_email_domains::ActiveModel {
        domain: Set(domain.clone()),
        reason: Set(payload.reason.clone()),
        blocked_by: Set(Some(admin_id)),
        ..Default::default()
    };

    let result = match blocked.insert(&txn).await {
        Ok(result) => result,
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to block email domain".to_string(),
                }),
            )
                .into_response();
        }
    };

    let disabled_user_ids =
        match disable_users_for_email_domain(&txn, &domain, admin_id, payload.reason.as_deref())
            .await
        {
            Ok(ids) => ids,
            Err(_) => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(AdminResponse {
                        success: false,
                        message: "Failed to disable matching users".to_string(),
                    }),
                )
                    .into_response();
            }
        };

    if txn.commit().await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to block email domain".to_string(),
            }),
        )
            .into_response();
    }

    // Disabled owners' links stop serving (see `link_owner_is_active`), so
    // drop any cached redirect for them now rather than after the cache TTL.
    invalidate_cache_for_owners(&state, &disabled_user_ids).await;

    (
        StatusCode::CREATED,
        Json(BlockedEmailDomainResponse {
            id: result.id,
            domain: result.domain,
            reason: result.reason,
            blocked_by: result.blocked_by,
            created_at: utc_rfc3339(result.created_at),
            affected_users: Some(disabled_user_ids.len() as u64),
        }),
    )
        .into_response()
}

/// Get all blocked email domains.
#[utoipa::path(
    get,
    path = "/admin/blocked/email-domains",
    responses(
        (status = 200, description = "List of blocked email domains", body = Vec<BlockedEmailDomainResponse>),
        (status = 403, description = "Admin access required"),
        (status = 500, description = "Database error"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_blocked_email_domains(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let blocked = match blocked_email_domains::Entity::find()
        .order_by_desc(blocked_email_domains::Column::CreatedAt)
        .all(&state.db)
        .await
    {
        Ok(rows) => rows,
        Err(error) => return list_failed("blocked email domains", error),
    };

    let responses = blocked
        .into_iter()
        .map(|b| BlockedEmailDomainResponse {
            id: b.id,
            domain: b.domain,
            reason: b.reason,
            blocked_by: b.blocked_by,
            created_at: utc_rfc3339(b.created_at),
            affected_users: None,
        })
        .collect::<Vec<_>>();

    (StatusCode::OK, Json(responses)).into_response()
}

/// Unblock an email domain. Existing disabled users are not auto-restored.
#[utoipa::path(
    delete,
    path = "/admin/blocked/email-domains/{id}",
    params(
        ("id" = i32, Path, description = "Blocked email domain ID")
    ),
    responses(
        (status = 200, description = "Email domain unblocked", body = AdminResponse),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "Blocked email domain not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn unblock_email_domain(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let result = blocked_email_domains::Entity::delete_by_id(id)
        .exec(&state.db)
        .await;

    match result {
        Ok(res) if res.rows_affected > 0 => (
            StatusCode::OK,
            Json(AdminResponse {
                success: true,
                message: "Email domain unblocked".to_string(),
            }),
        )
            .into_response(),
        _ => (
            StatusCode::NOT_FOUND,
            Json(AdminResponse {
                success: false,
                message: "Blocked email domain not found".to_string(),
            }),
        )
            .into_response(),
    }
}

/// Get all users with per-user aggregates (admin only)
#[utoipa::path(
    get,
    path = "/admin/users",
    params(AdminUsersQuery),
    responses(
        (status = 200, description = "Paginated list of users with link/click aggregates", body = AdminUsersListResponse),
        (status = 400, description = "`search` holds a NUL character"),
        (status = 403, description = "Admin access required"),
        (status = 500, description = "Database error"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_all_users(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AdminUsersQuery>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let (page, per_page) = clamp_pagination(query.page, query.per_page);

    let mut finder = users::Entity::find();

    match query.status.as_deref() {
        Some("active") => {
            finder = finder
                .filter(users::Column::DeletedAt.is_null())
                .filter(users::Column::DisabledAt.is_null())
        }
        Some("deleted") => finder = finder.filter(users::Column::DeletedAt.is_not_null()),
        Some("disabled") => {
            finder = finder
                .filter(users::Column::DeletedAt.is_null())
                .filter(users::Column::DisabledAt.is_not_null())
        }
        Some("admins") => {
            finder = finder
                .filter(users::Column::IsAdmin.eq(true))
                .filter(users::Column::DeletedAt.is_null())
        }
        Some("unverified") => {
            finder = finder
                .filter(users::Column::EmailVerified.eq(false))
                .filter(users::Column::DeletedAt.is_null())
        }
        _ => {}
    }

    if let Some(search) = query
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Err(e) = check_no_nul("search", search) {
            return json_error(StatusCode::BAD_REQUEST, e);
        }
        let pattern = ilike_pattern(search);
        finder = finder.filter(
            Condition::any()
                .add(Expr::col((users::Entity, users::Column::Email)).ilike(pattern.clone()))
                .add(Expr::col((users::Entity, users::Column::DisplayName)).ilike(pattern.clone()))
                .add(Expr::col((users::Entity, users::Column::BioUsername)).ilike(pattern)),
        );
    }

    // `id` breaks ties. Many rows can share `created_at`, and without a unique
    // trailing key the database may order them differently for each page.
    finder = match query.order.as_deref() {
        Some("asc") => finder
            .order_by_asc(users::Column::CreatedAt)
            .order_by_asc(users::Column::Id),
        _ => finder
            .order_by_desc(users::Column::CreatedAt)
            .order_by_desc(users::Column::Id),
    };

    let paginator = finder.paginate(&state.db, per_page);
    let total = match paginator.num_items().await {
        Ok(total) => total,
        Err(error) => return list_failed("admin users", error),
    };
    let users_page = match paginator.fetch_page(page - 1).await {
        Ok(rows) => rows,
        Err(error) => return list_failed("admin users", error),
    };

    // Aggregates for just the users on this page — grouped queries instead of
    // per-user lookups.
    let user_ids: Vec<i32> = users_page.iter().map(|u| u.id).collect();

    let mut link_stats: HashMap<i32, (i64, i64)> = HashMap::new();
    let mut api_key_counts: HashMap<i32, i64> = HashMap::new();
    let mut passkey_counts: HashMap<i32, i64> = HashMap::new();
    let mut orgs_owned_counts: HashMap<i32, i64> = HashMap::new();

    if !user_ids.is_empty() {
        let rows: Vec<(Option<i32>, i64, Option<i64>)> = match links::Entity::find()
            .select_only()
            .column(links::Column::UserId)
            .column_as(links::Column::Id.count(), "links_count")
            .column_as(sum_click_count_as_bigint(), "clicks")
            .filter(links::Column::UserId.is_in(user_ids.clone()))
            .filter(links::Column::DeletedAt.is_null())
            .group_by(links::Column::UserId)
            .into_tuple()
            .all(&state.db)
            .await
        {
            Ok(rows) => rows,
            Err(error) => return list_failed("admin users", error),
        };
        for (user_id, count, clicks) in rows {
            if let Some(user_id) = user_id {
                link_stats.insert(user_id, (count, clicks.unwrap_or(0)));
            }
        }

        let rows: Vec<(i32, i64)> = match api_keys::Entity::find()
            .select_only()
            .column(api_keys::Column::UserId)
            .column_as(api_keys::Column::Id.count(), "count")
            .filter(api_keys::Column::UserId.is_in(user_ids.clone()))
            .group_by(api_keys::Column::UserId)
            .into_tuple()
            .all(&state.db)
            .await
        {
            Ok(rows) => rows,
            Err(error) => return list_failed("admin users", error),
        };
        api_key_counts.extend(rows);

        let rows: Vec<(i32, i64)> = match passkeys::Entity::find()
            .select_only()
            .column(passkeys::Column::UserId)
            .column_as(passkeys::Column::Id.count(), "count")
            .filter(passkeys::Column::UserId.is_in(user_ids.clone()))
            .group_by(passkeys::Column::UserId)
            .into_tuple()
            .all(&state.db)
            .await
        {
            Ok(rows) => rows,
            Err(error) => return list_failed("admin users", error),
        };
        passkey_counts.extend(rows);

        let rows: Vec<(i32, i64)> = match organizations::Entity::find()
            .select_only()
            .column(organizations::Column::OwnerId)
            .column_as(organizations::Column::Id.count(), "count")
            .filter(organizations::Column::OwnerId.is_in(user_ids.clone()))
            .group_by(organizations::Column::OwnerId)
            .into_tuple()
            .all(&state.db)
            .await
        {
            Ok(rows) => rows,
            Err(error) => return list_failed("admin users", error),
        };
        orgs_owned_counts.extend(rows);
    }

    let purge_days = crate::utils::account_purge::account_purge_days();
    let responses: Vec<AdminUserResponse> = users_page
        .into_iter()
        .map(|u| {
            let (links_count, total_clicks) = link_stats.get(&u.id).copied().unwrap_or((0, 0));
            AdminUserResponse {
                id: u.id,
                email: u.email,
                display_name: u.display_name,
                is_admin: u.is_admin,
                email_verified: u.email_verified,
                created_at: utc_rfc3339(u.created_at),
                deleted_at: u.deleted_at.map(utc_rfc3339),
                purge_at: u
                    .deleted_at
                    .zip(purge_days)
                    .and_then(|(at, days)| crate::utils::account_purge::purge_due_at(at, days))
                    .map(utc_rfc3339),
                disabled_at: u.disabled_at.map(utc_rfc3339),
                disabled_reason: u.disabled_reason,
                disabled_by: u.disabled_by,
                bio_username: u.bio_username,
                bio_enabled: u.bio_enabled,
                links_count,
                total_clicks,
                api_keys_count: api_key_counts.get(&u.id).copied().unwrap_or(0),
                passkeys_count: passkey_counts.get(&u.id).copied().unwrap_or(0),
                orgs_owned: orgs_owned_counts.get(&u.id).copied().unwrap_or(0),
            }
        })
        .collect();

    (
        StatusCode::OK,
        Json(AdminUsersListResponse {
            users: responses,
            total,
            page,
            per_page,
        }),
    )
        .into_response()
}

// ==================== ADMIN: ALL LINKS ====================

#[derive(Deserialize, IntoParams)]
pub struct AdminLinksQuery {
    /// 1-based page number (default 1)
    pub page: Option<u64>,
    /// Items per page, 1-100 (default 25)
    pub per_page: Option<u64>,
    /// Substring match on code, destination URL, title, or owner email
    pub search: Option<String>,
    /// Filter: all (default) | live | deleted
    pub status: Option<String>,
    /// Only links belonging to this user
    pub user_id: Option<i32>,
    /// Sort key: created (default) | clicks
    pub sort: Option<String>,
    /// Sort order: desc (default) | asc
    pub order: Option<String>,
    /// When true, return only links flagged suspicious: a dangerous file type, a
    /// raw IP host, or a name reserved for tests and examples.
    pub suspicious: Option<bool>,
}

#[derive(Serialize, ToSchema)]
pub struct AdminLinkResponse {
    pub id: i32,
    pub code: String,
    pub original_url: String,
    pub title: Option<String>,
    pub user_id: Option<i32>,
    pub user_email: Option<String>,
    pub org_id: Option<i32>,
    pub folder_id: Option<i32>,
    pub click_count: i64,
    pub max_clicks: Option<i32>,
    pub created_at: String,
    pub starts_at: Option<String>,
    pub expires_at: Option<String>,
    pub deleted_at: Option<String>,
    pub burned_at: Option<String>,
    pub is_pinned: bool,
    pub burn_after_reading: bool,
    pub safe_link_interstitial: bool,
    pub bio_visible: bool,
    pub has_password: bool,
    /// Whether the short link is served: also false when its owner is disabled
    /// or deleted, or its destination is blocked.
    pub is_active: bool,
    pub inactive_reason: Option<String>,
    /// True when the destination trips an abuse heuristic (dangerous file type,
    /// raw-IP host, or a name reserved for tests and examples). Computed live, independent of the creation-time guard.
    pub suspicious: bool,
    /// Human-readable reason the link is flagged, when `suspicious`.
    pub suspicion_reason: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct AdminLinksListResponse {
    pub links: Vec<AdminLinkResponse>,
    pub total: u64,
    pub page: u64,
    pub per_page: u64,
}

/// List every link in the system, across all users (admin only)
#[utoipa::path(
    get,
    path = "/admin/links",
    params(AdminLinksQuery),
    responses(
        (status = 200, description = "Paginated list of all links with owner info", body = AdminLinksListResponse),
        (status = 400, description = "`search` holds a NUL character"),
        (status = 403, description = "Admin access required"),
        (status = 500, description = "Database error"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_all_links(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AdminLinksQuery>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let (page, per_page) = clamp_pagination(query.page, query.per_page);

    // Join the owner so search can match their email and the response can
    // show who a link belongs to.
    let mut finder = links::Entity::find().find_also_related(users::Entity);

    match query.status.as_deref() {
        Some("live") => finder = finder.filter(links::Column::DeletedAt.is_null()),
        Some("deleted") => finder = finder.filter(links::Column::DeletedAt.is_not_null()),
        _ => {}
    }

    if let Some(user_id) = query.user_id {
        finder = finder.filter(links::Column::UserId.eq(user_id));
    }

    if query.suspicious == Some(true) {
        finder = finder.filter(suspicious_sql_condition());
    }

    if let Some(search) = query
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Err(e) = check_no_nul("search", search) {
            return json_error(StatusCode::BAD_REQUEST, e);
        }
        let pattern = ilike_pattern(search);
        finder = finder.filter(
            Condition::any()
                .add(Expr::col((links::Entity, links::Column::Code)).ilike(pattern.clone()))
                .add(Expr::col((links::Entity, links::Column::OriginalUrl)).ilike(pattern.clone()))
                .add(Expr::col((links::Entity, links::Column::Title)).ilike(pattern.clone()))
                .add(Expr::col((users::Entity, users::Column::Email)).ilike(pattern)),
        );
    }

    let descending = !matches!(query.order.as_deref(), Some("asc"));
    // `id` is the tie-break, in the same direction as the requested order.
    // Click counts and creation times are not unique, so a page boundary can
    // otherwise repeat a row and drop another.
    finder = match (query.sort.as_deref(), descending) {
        (Some("clicks"), true) => finder
            .order_by_desc(links::Column::ClickCount)
            .order_by_desc(links::Column::Id),
        (Some("clicks"), false) => finder
            .order_by_asc(links::Column::ClickCount)
            .order_by_asc(links::Column::Id),
        (_, false) => finder
            .order_by_asc(links::Column::CreatedAt)
            .order_by_asc(links::Column::Id),
        (_, true) => finder
            .order_by_desc(links::Column::CreatedAt)
            .order_by_desc(links::Column::Id),
    };

    let paginator = finder.paginate(&state.db, per_page);
    let total = match paginator.num_items().await {
        Ok(total) => total,
        Err(error) => return list_failed("admin links", error),
    };
    let rows = match paginator.fetch_page(page - 1).await {
        Ok(rows) => rows,
        Err(error) => return list_failed("admin links", error),
    };

    // What else stops a link: the redirect also refuses one whose owner is
    // disabled or deleted, and one whose destination is on the blocklist.
    let stopped_by_owner = match crate::utils::link_owner::stopped_by_owner(
        &state.db,
        rows.iter().map(|(link, _)| link),
    )
    .await
    {
        Ok(stopped) => stopped,
        Err(error) => return list_failed("admin links", error),
    };
    let mut blocked_cache: HashMap<String, bool> = HashMap::new();
    let mut stopped: HashMap<i32, &'static str> = HashMap::new();
    for (link, _) in rows.iter().filter(|(link, _)| link.is_active()) {
        if let Some(reason) = stopped_by_owner.get(&link.id) {
            stopped.insert(link.id, reason);
            continue;
        }
        match cached_destination_blocked(&state.db, &link.original_url, &mut blocked_cache).await {
            Ok(true) => {
                stopped.insert(link.id, "Destination is blocked");
            }
            Ok(false) => {}
            Err(error) => return list_failed("admin links", error),
        }
    }

    let responses: Vec<AdminLinkResponse> = rows
        .into_iter()
        .map(|(link, owner)| {
            let stopped = stopped.get(&link.id).copied();
            let is_active = link.is_active() && stopped.is_none();
            let inactive_reason = link.inactive_reason().or(stopped).map(str::to_string);
            let suspicion_reason = crate::utils::url_policy::suspicion_reason(&link.original_url);
            AdminLinkResponse {
                id: link.id,
                code: link.code,
                original_url: link.original_url,
                title: link.title,
                user_id: link.user_id,
                user_email: owner.map(|u| u.email),
                org_id: link.org_id,
                folder_id: link.folder_id,
                click_count: link.click_count,
                max_clicks: link.max_clicks,
                created_at: utc_rfc3339(link.created_at),
                starts_at: link.starts_at.map(utc_rfc3339),
                expires_at: link.expires_at.map(utc_rfc3339),
                deleted_at: link.deleted_at.map(utc_rfc3339),
                burned_at: link.burned_at.map(utc_rfc3339),
                is_pinned: link.is_pinned,
                burn_after_reading: link.burn_after_reading,
                safe_link_interstitial: link.safe_link_interstitial,
                bio_visible: link.bio_visible,
                has_password: link.password_hash.is_some(),
                is_active,
                inactive_reason,
                suspicious: suspicion_reason.is_some(),
                suspicion_reason,
            }
        })
        .collect();

    (
        StatusCode::OK,
        Json(AdminLinksListResponse {
            links: responses,
            total,
            page,
            per_page,
        }),
    )
        .into_response()
}

/// Soft delete any user's link (admin only)
#[utoipa::path(
    delete,
    path = "/admin/links/{link_id}",
    params(
        ("link_id" = i32, Path, description = "Link ID to soft delete")
    ),
    responses(
        (status = 200, description = "Link deleted", body = AdminResponse),
        (status = 400, description = "Link already deleted"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "Link not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn admin_delete_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(link_id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let link = links::Entity::find_by_id(link_id)
        .one(&state.db)
        .await
        .unwrap_or(None);

    let Some(link) = link else {
        return (
            StatusCode::NOT_FOUND,
            Json(AdminResponse {
                success: false,
                message: "Link not found".to_string(),
            }),
        )
            .into_response();
    };

    if link.deleted_at.is_some() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Link already deleted".to_string(),
            }),
        )
            .into_response();
    }

    let code = link.code.clone();
    let mut active: links::ActiveModel = link.into();
    active.deleted_at = Set(Some(Utc::now().naive_utc()));

    if active.update(&state.db).await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to delete link".to_string(),
            }),
        )
            .into_response();
    }

    // Drop any cached redirect so the takedown is immediate, not after TTL.
    if let Some(cache) = &state.redis_cache {
        let _ = cache.invalidate_link(&code).await;
    }

    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message: format!("Link {} deleted", code),
        }),
    )
        .into_response()
}

/// Restore a soft-deleted link (admin only)
#[utoipa::path(
    post,
    path = "/admin/links/{link_id}/restore",
    params(
        ("link_id" = i32, Path, description = "Link ID to restore")
    ),
    responses(
        (status = 200, description = "Link restored", body = AdminResponse),
        (status = 400, description = "Link is not deleted"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "Link not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn admin_restore_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(link_id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let link = links::Entity::find_by_id(link_id)
        .one(&state.db)
        .await
        .unwrap_or(None);

    let Some(link) = link else {
        return (
            StatusCode::NOT_FOUND,
            Json(AdminResponse {
                success: false,
                message: "Link not found".to_string(),
            }),
        )
            .into_response();
    };

    if link.deleted_at.is_none() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Link is not deleted".to_string(),
            }),
        )
            .into_response();
    }

    let code = link.code.clone();
    let mut active: links::ActiveModel = link.into();
    active.deleted_at = Set(None);

    if active.update(&state.db).await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to restore link".to_string(),
            }),
        )
            .into_response();
    }

    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message: format!("Link {} restored", code),
        }),
    )
        .into_response()
}

#[derive(Deserialize, ToSchema)]
pub struct BulkLinkIdsRequest {
    /// Link IDs to act on. At most 500.
    pub ids: Vec<i32>,
}

#[derive(Serialize, ToSchema)]
pub struct BulkLinkActionResponse {
    pub success: bool,
    pub affected: u64,
    pub message: String,
}

/// Soft delete many links at once (admin only) — the fast path for clearing an
/// abuse spree. Invalidates the redirect cache for each affected code.
#[utoipa::path(
    post,
    path = "/admin/links/bulk/delete",
    request_body = BulkLinkIdsRequest,
    responses(
        (status = 200, description = "Links deleted", body = BulkLinkActionResponse),
        (status = 400, description = "No IDs provided, or more than 500"),
        (status = 403, description = "Admin access required"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn admin_bulk_delete_links(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<BulkLinkIdsRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }
    if payload.ids.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "No link IDs provided".to_string(),
            }),
        )
            .into_response();
    }
    if payload.ids.len() > MAX_IDS_PER_REQUEST {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: format!("Too many items in one request (max {MAX_IDS_PER_REQUEST})"),
            }),
        )
            .into_response();
    }

    // Collect the codes first so we can purge them from the redirect cache after
    // the update (soft delete is an UPDATE, so nothing cascades on its own).
    let affected_links = links::Entity::find()
        .filter(links::Column::Id.is_in(payload.ids.clone()))
        .filter(links::Column::DeletedAt.is_null())
        .all(&state.db)
        .await
        .unwrap_or_default();
    let codes: Vec<String> = affected_links.iter().map(|l| l.code.clone()).collect();

    let res = links::Entity::update_many()
        .col_expr(
            links::Column::DeletedAt,
            Expr::value(Utc::now().naive_utc()),
        )
        .filter(links::Column::Id.is_in(payload.ids.clone()))
        .filter(links::Column::DeletedAt.is_null())
        .exec(&state.db)
        .await;

    match res {
        Ok(r) => {
            if let Some(cache) = &state.redis_cache {
                for code in &codes {
                    let _ = cache.invalidate_link(code).await;
                }
            }
            (
                StatusCode::OK,
                Json(BulkLinkActionResponse {
                    success: true,
                    affected: r.rows_affected,
                    message: format!("Deleted {} link(s)", r.rows_affected),
                }),
            )
                .into_response()
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to delete links".to_string(),
            }),
        )
            .into_response(),
    }
}

/// Restore many soft-deleted links at once (admin only).
#[utoipa::path(
    post,
    path = "/admin/links/bulk/restore",
    request_body = BulkLinkIdsRequest,
    responses(
        (status = 200, description = "Links restored", body = BulkLinkActionResponse),
        (status = 400, description = "No IDs provided, or more than 500"),
        (status = 403, description = "Admin access required"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn admin_bulk_restore_links(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<BulkLinkIdsRequest>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }
    if payload.ids.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "No link IDs provided".to_string(),
            }),
        )
            .into_response();
    }
    if payload.ids.len() > MAX_IDS_PER_REQUEST {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: format!("Too many items in one request (max {MAX_IDS_PER_REQUEST})"),
            }),
        )
            .into_response();
    }

    let res = links::Entity::update_many()
        .col_expr(
            links::Column::DeletedAt,
            Expr::value(Option::<chrono::NaiveDateTime>::None),
        )
        .filter(links::Column::Id.is_in(payload.ids.clone()))
        .filter(links::Column::DeletedAt.is_not_null())
        .exec(&state.db)
        .await;

    match res {
        Ok(r) => (
            StatusCode::OK,
            Json(BulkLinkActionResponse {
                success: true,
                affected: r.rows_affected,
                message: format!("Restored {} link(s)", r.rows_affected),
            }),
        )
            .into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to restore links".to_string(),
            }),
        )
            .into_response(),
    }
}

#[derive(Serialize, ToSchema)]
pub struct BlockFromLinkResponse {
    pub success: bool,
    pub domain: String,
    pub affected_links: u64,
    pub message: String,
}

/// One-click takedown from the Links tab: block the destination's host (so no
/// link can point at it again) and soft-delete this link. The host is extracted
/// server-side from the stored URL rather than trusted from the client.
#[utoipa::path(
    post,
    path = "/admin/links/{link_id}/block-domain",
    params(
        ("link_id" = i32, Path, description = "Link whose destination host to block")
    ),
    responses(
        (status = 200, description = "Domain blocked and link deleted", body = BlockFromLinkResponse),
        (status = 400, description = "Link has no usable host"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "Link not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn admin_block_domain_from_link(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(link_id): Path<i32>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(e) => return e.into_response(),
    };

    let link = links::Entity::find_by_id(link_id)
        .one(&state.db)
        .await
        .unwrap_or(None);

    let Some(link) = link else {
        return (
            StatusCode::NOT_FOUND,
            Json(AdminResponse {
                success: false,
                message: "Link not found".to_string(),
            }),
        )
            .into_response();
    };

    let host = url::Url::parse(&link.original_url)
        .ok()
        .and_then(|u| u.host_str().and_then(normalize_hostname));

    let Some(domain) = host.filter(|h| !h.is_empty()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Link destination has no host to block".to_string(),
            }),
        )
            .into_response();
    };

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to block domain".to_string(),
                }),
            )
                .into_response();
        }
    };

    // Block the domain if not already blocked (idempotent).
    let already = blocked_domains::Entity::find()
        .filter(blocked_domains::Column::Domain.eq(&domain))
        .one(&txn)
        .await
        .ok()
        .flatten();
    if already.is_none() {
        let blocked = blocked_domains::ActiveModel {
            domain: Set(domain.clone()),
            reason: Set(Some("Blocked via admin link takedown".to_string())),
            blocked_by: Set(Some(admin_id)),
            ..Default::default()
        };
        if blocked.insert(&txn).await.is_err() {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to block domain".to_string(),
                }),
            )
                .into_response();
        }
    }

    let code = link.code.clone();
    let affected_codes = match soft_disable_links_for_domain(&txn, &domain).await {
        Ok(codes) => codes,
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AdminResponse {
                    success: false,
                    message: "Failed to disable matching links".to_string(),
                }),
            )
                .into_response();
        }
    };

    if txn.commit().await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to block domain".to_string(),
            }),
        )
            .into_response();
    }

    crate::handlers::links::invalidate_cached_codes(&state, &affected_codes).await;

    (
        StatusCode::OK,
        Json(BlockFromLinkResponse {
            success: true,
            domain: domain.clone(),
            affected_links: affected_codes.len() as u64,
            message: format!(
                "Blocked {} and disabled {} matching link(s), including {}",
                domain,
                affected_codes.len(),
                code
            ),
        }),
    )
        .into_response()
}

/// Force-verify a user's email (admin only)
#[utoipa::path(
    post,
    path = "/admin/users/{user_id}/verify-email",
    params(
        ("user_id" = i32, Path, description = "User ID to verify")
    ),
    responses(
        (status = 200, description = "Email marked verified", body = AdminResponse),
        (status = 400, description = "Email already verified"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "User not found"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn admin_verify_email(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<i32>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let user = users::Entity::find_by_id(user_id)
        .filter(users::Column::DeletedAt.is_null())
        .one(&state.db)
        .await
        .unwrap_or(None);

    let Some(user) = user else {
        return (
            StatusCode::NOT_FOUND,
            Json(AdminResponse {
                success: false,
                message: "User not found".to_string(),
            }),
        )
            .into_response();
    };

    if user.email_verified {
        return (
            StatusCode::BAD_REQUEST,
            Json(AdminResponse {
                success: false,
                message: "Email is already verified".to_string(),
            }),
        )
            .into_response();
    }

    let mut active: users::ActiveModel = user.into();
    active.email_verified = Set(true);
    active.verification_token = Set(None);
    active.verification_token_expires = Set(None);

    if active.update(&state.db).await.is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(AdminResponse {
                success: false,
                message: "Failed to verify email".to_string(),
            }),
        )
            .into_response();
    }

    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message: format!("Email verified for user {}", user_id),
        }),
    )
        .into_response()
}

// ==================== ADMIN: ORGANIZATIONS ====================

#[derive(Deserialize, IntoParams)]
pub struct AdminOrgsQuery {
    /// 1-based page number (default 1)
    pub page: Option<u64>,
    /// Items per page, 1-100 (default 25)
    pub per_page: Option<u64>,
    /// Substring match on org name or slug
    pub search: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct AdminOrgResponse {
    pub id: i32,
    pub name: String,
    pub slug: String,
    pub owner_id: i32,
    pub owner_email: Option<String>,
    pub member_count: i64,
    pub links_count: i64,
    pub created_at: String,
}

#[derive(Serialize, ToSchema)]
pub struct AdminOrgsListResponse {
    pub orgs: Vec<AdminOrgResponse>,
    pub total: u64,
    pub page: u64,
    pub per_page: u64,
}

/// List every organization with owner and member counts (admin only)
#[utoipa::path(
    get,
    path = "/admin/orgs",
    params(AdminOrgsQuery),
    responses(
        (status = 200, description = "Paginated list of all organizations", body = AdminOrgsListResponse),
        (status = 400, description = "`search` holds a NUL character"),
        (status = 403, description = "Admin access required"),
        (status = 500, description = "Database error"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_all_orgs(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AdminOrgsQuery>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let (page, per_page) = clamp_pagination(query.page, query.per_page);

    let mut finder = organizations::Entity::find();

    if let Some(search) = query
        .search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if let Err(e) = check_no_nul("search", search) {
            return json_error(StatusCode::BAD_REQUEST, e);
        }
        let pattern = ilike_pattern(search);
        finder = finder.filter(
            Condition::any()
                .add(
                    Expr::col((organizations::Entity, organizations::Column::Name))
                        .ilike(pattern.clone()),
                )
                .add(
                    Expr::col((organizations::Entity, organizations::Column::Slug)).ilike(pattern),
                ),
        );
    }

    let paginator = finder
        .order_by_desc(organizations::Column::CreatedAt)
        .order_by_desc(organizations::Column::Id)
        .paginate(&state.db, per_page);
    let total = match paginator.num_items().await {
        Ok(total) => total,
        Err(error) => return list_failed("admin orgs", error),
    };
    let orgs_page = match paginator.fetch_page(page - 1).await {
        Ok(rows) => rows,
        Err(error) => return list_failed("admin orgs", error),
    };

    let org_ids: Vec<i32> = orgs_page.iter().map(|o| o.id).collect();
    let owner_ids: Vec<i32> = orgs_page.iter().map(|o| o.owner_id).collect();

    let mut member_counts: HashMap<i32, i64> = HashMap::new();
    let mut link_counts: HashMap<i32, i64> = HashMap::new();
    let mut owner_emails: HashMap<i32, String> = HashMap::new();

    if !org_ids.is_empty() {
        let rows: Vec<(i32, i64)> = match org_members::Entity::find()
            .select_only()
            .column(org_members::Column::OrgId)
            .column_as(org_members::Column::Id.count(), "count")
            .inner_join(users::Entity)
            .filter(org_members::Column::OrgId.is_in(org_ids.clone()))
            .filter(users::Column::DeletedAt.is_null())
            .group_by(org_members::Column::OrgId)
            .into_tuple()
            .all(&state.db)
            .await
        {
            Ok(rows) => rows,
            Err(error) => return list_failed("admin orgs", error),
        };
        member_counts.extend(rows);

        let rows: Vec<(Option<i32>, i64)> = match links::Entity::find()
            .select_only()
            .column(links::Column::OrgId)
            .column_as(links::Column::Id.count(), "count")
            .filter(links::Column::OrgId.is_in(org_ids.clone()))
            .filter(links::Column::DeletedAt.is_null())
            .group_by(links::Column::OrgId)
            .into_tuple()
            .all(&state.db)
            .await
        {
            Ok(rows) => rows,
            Err(error) => return list_failed("admin orgs", error),
        };
        for (org_id, count) in rows {
            if let Some(org_id) = org_id {
                link_counts.insert(org_id, count);
            }
        }

        let owners = match users::Entity::find()
            .filter(users::Column::Id.is_in(owner_ids))
            .all(&state.db)
            .await
        {
            Ok(rows) => rows,
            Err(error) => return list_failed("admin orgs", error),
        };
        for owner in owners {
            owner_emails.insert(owner.id, owner.email);
        }
    }

    let responses: Vec<AdminOrgResponse> = orgs_page
        .into_iter()
        .map(|o| AdminOrgResponse {
            id: o.id,
            name: o.name,
            slug: o.slug,
            owner_id: o.owner_id,
            owner_email: owner_emails.get(&o.owner_id).cloned(),
            member_count: member_counts.get(&o.id).copied().unwrap_or(0),
            links_count: link_counts.get(&o.id).copied().unwrap_or(0),
            created_at: utc_rfc3339(o.created_at),
        })
        .collect();

    (
        StatusCode::OK,
        Json(AdminOrgsListResponse {
            orgs: responses,
            total,
            page,
            per_page,
        }),
    )
        .into_response()
}

// ==================== ADMIN: ACTIVITY TIMESERIES ====================

#[derive(Deserialize, IntoParams)]
pub struct AdminActivityQuery {
    /// Days of history, 1-365 (default 30)
    pub days: Option<u64>,
}

#[derive(Serialize, ToSchema)]
pub struct ActivityDay {
    pub date: String,
    pub new_users: i64,
    pub new_links: i64,
    pub clicks: i64,
}

#[derive(Serialize, ToSchema)]
pub struct AdminActivityResponse {
    pub days: Vec<ActivityDay>,
}

/// Count rows per day for a table since `cutoff`. Table name comes from a
/// fixed internal list, never user input.
async fn day_counts(
    db: &DatabaseConnection,
    table: &str,
    cutoff: chrono::NaiveDateTime,
) -> Result<HashMap<String, i64>, DbErr> {
    let sql = format!(
        "SELECT to_char(created_at::date, 'YYYY-MM-DD') AS day, COUNT(*)::bigint AS cnt \
         FROM {} WHERE created_at >= $1 GROUP BY 1",
        table
    );
    let rows = db
        .query_all(Statement::from_sql_and_values(
            DbBackend::Postgres,
            &sql,
            [cutoff.into()],
        ))
        .await?;

    rows.iter()
        .map(|row| Ok((row.try_get("", "day")?, row.try_get("", "cnt")?)))
        .collect()
}

/// Daily signups, link creations, and clicks for the admin overview chart
#[utoipa::path(
    get,
    path = "/admin/activity",
    params(AdminActivityQuery),
    responses(
        (status = 200, description = "Per-day activity for the requested window", body = AdminActivityResponse),
        (status = 403, description = "Admin access required"),
        (status = 500, description = "Database error"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn get_admin_activity(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AdminActivityQuery>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let days = query.days.unwrap_or(30).clamp(1, 365) as i64;
    let today = Utc::now().date_naive();
    let start = today - Duration::days(days - 1);
    let cutoff = start
        .and_hms_opt(0, 0, 0)
        .unwrap_or_else(|| Utc::now().naive_utc());

    let counts = async {
        Ok::<_, DbErr>((
            day_counts(&state.db, "users", cutoff).await?,
            day_counts(&state.db, "links", cutoff).await?,
            day_counts(&state.db, "click_events", cutoff).await?,
        ))
    };
    let (users_by_day, links_by_day, clicks_by_day) = match counts.await {
        Ok(counts) => counts,
        Err(error) => return list_failed("admin activity", error),
    };

    // Emit every day in the window, zero-filled, so charts don't skip days.
    let mut out = Vec::with_capacity(days as usize);
    let mut day = start;
    while day <= today {
        let key = day.format("%Y-%m-%d").to_string();
        out.push(ActivityDay {
            date: key.clone(),
            new_users: users_by_day.get(&key).copied().unwrap_or(0),
            new_links: links_by_day.get(&key).copied().unwrap_or(0),
            clicks: clicks_by_day.get(&key).copied().unwrap_or(0),
        });
        day += Duration::days(1);
    }

    (StatusCode::OK, Json(AdminActivityResponse { days: out })).into_response()
}

// ==================== ADMIN: ABUSE REPORTS ====================

fn validate_report_status(status: &str) -> Result<(), ValidationError> {
    match status {
        "resolved" | "dismissed" => Ok(()),
        _ => {
            let mut error = ValidationError::new("status");
            error.message = Some("must be resolved or dismissed".into());
            Err(error)
        }
    }
}

fn validate_queue_status(status: &str) -> Result<(), ValidationError> {
    match status {
        "open" | "resolved" | "dismissed" => Ok(()),
        _ => {
            let mut error = ValidationError::new("status");
            error.message = Some("must be open, resolved, or dismissed".into());
            Err(error)
        }
    }
}

#[derive(Deserialize, IntoParams)]
pub struct AdminReportsQuery {
    /// 1-based page number (default 1)
    pub page: Option<u64>,
    /// Items per page, 1-100 (default 25)
    pub per_page: Option<u64>,
    /// open (the queue), resolved, or dismissed. Omitted returns every status.
    pub status: Option<String>,
    /// Exact short code, so a caller can find the report it just created.
    pub code: Option<String>,
}

#[derive(Deserialize, Validate, ToSchema)]
pub struct ResolveReportRequest {
    /// resolved or dismissed.
    #[validate(custom(function = "validate_report_status"))]
    pub status: String,
    /// When true with `resolved`, block the reported URL, the link's current
    /// fallback, and each routing-rule destination, the same way
    /// `POST /admin/blocked/links` does, then close the report.
    #[serde(default)]
    pub block_link: bool,
}

#[derive(Serialize, ToSchema)]
pub struct AdminReportResponse {
    pub id: i32,
    pub code: String,
    pub reason: String,
    pub details: Option<String>,
    pub reporter_email: Option<String>,
    pub status: String,
    pub created_at: String,
    pub resolved_at: Option<String>,
    pub resolved_by: Option<i32>,
    pub link_id: Option<i32>,
    /// active, blocked, disabled (its owner is disabled or deleted), or deleted.
    pub link_status: String,
    /// Destination stored when the report was filed. Blocking uses this URL.
    pub destination_url: String,
    /// The link's current fallback. Absent when the link row is gone. The
    /// same string as `destination_url` until the owner edits the link.
    pub current_destination_url: Option<String>,
    pub owner_email: Option<String>,
}

#[derive(Serialize, ToSchema)]
pub struct AdminReportsListResponse {
    pub reports: Vec<AdminReportResponse>,
    pub total: u64,
    pub page: u64,
    pub per_page: u64,
}

/// Blocked or not, remembered for the page so one destination is checked once.
async fn cached_destination_blocked(
    db: &DatabaseConnection,
    url: &str,
    blocked_cache: &mut HashMap<String, bool>,
) -> Result<bool, DbErr> {
    if let Some(known) = blocked_cache.get(url) {
        return Ok(*known);
    }
    let blocked = super::links::destination_is_blocklisted(db, url).await?;
    blocked_cache.insert(url.to_string(), blocked);
    Ok(blocked)
}

/// `(link_status, current fallback, owner email)`. The reported URL is the
/// row's `destination_url`, not this fallback: the owner may have edited it.
fn report_link_fields(
    link: Option<&links::Model>,
    owners: &HashMap<i32, String>,
    blocked: Option<bool>,
    owner_stopped: bool,
) -> (String, Option<String>, Option<String>) {
    let Some(link) = link else {
        return ("deleted".to_string(), None, None);
    };
    let owner_email = link.user_id.and_then(|id| owners.get(&id).cloned());
    let current_destination_url = Some(link.original_url.clone());
    if link.deleted_at.is_some() {
        return ("deleted".to_string(), current_destination_url, owner_email);
    }
    let link_status = if blocked.unwrap_or(false) {
        "blocked"
    } else if owner_stopped {
        "disabled"
    } else {
        "active"
    };
    (
        link_status.to_string(),
        current_destination_url,
        owner_email,
    )
}

fn admin_error(status: StatusCode, message: impl Into<String>) -> axum::response::Response {
    (
        status,
        Json(AdminResponse {
            success: false,
            message: message.into(),
        }),
    )
        .into_response()
}

/// Abuse reports, newest first (admin only).
#[utoipa::path(
    get,
    path = "/admin/reports",
    params(AdminReportsQuery),
    responses(
        (status = 200, description = "Paginated abuse reports", body = AdminReportsListResponse),
        (status = 400, description = "Unknown status filter"),
        (status = 403, description = "Admin access required"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn list_reports(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AdminReportsQuery>,
) -> impl IntoResponse {
    if let Err(e) = require_admin(&state, &headers).await {
        return e.into_response();
    }

    let (page, per_page) = clamp_pagination(query.page, query.per_page);
    let mut finder = abuse_reports::Entity::find();

    if let Some(status) = query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|status| !status.is_empty())
    {
        if validate_queue_status(status).is_err() {
            return admin_error(
                StatusCode::BAD_REQUEST,
                "status: must be open, resolved, or dismissed",
            );
        }
        finder = finder.filter(abuse_reports::Column::Status.eq(status));
    }

    if let Some(code) = query
        .code
        .as_deref()
        .map(str::trim)
        .filter(|code| !code.is_empty())
    {
        finder = finder.filter(abuse_reports::Column::Code.eq(code));
    }

    finder = finder
        .order_by_desc(abuse_reports::Column::CreatedAt)
        .order_by_desc(abuse_reports::Column::Id);

    let paginator = finder.paginate(&state.db, per_page);
    let total = match paginator.num_items().await {
        Ok(total) => total,
        Err(error) => {
            tracing::error!("abuse report count failed: {error}");
            return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not load reports");
        }
    };
    let rows = match paginator.fetch_page(page - 1).await {
        Ok(rows) => rows,
        Err(error) => {
            tracing::error!("abuse report list failed: {error}");
            return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not load reports");
        }
    };

    let link_ids: Vec<i32> = rows.iter().filter_map(|row| row.link_id).collect();
    let links_by_id: HashMap<i32, links::Model> = if link_ids.is_empty() {
        HashMap::new()
    } else {
        match links::Entity::find()
            .filter(links::Column::Id.is_in(link_ids))
            .all(&state.db)
            .await
        {
            Ok(found) => found.into_iter().map(|link| (link.id, link)).collect(),
            Err(error) => {
                tracing::error!("abuse report link lookup failed: {error}");
                return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not load reports");
            }
        }
    };

    let owner_ids: Vec<i32> = links_by_id
        .values()
        .filter_map(|link| link.user_id)
        .collect();
    let owners: HashMap<i32, String> = if owner_ids.is_empty() {
        HashMap::new()
    } else {
        match users::Entity::find()
            .filter(users::Column::Id.is_in(owner_ids))
            .all(&state.db)
            .await
        {
            Ok(found) => found
                .into_iter()
                .map(|user| (user.id, user.email))
                .collect(),
            Err(error) => {
                tracing::error!("abuse report owner lookup failed: {error}");
                return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not load reports");
            }
        }
    };

    let stopped_by_owner =
        match crate::utils::link_owner::stopped_by_owner(&state.db, links_by_id.values()).await {
            Ok(stopped) => stopped,
            Err(error) => {
                tracing::error!("abuse report owner standing failed: {error}");
                return admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Could not load reports");
            }
        };

    let mut blocked_cache: HashMap<String, bool> = HashMap::new();
    let mut reports = Vec::with_capacity(rows.len());
    for row in rows {
        let link = row.link_id.and_then(|id| links_by_id.get(&id));
        let blocked = match link {
            Some(link) if link.deleted_at.is_none() => {
                match cached_destination_blocked(&state.db, &link.original_url, &mut blocked_cache)
                    .await
                {
                    Ok(blocked) => Some(blocked),
                    Err(error) => {
                        tracing::error!("abuse report blocklist check failed: {error}");
                        return admin_error(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "Could not load reports",
                        );
                    }
                }
            }
            _ => None,
        };
        let owner_stopped = link.is_some_and(|link| stopped_by_owner.contains_key(&link.id));
        let (link_status, current_destination_url, owner_email) =
            report_link_fields(link, &owners, blocked, owner_stopped);
        reports.push(AdminReportResponse {
            id: row.id,
            code: row.code,
            reason: row.reason,
            details: row.details,
            reporter_email: row.reporter_email,
            status: row.status,
            created_at: utc_rfc3339(row.created_at),
            resolved_at: row.resolved_at.map(utc_rfc3339),
            resolved_by: row.resolved_by,
            link_id: row.link_id,
            link_status,
            destination_url: row.destination_url,
            current_destination_url,
            owner_email,
        });
    }

    (
        StatusCode::OK,
        Json(AdminReportsListResponse {
            reports,
            total,
            page,
            per_page,
        }),
    )
        .into_response()
}

enum ReportedBlockError {
    NoLink,
    InvalidUrl,
    Unavailable,
    Failed,
}

fn reported_block_error(error: ReportedBlockError) -> axum::response::Response {
    match error {
        ReportedBlockError::NoLink => {
            admin_error(StatusCode::BAD_REQUEST, "This report has no link to block")
        }
        ReportedBlockError::InvalidUrl => admin_error(
            StatusCode::BAD_REQUEST,
            "The link destination cannot be blocked",
        ),
        ReportedBlockError::Unavailable => admin_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not update the report",
        ),
        ReportedBlockError::Failed => {
            admin_error(StatusCode::INTERNAL_SERVER_ERROR, "Failed to block URL")
        }
    }
}

fn push_unique_url(urls: &mut Vec<String>, seen: &mut HashSet<String>, url: &str) {
    let url = url.trim();
    if url.is_empty() || !seen.insert(url.to_string()) {
        return;
    }
    urls.push(url.to_string());
}

/// Block every destination this report can still send someone to: the URL
/// stored on the report, the link's current fallback, and each routing rule.
/// Each URL goes through [`block_destination`], including its cache
/// invalidation. `Err` leaves the report open. `Ok(true)` means every URL
/// was already blocked (no extra invalidation, same as the public 409 path).
async fn block_reported_destination(
    state: &AppState,
    report: &abuse_reports::Model,
    admin_id: i32,
) -> Result<bool, ReportedBlockError> {
    let mut urls = Vec::new();
    let mut seen = HashSet::new();
    push_unique_url(&mut urls, &mut seen, &report.destination_url);

    if let Some(link_id) = report.link_id {
        let link = match links::Entity::find_by_id(link_id).one(&state.db).await {
            Ok(link) => link,
            Err(error) => {
                tracing::error!("abuse report link load failed: {error}");
                return Err(ReportedBlockError::Unavailable);
            }
        };
        if let Some(link) = link {
            push_unique_url(&mut urls, &mut seen, &link.original_url);
            let rules = match routing_rules::Entity::find()
                .filter(routing_rules::Column::LinkId.eq(link.id))
                .all(&state.db)
                .await
            {
                Ok(rules) => rules,
                Err(error) => {
                    tracing::error!("abuse report routing rules load failed: {error}");
                    return Err(ReportedBlockError::Unavailable);
                }
            };
            for rule in rules {
                push_unique_url(&mut urls, &mut seen, &rule.destination_url);
            }
        }
    }

    if urls.is_empty() {
        return Err(ReportedBlockError::NoLink);
    }

    // Reason only: the reporter's email and details stay out of the block row.
    let mut created_any = false;
    for url in &urls {
        match block_destination(state, url, Some(report.reason.clone()), admin_id).await {
            BlockDestination::Created(_) => created_any = true,
            BlockDestination::AlreadyBlocked => {}
            BlockDestination::InvalidUrl => return Err(ReportedBlockError::InvalidUrl),
            BlockDestination::Failed => return Err(ReportedBlockError::Failed),
        }
    }
    Ok(!created_any)
}

/// Close an abuse report. `block_link` reuses the admin block path, including
/// its cache invalidation, and runs before the report is closed so a failed
/// block leaves the report open.
#[utoipa::path(
    post,
    path = "/admin/reports/{id}/resolve",
    params(("id" = i32, Path, description = "Report id")),
    request_body = ResolveReportRequest,
    responses(
        (status = 200, description = "Report closed", body = AdminResponse),
        (status = 400, description = "Already closed, or the link cannot be blocked"),
        (status = 403, description = "Admin access required"),
        (status = 404, description = "No such report"),
    ),
    tag = "Admin",
    security(("bearer_auth" = []))
)]
pub async fn resolve_report(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<i32>,
    Json(payload): Json<ResolveReportRequest>,
) -> impl IntoResponse {
    let admin_id = match require_admin(&state, &headers).await {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };

    if let Err(errors) = payload.validate() {
        return admin_error(StatusCode::BAD_REQUEST, validation_error_message(&errors));
    }

    if payload.block_link && payload.status != "resolved" {
        return admin_error(
            StatusCode::BAD_REQUEST,
            "Only a resolved report can block the link",
        );
    }

    let Some(report) = (match abuse_reports::Entity::find_by_id(id).one(&state.db).await {
        Ok(report) => report,
        Err(error) => {
            tracing::error!("abuse report load failed: {error}");
            return admin_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Could not update the report",
            );
        }
    }) else {
        return admin_error(StatusCode::NOT_FOUND, "Report not found");
    };

    if report.status != "open" {
        return admin_error(StatusCode::BAD_REQUEST, "This report is already closed");
    }

    let code = report.code.clone();
    // `None` when this resolve does not block. `Some(true)` when the
    // destination was already on the blocklist. `Some(false)` when this call
    // inserted the block.
    let already_blocked = if payload.block_link {
        match block_reported_destination(&state, &report, admin_id).await {
            Ok(already) => Some(already),
            Err(error) => return reported_block_error(error),
        }
    } else {
        None
    };

    let mut active: abuse_reports::ActiveModel = report.into();
    active.status = Set(payload.status.clone());
    active.resolved_at = Set(Some(Utc::now().naive_utc()));
    active.resolved_by = Set(Some(admin_id));
    if let Err(error) = active.update(&state.db).await {
        tracing::error!("abuse report update failed: {error}");
        return admin_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Could not update the report",
        );
    }

    let message = match (payload.status.as_str(), already_blocked) {
        ("dismissed", _) => "Report dismissed",
        ("resolved", Some(false)) => "Report resolved and the destination is blocked",
        ("resolved", Some(true)) => "Report resolved. The destination was already blocked",
        _ => "Report resolved",
    };

    tracing::info!(
        report_id = id,
        code = %code,
        status = %payload.status,
        admin_id,
        blocked = already_blocked.is_some(),
        "abuse report closed"
    );

    (
        StatusCode::OK,
        Json(AdminResponse {
            success: true,
            message: message.to_string(),
        }),
    )
        .into_response()
}
