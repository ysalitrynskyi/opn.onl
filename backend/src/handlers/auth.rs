use axum::{Extension, Json, extract::State, http::StatusCode, response::IntoResponse};
use chrono::{Duration, Utc};
use sea_orm::sea_query::Expr;
use sea_orm::*;
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use validator::Validate;

use crate::AppState;
use crate::entity::{api_keys, passkeys, users};
use crate::handlers::json_error;
use crate::handlers::links::{CredentialCheckFailed, optional_user_id_from_header};
use crate::utils::email::{
    EmailService, PasswordChange, SendError, generate_token, send_in_background, spawn_mail,
};
use crate::utils::email_domain_policy::{
    EmailDomainRejection, ensure_email_domain_allowed, ensure_sign_in_domain_allowed,
    ensure_sign_in_domain_allowed_unnamed, live_users_by_email, normalize_email,
};
use crate::utils::email_limits::{MailDenied, MailKind};
use crate::utils::env::env_flag;
use crate::utils::jwt::{
    PASSWORD_TOO_LONG, create_jwt, hash_password, password_exceeds_bcrypt_limit, verify_password,
};
use crate::utils::rate_limiter::{ClientKey, too_many_requests};
use crate::utils::time::utc_rfc3339;
use crate::utils::url_policy::with_full_scheme;
use crate::utils::validation::{check_mailable, check_max_chars, validation_error_message};
use axum::http::HeaderMap;
use std::sync::Arc;

/// Serializes the first-account admin decision. See the signup transaction.
const FIRST_ACCOUNT_ADMIN_LOCK: i64 = 1_557_021_001;

#[derive(Deserialize, Validate, ToSchema)]
pub struct RegisterRequest {
    #[validate(email)]
    pub email: String,
    #[validate(length(min = 8, message = "Password must be at least 8 characters"))]
    pub password: String,
}

#[derive(Deserialize, ToSchema)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Deserialize, ToSchema)]
pub struct ForgotPasswordRequest {
    pub email: String,
}

#[derive(Deserialize, Validate, ToSchema)]
pub struct ResetPasswordRequest {
    pub token: String,
    #[validate(length(min = 8))]
    pub password: String,
}

#[derive(Deserialize, ToSchema)]
pub struct VerifyEmailRequest {
    pub token: String,
}

#[derive(Deserialize, ToSchema)]
pub struct ResendVerificationRequest {
    pub email: String,
}

#[derive(Serialize, ToSchema)]
pub struct AuthResponse {
    pub token: String,
    pub user_id: i32,
    pub email: String,
    pub email_verified: bool,
    pub is_admin: bool,
}

#[derive(Serialize, ToSchema)]
pub struct MessageResponse {
    pub message: String,
}

#[derive(Serialize, ToSchema)]
pub struct ErrorResponse {
    pub error: String,
}

/// Register a new user
///
/// The address is stored in lowercase, a Unicode domain as punycode, and is
/// unique regardless of letter case: registering `Bob@x.com` while `bob@x.com`
/// exists answers `409`.
#[utoipa::path(
    post,
    path = "/auth/register",
    request_body = RegisterRequest,
    responses(
        (status = 201, description = "User registered successfully", body = AuthResponse),
        (status = 400, description = "Invalid request"),
        (status = 409, description = "Email already exists"),
    ),
    tag = "Authentication"
)]
pub async fn register(
    State(state): State<AppState>,
    Extension(client): Extension<ClientKey>,
    Json(payload): Json<RegisterRequest>,
) -> impl IntoResponse {
    if let Err(e) = payload.validate() {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: validation_error_message(&e),
            }),
        )
            .into_response();
    }

    if password_exceeds_bcrypt_limit(&payload.password) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: PASSWORD_TOO_LONG.to_string(),
            }),
        )
            .into_response();
    }

    let email = normalize_email(&payload.email);
    if let Err(rejection) = ensure_email_domain_allowed(&state.db, &email).await {
        return (
            rejection.status(),
            Json(ErrorResponse {
                error: rejection.public_message().to_string(),
            }),
        )
            .into_response();
    }

    if let Err(message) = check_mailable("email", &email) {
        return json_error(StatusCode::BAD_REQUEST, message);
    }

    let hashed_password = match hash_password(&payload.password).await {
        Ok(h) => h,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Password hashing failed".to_string(),
                }),
            )
                .into_response();
        }
    };

    // Generate verification token
    let verification_token = generate_token();
    let verification_expires = Utc::now() + Duration::hours(24);

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Database error".to_string(),
                }),
            )
                .into_response();
        }
    };

    // The unique index only refuses an identical spelling. A live account whose
    // address differs by letter case alone (a row from before addresses were
    // folded to lowercase) holds the same address, so refuse it here too.
    match live_users_by_email(&email).one(&txn).await {
        Ok(None) => {}
        Ok(Some(_)) => {
            let _ = txn.rollback().await;
            return email_already_exists().into_response();
        }
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Database error".to_string(),
                }),
            )
                .into_response();
        }
    }

    // Only a truly empty live table bootstraps admin. A failed COUNT must not
    // be treated as zero — that would promote a later registrant. Soft-deleted
    // rows do not occupy the seat: after the last live user is gone, the next
    // signup is once again first.
    //
    // The count below is not alone under READ COMMITTED: two signups can both
    // see zero and both insert an admin. The advisory lock is transaction
    // scoped, so the second signup blocks until the first commits and then
    // counts that row. `ensure_admin_exists` does not take it. That runs once
    // at boot, before this process accepts connections, and only promotes an
    // existing row. Key `1_557_021_001` is not the session lock tests use
    // (`872_364_198` in auth_security_regression).
    if txn
        .execute(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT pg_advisory_xact_lock($1)",
            [FIRST_ACCOUNT_ADMIN_LOCK.into()],
        ))
        .await
        .is_err()
    {
        let _ = txn.rollback().await;
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ErrorResponse {
                error: "Database error".to_string(),
            }),
        )
            .into_response();
    }
    let user_count = match users::Entity::find()
        .filter(users::Column::DeletedAt.is_null())
        .count(&txn)
        .await
    {
        Ok(count) => count,
        Err(_) => {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Database error".to_string(),
                }),
            )
                .into_response();
        }
    };
    let is_first_user = user_count == 0;

    let new_user = users::ActiveModel {
        email: Set(email.clone()),
        password_hash: Set(hashed_password),
        email_verified: Set(false),
        verification_token: Set(Some(hash_secret_token(&verification_token))),
        verification_token_expires: Set(Some(verification_expires.naive_utc())),
        is_admin: Set(is_first_user),
        ..Default::default()
    };

    let result = users::Entity::insert(new_user).exec(&txn).await;

    match result {
        Ok(user_res) => {
            if txn.commit().await.is_err() {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Database error".to_string(),
                    }),
                )
                    .into_response();
            }
            // Send verification email if email service is configured. When
            // the mail limits refuse it the account exists all the same, as
            // the answer below says; a later resend sends the mail. The send
            // runs on its own task: an unreachable mail server must not hold
            // up a sign-up that is already committed.
            if let Some(email_service) = &state.email_service
                && email_service.is_configured()
                && may_send_mail(email_service, MailKind::Verification, &email, &client)
            {
                let service = Arc::clone(email_service);
                let (to, token) = (email.clone(), verification_token);
                send_in_background("verification", async move {
                    let sent = service.send_verification_email(&to, &token).await;
                    if sent.as_ref().is_err_and(SendError::nothing_was_sent) {
                        service.release(MailKind::Verification, &to);
                    }
                    sent
                });
            }

            let token = match create_jwt(user_res.last_insert_id, &email, 0) {
                Ok(t) => t,
                Err(e) => {
                    tracing::error!("Failed to create JWT: {}", e);
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(ErrorResponse {
                            error: "Failed to create session".to_string(),
                        }),
                    )
                        .into_response();
                }
            };
            (
                StatusCode::CREATED,
                Json(AuthResponse {
                    token,
                    user_id: user_res.last_insert_id,
                    email,
                    email_verified: false,
                    is_admin: is_first_user,
                }),
            )
                .into_response()
        }
        Err(DbErr::Query(err)) => {
            let _ = txn.rollback().await;
            if err.to_string().contains("duplicate key value") {
                email_already_exists().into_response()
            } else {
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Database error".to_string(),
                    }),
                )
                    .into_response()
            }
        }
        Err(_) => {
            let _ = txn.rollback().await;
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Database error".to_string(),
                }),
            )
                .into_response()
        }
    }
}

fn email_already_exists() -> (StatusCode, Json<ErrorResponse>) {
    (
        StatusCode::CONFLICT,
        Json(ErrorResponse {
            error: "Email already exists".to_string(),
        }),
    )
}

/// Login with email and password
///
/// The address is matched without regard to letter case. If several live
/// accounts share one (rows from before addresses were folded to lowercase),
/// the account registered under exactly the spelling typed is used, otherwise
/// the oldest.
#[utoipa::path(
    post,
    path = "/auth/login",
    request_body = LoginRequest,
    responses(
        (status = 200, description = "Login successful", body = AuthResponse),
        (status = 401, description = "Invalid credentials"),
        (status = 503, description = "The account could not be looked up (database unavailable). The same for every address; try again"),
    ),
    tag = "Authentication"
)]
pub async fn login(
    State(state): State<AppState>,
    Json(payload): Json<LoginRequest>,
) -> impl IntoResponse {
    // A lookup that failed is not a wrong password. Saying so sends people off
    // to reset one that is fine.
    let unavailable = || {
        json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Sign-in is temporarily unavailable. Please try again in a moment.",
        )
    };

    let email = normalize_email(&payload.email);
    // Unnamed: an admin let past a blocklist nobody could read would be told
    // apart from every other address by the answer.
    let domain = ensure_sign_in_domain_allowed_unnamed(&state.db, &email).await;
    if domain == Err(EmailDomainRejection::Unverified) {
        return unavailable();
    }
    if domain.is_err() {
        let _ = verify_password(&payload.password, dummy_password_hash()).await;
        return (
            StatusCode::UNAUTHORIZED,
            Json(ErrorResponse {
                error: "Invalid credentials".to_string(),
            }),
        )
            .into_response();
    }

    let user = match live_users_by_email(&payload.email)
        .filter(users::Column::DisabledAt.is_null())
        .one(&state.db)
        .await
    {
        Ok(user) => user,
        Err(error) => {
            tracing::error!("Failed to load the account signing in: {error}");
            return unavailable();
        }
    };

    if let Some(user) = user {
        if verify_password(&payload.password, &user.password_hash)
            .await
            .unwrap_or(false)
        {
            let token = match create_jwt(user.id, &user.email, user.token_version) {
                Ok(t) => t,
                Err(e) => {
                    tracing::error!("Failed to create JWT: {}", e);
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(ErrorResponse {
                            error: "Failed to create session".to_string(),
                        }),
                    )
                        .into_response();
                }
            };
            return (
                StatusCode::OK,
                Json(AuthResponse {
                    token,
                    user_id: user.id,
                    email: user.email,
                    email_verified: user.email_verified,
                    is_admin: user.is_admin,
                }),
            )
                .into_response();
        }
    } else {
        // No such (active) account: run a dummy verify so the response time does
        // not reveal whether the email is registered (user-enumeration timing).
        let _ = verify_password(&payload.password, dummy_password_hash()).await;
    }

    (
        StatusCode::UNAUTHORIZED,
        Json(ErrorResponse {
            error: "Invalid credentials".to_string(),
        }),
    )
        .into_response()
}

/// The answer when an emailed token could not be looked up. "Invalid token"
/// would send its owner off to request another while this one still works.
fn token_check_failed() -> axum::response::Response {
    json_error(
        StatusCode::SERVICE_UNAVAILABLE,
        "Temporarily unavailable. Please try again in a moment.",
    )
}

/// The answer when an address could not be looked up, whichever it was: the
/// usual "if account exists, a mail was sent" would leave its owner waiting.
fn account_lookup_failed() -> axum::response::Response {
    token_check_failed()
}

/// SHA-256 hex of an email verification or password-reset secret. The raw
/// token is mailed to the user; only this digest is stored, so a database
/// dump cannot be replayed against `/auth/verify-email` or `/auth/reset-password`.
pub fn hash_secret_token(token: &str) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(token.as_bytes()))
}

/// A lazily-computed bcrypt hash used to equalize login timing when the account
/// does not exist, mitigating user enumeration via response time.
fn dummy_password_hash() -> &'static str {
    use once_cell::sync::Lazy;
    // Computed once, synchronously; only the per-request verify must stay off
    // the async workers.
    static DUMMY: Lazy<String> =
        Lazy::new(|| bcrypt::hash("not-a-real-password", bcrypt::DEFAULT_COST).unwrap_or_default());
    DUMMY.as_str()
}

/// Verify email with token
#[utoipa::path(
    post,
    path = "/auth/verify-email",
    request_body = VerifyEmailRequest,
    responses(
        (status = 200, description = "Email verified successfully", body = MessageResponse),
        (status = 400, description = "Invalid or expired token"),
    ),
    tag = "Authentication"
)]
pub async fn verify_email(
    State(state): State<AppState>,
    Json(payload): Json<VerifyEmailRequest>,
) -> impl IntoResponse {
    let user = match users::Entity::find()
        .filter(users::Column::VerificationToken.eq(hash_secret_token(&payload.token)))
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_null())
        .one(&state.db)
        .await
    {
        Ok(user) => user,
        Err(error) => {
            tracing::error!("Failed to look up an emailed token: {error}");
            return token_check_failed();
        }
    };

    if let Some(user) = user {
        let domain = ensure_email_domain_allowed(&state.db, &user.email).await;
        if domain == Err(EmailDomainRejection::Unverified) {
            return token_check_failed();
        }
        if domain.is_err() {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "Invalid token".to_string(),
                }),
            )
                .into_response();
        }

        // Check if token is expired
        if let Some(expires) = user.verification_token_expires
            && Utc::now().naive_utc() > expires
        {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "Token expired".to_string(),
                }),
            )
                .into_response();
        }

        // Update user as verified
        let mut active_user: users::ActiveModel = user.clone().into();
        active_user.email_verified = Set(true);
        active_user.verification_token = Set(None);
        active_user.verification_token_expires = Set(None);

        if active_user.update(&state.db).await.is_err() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to verify email".to_string(),
                }),
            )
                .into_response();
        }

        // Send welcome email
        if let Some(email_service) = &state.email_service
            && email_service.is_configured()
        {
            let service = Arc::clone(email_service);
            let to = user.email.clone();
            send_in_background(
                "welcome",
                async move { service.send_welcome_email(&to).await },
            );
        }

        return (
            StatusCode::OK,
            Json(MessageResponse {
                message: "Email verified successfully".to_string(),
            }),
        )
            .into_response();
    }

    (
        StatusCode::BAD_REQUEST,
        Json(ErrorResponse {
            error: "Invalid token".to_string(),
        }),
    )
        .into_response()
}

/// Whether a mail that a request triggers may go out. `false` means send
/// nothing: the caller still gets the answer a sent mail would get, and the
/// account's stored token is left alone, so the link already in the inbox keeps
/// working.
fn may_send_mail(
    service: &EmailService,
    kind: MailKind,
    recipient: &str,
    client: &ClientKey,
) -> bool {
    match service.reserve(kind, recipient, &client.0) {
        Ok(()) => true,
        Err(denied @ MailDenied::PoolSpent { .. }) => {
            tracing::warn!("{} email withheld: {}", kind.label(), denied.reason());
            false
        }
        Err(denied) => {
            tracing::debug!("{} email withheld: {}", kind.label(), denied.reason());
            false
        }
    }
}

/// Mail `user` the link for `token`, whose hash has just replaced the one that
/// `user` still shows. If nothing left this server, the address may ask again
/// at once, and the link of the earlier mail is put back: it is the only one
/// the owner can have. A link stored since then by another request stays.
async fn send_link_or_undo(
    db: &DatabaseConnection,
    service: &EmailService,
    kind: MailKind,
    user: &users::Model,
    token: &str,
) -> Result<(), SendError> {
    let (sent, hash_column, expires_column, hash, expires) = match kind {
        MailKind::PasswordReset => (
            service.send_password_reset_email(&user.email, token).await,
            users::Column::PasswordResetToken,
            users::Column::PasswordResetExpires,
            &user.password_reset_token,
            user.password_reset_expires,
        ),
        _ => (
            service.send_verification_email(&user.email, token).await,
            users::Column::VerificationToken,
            users::Column::VerificationTokenExpires,
            &user.verification_token,
            user.verification_token_expires,
        ),
    };
    if sent.as_ref().is_err_and(SendError::nothing_was_sent) {
        let restored = users::Entity::update_many()
            .col_expr(hash_column, Expr::value(hash.clone()))
            .col_expr(expires_column, Expr::value(expires))
            .filter(users::Column::Id.eq(user.id))
            .filter(hash_column.eq(hash_secret_token(token)))
            .exec(db)
            .await;
        if let Err(error) = restored {
            tracing::error!("Failed to put back the link of an earlier mail: {error}");
        }
        service.release(kind, &user.email);
    }
    sent
}

/// The honest refusal for a signed-in user asking for their own verification
/// email: unlike the anonymous answer, it says why nothing was sent.
fn verification_mail_denied(denied: MailDenied) -> axum::response::Response {
    let minutes = denied.retry_after_secs().div_ceil(60);
    let wait = if minutes <= 1 {
        "a minute".to_string()
    } else {
        format!("{minutes} minutes")
    };
    match denied {
        MailDenied::Cooldown { .. } => too_many_requests(
            denied.retry_after_secs(),
            denied.limit(),
            0,
            format!(
                "A verification email was sent to this address a moment ago. Check your inbox \
                 and spam folder, or try again in {wait}."
            ),
        ),
        MailDenied::RecipientDaily { .. } => too_many_requests(
            denied.retry_after_secs(),
            denied.limit(),
            0,
            "This address has already been sent the most verification emails allowed in a day. \
             Check your inbox and spam folder, or try again later."
                .to_string(),
        ),
        MailDenied::Client { .. } => too_many_requests(
            denied.retry_after_secs(),
            denied.limit(),
            0,
            format!("Too many emails were requested from your network. Try again in {wait}."),
        ),
        MailDenied::PoolSpent { .. } => {
            let mut response = (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(ErrorResponse {
                    error: "This server has reached its hourly email limit. Try again later."
                        .to_string(),
                }),
            )
                .into_response();
            if let Ok(retry_after) = denied.retry_after_secs().to_string().parse() {
                response.headers_mut().insert("Retry-After", retry_after);
            }
            response
        }
    }
}

/// A signed-in user asking for the verification email of their own account:
/// nothing here is an enumeration risk, so every outcome is spelled out.
async fn resend_verification_to_owner(
    state: &AppState,
    client: &ClientKey,
    user: users::Model,
) -> axum::response::Response {
    if user.email_verified {
        return (
            StatusCode::OK,
            Json(MessageResponse {
                message: "Your email address is already verified".to_string(),
            }),
        )
            .into_response();
    }

    let Some(email_service) = state
        .email_service
        .as_ref()
        .filter(|service| service.is_configured())
    else {
        return email_not_configured();
    };

    if let Err(denied) = email_service.reserve(MailKind::Verification, &user.email, &client.0) {
        return verification_mail_denied(denied);
    }

    let verification_token = generate_token();
    let verification_expires = Utc::now() + Duration::hours(24);
    let mut active_user: users::ActiveModel = user.clone().into();
    active_user.verification_token = Set(Some(hash_secret_token(&verification_token)));
    active_user.verification_token_expires = Set(Some(verification_expires.naive_utc()));
    if active_user.update(&state.db).await.is_err() {
        email_service.release(MailKind::Verification, &user.email);
        tracing::error!("Failed to generate verification token");
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ErrorResponse {
                error: "Failed to send verification email".to_string(),
            }),
        )
            .into_response();
    }

    // In a task of its own: the caller may leave before the mail server has
    // answered, and a failed send has to be undone all the same.
    let (db, service) = (state.db.clone(), Arc::clone(email_service));
    let sent = spawn_mail(async move {
        let kind = MailKind::Verification;
        send_link_or_undo(&db, &service, kind, &user, &verification_token).await
    })
    .await
    .unwrap_or_else(|error| Err(SendError::from(error.to_string())));
    match sent {
        Ok(()) => (
            StatusCode::OK,
            Json(MessageResponse {
                message: "Verification email sent".to_string(),
            }),
        )
            .into_response(),
        Err(e) => {
            tracing::error!("Failed to send verification email: {}", e);
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(ErrorResponse {
                    error: "The verification email could not be sent right now. Try again later."
                        .to_string(),
                }),
            )
                .into_response()
        }
    }
}

/// What every caller is told when this instance has no SMTP. The same sentence
/// for a known address and an unknown one, so the refusal is not an account oracle.
const EMAIL_NOT_CONFIGURED: &str = "Email is not configured on this instance";

fn email_not_configured() -> axum::response::Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(ErrorResponse {
            error: EMAIL_NOT_CONFIGURED.to_string(),
        }),
    )
        .into_response()
}

/// Resend verification email
///
/// With no SMTP, every caller gets `503` [`EMAIL_NOT_CONFIGURED`] except a
/// signed-in user whose own address is already verified (that answer does not
/// claim a mail was sent). Nothing is stored: the link already on the account
/// stays as it is.
///
/// Otherwise anonymous callers always get the same `200`, whether or not the
/// address belongs to an unverified account, so the endpoint cannot be used to
/// look accounts up. A caller whose `Authorization` header authenticates the
/// account named in the body is told what happened instead: `200` when the mail
/// was sent (or the address is already verified), `429` with `Retry-After` when
/// one was sent recently, `503` when the server cannot send email. Turning
/// `REQUIRE_EMAIL_VERIFICATION` off does not stop a resend: an unverified
/// account can still ask for the mail when SMTP works.
///
/// An address is sent at most one verification email every 5 minutes and five a
/// day, and one client IP can trigger at most 20 account emails an hour.
/// Requests past those limits send nothing and leave the earlier link valid. So
/// does a mail that could not be sent, and it does not count for the address.
#[utoipa::path(
    post,
    path = "/auth/resend-verification",
    request_body = ResendVerificationRequest,
    responses(
        (status = 200, description = "Verification email sent if an unverified account exists", body = MessageResponse),
        (status = 400, description = "Email domain is not allowed"),
        (status = 401, description = "Credentials were sent but are invalid, expired or revoked"),
        (status = 503, description = "Email is not configured on this instance, or a signed-in caller cannot be sent mail right now"),
    ),
    tag = "Authentication",
    security((), ("bearer_auth" = []), ("api_key" = []))
)]
pub async fn resend_verification(
    State(state): State<AppState>,
    Extension(client): Extension<ClientKey>,
    headers: HeaderMap,
    Json(payload): Json<ResendVerificationRequest>,
) -> impl IntoResponse {
    let caller = match optional_user_id_from_header(&state.db, &headers).await {
        Ok(caller) => caller,
        Err(rejected) => return rejected.into_response(),
    };

    let email = normalize_email(&payload.email);
    if let Err(rejection) = ensure_email_domain_allowed(&state.db, &email).await {
        return (
            rejection.status(),
            Json(ErrorResponse {
                error: rejection.public_message().to_string(),
            }),
        )
            .into_response();
    }

    // The lookup is made for every address, so its failure says nothing about
    // this one.
    let user = match live_users_by_email(&payload.email)
        .filter(users::Column::DisabledAt.is_null())
        .one(&state.db)
        .await
    {
        Ok(user) => user,
        Err(error) => {
            tracing::error!("Failed to look up an account to verify: {error}");
            return account_lookup_failed();
        }
    };

    // The owner of the account asking about it gets the honest answer.
    let user = match user {
        Some(user) if caller == Some(user.id) => {
            return resend_verification_to_owner(&state, &client, user).await;
        }
        user => user,
    };

    // No transport: the same 503 for a known address and an unknown one, and
    // the stored token is left alone. There is no link to protect and nothing
    // to send, so claiming success here is how the button used to lie.
    let Some(service) = state
        .email_service
        .as_ref()
        .filter(|service| service.is_configured())
    else {
        return email_not_configured();
    };

    // Always the same 200 body, including on verified / unknown / update
    // failure / withheld by the mail limits: distinct answers here enumerate
    // live accounts.
    if let Some(user) = user
        && !user.email_verified
        && may_send_mail(service, MailKind::Verification, &user.email, &client)
    {
        // A request the mail limits refuse never reaches this point, so the
        // link already mailed stays valid.
        let verification_token = generate_token();
        let verification_expires = Utc::now() + Duration::hours(24);

        let mut active_user: users::ActiveModel = user.clone().into();
        active_user.verification_token = Set(Some(hash_secret_token(&verification_token)));
        active_user.verification_token_expires = Set(Some(verification_expires.naive_utc()));

        if active_user.update(&state.db).await.is_ok() {
            // Never wait for SMTP here: the answer is the same whether or
            // not a mail went out, and so must be its timing.
            let (db, service) = (state.db.clone(), Arc::clone(service));
            send_in_background("verification", async move {
                let kind = MailKind::Verification;
                send_link_or_undo(&db, &service, kind, &user, &verification_token).await
            });
        } else {
            service.release(MailKind::Verification, &user.email);
            tracing::error!("Failed to generate verification token");
        }
    }

    (
        StatusCode::OK,
        Json(MessageResponse {
            message: "If account exists, verification email sent".to_string(),
        }),
    )
        .into_response()
}

/// Request password reset
#[utoipa::path(
    post,
    path = "/auth/forgot-password",
    request_body = ForgotPasswordRequest,
    responses(
        (status = 200, description = "Reset email sent if account exists", body = MessageResponse),
        (status = 503, description = "The address could not be looked up (database unavailable). The same for every address"),
    ),
    tag = "Authentication"
)]
pub async fn forgot_password(
    State(state): State<AppState>,
    Extension(client): Extension<ClientKey>,
    Json(payload): Json<ForgotPasswordRequest>,
) -> impl IntoResponse {
    let email = normalize_email(&payload.email);
    // Same dummy bcrypt as login, paid on every path so a miss is not a
    // cheap SELECT while a hit pays for an UPDATE. The mail itself is sent
    // from a task of its own, so SMTP never shows in the response time.
    let equalize_work = || async {
        let _ = verify_password("not-a-real-password", dummy_password_hash()).await;
    };

    // The domain check and the account lookup are made for every address, so
    // "try again" when they fail says nothing about this one. What only an
    // existing account can run into below stays inside the usual answer.
    let domain = ensure_sign_in_domain_allowed_unnamed(&state.db, &email).await;
    if domain == Err(EmailDomainRejection::Unverified) {
        return account_lookup_failed();
    }
    if domain.is_err() {
        equalize_work().await;
        return (
            StatusCode::OK,
            Json(MessageResponse {
                message: "If account exists, password reset email sent".to_string(),
            }),
        )
            .into_response();
    }

    let user = match live_users_by_email(&payload.email)
        .filter(users::Column::DisabledAt.is_null())
        .one(&state.db)
        .await
    {
        Ok(user) => user,
        Err(error) => {
            tracing::error!("Failed to look up an account to reset: {error}");
            return account_lookup_failed();
        }
    };

    equalize_work().await;

    if let Some(user) = user {
        // With mail configured, a request the mail limits refuse changes
        // nothing: the answer below is the same, and the reset link already
        // mailed to this address stays valid instead of being replaced by one
        // that was never sent. Without mail there is no link to protect and the
        // token is stored as before.
        let service = state
            .email_service
            .as_ref()
            .filter(|service| service.is_configured());
        if service.is_none_or(|service| {
            may_send_mail(service, MailKind::PasswordReset, &user.email, &client)
        }) {
            let reset_token = generate_token();
            let reset_expires = Utc::now() + Duration::hours(1);

            let mut active_user: users::ActiveModel = user.clone().into();
            active_user.password_reset_token = Set(Some(hash_secret_token(&reset_token)));
            active_user.password_reset_expires = Set(Some(reset_expires.naive_utc()));

            if active_user.update(&state.db).await.is_ok() {
                if let Some(service) = service {
                    let (db, service) = (state.db.clone(), Arc::clone(service));
                    send_in_background("password reset", async move {
                        let kind = MailKind::PasswordReset;
                        send_link_or_undo(&db, &service, kind, &user, &reset_token).await
                    });
                }
            } else {
                if let Some(service) = service {
                    service.release(MailKind::PasswordReset, &user.email);
                }
                tracing::error!("Failed to generate password reset token");
            }
        }
    }

    (
        StatusCode::OK,
        Json(MessageResponse {
            message: "If account exists, password reset email sent".to_string(),
        }),
    )
        .into_response()
}

/// Reset password with token
#[utoipa::path(
    post,
    path = "/auth/reset-password",
    request_body = ResetPasswordRequest,
    responses(
        (status = 200, description = "Password reset successfully", body = MessageResponse),
        (status = 400, description = "Invalid or expired token"),
    ),
    tag = "Authentication"
)]
pub async fn reset_password(
    State(state): State<AppState>,
    Json(payload): Json<ResetPasswordRequest>,
) -> impl IntoResponse {
    if let Err(e) = payload.validate() {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: validation_error_message(&e),
            }),
        )
            .into_response();
    }

    if password_exceeds_bcrypt_limit(&payload.password) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: PASSWORD_TOO_LONG.to_string(),
            }),
        )
            .into_response();
    }

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to reset password".to_string(),
                }),
            )
                .into_response();
        }
    };
    let user = match users::Entity::find()
        .filter(users::Column::PasswordResetToken.eq(hash_secret_token(&payload.token)))
        .filter(users::Column::DeletedAt.is_null())
        .filter(users::Column::DisabledAt.is_null())
        .lock_exclusive()
        .one(&txn)
        .await
    {
        Ok(user) => user,
        Err(error) => {
            tracing::error!("Failed to look up an emailed token: {error}");
            let _ = txn.rollback().await;
            return token_check_failed();
        }
    };

    if let Some(user) = user {
        let domain = ensure_sign_in_domain_allowed(&txn, &user.email).await;
        if domain == Err(EmailDomainRejection::Unverified) {
            let _ = txn.rollback().await;
            return token_check_failed();
        }
        if domain.is_err() {
            let _ = txn.rollback().await;
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "Invalid token".to_string(),
                }),
            )
                .into_response();
        }

        // Check if token is expired
        if let Some(expires) = user.password_reset_expires
            && Utc::now().naive_utc() > expires
        {
            let _ = txn.rollback().await;
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "Token expired".to_string(),
                }),
            )
                .into_response();
        }

        let hashed_password = match hash_password(&payload.password).await {
            Ok(h) => h,
            Err(_) => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Password hashing failed".to_string(),
                    }),
                )
                    .into_response();
            }
        };

        // Bump token_version to revoke any JWTs issued before this reset.
        let Some(next_token_version) = user.token_version.checked_add(1) else {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to reset password".to_string(),
                }),
            )
                .into_response();
        };
        let account_id = user.id;
        let account_email = user.email.clone();
        let mut active_user: users::ActiveModel = user.into();
        active_user.password_hash = Set(hashed_password);
        active_user.password_reset_token = Set(None);
        active_user.password_reset_expires = Set(None);
        active_user.token_version = Set(next_token_version);

        // A reset is account recovery: the person may have lost control of the
        // account, so a key or passkey added in the meantime must not outlive
        // the old password. (Changing the password while signed in keeps them.)
        let recovered = async {
            active_user.update(&txn).await?;
            api_keys::Entity::delete_many()
                .filter(api_keys::Column::UserId.eq(account_id))
                .exec(&txn)
                .await?;
            passkeys::Entity::delete_many()
                .filter(passkeys::Column::UserId.eq(account_id))
                .exec(&txn)
                .await?;
            Ok::<(), DbErr>(())
        }
        .await;
        if recovered.is_err() {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to reset password".to_string(),
                }),
            )
                .into_response();
        }
        if txn.commit().await.is_err() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to reset password".to_string(),
                }),
            )
                .into_response();
        }

        notify_password_changed(&state, account_email, PasswordChange::Reset);

        return (
            StatusCode::OK,
            Json(MessageResponse {
                message: "Password reset successfully".to_string(),
            }),
        )
            .into_response();
    }

    let _ = txn.rollback().await;
    (
        StatusCode::BAD_REQUEST,
        Json(ErrorResponse {
            error: "Invalid token".to_string(),
        }),
    )
        .into_response()
}

/// Email the account owner that their password changed, without holding the
/// response on SMTP. Skipped when email is not configured.
fn notify_password_changed(state: &AppState, email: String, change: PasswordChange) {
    if let Some(service) = state.email_service.clone()
        && service.is_configured()
    {
        send_in_background("password-changed", async move {
            service.send_password_changed_email(&email, change).await
        });
    }
}

#[derive(Deserialize, Validate, ToSchema)]
pub struct ChangePasswordRequest {
    pub current_password: String,
    #[validate(length(min = 8))]
    pub new_password: String,
}

#[derive(Serialize, ToSchema)]
pub struct ChangePasswordResponse {
    pub message: String,
    /// A fresh session token. Changing the password signs out every session
    /// issued before it, the caller's included; this one replaces theirs. Only
    /// left out if a token could not be signed, in which case sign in again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
}

/// Change password for authenticated user
#[utoipa::path(
    post,
    path = "/auth/change-password",
    request_body = ChangePasswordRequest,
    responses(
        (status = 200, description = "Password changed; the response carries a fresh token for the caller's session", body = ChangePasswordResponse),
        (status = 400, description = "Invalid request or wrong current password"),
        (status = 401, description = "Unauthorized"),
    ),
    tag = "Authentication",
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ChangePasswordRequest>,
) -> impl IntoResponse {
    if let Err(e) = payload.validate() {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: validation_error_message(&e),
            }),
        )
            .into_response();
    }

    if password_exceeds_bcrypt_limit(&payload.new_password) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorResponse {
                error: PASSWORD_TOO_LONG.to_string(),
            }),
        )
            .into_response();
    }

    let auth = match crate::handlers::links::get_jwt_auth_from_header(&state.db, &headers).await {
        Ok(Some(auth)) => auth,
        Err(unavailable) => return unavailable.into_response(),
        Ok(None) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(ErrorResponse {
                    error: "Unauthorized".to_string(),
                }),
            )
                .into_response();
        }
    };

    let txn = match state.db.begin().await {
        Ok(txn) => txn,
        Err(_) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to change password".to_string(),
                }),
            )
                .into_response();
        }
    };
    let user = match users::Entity::find_by_id(auth.user_id)
        .filter(users::Column::DeletedAt.is_null())
        .lock_exclusive()
        .one(&txn)
        .await
    {
        Ok(user) => user,
        Err(error) => {
            let _ = txn.rollback().await;
            return CredentialCheckFailed::log(error).into_response();
        }
    };

    if let Some(user) = user.filter(|user| user.token_version == auth.token_version) {
        // Verify current password
        if user.password_hash.is_empty() {
            let _ = txn.rollback().await;
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "No password set for this account".to_string(),
                }),
            )
                .into_response();
        }

        match verify_password(&payload.current_password, &user.password_hash).await {
            Ok(true) => {}
            Ok(false) => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::BAD_REQUEST,
                    Json(ErrorResponse {
                        error: "Current password is incorrect".to_string(),
                    }),
                )
                    .into_response();
            }
            Err(_) => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Password verification failed".to_string(),
                    }),
                )
                    .into_response();
            }
        }

        // Checked after the current password verifies, so a wrong password
        // still says so, and a no-op change does not revoke existing sessions.
        if payload.new_password == payload.current_password {
            let _ = txn.rollback().await;
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "New password must be different from the current password".to_string(),
                }),
            )
                .into_response();
        }

        // Hash new password
        let hashed_password = match hash_password(&payload.new_password).await {
            Ok(h) => h,
            Err(_) => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Password hashing failed".to_string(),
                    }),
                )
                    .into_response();
            }
        };

        // Update password, consume any outstanding reset token, and revoke prior JWTs.
        let Some(next_token_version) = user.token_version.checked_add(1) else {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to change password".to_string(),
                }),
            )
                .into_response();
        };
        let token_user_id = user.id;
        let token_email = user.email.clone();
        let mut active_user: users::ActiveModel = user.into();
        active_user.password_hash = Set(hashed_password);
        active_user.password_reset_token = Set(None);
        active_user.password_reset_expires = Set(None);
        active_user.token_version = Set(next_token_version);

        if active_user.update(&txn).await.is_err() {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to change password".to_string(),
                }),
            )
                .into_response();
        }
        if txn.commit().await.is_err() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to change password".to_string(),
                }),
            )
                .into_response();
        }

        notify_password_changed(&state, token_email.clone(), PasswordChange::Change);

        // Return a fresh token carrying the new version so the current session
        // stays valid; the bump just revoked the client's existing token, and
        // without a replacement its next request would 401 and log the user out.
        return match create_jwt(token_user_id, &token_email, next_token_version) {
            Ok(token) => (
                StatusCode::OK,
                Json(ChangePasswordResponse {
                    message: "Password changed successfully".to_string(),
                    token: Some(token),
                }),
            )
                .into_response(),
            Err(_) => (
                StatusCode::OK,
                Json(ChangePasswordResponse {
                    message: "Password changed successfully".to_string(),
                    token: None,
                }),
            )
                .into_response(),
        };
    }

    let _ = txn.rollback().await;
    (
        StatusCode::UNAUTHORIZED,
        Json(ErrorResponse {
            error: "Unauthorized".to_string(),
        }),
    )
        .into_response()
}

#[derive(Deserialize, ToSchema)]
pub struct DeleteAccountRequest {
    pub password: String,
}

/// Delete own account (self-service, if enabled)
///
/// The account is closed immediately: sign-in and its links stop working. The
/// data is kept for `ACCOUNT_PURGE_DAYS` (default 30) so an admin can restore
/// the account, then removed permanently.
#[utoipa::path(
    post,
    path = "/auth/delete-account",
    request_body = DeleteAccountRequest,
    responses(
        (status = 200, description = "Account deleted successfully", body = MessageResponse),
        (status = 400, description = "Invalid request or wrong password"),
        (status = 403, description = "Account deletion is disabled"),
        (status = 401, description = "Unauthorized"),
        (status = 409, description = "User still owns organizations with other members; transfer ownership first"),
    ),
    tag = "Authentication",
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn delete_account(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<DeleteAccountRequest>,
) -> impl IntoResponse {
    // Check if account deletion is enabled
    let deletion_enabled = env_flag("ENABLE_ACCOUNT_DELETION", false);

    if !deletion_enabled {
        return (StatusCode::FORBIDDEN, Json(ErrorResponse {
            error: "Account deletion is disabled. Contact support if you need to delete your account.".to_string()
        })).into_response();
    }

    let auth = match crate::handlers::links::get_jwt_auth_from_header(&state.db, &headers).await {
        Ok(Some(auth)) => auth,
        Err(unavailable) => return unavailable.into_response(),
        Ok(None) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(ErrorResponse {
                    error: "Unauthorized".to_string(),
                }),
            )
                .into_response();
        }
    };
    let user_id = auth.user_id;

    let user = match users::Entity::find_by_id(user_id)
        .filter(users::Column::DeletedAt.is_null())
        .one(&state.db)
        .await
    {
        Ok(user) => user,
        Err(error) => return CredentialCheckFailed::log(error).into_response(),
    };

    if let Some(user) = user {
        // Verify password
        if user.password_hash.is_empty() {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "No password set for this account".to_string(),
                }),
            )
                .into_response();
        }

        match verify_password(&payload.password, &user.password_hash).await {
            Ok(true) => {}
            Ok(false) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(ErrorResponse {
                        error: "Password is incorrect".to_string(),
                    }),
                )
                    .into_response();
            }
            Err(_) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Password verification failed".to_string(),
                    }),
                )
                    .into_response();
            }
        }

        let txn = match state.db.begin().await {
            Ok(txn) => txn,
            Err(_) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Failed to delete account".to_string(),
                    }),
                )
                    .into_response();
            }
        };

        // An admin's deletion is decided by how many live admins there are, so
        // two admins deleting at once must not each count the other: the one
        // that waits for the lock counts after the first has committed.
        if user.is_admin
            && crate::handlers::admin::lock_live_admins(&txn)
                .await
                .is_err()
        {
            let _ = txn.rollback().await;
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to delete account".to_string(),
                }),
            )
                .into_response();
        }

        // Re-read under a row lock. Credential changes and passkey revocation use
        // the same lock, preventing a stale token_version write from surviving a
        // concurrent account deletion.
        let user = match users::Entity::find_by_id(user_id)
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
                return (
                    StatusCode::UNAUTHORIZED,
                    Json(ErrorResponse {
                        error: "Unauthorized".to_string(),
                    }),
                )
                    .into_response();
            }
        };
        if !verify_password(&payload.password, &user.password_hash)
            .await
            .unwrap_or(false)
        {
            let _ = txn.rollback().await;
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorResponse {
                    error: "Password is incorrect".to_string(),
                }),
            )
                .into_response();
        }

        // Refusing the last admin who can sign in avoids a window with no
        // usable admin until process restart (`ensure_admin_exists` runs only
        // at boot). A disabled admin cannot sign in, so it does not count.
        if user.is_admin {
            let live_admins = match users::Entity::find()
                .filter(users::Column::IsAdmin.eq(true))
                .filter(users::Column::DeletedAt.is_null())
                .filter(users::Column::DisabledAt.is_null())
                .count(&txn)
                .await
            {
                Ok(count) => count,
                Err(_) => {
                    let _ = txn.rollback().await;
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(ErrorResponse {
                            error: "Failed to delete account".to_string(),
                        }),
                    )
                        .into_response();
                }
            };
            if live_admins <= 1 {
                let _ = txn.rollback().await;
                return (
                    StatusCode::CONFLICT,
                    Json(ErrorResponse {
                        error: "Cannot delete the last remaining admin".to_string(),
                    }),
                )
                    .into_response();
            }
        }

        // An org owner cannot delete their account while the org still has
        // other members. Check inside the deletion transaction so all database
        // cleanup either commits together or fails together.
        let split = match crate::handlers::organizations::split_owned_orgs(&txn, user_id).await {
            Ok(split) => split,
            Err(_) => {
                let _ = txn.rollback().await;
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(ErrorResponse {
                        error: "Failed to delete account".to_string(),
                    }),
                )
                    .into_response();
            }
        };
        if !split.blocking.is_empty() {
            let _ = txn.rollback().await;
            return (
                StatusCode::CONFLICT,
                Json(crate::handlers::organizations::ownership_conflict_body(
                    &split.blocking,
                )),
            )
                .into_response();
        }

        use crate::entity::links;
        use sea_orm::sea_query::Expr;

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
                    Json(ErrorResponse {
                        error: "Failed to delete account".to_string(),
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
                    Json(ErrorResponse {
                        error: "Failed to delete account".to_string(),
                    }),
                )
                    .into_response();
            }
        };

        let result = async {
            let mut active_user: users::ActiveModel = user.into();
            active_user.deleted_at = Set(Some(deleted_at));
            active_user.token_version = Set(next_token_version);
            // Free the bio username for reuse and take the public page down.
            active_user.bio_username = Set(None);
            active_user.bio_enabled = Set(false);
            active_user.update(&txn).await?;

            // Organization links belong to the team, not their creator.
            links::Entity::update_many()
                .col_expr(links::Column::DeletedAt, Expr::value(deleted_at))
                .filter(links::Column::UserId.eq(user_id))
                .filter(links::Column::OrgId.is_null())
                .filter(links::Column::DeletedAt.is_null())
                .exec(&txn)
                .await?;

            // An org with no other live member has nobody left to manage it, so
            // its links go down with its owner (same stamp, so an admin restore
            // revives exactly this cascade).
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
                    Json(ErrorResponse {
                        error: "Failed to delete account".to_string(),
                    }),
                )
                    .into_response();
            }
        }

        if txn.commit().await.is_err() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to delete account".to_string(),
                }),
            )
                .into_response();
        }

        crate::handlers::links::invalidate_cached_codes(&state, &cached_codes).await;

        // After the commit, so the request transaction is only the delete.
        // A failure here still returns 200: the account is gone, and the daily
        // retention task scrubs personal-link click PII of deleted users.
        if let Err(error) =
            crate::utils::privacy::purge_click_pii_for_user(&state.db, user_id).await
        {
            tracing::error!(
                "Account deleted but click PII scrub failed; the daily retention task will retry: {error}"
            );
        }

        return (
            StatusCode::OK,
            Json(MessageResponse {
                message: "Account deleted successfully".to_string(),
            }),
        )
            .into_response();
    }

    (
        StatusCode::NOT_FOUND,
        Json(ErrorResponse {
            error: "User not found".to_string(),
        }),
    )
        .into_response()
}

#[derive(Serialize, ToSchema)]
pub struct AppSettingsResponse {
    pub account_deletion_enabled: bool,
    /// Days after deleting an account until its data is permanently removed.
    /// `null` when the operator keeps deleted accounts until an admin removes
    /// them (`ACCOUNT_PURGE_DAYS=0`).
    pub account_purge_days: Option<i32>,
    /// Days after which the truncated IP address and user agent of a click, and
    /// the IP on an organization audit entry, are anonymized. `null` when the
    /// operator turned that sweep off (`ANALYTICS_PII_RETENTION_DAYS=0`).
    pub analytics_pii_retention_days: Option<i32>,
    pub custom_aliases_enabled: bool,
    /// Links one account may own. `null` when there is no limit.
    pub max_links_per_user: Option<i32>,
    pub passkeys_enabled: bool,
    pub min_alias_length: usize,
    pub max_alias_length: usize,
    pub url_sanitization_enabled: bool,
    pub qr_branding_enabled: bool,
    pub burn_after_reading_enabled: bool,
    pub safe_link_interstitial_enabled: bool,
    pub conditional_routing_enabled: bool,
    pub link_in_bio_enabled: bool,
    pub api_keys_enabled: bool,
    /// `REQUIRE_EMAIL_VERIFICATION`. Default true, read once at startup.
    pub require_email_verification: bool,
    /// Whether this process can send mail. Distinct from the switch above:
    /// missing SMTP does not turn the requirement off.
    pub email_configured: bool,
    /// Whether owners are mailed before their links expire:
    /// `LINK_EXPIRY_REMINDERS` is on and SMTP is configured. While it is false
    /// the account setting `notify_link_expiry` does nothing.
    pub link_expiry_reminders_enabled: bool,
}

/// Get app settings
#[utoipa::path(
    get,
    path = "/auth/settings",
    responses(
        (status = 200, description = "App settings", body = AppSettingsResponse),
    ),
    tag = "Authentication"
)]
pub async fn get_app_settings(State(state): State<AppState>) -> impl IntoResponse {
    let account_deletion_enabled = env_flag("ENABLE_ACCOUNT_DELETION", false);

    let custom_aliases_enabled = env_flag("ENABLE_CUSTOM_ALIASES", true);

    // The cap link creation enforces, so the two cannot disagree: unset, 0 and
    // anything unreadable are no cap and read `null`. A cap too large for the
    // field is reported as the largest one it holds, never as "no cap".
    let max_links_per_user = crate::handlers::links::get_max_links_per_user()
        .map(|cap| i32::try_from(cap).unwrap_or(i32::MAX));

    let min_alias_length = std::env::var("MIN_ALIAS_LENGTH")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(5);

    let max_alias_length = std::env::var("MAX_ALIAS_LENGTH")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(50);

    let url_sanitization_enabled = env_flag("ENABLE_URL_SANITIZATION", true);

    // QR branding is a non-destructive kill-switch — default ON.
    let qr_branding_enabled = env_flag("ENABLE_QR_BRANDING", true);

    // Non-breaking kill-switch — default ON (set the var to "false" to disable).
    let burn_after_reading_enabled = env_flag("ENABLE_BURN_AFTER_READING", true);

    // Non-breaking kill-switch — default ON.
    let safe_link_interstitial_enabled = env_flag("ENABLE_SAFE_LINK_INTERSTITIAL", true);

    // Non-breaking kill-switch — default ON.
    let conditional_routing_enabled = env_flag("ENABLE_CONDITIONAL_ROUTING", true);

    // Non-breaking kill-switch — default ON (and additionally per-user opt-in).
    let link_in_bio_enabled = env_flag("ENABLE_LINK_IN_BIO", true);

    // API keys (personal access tokens for the MCP / external clients) — default ON.
    let api_keys_enabled = env_flag("ENABLE_API_KEYS", true);

    // Passkeys kill-switch — default ON.
    let passkeys_enabled = env_flag("ENABLE_PASSKEYS", true);

    // The value the process started with, not a fresh read: the guards use the
    // same field, so the page and the API cannot disagree.
    let require_email_verification = state.require_email_verification;
    let email_configured = state
        .email_service
        .as_ref()
        .is_some_and(|service| service.is_configured());
    let link_expiry_reminders_enabled =
        crate::utils::link_expiry::link_expiry_reminders_enabled(state.email_service.as_deref());

    (
        StatusCode::OK,
        Json(AppSettingsResponse {
            account_deletion_enabled,
            account_purge_days: crate::utils::account_purge::account_purge_days(),
            analytics_pii_retention_days: crate::utils::privacy::pii_retention_days(),
            custom_aliases_enabled,
            max_links_per_user,
            passkeys_enabled,
            min_alias_length,
            max_alias_length,
            url_sanitization_enabled,
            qr_branding_enabled,
            burn_after_reading_enabled,
            safe_link_interstitial_enabled,
            conditional_routing_enabled,
            link_in_bio_enabled,
            api_keys_enabled,
            require_email_verification,
            email_configured,
            link_expiry_reminders_enabled,
        }),
    )
}

#[derive(Serialize, ToSchema)]
pub struct UserProfileResponse {
    pub id: i32,
    pub email: String,
    pub email_verified: bool,
    pub is_admin: bool,
    pub created_at: String,
    pub link_count: i64,
    pub total_clicks: i64,
    // Profile fields
    pub display_name: Option<String>,
    pub bio: Option<String>,
    pub website: Option<String>,
    pub avatar_url: Option<String>,
    pub location: Option<String>,
    // Link-in-bio settings (so the Settings page can render current state).
    pub bio_username: Option<String>,
    pub bio_enabled: bool,
    pub bio_theme: Option<String>,
    /// Email a reminder before a personal link expires. On by default.
    pub notify_link_expiry: bool,
}

/// How much of each profile field the server keeps, in characters. The
/// Settings form uses the same numbers for `maxLength`.
const MAX_DISPLAY_NAME_CHARS: usize = 100;
const MAX_BIO_CHARS: usize = 500;
const MAX_LOCATION_CHARS: usize = 100;
/// The same cap a link's destination has.
const MAX_PROFILE_URL_CHARS: usize = 2048;

/// Every field is optional: an absent key leaves the stored value alone, and
/// an empty (or whitespace-only) string clears it.
#[derive(Deserialize, ToSchema)]
pub struct UpdateProfileRequest {
    pub display_name: Option<String>,
    pub bio: Option<String>,
    pub website: Option<String>,
    pub avatar_url: Option<String>,
    pub location: Option<String>,
    /// Turn the reminder before a personal link expires on or off.
    pub notify_link_expiry: Option<bool>,
}

/// A profile text field as stored. A blank value means "cleared" and is
/// NULL, whichever field it is, so the public bio page and the API never
/// disagree about whether something is set.
fn profile_text(value: String) -> Option<String> {
    if value.trim().is_empty() {
        None
    } else {
        Some(value)
    }
}

/// Get current user profile
#[utoipa::path(
    get,
    path = "/auth/me",
    responses(
        (status = 200, description = "User profile", body = UserProfileResponse),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "User not found"),
    ),
    tag = "Authentication",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn get_current_user(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let user_id = match crate::handlers::links::get_user_id_from_header(&state.db, &headers).await {
        Ok(Some(id)) => id,
        Err(unavailable) => return unavailable.into_response(),
        Ok(None) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(ErrorResponse {
                    error: "Unauthorized".to_string(),
                }),
            )
                .into_response();
        }
    };

    let user = match users::Entity::find_by_id(user_id)
        .filter(users::Column::DeletedAt.is_null())
        .one(&state.db)
        .await
    {
        Ok(user) => user,
        Err(error) => return CredentialCheckFailed::log(error).into_response(),
    };

    if let Some(user) = user {
        let (link_count, total_clicks) =
            crate::handlers::link_access::own_link_totals(&state.db, user_id).await;

        return (
            StatusCode::OK,
            Json(UserProfileResponse {
                id: user.id,
                email: user.email,
                email_verified: user.email_verified,
                is_admin: user.is_admin,
                created_at: utc_rfc3339(user.created_at),
                link_count,
                total_clicks,
                display_name: user.display_name,
                bio: user.bio,
                website: user.website,
                avatar_url: user.avatar_url,
                location: user.location,
                bio_username: user.bio_username,
                bio_enabled: user.bio_enabled,
                bio_theme: user.bio_theme,
                notify_link_expiry: user.notify_link_expiry,
            }),
        )
            .into_response();
    }

    (
        StatusCode::NOT_FOUND,
        Json(ErrorResponse {
            error: "User not found".to_string(),
        }),
    )
        .into_response()
}

/// Update user profile
#[utoipa::path(
    put,
    path = "/auth/profile",
    request_body = UpdateProfileRequest,
    responses(
        (status = 200, description = "Profile updated", body = UserProfileResponse),
        (status = 400, description = "A field is too long, or the website or avatar URL is not an http(s) URL"),
        (status = 401, description = "Unauthorized"),
        (status = 404, description = "User not found"),
    ),
    tag = "Authentication",
    security(("bearer_auth" = []), ("api_key" = []))
)]
pub async fn update_profile(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<UpdateProfileRequest>,
) -> impl IntoResponse {
    let user_id = match crate::handlers::links::get_user_id_from_header(&state.db, &headers).await {
        Ok(Some(id)) => id,
        Err(unavailable) => return unavailable.into_response(),
        Ok(None) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(ErrorResponse {
                    error: "Unauthorized".to_string(),
                }),
            )
                .into_response();
        }
    };

    let user = match users::Entity::find_by_id(user_id)
        .filter(users::Column::DeletedAt.is_null())
        .one(&state.db)
        .await
    {
        Ok(user) => user,
        Err(error) => return CredentialCheckFailed::log(error).into_response(),
    };

    if let Some(user) = user {
        let mut active_user: users::ActiveModel = user.clone().into();

        if let Some(name) = payload.display_name {
            if let Err(e) = check_max_chars("display_name", &name, MAX_DISPLAY_NAME_CHARS) {
                return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: e })).into_response();
            }
            active_user.display_name = Set(profile_text(name));
        }
        if let Some(bio) = payload.bio {
            if let Err(e) = check_max_chars("bio", &bio, MAX_BIO_CHARS) {
                return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: e })).into_response();
            }
            active_user.bio = Set(profile_text(bio));
        }
        if let Some(website) = payload.website {
            if let Err(e) = check_max_chars("website", &website, MAX_PROFILE_URL_CHARS) {
                return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: e })).into_response();
            }
            let website = profile_text(website).map(|url| with_full_scheme(&url));
            // http(s) only — Url::parse alone accepts javascript:/data: (stored XSS).
            if let Some(url) = &website
                && let Err(e) = crate::utils::url_policy::validate_http_https_url(url)
            {
                return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: e })).into_response();
            }
            active_user.website = Set(website);
        }
        if let Some(avatar) = payload.avatar_url {
            if let Err(e) = check_max_chars("avatar_url", &avatar, MAX_PROFILE_URL_CHARS) {
                return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: e })).into_response();
            }
            let avatar = profile_text(avatar).map(|url| with_full_scheme(&url));
            // Same policy as website: only fetchable http(s) public URLs.
            if let Some(url) = &avatar
                && let Err(e) = crate::utils::url_policy::validate_http_https_url(url)
            {
                return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: e })).into_response();
            }
            active_user.avatar_url = Set(avatar);
        }
        if let Some(location) = payload.location {
            if let Err(e) = check_max_chars("location", &location, MAX_LOCATION_CHARS) {
                return (StatusCode::BAD_REQUEST, Json(ErrorResponse { error: e })).into_response();
            }
            active_user.location = Set(profile_text(location));
        }
        if let Some(notify) = payload.notify_link_expiry {
            active_user.notify_link_expiry = Set(notify);
        }

        match active_user.update(&state.db).await {
            Ok(updated) => {
                let (link_count, total_clicks) =
                    crate::handlers::link_access::own_link_totals(&state.db, user_id).await;

                (
                    StatusCode::OK,
                    Json(UserProfileResponse {
                        id: updated.id,
                        email: updated.email,
                        email_verified: updated.email_verified,
                        is_admin: updated.is_admin,
                        created_at: utc_rfc3339(updated.created_at),
                        link_count,
                        total_clicks,
                        display_name: updated.display_name,
                        bio: updated.bio,
                        website: updated.website,
                        avatar_url: updated.avatar_url,
                        location: updated.location,
                        bio_username: updated.bio_username,
                        bio_enabled: updated.bio_enabled,
                        bio_theme: updated.bio_theme,
                        notify_link_expiry: updated.notify_link_expiry,
                    }),
                )
                    .into_response()
            }
            Err(_) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorResponse {
                    error: "Failed to update profile".to_string(),
                }),
            )
                .into_response(),
        }
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(ErrorResponse {
                error: "User not found".to_string(),
            }),
        )
            .into_response()
    }
}
