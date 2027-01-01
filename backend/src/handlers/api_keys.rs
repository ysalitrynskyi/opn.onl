use axum::{
    Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
};
use rand::distributions::Alphanumeric;
use rand::{Rng, thread_rng};
use sea_orm::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

use crate::AppState;
use crate::entity::{api_keys, users};
use crate::handlers::links::{
    ApiKeyScope, CredentialCheckFailed, get_jwt_auth_from_header, hash_api_key,
};
use crate::handlers::{json_error, verification_satisfied};
use crate::utils::env::env_flag;
use crate::utils::time::utc_rfc3339;

const MAX_API_KEYS: u64 = 20;
/// Two years. A longer lifetime is rejected so a "temporary" key cannot be
/// permanent by way of a huge number.
const MAX_API_KEY_LIFETIME_DAYS: i64 = 730;

fn api_keys_enabled() -> bool {
    env_flag("ENABLE_API_KEYS", true)
}

#[derive(Deserialize, ToSchema)]
pub struct CreateApiKeyRequest {
    pub name: Option<String>,
    /// `full` (the default) or `read_only`. A read-only key may only send
    /// GET, HEAD and OPTIONS.
    pub scope: Option<String>,
    /// Days until the key stops authenticating, from 1 to 730. Omit it and
    /// the key lasts until it is revoked.
    pub expires_in_days: Option<i64>,
}

#[derive(Serialize, ToSchema)]
pub struct CreateApiKeyResponse {
    pub id: i32,
    pub name: String,
    /// The full secret key — shown ONCE at creation and never again.
    pub key: String,
    pub key_prefix: String,
    pub created_at: String,
    /// `full` or `read_only`.
    pub scope: String,
    /// When the key stops authenticating, RFC 3339 UTC. Null means never.
    pub expires_at: Option<String>,
    pub expired: bool,
}

#[derive(Serialize, ToSchema)]
pub struct ApiKeyInfo {
    pub id: i32,
    pub name: String,
    pub key_prefix: String,
    /// When the key last authenticated a request, to within five minutes:
    /// uses closer together than that do not move it.
    pub last_used_at: Option<String>,
    pub created_at: String,
    /// `full` or `read_only`.
    pub scope: String,
    /// When the key stops authenticating, RFC 3339 UTC. Null means never.
    pub expires_at: Option<String>,
    pub expired: bool,
}

fn expiry_fields(expires_at: Option<chrono::NaiveDateTime>) -> (Option<String>, bool) {
    let expired = expires_at.is_some_and(|at| at <= chrono::Utc::now().naive_utc());
    (expires_at.map(utc_rfc3339), expired)
}

/// Create a new personal API key. The full key is returned once.
#[utoipa::path(
    post,
    path = "/auth/api-keys",
    request_body = CreateApiKeyRequest,
    responses(
        (status = 201, description = "API key created; the full secret is returned once", body = CreateApiKeyResponse),
        (status = 400, description = "API key limit reached, or scope or expires_in_days is invalid"),
        (status = 401, description = "Unauthorized"),
        (status = 403, description = "API keys are disabled on this instance"),
    ),
    tag = "Authentication",
    security(("bearer_auth" = []))
)]
pub async fn create_api_key(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateApiKeyRequest>,
) -> impl IntoResponse {
    if !api_keys_enabled() {
        return json_error(
            StatusCode::FORBIDDEN,
            "API keys are disabled on this instance",
        );
    }
    let auth = match get_jwt_auth_from_header(&state.db, &headers).await {
        Ok(Some(auth)) => auth,
        Err(unavailable) => return unavailable.into_response(),
        Ok(None) => return json_error(StatusCode::UNAUTHORIZED, "Unauthorized"),
    };

    let scope = match payload.scope.as_deref() {
        None => ApiKeyScope::Full,
        Some("full") => ApiKeyScope::Full,
        Some("read_only") => ApiKeyScope::ReadOnly,
        Some(_) => {
            return json_error(StatusCode::BAD_REQUEST, "Scope must be full or read_only");
        }
    };
    let expires_at = match payload.expires_in_days {
        None => None,
        Some(days) if (1..=MAX_API_KEY_LIFETIME_DAYS).contains(&days) => {
            Some((chrono::Utc::now() + chrono::Duration::days(days)).naive_utc())
        }
        Some(_) => {
            return json_error(
                StatusCode::BAD_REQUEST,
                format!("Expiry must be between 1 and {MAX_API_KEY_LIFETIME_DAYS} days"),
            );
        }
    };

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create API key",
            );
        }
    };
    let user = match users::Entity::find_by_id(auth.user_id)
        .filter(users::Column::DeletedAt.is_null())
        .lock_exclusive()
        .one(&txn)
        .await
    {
        Ok(Some(user)) if user.token_version == auth.token_version => user,
        Err(error) => {
            let _ = txn.rollback().await;
            return CredentialCheckFailed::log(error).into_response();
        }
        Ok(_) => {
            let _ = txn.rollback().await;
            return json_error(StatusCode::UNAUTHORIZED, "Unauthorized");
        }
    };
    if !verification_satisfied(&state, &user) {
        let _ = txn.rollback().await;
        return json_error(
            StatusCode::FORBIDDEN,
            "Verify your email before creating an API key",
        );
    }

    let count = match api_keys::Entity::find()
        .filter(api_keys::Column::UserId.eq(auth.user_id))
        .count(&txn)
        .await
    {
        Ok(count) => count,
        Err(_) => {
            let _ = txn.rollback().await;
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create API key",
            );
        }
    };
    if count >= MAX_API_KEYS {
        let _ = txn.rollback().await;
        return json_error(
            StatusCode::BAD_REQUEST,
            format!("You can have at most {} API keys", MAX_API_KEYS),
        );
    }

    let name: String = match payload.name {
        Some(n) if !n.trim().is_empty() => n.trim().chars().take(60).collect(),
        _ => "API key".to_string(),
    };

    // opn_<40 random alphanumerics> — ~238 bits of entropy.
    let random: String = thread_rng()
        .sample_iter(&Alphanumeric)
        .take(40)
        .map(char::from)
        .collect();
    let key = format!("opn_{}", random);
    let key_prefix: String = key.chars().take(12).collect();
    let key_hash = hash_api_key(&key);

    let am = api_keys::ActiveModel {
        user_id: Set(auth.user_id),
        name: Set(name.clone()),
        key_hash: Set(key_hash),
        key_prefix: Set(key_prefix.clone()),
        scope: Set(scope.as_str().to_string()),
        expires_at: Set(expires_at),
        ..Default::default()
    };
    let rec = match am.insert(&txn).await {
        Ok(rec) => rec,
        Err(_) => {
            let _ = txn.rollback().await;
            return json_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to create API key",
            );
        }
    };
    if txn.commit().await.is_err() {
        return json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to create API key",
        );
    }
    let (expires_at, expired) = expiry_fields(rec.expires_at);
    (
        StatusCode::CREATED,
        Json(CreateApiKeyResponse {
            id: rec.id,
            name,
            key,
            key_prefix,
            created_at: utc_rfc3339(rec.created_at),
            scope: rec.scope,
            expires_at,
            expired,
        }),
    )
        .into_response()
}

/// List the caller's API keys (never returns the secret).
#[utoipa::path(
    get,
    path = "/auth/api-keys",
    responses(
        (status = 200, description = "The caller's API keys (secrets never returned)", body = [ApiKeyInfo]),
        (status = 401, description = "Unauthorized"),
        (status = 500, description = "The keys could not be read"),
    ),
    tag = "Authentication",
    security(("bearer_auth" = []))
)]
pub async fn list_api_keys(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let auth = match get_jwt_auth_from_header(&state.db, &headers).await {
        Ok(Some(auth)) => auth,
        Err(unavailable) => return unavailable.into_response(),
        Ok(None) => return json_error(StatusCode::UNAUTHORIZED, "Unauthorized"),
    };
    // An empty list would tell the owner that no key can reach the account.
    let keys = match api_keys::Entity::find()
        .filter(api_keys::Column::UserId.eq(auth.user_id))
        .order_by_desc(api_keys::Column::CreatedAt)
        .all(&state.db)
        .await
    {
        Ok(keys) => keys,
        Err(error) => {
            tracing::error!("Failed to list API keys: {error}");
            return json_error(StatusCode::INTERNAL_SERVER_ERROR, "Database error");
        }
    };
    let out: Vec<ApiKeyInfo> = keys
        .into_iter()
        .map(|k| {
            let (expires_at, expired) = expiry_fields(k.expires_at);
            ApiKeyInfo {
                id: k.id,
                name: k.name,
                key_prefix: k.key_prefix,
                last_used_at: k.last_used_at.map(utc_rfc3339),
                created_at: utc_rfc3339(k.created_at),
                scope: k.scope,
                expires_at,
                expired,
            }
        })
        .collect();
    (StatusCode::OK, Json(out)).into_response()
}

/// Revoke (delete) one of the caller's API keys.
#[utoipa::path(
    delete,
    path = "/auth/api-keys/{id}",
    params(("id" = i32, Path, description = "API key id to revoke")),
    responses(
        (status = 200, description = "API key revoked", body = MessageResponse),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "API key not found"),
    ),
    tag = "Authentication",
    security(("bearer_auth" = []))
)]
pub async fn delete_api_key(
    State(state): State<AppState>,
    Path(id): Path<i32>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let auth = match get_jwt_auth_from_header(&state.db, &headers).await {
        Ok(Some(auth)) => auth,
        Err(unavailable) => return unavailable.into_response(),
        Ok(None) => return json_error(StatusCode::UNAUTHORIZED, "Unauthorized"),
    };
    let res = api_keys::Entity::delete_many()
        .filter(api_keys::Column::Id.eq(id))
        .filter(api_keys::Column::UserId.eq(auth.user_id))
        .exec(&state.db)
        .await;
    match res {
        Ok(r) if r.rows_affected > 0 => (
            StatusCode::OK,
            Json(serde_json::json!({ "message": "API key revoked" })),
        )
            .into_response(),
        Ok(_) => json_error(StatusCode::NOT_FOUND, "API key not found"),
        Err(_) => json_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Failed to revoke API key",
        ),
    }
}
