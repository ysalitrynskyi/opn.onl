//! Link-create edge cases against the real router: empty / non-http URLs,
//! the 2048-char sanitizer cap, unicode path+title, generated short codes.

use crate::common;

use common::{mark_email_verified, spawn_real_app, unique_email};
use opn_onl_backend::entity::links;
use sea_orm::{ActiveModelTrait, ActiveValue::Set};
use serde_json::{Value, json};

async fn register_verified(
    server: &axum_test::TestServer,
    db: &sea_orm::DatabaseConnection,
) -> String {
    let res = server
        .post("/auth/register")
        .json(&json!({ "email": unique_email(), "password": "password123" }))
        .await;
    assert_eq!(res.status_code(), 201, "register: {}", res.text());
    let body: Value = res.json();
    let user_id = body["user_id"].as_i64().unwrap() as i32;
    mark_email_verified(db, user_id).await;
    body["token"].as_str().unwrap().to_string()
}

async fn create(
    server: &axum_test::TestServer,
    token: &str,
    body: Value,
) -> axum_test::TestResponse {
    server
        .post("/links")
        .authorization_bearer(token)
        .json(&body)
        .await
}

#[tokio::test]
async fn create_link_rejects_empty_and_non_http_urls() {
    let (server, db) = spawn_real_app().await;
    let token = register_verified(&server, &db).await;

    for (label, body) in [
        ("empty string", json!({ "original_url": "" })),
        ("empty payload", json!({})),
        ("no scheme", json!({ "original_url": "iana.org" })),
        (
            "javascript",
            json!({ "original_url": "javascript:alert(1)" }),
        ),
        ("ftp", json!({ "original_url": "ftp://iana.org/file" })),
    ] {
        let res = create(&server, &token, body).await;
        assert_eq!(
            res.status_code(),
            400,
            "{label} must be rejected: {}",
            res.text()
        );
    }
}

#[tokio::test]
async fn create_link_rejects_url_over_2048_chars() {
    let (server, db) = spawn_real_app().await;
    let token = register_verified(&server, &db).await;

    let url = format!("https://iana.org/{}", "a".repeat(2040));
    assert!(url.len() > 2048);
    let res = create(&server, &token, json!({ "original_url": url })).await;
    assert_eq!(res.status_code(), 400, "over-long: {}", res.text());
    assert!(
        res.text().to_lowercase().contains("too long"),
        "expected length error: {}",
        res.text()
    );
}

#[tokio::test]
async fn create_link_accepts_unicode_path_and_title_and_mints_six_char_code() {
    let (server, db) = spawn_real_app().await;
    let token = register_verified(&server, &db).await;

    let res = create(
        &server,
        &token,
        json!({
            "original_url": "https://iana.org/путь",
            "title": "ссылка 链接"
        }),
    )
    .await;
    assert_eq!(res.status_code(), 201, "unicode create: {}", res.text());
    let body: Value = res.json();
    assert_eq!(body["original_url"], "https://iana.org/путь");
    assert_eq!(body["title"], "ссылка 链接");
    let code = body["code"].as_str().expect("code");
    assert_eq!(code.len(), 6, "generated short code is 6 chars: {code}");
    assert!(
        code.chars().all(|c| c.is_ascii_alphanumeric()),
        "generated short code is alphanumeric: {code}"
    );
}

/// Where a visit to the short link is sent.
async fn location(server: &axum_test::TestServer, code: &str) -> String {
    let res = server.get(&format!("/{code}")).await;
    assert_eq!(res.status_code(), 307, "visit {code}: {}", res.text());
    res.headers()["location"].to_str().unwrap().to_string()
}

#[tokio::test]
async fn create_link_accepts_pages_named_like_a_domain_or_a_repository() {
    let (server, db) = spawn_real_app().await;
    let token = register_verified(&server, &db).await;

    for url in [
        "https://github.com/vercel/next.js",
        "https://www.trustpilot.com/review/amazon.com",
    ] {
        let res = create(&server, &token, json!({ "original_url": url })).await;
        assert_eq!(res.status_code(), 201, "{url}: {}", res.text());
        let code = res.json::<Value>()["code"].as_str().unwrap().to_string();
        assert_eq!(location(&server, &code).await, url);
    }
}

/// `https:/host` parses, but a browser reads it in a `Location` header as a
/// path on the short-link host.
#[tokio::test]
async fn an_address_with_one_slash_redirects_to_the_site_it_names() {
    let (server, db) = spawn_real_app().await;
    let token = register_verified(&server, &db).await;

    // Create, and the answer says what was stored.
    let res = create(
        &server,
        &token,
        json!({ "original_url": "https:/iana.org/one-slash" }),
    )
    .await;
    assert_eq!(res.status_code(), 201, "create: {}", res.text());
    let created: Value = res.json();
    assert_eq!(created["original_url"], "https://iana.org/one-slash");
    let id = created["id"].as_i64().unwrap() as i32;
    let code = created["code"].as_str().unwrap();
    assert_eq!(location(&server, code).await, "https://iana.org/one-slash");

    // Update.
    let res = server
        .put(&format!("/links/{id}"))
        .authorization_bearer(&token)
        .json(&json!({ "original_url": "https:iana.org/no-slash" }))
        .await;
    assert_eq!(res.status_code(), 200, "update: {}", res.text());
    assert_eq!(location(&server, code).await, "https://iana.org/no-slash");

    // A routing rule that matches every visitor.
    let res = server
        .put(&format!("/links/{id}/rules"))
        .authorization_bearer(&token)
        .json(&json!({ "rules": [{ "destination_url": "https:/iana.org/rule" }] }))
        .await;
    assert_eq!(res.status_code(), 200, "rules: {}", res.text());
    assert_eq!(location(&server, code).await, "https://iana.org/rule");

    // Bulk create.
    let res = server
        .post("/links/bulk")
        .authorization_bearer(&token)
        .json(&json!({ "urls": ["https:/iana.org/bulk"] }))
        .await;
    assert_eq!(res.status_code(), 200, "bulk: {}", res.text());
    let bulk: Value = res.json();
    let code = bulk["links"][0]["code"].as_str().expect("bulk code");
    assert_eq!(location(&server, code).await, "https://iana.org/bulk");
}

/// Links stored before the address was completed on the way in.
#[tokio::test]
async fn a_stored_address_with_one_slash_redirects_to_the_site_it_names() {
    let (server, db) = spawn_real_app().await;
    let code = common::unique_code();
    links::ActiveModel {
        code: Set(code.clone()),
        original_url: Set("https:/iana.org/stored".to_string()),
        ..Default::default()
    }
    .insert(&db)
    .await
    .expect("insert link");
    assert_eq!(location(&server, &code).await, "https://iana.org/stored");
}

/// PostgreSQL text cannot hold U+0000, so these used to be a 500.
#[tokio::test]
async fn a_nul_character_in_a_text_field_is_a_400_that_names_the_field() {
    let (server, db) = spawn_real_app().await;
    let token = register_verified(&server, &db).await;
    let refused = |res: axum_test::TestResponse, field: &str| {
        assert_eq!(res.status_code(), 400, "{field}: {}", res.text());
        let error = res.json::<Value>()["error"].as_str().unwrap().to_string();
        assert!(
            error.to_lowercase().contains(field),
            "{field} is not named: {error}"
        );
    };

    let url = "https://iana.org/nul";
    for field in ["title", "notes"] {
        let mut body = json!({ "original_url": url });
        body[field] = json!("a\u{0}b");
        refused(create(&server, &token, body).await, field);
    }

    let res = create(&server, &token, json!({ "original_url": url })).await;
    assert_eq!(res.status_code(), 201, "{}", res.text());
    let id = res.json::<Value>()["id"].as_i64().unwrap();
    for (field, named) in [
        ("title", "title"),
        ("notes", "notes"),
        ("bio_label", "bio label"),
    ] {
        let mut body = json!({});
        body[field] = json!("a\u{0}b");
        let res = server
            .put(&format!("/links/{id}"))
            .authorization_bearer(&token)
            .json(&body)
            .await;
        refused(res, named);
    }

    let res = server
        .get("/links")
        .add_query_param("search", "a\u{0}b")
        .authorization_bearer(&token)
        .await;
    refused(res, "search");

    // Names and profile texts go through shared checks.
    for (path, field) in [("/folders", "folder name"), ("/tags", "tag name")] {
        let res = server
            .post(path)
            .authorization_bearer(&token)
            .json(&json!({ "name": "a\u{0}b" }))
            .await;
        refused(res, field);
    }
    let res = server
        .put("/auth/profile")
        .authorization_bearer(&token)
        .json(&json!({ "bio": "a\u{0}b" }))
        .await;
    refused(res, "bio");
}

#[tokio::test]
async fn utm_parameters_replace_the_ones_the_address_already_has() {
    let (server, _db) = spawn_real_app().await;
    for (url, expected) in [
        (
            "https://iana.org/?utm_source=facebook&ref=a",
            "https://iana.org/?ref=a&utm_source=newsletter",
        ),
        // Applying twice changes nothing.
        (
            "https://iana.org/?ref=a&utm_source=newsletter",
            "https://iana.org/?ref=a&utm_source=newsletter",
        ),
        (
            "https://iana.org/?utm_source=x",
            "https://iana.org/?utm_source=newsletter",
        ),
        // An encoded spelling of the same name, twice.
        (
            "https://iana.org/?utm%5Fsource=x&a=1&utm_source#top",
            "https://iana.org/?a=1&utm_source=newsletter#top",
        ),
        // Everything else stays as it was written.
        (
            "https://iana.org/?q=a%20b+c&flag&utm_medium=mail&UTM_SOURCE=x",
            "https://iana.org/?q=a%20b+c&flag&utm_medium=mail&UTM_SOURCE=x&utm_source=newsletter",
        ),
        (
            "https://iana.org/p",
            "https://iana.org/p?utm_source=newsletter",
        ),
    ] {
        let res = server
            .post("/links/build-utm")
            .json(&json!({ "url": url, "utm_source": "newsletter", "utm_medium": "" }))
            .await;
        assert_eq!(res.status_code(), 200, "{url}: {}", res.text());
        assert_eq!(res.json::<Value>()["url_with_utm"], expected, "{url}");
    }
}
