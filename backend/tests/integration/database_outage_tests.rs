//! What a caller is told while the database does not answer.
//!
//! A lookup that failed used to be read as "nothing there": a session became
//! 401 (and the website signed the person out), a right password "Invalid
//! credentials", a live link 404 or 410, a bio page "not found", stored routing
//! rules an empty list that the next save made real. Each of them is an error
//! the caller can retry, and none of them is a statement about the data.
//!
//! Two kinds of failure: a pool that is already closed, where every query
//! fails, and a private database in which one table cannot be read.

use crate::common;
use crate::link_update_semantics_tests::{Scratch, insert, is_json_error, new_link, person, row};

use std::sync::Arc;
use std::time::Duration;

use axum_test::{TestResponse, TestServer};
use futures_util::StreamExt;
use opn_onl_backend::AppState;
use opn_onl_backend::entity::{organizations, routing_rules, users};
use opn_onl_backend::handlers::websocket::{ClickEvent, WsState};
use opn_onl_backend::utils::create_jwt;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, DatabaseConnection, EntityTrait, TransactionTrait,
};
use serde_json::{Value, json};

/// A connection pool of its own on the test database.
async fn small_pool(acquire_timeout: Duration) -> DatabaseConnection {
    common::setup_test_db().await;
    let mut opts =
        sea_orm::ConnectOptions::new(std::env::var("DATABASE_URL").expect("DATABASE_URL"));
    opts.max_connections(1);
    opts.acquire_timeout(acquire_timeout);
    sea_orm::Database::connect(opts).await.expect("connect")
}

/// A pool that is already closed: every query on it fails.
async fn closed_pool() -> DatabaseConnection {
    let db = small_pool(Duration::from_secs(5)).await;
    db.close_by_ref().await.expect("close");
    db
}

async fn app_on(db: &DatabaseConnection) -> TestServer {
    let state = AppState::for_tests(db.clone()).await;
    TestServer::new(opn_onl_backend::build_router(state)).expect("start test server")
}

/// A well-signed session. Whether its account exists cannot be checked here.
fn session() -> String {
    create_jwt(1, "someone@example.com", 0).expect("mint token")
}

fn assert_unavailable(what: &str, res: &TestResponse) {
    assert_eq!(res.status_code(), 503, "{what}: {}", res.text());
    assert!(is_json_error(res), "{what}: {}", res.text());
}

// ----------------------------------------------------------------- sessions

/// Every operation that signs its caller in. A 401 makes the website drop the
/// session, so none of them may answer it for a lookup that failed.
#[tokio::test]
async fn a_session_that_cannot_be_checked_is_503_on_every_endpoint() {
    let url = "https://iana.org/outage";
    let credential = json!({
        "id": "AA", "rawId": "AA", "type": "public-key", "extensions": {},
        "response": { "attestationObject": "AA", "clientDataJSON": "AA" },
    });
    let endpoints: Vec<(&str, &str, Value)> = vec![
        ("GET", "/auth/me", Value::Null),
        ("PUT", "/auth/profile", json!({})),
        ("PUT", "/auth/bio", json!({})),
        ("PUT", "/auth/bio/order", json!({ "link_ids": [] })),
        (
            "POST",
            "/auth/change-password",
            json!({ "current_password": "password123", "new_password": "password456" }),
        ),
        (
            "POST",
            "/auth/delete-account",
            json!({ "password": "password123" }),
        ),
        (
            "POST",
            "/auth/resend-verification",
            json!({ "email": "someone@iana.org" }),
        ),
        ("GET", "/auth/api-keys", Value::Null),
        ("POST", "/auth/api-keys", json!({ "name": "k" })),
        ("DELETE", "/auth/api-keys/1", Value::Null),
        ("GET", "/auth/passkeys", Value::Null),
        (
            "POST",
            "/auth/passkey/register/start",
            json!({ "username": "x" }),
        ),
        (
            "POST",
            "/auth/passkey/register/finish",
            json!({ "username": "x", "credential": credential }),
        ),
        ("POST", "/auth/passkey/delete", json!({ "passkey_id": 1 })),
        (
            "POST",
            "/auth/passkey/rename",
            json!({ "passkey_id": 1, "name": "x" }),
        ),
        ("GET", "/links", Value::Null),
        ("POST", "/links", json!({ "original_url": url })),
        ("POST", "/links/bulk", json!({ "urls": [url] })),
        ("POST", "/links/bulk/delete", json!({ "ids": [1] })),
        ("POST", "/links/bulk/update", json!({ "ids": [1] })),
        ("GET", "/links/export", Value::Null),
        ("POST", "/links/health-check", json!({ "url": url })),
        ("GET", "/links/sparklines?ids=1", Value::Null),
        ("POST", "/links/preview-metadata", json!({ "url": url })),
        ("GET", "/links/1", Value::Null),
        ("PUT", "/links/1", json!({})),
        ("DELETE", "/links/1", Value::Null),
        ("GET", "/links/1/qr", Value::Null),
        ("POST", "/links/1/clone", Value::Null),
        ("POST", "/links/1/pin", Value::Null),
        ("GET", "/links/1/stats", Value::Null),
        ("GET", "/links/1/clicks/realtime", Value::Null),
        ("POST", "/links/1/tags", json!({ "tag_ids": [1] })),
        ("DELETE", "/links/1/tags", json!({ "tag_ids": [1] })),
        ("GET", "/links/1/rules", Value::Null),
        ("PUT", "/links/1/rules", json!({ "rules": [] })),
        ("GET", "/analytics/dashboard", Value::Null),
        ("GET", "/orgs", Value::Null),
        ("POST", "/orgs", json!({ "name": "Team", "slug": "team" })),
        ("GET", "/orgs/1", Value::Null),
        ("PUT", "/orgs/1", json!({})),
        ("DELETE", "/orgs/1", Value::Null),
        ("GET", "/orgs/1/members", Value::Null),
        (
            "POST",
            "/orgs/1/members",
            json!({ "email": "someone@iana.org", "role": "viewer" }),
        ),
        ("PUT", "/orgs/1/members/1", json!({ "role": "viewer" })),
        ("DELETE", "/orgs/1/members/1", Value::Null),
        ("POST", "/orgs/1/leave", Value::Null),
        (
            "POST",
            "/orgs/1/transfer-ownership",
            json!({ "new_owner_user_id": 2 }),
        ),
        ("GET", "/orgs/1/audit", Value::Null),
        ("GET", "/folders", Value::Null),
        ("POST", "/folders", json!({ "name": "f" })),
        ("GET", "/folders/1", Value::Null),
        ("PUT", "/folders/1", json!({})),
        ("DELETE", "/folders/1", Value::Null),
        ("GET", "/folders/1/links", Value::Null),
        ("POST", "/folders/1/links", json!({ "link_ids": [1] })),
        ("GET", "/tags", Value::Null),
        ("POST", "/tags", json!({ "name": "t" })),
        ("GET", "/tags/1", Value::Null),
        ("PUT", "/tags/1", json!({})),
        ("DELETE", "/tags/1", Value::Null),
        ("GET", "/tags/1/links", Value::Null),
        (
            "POST",
            "/report",
            json!({ "code": "abc", "reason": "spam" }),
        ),
        ("GET", "/sse", Value::Null),
    ];

    let db = closed_pool().await;
    let token = session();
    let mut wrong = Vec::new();
    for (method, path, body) in endpoints {
        // A new app each time: its own rate limiters.
        let mut request = app_on(&db)
            .await
            .method(method.parse().unwrap(), path)
            .authorization_bearer(&token);
        if !body.is_null() {
            request = request.json(&body);
        }
        let res = request.await;
        if res.status_code() != 503 || !is_json_error(&res) {
            wrong.push(format!(
                "{method} {path}: {} {}",
                res.status_code(),
                res.text()
            ));
        }
    }
    assert!(wrong.is_empty(), "not a 503:\n{}", wrong.join("\n"));
}

#[tokio::test]
async fn an_api_key_that_cannot_be_checked_is_503() {
    let db = closed_pool().await;
    let res = app_on(&db)
        .await
        .get("/links")
        .authorization_bearer("opn_0123456789")
        .await;
    assert_unavailable("GET /links with an API key", &res);
}

/// Control: what does not need the database to be refused is still a 401.
#[tokio::test]
async fn a_missing_or_forged_token_is_still_401_without_a_database() {
    let db = closed_pool().await;
    for path in ["/links", "/orgs", "/sse", "/auth/api-keys"] {
        let res = app_on(&db).await.get(path).await;
        assert_eq!(res.status_code(), 401, "{path} without a token");
        let res = app_on(&db)
            .await
            .get(path)
            .authorization_bearer("not-a-token")
            .await;
        assert_eq!(res.status_code(), 401, "{path} with a forged token");
    }
}

/// The app over HTTP (streams need it) on `db`, re-checking tokens every
/// `interval`.
async fn stream_app(db: &DatabaseConnection, interval: Duration) -> (TestServer, Arc<WsState>) {
    let ws = Arc::new(WsState::with_auth_revalidate_interval(interval));
    let mut state = AppState::for_tests(db.clone()).await;
    state.ws_state = Some(ws.clone());
    let server = TestServer::builder()
        .http_transport()
        .build(opn_onl_backend::build_router(state))
        .expect("start test server");
    (server, ws)
}

async fn open_sse(server: &TestServer, token: &str) -> reqwest::Response {
    let url = server.server_address().unwrap().join("sse").unwrap();
    reqwest::Client::new()
        .get(url)
        .query(&[("token", token)])
        .send()
        .await
        .expect("open SSE stream")
}

#[tokio::test]
async fn a_stream_handshake_that_cannot_be_checked_is_503() {
    let db = closed_pool().await;
    let (server, _ws) = stream_app(&db, Duration::from_secs(30)).await;
    let token = session();

    let sse = open_sse(&server, &token).await;
    assert_eq!(sse.status().as_u16(), 503);
    assert!(sse.json::<Value>().await.unwrap()["error"].is_string());

    let ws = server
        .get_websocket("/ws")
        .add_query_param("token", &token)
        .expect_failure()
        .await;
    assert_unavailable("/ws", &ws);
}

/// One missed re-check is not a revoked token: the open streams stay, and
/// still deliver afterwards.
#[tokio::test]
async fn open_streams_survive_a_short_database_failure() {
    // One connection, so holding it makes every other query time out.
    let db = small_pool(Duration::from_millis(300)).await;
    let user = person(&db).await;
    let (server, ws) = stream_app(&db, Duration::from_secs(1)).await;
    let sse = open_sse(&server, &user.token).await;
    assert_eq!(sse.status().as_u16(), 200);
    let mut body = sse.bytes_stream();
    let mut socket = server
        .get_websocket("/ws")
        .add_query_param("token", &user.token)
        .await
        .into_websocket()
        .await;
    tokio::time::sleep(Duration::from_millis(300)).await;

    let hold = db.begin().await.expect("take the only connection");
    tokio::time::sleep(Duration::from_millis(1500)).await;
    hold.rollback().await.expect("give it back");
    tokio::time::sleep(Duration::from_millis(1200)).await;

    ws.broadcast_click(ClickEvent {
        link_id: 1,
        link_code: "AFTER".to_string(),
        user_id: Some(user.id),
        org_id: None,
        click_count: 1,
        country: None,
        city: None,
        device: None,
        browser: None,
        timestamp: "2026-10-11T00:00:00Z".to_string(),
    });
    let chunk = tokio::time::timeout(Duration::from_secs(3), body.next())
        .await
        .expect("the SSE stream delivered nothing")
        .expect("the SSE stream was ended by one failed check")
        .expect("read SSE body");
    assert!(String::from_utf8_lossy(&chunk).contains("AFTER"));
    let message: Value = tokio::time::timeout(Duration::from_secs(3), socket.receive_json())
        .await
        .expect("the WebSocket delivered nothing");
    assert_eq!(message["link_code"], "AFTER", "{message}");
}

/// A token that cannot be checked for a while may have been revoked, so the
/// streams do not stay open for as long as the database is away.
#[tokio::test]
async fn open_streams_end_when_the_database_stays_away() {
    let db = small_pool(Duration::from_secs(1)).await;
    let user = person(&db).await;
    let (server, ws) = stream_app(&db, Duration::from_millis(100)).await;
    let sse = open_sse(&server, &user.token).await;
    let _socket = server
        .get_websocket("/ws")
        .add_query_param("token", &user.token)
        .await
        .into_websocket()
        .await;
    db.close_by_ref().await.expect("close");

    let mut body = sse.bytes_stream();
    tokio::time::timeout(Duration::from_secs(5), async {
        while body.next().await.is_some() {}
        while ws.open_connections(user.id) != 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("a stream nobody can check stayed open");
}

// ------------------------------------------------------------------ sign-in

async fn sign_in(db: &DatabaseConnection, email: &str) -> TestResponse {
    app_on(db)
        .await
        .post("/auth/login")
        .json(&json!({ "email": email, "password": "password123" }))
        .await
}

#[tokio::test]
async fn sign_in_during_a_database_failure_does_not_blame_the_password() {
    let live = common::setup_test_db().await;
    let email = common::unique_email();
    let res = app_on(&live)
        .await
        .post("/auth/register")
        .json(&json!({ "email": email, "password": "password123" }))
        .await;
    assert_eq!(res.status_code(), 201, "{}", res.text());

    let dead = closed_pool().await;
    let known = sign_in(&dead, &email).await;
    let unknown = sign_in(&dead, &common::unique_email()).await;
    assert_unavailable("a known address", &known);
    assert_unavailable("an unknown address", &unknown);
    assert_eq!(known.text(), unknown.text(), "neither reveals the account");
}

/// An unreadable blocklist is not a block: the admin would look for one that
/// does not exist instead of trying again.
#[tokio::test]
async fn enabling_a_user_while_the_blocklist_is_unreadable_is_503_not_a_block() {
    let scratch = Scratch::new().await;
    let admin = person(&scratch.db).await;
    let user = person(&scratch.db).await;
    scratch
        .exec(&format!(
            "UPDATE users SET is_admin = TRUE WHERE id = {}",
            admin.id
        ))
        .await;
    scratch
        .exec(&format!(
            "UPDATE users SET disabled_at = now() WHERE id = {}",
            user.id
        ))
        .await;
    let enable = || async {
        scratch
            .app()
            .await
            .post(&format!("/admin/users/{}/enable", user.id))
            .authorization_bearer(&admin.token)
            .await
    };

    scratch
        .exec("ALTER TABLE blocked_email_domains RENAME TO blocked_email_domains_gone")
        .await;
    let res = enable().await;
    assert_eq!(res.status_code(), 503, "{}", res.text());
    let message = res.json::<Value>()["message"].to_string();
    assert!(message.contains("try again"), "{message}");
    assert!(!message.contains("blocked"), "{message}");
    scratch
        .exec("ALTER TABLE blocked_email_domains_gone RENAME TO blocked_email_domains")
        .await;

    // A domain that is blocked is still refused as one.
    scratch
        .exec(&format!(
            "INSERT INTO blocked_email_domains (domain, blocked_by, created_at) \
             SELECT split_part(email, '@', 2), {}, now() FROM users WHERE id = {}",
            admin.id, user.id
        ))
        .await;
    assert_eq!(enable().await.status_code(), 409);
    scratch.exec("DELETE FROM blocked_email_domains").await;
    assert_eq!(enable().await.status_code(), 200);
}

/// Each of the two reads in the handler can fail by itself.
#[tokio::test]
async fn sign_in_is_503_when_only_one_of_its_reads_fails() {
    let scratch = Scratch::new().await;
    let email = common::unique_email();
    let res = scratch
        .app()
        .await
        .post("/auth/register")
        .json(&json!({ "email": email, "password": "password123" }))
        .await;
    assert_eq!(res.status_code(), 201, "{}", res.text());
    // The first account becomes an admin on some instances; the exemption for
    // admins must not depend on it here.
    scratch.exec("UPDATE users SET is_admin = FALSE").await;
    assert_eq!(sign_in(&scratch.db, &email).await.status_code(), 200);

    scratch
        .exec("ALTER TABLE blocked_email_domains RENAME TO blocked_email_domains_gone")
        .await;
    let res = sign_in(&scratch.db, &email).await;
    assert_unavailable("the domain blocklist is unreadable", &res);
    scratch
        .exec("ALTER TABLE blocked_email_domains_gone RENAME TO blocked_email_domains")
        .await;

    scratch
        .exec("ALTER TABLE users RENAME COLUMN bio TO bio_gone")
        .await;
    let res = sign_in(&scratch.db, &email).await;
    assert_unavailable("the account is unreadable", &res);
    scratch.drop_database().await;
}

// ----------------------------------------------------------------- bio page

#[tokio::test]
async fn a_bio_page_that_cannot_be_read_is_503_not_missing_or_empty() {
    let dead = closed_pool().await;
    let res = app_on(&dead).await.get("/api/bio/somebody").await;
    assert_unavailable("the account is unreadable", &res);

    let scratch = Scratch::new().await;
    let user = person(&scratch.db).await;
    users::ActiveModel {
        id: Set(user.id),
        bio_username: Set(Some("outage-page".to_string())),
        bio_enabled: Set(true),
        ..Default::default()
    }
    .update(&scratch.db)
    .await
    .expect("publish the page");
    let mut link = new_link(user.id);
    link.bio_visible = Set(true);
    insert(&scratch.db, link).await;
    let page = |name: &'static str| {
        let scratch = &scratch;
        async move { scratch.app().await.get(&format!("/api/bio/{name}")).await }
    };

    // Controls: a page that is there, and one that is not.
    let res = page("outage-page").await;
    assert_eq!(res.status_code(), 200, "{}", res.text());
    assert_eq!(res.json::<Value>()["links"].as_array().unwrap().len(), 1);
    assert_eq!(page("nobody-here").await.status_code(), 404);

    scratch
        .exec("ALTER TABLE links RENAME COLUMN notes TO notes_gone")
        .await;
    assert_unavailable("the links are unreadable", &page("outage-page").await);
    scratch.drop_database().await;
}

// ------------------------------------------------------ redirect and preview

#[tokio::test]
async fn a_preview_that_cannot_be_read_is_503_not_link_not_found() {
    let dead = closed_pool().await;
    let res = app_on(&dead).await.get("/abcdef/preview").await;
    assert_unavailable("GET /{code}/preview", &res);
}

/// The link row is there; what decides whether and where it may lead is not.
/// The visitor is told to retry, not that the link is disabled, and a link
/// with a click cap keeps its click.
#[tokio::test]
async fn a_redirect_whose_checks_cannot_be_read_is_503_and_spends_nothing() {
    let scratch = Scratch::new().await;
    let user = person(&scratch.db).await;
    let mut capped = new_link(user.id);
    capped.max_clicks = Set(Some(1));
    let capped = insert(&scratch.db, capped).await;
    let plain = insert(&scratch.db, new_link(user.id)).await;
    routing_rules::ActiveModel {
        link_id: Set(capped.id),
        priority: Set(0),
        match_device: Set(Some("Mobile".to_string())),
        destination_url: Set("https://iana.org/outage-mobile".to_string()),
        weight: Set(1),
        ..Default::default()
    }
    .insert(&scratch.db)
    .await
    .expect("insert rule");
    let get = |path: String| {
        let scratch = &scratch;
        async move { scratch.app().await.get(&path).await }
    };

    for (what, breakage, repair) in [
        (
            "blocked URLs",
            "ALTER TABLE blocked_links RENAME TO blocked_links_gone",
            "ALTER TABLE blocked_links_gone RENAME TO blocked_links",
        ),
        (
            "blocked domains",
            "ALTER TABLE blocked_domains RENAME TO blocked_domains_gone",
            "ALTER TABLE blocked_domains_gone RENAME TO blocked_domains",
        ),
        (
            "routing rules",
            "ALTER TABLE routing_rules RENAME TO routing_rules_gone",
            "ALTER TABLE routing_rules_gone RENAME TO routing_rules",
        ),
        (
            // Read whole by nothing but the owner check's filter.
            "the owner",
            "ALTER TABLE users RENAME COLUMN disabled_at TO disabled_at_gone",
            "ALTER TABLE users RENAME COLUMN disabled_at_gone TO disabled_at",
        ),
    ] {
        scratch.exec(breakage).await;
        for code in [&capped.code, &plain.code] {
            let res = get(format!("/{code}")).await;
            assert_eq!(res.status_code(), 503, "{what} unreadable: {}", res.text());
            let res = get(format!("/{code}/preview")).await;
            assert_unavailable(&format!("preview, {what} unreadable"), &res);
        }
        scratch.exec(repair).await;
        assert_eq!(
            row(&scratch.db, capped.id).await.click_count,
            0,
            "{what} unreadable: the click was spent"
        );
    }

    // Control: with everything readable the click is still there to use.
    assert_eq!(get(format!("/{}", capped.code)).await.status_code(), 307);
    assert_eq!(get(format!("/{}", capped.code)).await.status_code(), 410);
    scratch.drop_database().await;
}

// ------------------------------------------------------------ routing rules

/// PUT replaces every stored rule, so "could not read" must not look like
/// "there are none" to an editor that is about to save.
#[tokio::test]
async fn routing_rules_that_cannot_be_read_are_an_error_not_an_empty_list() {
    let scratch = Scratch::new().await;
    let user = person(&scratch.db).await;
    let link = insert(&scratch.db, new_link(user.id)).await;
    let path = format!("/links/{}/rules", link.id);
    let read = || async {
        scratch
            .app()
            .await
            .get(&path)
            .authorization_bearer(&user.token)
            .await
    };
    let res = read().await;
    assert_eq!(res.status_code(), 200);
    assert_eq!(res.json::<Value>(), json!([]), "control: really no rules");

    scratch
        .exec("ALTER TABLE routing_rules RENAME TO routing_rules_gone")
        .await;
    let res = read().await;
    assert_eq!(res.status_code(), 500, "{}", res.text());
    assert!(is_json_error(&res), "{}", res.text());
    scratch
        .exec("ALTER TABLE routing_rules_gone RENAME TO routing_rules")
        .await;

    // Saving a rule while the blocklist cannot be read is refused as a
    // failure too, not as "a destination URL is blocked".
    scratch
        .exec("ALTER TABLE blocked_links RENAME TO blocked_links_gone")
        .await;
    let res = scratch
        .app()
        .await
        .put(&path)
        .authorization_bearer(&user.token)
        .json(&json!({ "rules": [{ "destination_url": "https://iana.org/r", "match_device": "Mobile" }] }))
        .await;
    assert_unavailable("PUT rules, blocklist unreadable", &res);
    scratch.drop_database().await;
}

// ------------------------------------------------------------- admin lists

/// An admin who is shown an empty blocklist, a flat chart or a zero believes
/// it. A read that failed is a 500, which the page can tell apart.
#[tokio::test]
async fn admin_lists_and_counts_that_cannot_be_read_are_500() {
    let scratch = Scratch::new().await;
    let admin = person(&scratch.db).await;
    let mut row: users::ActiveModel = users::Entity::find_by_id(admin.id)
        .one(&scratch.db)
        .await
        .expect("db")
        .expect("user")
        .into();
    row.is_admin = Set(true);
    row.update(&scratch.db).await.expect("promote");
    let org = organizations::ActiveModel {
        name: Set("Counted".to_string()),
        slug: Set("counted".to_string()),
        owner_id: Set(admin.id),
        ..Default::default()
    };
    org.insert(&scratch.db).await.expect("insert org");

    let mut failures = Vec::new();
    for (table, path) in [
        ("blocked_links", "/admin/blocked/links"),
        ("blocked_domains", "/admin/blocked/domains"),
        ("blocked_email_domains", "/admin/blocked/email-domains"),
        ("links", "/admin/activity"),
        ("click_events", "/admin/activity"),
        ("links", "/admin/users"),
        ("api_keys", "/admin/users"),
        ("passkeys", "/admin/users"),
        ("organizations", "/admin/users"),
        ("org_members", "/admin/orgs"),
        ("links", "/admin/orgs"),
    ] {
        let get = || async {
            scratch
                .app()
                .await
                .get(path)
                .authorization_bearer(&admin.token)
                .await
        };
        let control = get().await;
        assert_eq!(control.status_code(), 200, "{path}: {}", control.text());
        scratch
            .exec(&format!("ALTER TABLE {table} RENAME TO {table}_gone"))
            .await;
        let res = get().await;
        if res.status_code() != 500 || !is_json_error(&res) {
            failures.push(format!(
                "{path} without {table}: {} {}",
                res.status_code(),
                res.text().chars().take(100).collect::<String>()
            ));
        }
        scratch
            .exec(&format!("ALTER TABLE {table}_gone RENAME TO {table}"))
            .await;
    }
    scratch.drop_database().await;
    assert!(failures.is_empty(), "{failures:#?}");
}

// ------------------------------------------------- lists, folders and teams

/// One request while one table cannot be read, and the answer it must get.
struct Broken {
    table: &'static str,
    method: &'static str,
    path: String,
    body: Value,
    status: u16,
}

/// "You have none", "not yours" and "0 changed" are statements about the data.
/// None of them may be made from a read that failed.
#[tokio::test]
async fn a_list_or_membership_that_cannot_be_read_is_an_error() {
    let scratch = Scratch::new().await;
    let user = person(&scratch.db).await;
    let link = insert(&scratch.db, new_link(user.id)).await;
    let post = |path: &'static str, body: Value| {
        let (scratch, token) = (&scratch, &user.token);
        async move {
            let res = scratch
                .app()
                .await
                .post(path)
                .authorization_bearer(token)
                .json(&body)
                .await;
            assert_eq!(res.status_code(), 201, "{path}: {}", res.text());
            res.json::<Value>()["id"].as_i64().unwrap()
        }
    };
    let org = post("/orgs", json!({ "name": "Team", "slug": "outage-team" })).await;
    let folder = post("/folders", json!({ "name": "f", "org_id": org })).await;
    let own_folder = post("/folders", json!({ "name": "own" })).await;
    let tag = post("/tags", json!({ "name": "t", "org_id": org })).await;

    let case = |table, method, path: String, body, status| Broken {
        table,
        method,
        path,
        body,
        status,
    };
    let none = || Value::Null;
    let cases = vec![
        case("api_keys", "GET", "/auth/api-keys".into(), none(), 500),
        case("passkeys", "GET", "/auth/passkeys".into(), none(), 500),
        case(
            "passkeys",
            "POST",
            "/auth/passkey/rename".into(),
            json!({ "passkey_id": 1, "name": "x" }),
            500,
        ),
        case(
            "passkeys",
            "POST",
            "/auth/passkey/delete".into(),
            json!({ "passkey_id": 1 }),
            500,
        ),
        case(
            "link_tags",
            "GET",
            format!("/links/{}", link.id),
            none(),
            500,
        ),
        case(
            "folders",
            "POST",
            "/links/bulk/update".into(),
            json!({ "ids": [link.id], "folder_id": own_folder }),
            500,
        ),
        case(
            "links",
            "POST",
            "/links/bulk/update".into(),
            json!({ "ids": [link.id], "remove_folder": true }),
            500,
        ),
        case(
            "links",
            "POST",
            "/links/bulk/delete".into(),
            json!({ "ids": [link.id] }),
            500,
        ),
        case("links", "GET", format!("/folders/{folder}"), none(), 500),
        case("links", "GET", "/orgs".into(), none(), 500),
        case("links", "GET", format!("/orgs/{org}"), none(), 500),
        case(
            "org_members",
            "GET",
            format!("/folders?org_id={org}"),
            none(),
            500,
        ),
        case(
            "org_members",
            "POST",
            "/folders".into(),
            json!({ "name": "g", "org_id": org }),
            500,
        ),
        case(
            "org_members",
            "GET",
            format!("/folders/{folder}"),
            none(),
            500,
        ),
        case(
            "org_members",
            "GET",
            format!("/folders/{folder}/links"),
            none(),
            500,
        ),
        case(
            "org_members",
            "PUT",
            format!("/folders/{folder}"),
            json!({ "name": "h" }),
            500,
        ),
        case(
            "org_members",
            "POST",
            format!("/folders/{folder}/links"),
            json!({ "link_ids": [link.id] }),
            500,
        ),
        case(
            "org_members",
            "DELETE",
            format!("/folders/{folder}"),
            none(),
            500,
        ),
        case(
            "org_members",
            "GET",
            format!("/tags?org_id={org}"),
            none(),
            500,
        ),
        case(
            "org_members",
            "POST",
            "/tags".into(),
            json!({ "name": "u", "org_id": org }),
            500,
        ),
        case("org_members", "GET", format!("/tags/{tag}"), none(), 500),
        case(
            "org_members",
            "GET",
            format!("/tags/{tag}/links"),
            none(),
            500,
        ),
        case(
            "org_members",
            "PUT",
            format!("/tags/{tag}"),
            json!({ "name": "v" }),
            500,
        ),
        case("org_members", "DELETE", format!("/tags/{tag}"), none(), 500),
    ];

    let mut failures = Vec::new();
    for Broken {
        table,
        method,
        path,
        body,
        status,
    } in cases
    {
        scratch
            .exec(&format!("ALTER TABLE {table} RENAME TO {table}_gone"))
            .await;
        let mut request = scratch
            .app()
            .await
            .method(method.parse().unwrap(), &path)
            .authorization_bearer(&user.token);
        if !body.is_null() {
            request = request.json(&body);
        }
        let res = request.await;
        if res.status_code() != status || !is_json_error(&res) {
            failures.push(format!(
                "{method} {path} without {table}: {} {}",
                res.status_code(),
                res.text().chars().take(100).collect::<String>()
            ));
        }
        scratch
            .exec(&format!("ALTER TABLE {table}_gone RENAME TO {table}"))
            .await;
    }
    assert!(failures.is_empty(), "{failures:#?}");
    // A bulk change that stopped at a failed read changed nothing here.
    assert!(row(&scratch.db, link.id).await.deleted_at.is_none());
}

/// Login, password reset, the anonymous resend and passkey sign-in say the same for
/// every address. In an outage that is "try again", and it must be the same
/// "try again" for an address with an account, for an admin's, and for one
/// nobody has.
#[tokio::test]
async fn an_address_that_cannot_be_looked_up_is_503_and_reveals_nothing() {
    let scratch = Scratch::new().await;
    let mut addresses = vec![common::unique_email()];
    for admin in [false, true] {
        let user = person(&scratch.db).await;
        let row = users::ActiveModel {
            id: Set(user.id),
            is_admin: Set(admin),
            ..Default::default()
        }
        .update(&scratch.db)
        .await
        .expect("set admin");
        addresses.push(row.email);
    }
    let endpoints = [
        ("/auth/login", "email"),
        ("/auth/forgot-password", "email"),
        ("/auth/resend-verification", "email"),
        ("/auth/passkey/login/start", "username"),
    ];

    let mut failures = Vec::new();
    for (what, breakage, repair, endpoints) in [
        (
            "accounts",
            "ALTER TABLE users RENAME COLUMN bio TO bio_gone",
            "ALTER TABLE users RENAME COLUMN bio_gone TO bio",
            &endpoints[..],
        ),
        (
            "blocked domains",
            "ALTER TABLE blocked_email_domains RENAME TO blocked_email_domains_gone",
            "ALTER TABLE blocked_email_domains_gone RENAME TO blocked_email_domains",
            &endpoints[..],
        ),
        (
            "passkeys",
            "ALTER TABLE passkeys RENAME TO passkeys_gone",
            "ALTER TABLE passkeys_gone RENAME TO passkeys",
            &endpoints[3..],
        ),
    ] {
        scratch.exec(breakage).await;
        for (path, field) in endpoints {
            let mut answers = std::collections::BTreeSet::new();
            for address in &addresses {
                let res = scratch
                    .app()
                    .await
                    .post(path)
                    .json(&json!({ *field: address, "password": "not-the-password" }))
                    .await;
                let text: String = res.text().chars().take(90).collect();
                answers.insert((res.status_code().as_u16(), text));
            }
            let retry = answers
                .iter()
                .all(|(status, text)| *status == 503 && text.to_lowercase().contains("try again"));
            if answers.len() != 1 || !retry {
                failures.push(format!("{path}, {what} unreadable: {answers:?}"));
            }
        }
        scratch.exec(repair).await;
    }
    assert!(failures.is_empty(), "{failures:#?}");

    // Control: with everything readable all of them get the usual answer.
    for address in &addresses {
        let res = scratch
            .app()
            .await
            .post("/auth/forgot-password")
            .json(&json!({ "email": address }))
            .await;
        assert_eq!(res.status_code(), 200, "{}", res.text());
    }
}
