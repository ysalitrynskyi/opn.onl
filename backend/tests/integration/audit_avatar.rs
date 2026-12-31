//! Regression tests for the bio avatar proxy (audit privacy finding: rendering
//! a user-supplied external avatar as <img src> leaked the visitor's IP to the
//! avatar host). Three refusals stand in front of the fetch: a URL that is
//! malformed or names a raw IP (400), a URL that is no live bio's avatar (404),
//! and the SSRF guard for a name that resolves to an internal address (502).

use crate::common;

use common::{mark_email_verified, spawn_real_app, unique_code, unique_email};
use serde_json::{Value, json};
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[tokio::test]
async fn avatar_proxy_refuses_bad_raw_ip_and_unlisted_urls() {
    let (server, _db) = spawn_real_app().await;

    for refused in [
        "not-a-url",
        "http://127.0.0.1/avatar.png",
        "http://169.254.169.254/latest/meta-data/",
    ] {
        let res = server
            .get("/api/bio/avatar")
            .add_query_param("url", refused)
            .await;
        assert_eq!(res.status_code(), 400, "{refused}: {}", res.text());
    }

    // A public URL that no live bio uses as its avatar must not be fetched.
    let public = server
        .get("/api/bio/avatar?url=https%3A%2F%2Fiana.org%2Fqa-avatar.png")
        .await;
    assert_eq!(
        public.status_code(),
        404,
        "unlisted avatar URL must not be fetched: {}",
        public.text()
    );
}

/// The avatar of a live bio passes the first two refusals. When its name
/// resolves to this machine, the guard must stop it before a connection is
/// made. The listener would serve a good picture, so a fetch without the guard
/// is a 200 here, not another kind of failure.
#[tokio::test]
async fn avatar_proxy_never_connects_to_a_name_that_resolves_to_loopback() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let port = listener.local_addr().unwrap().port();
    let connections = Arc::new(AtomicUsize::new(0));
    let seen = connections.clone();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            seen.fetch_add(1, Ordering::SeqCst);
            let _ = socket.read(&mut [0; 1024]).await;
            let _ = socket
                .write_all(
                    b"HTTP/1.1 200 OK\r\ncontent-type: image/png\r\ncontent-length: 8\r\n\
                      connection: close\r\n\r\n\x89PNG\r\n\x1a\n",
                )
                .await;
        }
    });

    // The name needs a public wildcard-DNS service. Without its answer the
    // proxy fails for another reason and the test would prove nothing.
    let host = format!("127.0.0.1.nip.io:{port}");
    let resolves = match tokio::time::timeout(
        std::time::Duration::from_secs(10),
        tokio::net::lookup_host(host.clone()),
    )
    .await
    {
        Ok(Ok(mut addrs)) => addrs.any(|addr| addr.ip().is_loopback()),
        _ => false,
    };
    if !resolves {
        eprintln!("{host} does not resolve to loopback here; skipping");
        return;
    }

    let (server, db) = spawn_real_app().await;
    let res = server
        .post("/auth/register")
        .json(&json!({ "email": unique_email(), "password": "password123" }))
        .await;
    assert_eq!(res.status_code(), 201, "register: {}", res.text());
    let body: Value = res.json();
    let token = body["token"].as_str().unwrap();
    mark_email_verified(&db, body["user_id"].as_i64().unwrap() as i32).await;

    let avatar = format!("http://{host}/a.png");
    let res = server
        .put("/auth/profile")
        .authorization_bearer(token)
        .json(&json!({ "avatar_url": avatar }))
        .await;
    assert_eq!(res.status_code(), 200, "profile: {}", res.text());
    let res = server
        .put("/auth/bio")
        .authorization_bearer(token)
        .json(&json!({
            "bio_username": format!("av{}", unique_code().to_lowercase()),
            "bio_enabled": true
        }))
        .await;
    assert_eq!(res.status_code(), 200, "enable bio: {}", res.text());

    let res = server
        .get("/api/bio/avatar")
        .add_query_param("url", &avatar)
        .await;
    assert_eq!(res.status_code(), 502, "{}", res.text());
    assert_eq!(connections.load(Ordering::SeqCst), 0, "it connected");
}
