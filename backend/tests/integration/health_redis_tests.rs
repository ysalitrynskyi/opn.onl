//! `/health` reports Redis by asking it.
//!
//! It used to say `"redis": "connected"` whenever a cache had been built at
//! startup, so a Redis that went away afterwards still showed as connected.
//! It now sends a PING with a short timeout. Redis is optional, so a Redis that
//! does not answer makes the instance `degraded` and never fails the probe;
//! only the database does that.
//!
//! The Redis here is a TCP stand-in, so the tests do not depend on a server
//! being installed and can make it misbehave on purpose.

use crate::common;

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::link_update_semantics_tests::{insert, new_link, person};
use opn_onl_backend::utils::cache::RedisCache;
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

/// What the stand-in does when a PING arrives. Every behaviour answers the
/// `CLIENT SETINFO` the client sends on connecting, so the cache can be built.
#[derive(Clone, Copy)]
enum Behaviour {
    /// Answers with `+PONG`.
    Answers,
    /// Reads the PING and never replies.
    Silent,
    /// Closes the connection when the PING arrives.
    HangsUp,
}

/// Start the stand-in on a free port and return its URL. It knows just enough
/// of the protocol for that: one `+OK` per `CLIENT` command, then the PING.
async fn fake_redis(behaviour: Behaviour) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let port = listener.local_addr().expect("address").port();
    serve_fake_redis(listener, behaviour);
    format!("redis://127.0.0.1:{port}")
}

/// The stand-in on `listener`. A SCAN finds one cached redirect. Returns
/// everything clients send, in order.
fn serve_fake_redis(listener: TcpListener, behaviour: Behaviour) -> Arc<Mutex<String>> {
    let received = Arc::new(Mutex::new(String::new()));
    let log = received.clone();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let log = log.clone();
            tokio::spawn(async move {
                let mut buf = [0u8; 512];
                while let Ok(read) = socket.read(&mut buf).await {
                    if read == 0 {
                        break;
                    }
                    let commands = String::from_utf8_lossy(&buf[..read]).into_owned();
                    log.lock().unwrap().push_str(&commands);
                    for _ in 0..commands.matches("CLIENT").count() {
                        let _ = socket.write_all(b"+OK\r\n").await;
                    }
                    if commands.contains("SCAN") {
                        let _ = socket
                            .write_all(b"*2\r\n$1\r\n0\r\n*1\r\n$9\r\nlink:left\r\n")
                            .await;
                    }
                    if commands.contains("DEL") {
                        let _ = socket.write_all(b":1\r\n").await;
                    }
                    if commands.contains("PING") {
                        match behaviour {
                            Behaviour::Answers => {
                                let _ = socket.write_all(b"+PONG\r\n").await;
                            }
                            Behaviour::Silent => {}
                            Behaviour::HangsUp => break,
                        }
                    }
                }
            });
        }
    });
    received
}

/// The real router with `redis` as its cache.
async fn app_with(redis: &RedisCache) -> (axum_test::TestServer, sea_orm::DatabaseConnection) {
    let db = common::setup_test_db().await;
    let mut state = opn_onl_backend::AppState::for_tests(db.clone()).await;
    state.redis_cache = Some(Arc::new(redis.clone()));
    let server = axum_test::TestServer::new(opn_onl_backend::build_router(state))
        .expect("failed to start test server");
    (server, db)
}

/// `GET /health` on the real router, with `redis` as its cache (if any).
async fn health(redis: Option<RedisCache>) -> (u16, Value) {
    common::set_env("FORCE_HTTPS", "false");
    common::set_env("TRUST_PROXY_HEADERS", "false");
    let db = common::setup_test_db().await;
    let mut state = opn_onl_backend::AppState::for_tests(db).await;
    state.redis_cache = redis.map(Arc::new);
    let server = axum_test::TestServer::new(opn_onl_backend::build_router(state))
        .expect("failed to start test server");
    let res = server.get("/health").await;
    (res.status_code().as_u16(), res.json())
}

async fn cache_on(url: &str) -> RedisCache {
    RedisCache::connect(url, 300)
        .await
        .expect("the stand-in accepts the first connection")
}

#[tokio::test]
async fn a_redis_that_answers_is_connected() {
    let redis = cache_on(&fake_redis(Behaviour::Answers).await).await;

    let (status, body) = health(Some(redis)).await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(body["redis"], "connected", "{body}");
    assert_eq!(body["status"], "healthy", "{body}");
}

#[tokio::test]
async fn a_redis_that_stopped_answering_is_disconnected_and_the_instance_degraded() {
    let redis = cache_on(&fake_redis(Behaviour::Silent).await).await;

    let started = Instant::now();
    let (status, body) = health(Some(redis)).await;

    assert_eq!(
        status, 200,
        "Redis is optional, the probe must not fail: {body}"
    );
    assert_eq!(body["redis"], "disconnected", "{body}");
    assert_eq!(body["status"], "degraded", "{body}");
    assert_eq!(body["database"], "connected", "{body}");
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "the PING is bounded by a short timeout, took {:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn a_redis_that_hung_up_is_disconnected_and_the_instance_degraded() {
    let redis = cache_on(&fake_redis(Behaviour::HangsUp).await).await;

    let (status, body) = health(Some(redis)).await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(body["redis"], "disconnected", "{body}");
    assert_eq!(body["status"], "degraded", "{body}");
}

/// Control: no Redis configured is a choice, not a fault.
#[tokio::test]
async fn no_redis_is_disabled_and_the_instance_healthy() {
    let (status, body) = health(None).await;

    assert_eq!(status, 200, "{body}");
    assert_eq!(body["redis"], "disabled", "{body}");
    assert_eq!(body["status"], "healthy", "{body}");
}

/// Redis is optional, so a visitor must not wait for one that is stuck. The
/// stand-in accepts every command and answers none of them.
#[tokio::test]
async fn a_redirect_does_not_wait_for_a_redis_that_stopped_answering() {
    let redis = cache_on(&fake_redis(Behaviour::Silent).await).await;
    let (server, db) = app_with(&redis).await;
    let user = person(&db).await;
    let link = insert(&db, new_link(user.id)).await;

    let path = format!("/{}", link.code);
    let started = Instant::now();
    let res = tokio::time::timeout(Duration::from_secs(5), async { server.get(&path).await })
        .await
        .expect("the redirect waited for Redis");
    assert_eq!(res.status_code(), 307, "{}", res.text());
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "took {:?}",
        started.elapsed()
    );

    // An edit has to clear the cached redirect. It may wait longer, but not
    // for ever, and it must not call a cache it could not clear a success.
    let res = tokio::time::timeout(Duration::from_secs(10), async {
        server
            .put(&format!("/links/{}", link.id))
            .authorization_bearer(&user.token)
            .json(&json!({ "title": "new" }))
            .await
    })
    .await
    .expect("the edit waited for Redis without a limit");
    assert_eq!(res.status_code(), 500, "{}", res.text());
}

/// Redis is configured but down when the backend starts. That is a fault, not
/// "disabled", and the cache comes into use once Redis is there.
#[tokio::test]
async fn a_redis_that_is_down_at_startup_is_reported_and_picked_up_later() {
    let reserved = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let address = reserved.local_addr().expect("address");
    drop(reserved);

    let redis = tokio::time::timeout(
        Duration::from_secs(5),
        RedisCache::connect(&format!("redis://{address}"), 300),
    )
    .await
    .expect("startup waited for Redis")
    .expect("a configured Redis is not a disabled cache");

    let (status, body) = health(Some(redis.clone())).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["redis"], "disconnected", "{body}");
    assert_eq!(body["status"], "degraded", "{body}");

    // Without a cache, redirects and edits work from the database.
    let (server, db) = app_with(&redis).await;
    let user = person(&db).await;
    let link = insert(&db, new_link(user.id)).await;
    let res = server.get(&format!("/{}", link.code)).await;
    assert_eq!(res.status_code(), 307, "{}", res.text());
    let res = server
        .put(&format!("/links/{}", link.id))
        .authorization_bearer(&user.token)
        .json(&json!({ "title": "new" }))
        .await;
    assert_eq!(res.status_code(), 200, "{}", res.text());

    let listener = TcpListener::bind(address).await.expect("bind again");
    let received = serve_fake_redis(listener, Behaviour::Answers);
    let connected = async {
        while !redis.ping(Duration::from_millis(500)).await {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    };
    tokio::time::timeout(Duration::from_secs(20), connected)
        .await
        .expect("the cache never connected");
    let (_, body) = health(Some(redis)).await;
    assert_eq!(body["redis"], "connected", "{body}");
    assert_eq!(body["status"], "healthy", "{body}");

    // The edit above could not clear an entry left from before, so entries
    // are cleared before the cache is used.
    let received = received.lock().unwrap().clone();
    let deleted = received.find("DEL").expect("nothing was cleared");
    assert!(received[deleted..].contains("link:left"), "{received}");
    assert!(received[..deleted].find("PING").is_none(), "{received}");
}
