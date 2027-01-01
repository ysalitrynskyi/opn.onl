//! The last-admin guard on account deletion counts only admins who can sign in.
//!
//! `POST /auth/delete-account` refuses an admin who is the last one. It counted
//! a disabled admin as an admin, so the only enabled admin could delete their
//! own account while a disabled one remained, leaving an instance nobody could
//! sign in to as an admin.
//!
//! Two admins removing or deleting each other at the same moment both passed
//! the admin check, and none was left either.
//!
//! The guard looks at the whole `users` table, which the shared test database
//! cannot give it, so each test runs against a database of its own, dropped
//! (with its connections) when the test ends, including when it panics.

use crate::common;

use std::future::IntoFuture;
use std::pin::pin;
use std::time::{Duration, Instant};

use chrono::Utc;
use migration::{Migrator, MigratorTrait};
use opn_onl_backend::entity::users;
use sea_orm::{
    ActiveModelTrait, ActiveValue::Set, ColumnTrait, ConnectionTrait, Database, DatabaseBackend,
    DatabaseConnection, EntityTrait, PaginatorTrait, QueryFilter, Statement, TransactionTrait,
};
use serde_json::{Value, json};

pub(crate) struct ScratchDb {
    pub(crate) db: DatabaseConnection,
    admin_url: String,
    name: String,
}

impl ScratchDb {
    pub(crate) async fn migrated() -> Self {
        crate::common::load_database_url();
        let admin_url = std::env::var("DATABASE_URL").expect("DATABASE_URL must be set");
        let name = format!("opn_scratch_{}", uuid::Uuid::new_v4().simple());
        let admin = Database::connect(&admin_url).await.expect("connect");
        admin
            .execute_unprepared(&format!("CREATE DATABASE {name}"))
            .await
            .expect("create scratch database");
        let mut url = url::Url::parse(&admin_url).expect("DATABASE_URL");
        url.set_path(&format!("/{name}"));
        let db = Database::connect(url.as_str()).await.expect("connect");
        let scratch = Self {
            db,
            admin_url,
            name,
        };
        Migrator::up(&scratch.db, None).await.expect("migrate");
        scratch
    }

    /// A new app over the scratch database. The mock transport puts every
    /// caller in one per-second bucket, so each request takes its own.
    pub(crate) async fn app(&self) -> axum_test::TestServer {
        common::set_env("FORCE_HTTPS", "false");
        common::set_env("TRUST_PROXY_HEADERS", "false");
        common::set_env("ENABLE_ACCOUNT_DELETION", "true");
        if std::env::var("JWT_SECRET").is_err() {
            common::set_env("JWT_SECRET", "integration-test-secret-0123456789abcdef");
        }
        let state = opn_onl_backend::AppState::for_tests(self.db.clone()).await;
        axum_test::TestServer::new(opn_onl_backend::build_router(state))
            .expect("failed to start test server")
    }
}

impl Drop for ScratchDb {
    fn drop(&mut self) {
        let (url, name) = (self.admin_url.clone(), self.name.clone());
        // A fresh runtime on its own thread: Drop cannot await, and the test's
        // runtime may be the one running us.
        let _ = std::thread::spawn(move || {
            let Ok(runtime) = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
            else {
                return;
            };
            runtime.block_on(async {
                if let Ok(admin) = Database::connect(&url).await {
                    let _ = admin
                        .execute_unprepared(&format!("DROP DATABASE IF EXISTS {name} WITH (FORCE)"))
                        .await;
                }
            });
        })
        .join();
    }
}

const PASSWORD: &str = "password123";

/// Register through the API, then set the account's admin and disabled flags
/// directly. Returns the session token and the user id.
async fn account(scratch: &ScratchDb, admin: bool, disabled: bool) -> (String, i32) {
    let res = scratch
        .app()
        .await
        .post("/auth/register")
        .json(&json!({ "email": common::unique_email(), "password": PASSWORD }))
        .await;
    assert_eq!(res.status_code(), 201, "register: {}", res.text());
    let body: Value = res.json();
    let token = body["token"].as_str().expect("token").to_string();
    let id = body["user_id"].as_i64().expect("user_id") as i32;

    let mut row: users::ActiveModel = users::Entity::find_by_id(id)
        .one(&scratch.db)
        .await
        .expect("db")
        .expect("user")
        .into();
    row.is_admin = Set(admin);
    row.disabled_at = Set(disabled.then(|| Utc::now().naive_utc()));
    row.update(&scratch.db).await.expect("set flags");
    (token, id)
}

async fn delete_account(scratch: &ScratchDb, token: &str) -> (u16, String) {
    let res = scratch
        .app()
        .await
        .post("/auth/delete-account")
        .authorization_bearer(token)
        .json(&json!({ "password": PASSWORD }))
        .await;
    (res.status_code().as_u16(), res.text())
}

async fn is_deleted(scratch: &ScratchDb, id: i32) -> bool {
    users::Entity::find_by_id(id)
        .one(&scratch.db)
        .await
        .expect("db")
        .expect("user row")
        .deleted_at
        .is_some()
}

#[tokio::test]
async fn the_only_enabled_admin_cannot_delete_themselves_beside_a_disabled_one() {
    let scratch = ScratchDb::migrated().await;
    let (token, id) = account(&scratch, true, false).await;
    let (_, disabled_admin) = account(&scratch, true, true).await;

    let (status, body) = delete_account(&scratch, &token).await;

    assert_eq!(status, 409, "{body}");
    assert!(body.contains("last remaining admin"), "{body}");
    assert!(!is_deleted(&scratch, id).await);
    assert!(!is_deleted(&scratch, disabled_admin).await);
}

/// Controls: with another enabled admin, an admin can still leave, and an
/// ordinary account is not held back by the guard.
#[tokio::test]
async fn an_admin_beside_another_enabled_admin_can_still_delete_themselves() {
    let scratch = ScratchDb::migrated().await;
    let (token, id) = account(&scratch, true, false).await;
    let (_, other) = account(&scratch, true, false).await;
    // A disabled admin makes no difference either way.
    account(&scratch, true, true).await;

    let (status, body) = delete_account(&scratch, &token).await;

    assert_eq!(status, 200, "{body}");
    assert!(is_deleted(&scratch, id).await);
    assert!(!is_deleted(&scratch, other).await);
}

#[tokio::test]
async fn an_ordinary_account_can_delete_itself_beside_a_lone_admin() {
    let scratch = ScratchDb::migrated().await;
    account(&scratch, true, false).await;
    let (token, id) = account(&scratch, false, false).await;

    let (status, body) = delete_account(&scratch, &token).await;

    assert_eq!(status, 200, "{body}");
    assert!(is_deleted(&scratch, id).await);
}

/// Sessions of this scratch database that wait for a lock.
async fn lock_waiters(db: &DatabaseConnection) -> i64 {
    db.query_one(Statement::from_string(
        DatabaseBackend::Postgres,
        "SELECT COUNT(*)::bigint FROM pg_stat_activity \
         WHERE datname = current_database() AND wait_event_type = 'Lock'",
    ))
    .await
    .expect("count lock waiters")
    .expect("count row")
    .try_get_by_index(0)
    .expect("count")
}

/// The only two admins act on each other at the same moment. Both requests
/// have passed the admin check when the rows are released, so the second has
/// to notice that its caller is no longer an admin.
#[tokio::test(flavor = "current_thread")]
async fn two_admins_acting_on_each_other_leave_one_admin() {
    for action in ["remove-admin", "delete", "hard"] {
        let scratch = ScratchDb::migrated().await;
        let (token_a, a) = account(&scratch, true, false).await;
        let (token_b, b) = account(&scratch, true, false).await;
        // A disabled admin cannot take over.
        account(&scratch, true, true).await;

        let hold = scratch.db.begin().await.expect("begin hold");
        hold.execute_unprepared("SELECT id FROM users ORDER BY id FOR UPDATE")
            .await
            .expect("lock users");
        let server = scratch.app().await;
        let send = |target: i32, token: &str| {
            let request = match action {
                "remove-admin" => server.post(&format!("/admin/users/{target}/remove-admin")),
                "delete" => server.delete(&format!("/admin/users/{target}")),
                _ => server.delete(&format!("/admin/users/{target}/hard")),
            };
            request.authorization_bearer(token).into_future()
        };
        let mut both = pin!(async { tokio::join!(send(b, &token_a), send(a, &token_b)) });
        let both_wait = async {
            let started = Instant::now();
            while lock_waiters(&scratch.db).await < 2 {
                assert!(
                    started.elapsed() < Duration::from_secs(8),
                    "{action}: the two requests never overlapped"
                );
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
        };
        tokio::select! {
            _ = &mut both => panic!("{action}: finished before the rows were released"),
            _ = both_wait => {}
        }
        hold.rollback().await.expect("release users");
        let (from_a, from_b) = both.await;

        let left = users::Entity::find()
            .filter(users::Column::IsAdmin.eq(true))
            .filter(users::Column::DeletedAt.is_null())
            .filter(users::Column::DisabledAt.is_null())
            .count(&scratch.db)
            .await
            .expect("count admins");
        let mut answers = [&from_a, &from_b].map(|res| res.status_code().as_u16());
        answers.sort_unstable();
        assert_eq!(
            left,
            1,
            "{action}: one admin is left; answers {answers:?}: {} {}",
            from_a.text(),
            from_b.text()
        );
        assert_eq!(answers, [200, 403], "{action}");
    }
}

async fn is_admin(scratch: &ScratchDb, id: i32) -> Option<bool> {
    users::Entity::find_by_id(id)
        .one(&scratch.db)
        .await
        .expect("db")
        .map(|user| user.is_admin)
}

/// Deleting an admin for good first removes the clicks of their links, which
/// can take long. The other admins are not locked meanwhile, and nobody can
/// make the leaving account an admin again before it is gone.
#[tokio::test(flavor = "current_thread")]
async fn a_long_hard_delete_of_an_admin_does_not_lock_the_other_admins() {
    let scratch = ScratchDb::migrated().await;
    let (token_a, a) = account(&scratch, true, false).await;
    let (_, b) = account(&scratch, true, false).await;
    let (token_c, c) = account(&scratch, true, false).await;

    // The click purge cannot get past this.
    let hold = scratch.db.begin().await.expect("begin hold");
    hold.execute_unprepared("LOCK TABLE click_events IN SHARE MODE")
        .await
        .expect("lock clicks");
    let server = scratch.app().await;
    let waiting = async |count: i64| {
        let started = Instant::now();
        while lock_waiters(&scratch.db).await < count {
            assert!(
                started.elapsed() < Duration::from_secs(8),
                "{count} requests should be waiting"
            );
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    };

    let mut delete = pin!(
        server
            .delete(&format!("/admin/users/{b}/hard"))
            .authorization_bearer(&token_a)
            .into_future()
    );
    tokio::select! {
        _ = &mut delete => panic!("the delete did not wait for the clicks"),
        () = waiting(1) => {}
    }
    let others = scratch.db.begin().await.expect("begin");
    others
        .execute_unprepared(&format!(
            "SELECT id FROM users WHERE id IN ({a}, {c}) FOR UPDATE NOWAIT"
        ))
        .await
        .expect("the other admins are not locked");
    others.rollback().await.expect("rollback");

    let promote = server
        .post(&format!("/admin/users/{b}/make-admin"))
        .authorization_bearer(&token_c)
        .into_future();
    let mut both = pin!(async { tokio::join!(delete, promote) });
    tokio::select! {
        (_, promoted) = &mut both => panic!("made an admin half way: {}", promoted.text()),
        () = waiting(2) => {}
    }
    hold.rollback().await.expect("release clicks");
    let (deleted, promoted) = both.await;
    assert_eq!(deleted.status_code(), 200, "{}", deleted.text());
    assert_eq!(promoted.status_code(), 404, "{}", promoted.text());
    assert_eq!(is_admin(&scratch, b).await, None);
    assert_eq!(is_admin(&scratch, a).await, Some(true));
}

/// A hard delete that fails leaves the admin what they were.
#[tokio::test]
async fn a_failed_hard_delete_leaves_the_admin_an_admin() {
    let scratch = ScratchDb::migrated().await;
    let (token, _) = account(&scratch, true, false).await;
    let (_, other) = account(&scratch, true, false).await;
    scratch
        .db
        .execute_unprepared("ALTER TABLE click_events RENAME TO click_events_gone")
        .await
        .expect("break the purge");

    let res = scratch
        .app()
        .await
        .delete(&format!("/admin/users/{other}/hard"))
        .authorization_bearer(&token)
        .await;

    assert_eq!(res.status_code(), 500, "{}", res.text());
    assert_eq!(is_admin(&scratch, other).await, Some(true));
}
