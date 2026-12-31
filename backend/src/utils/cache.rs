use redis::{Client, Script};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::RwLock;
use tracing::{debug, info, warn};

use super::env::env_nonempty;

/// Cached link data for fast redirects
#[derive(Clone, Debug)]
pub struct CachedLink {
    pub id: i32,
    pub original_url: String,
    pub has_password: bool,
    pub expires_at: Option<i64>,
    pub starts_at: Option<i64>,
    pub max_clicks: Option<i32>,
    pub click_count: i64,
    pub user_id: Option<i32>,
    /// Owning organization, if any. Realtime click events are routed by it.
    pub org_id: Option<i32>,
    /// When true, redirect must go through the frontend interstitial first.
    pub safe_link_interstitial: bool,
}

impl CachedLink {
    pub fn to_redis_value(&self) -> String {
        serde_json::json!({
            "id": self.id,
            "original_url": self.original_url,
            "has_password": self.has_password,
            "expires_at": self.expires_at,
            "starts_at": self.starts_at,
            "max_clicks": self.max_clicks,
            "click_count": self.click_count,
            "user_id": self.user_id,
            "org_id": self.org_id,
            "safe_link_interstitial": self.safe_link_interstitial,
        })
        .to_string()
    }

    pub fn from_redis_value(value: &str) -> Option<Self> {
        let json: serde_json::Value = serde_json::from_str(value).ok()?;
        Some(CachedLink {
            id: json["id"].as_i64()? as i32,
            original_url: json["original_url"].as_str()?.to_string(),
            has_password: json["has_password"].as_bool()?,
            expires_at: json["expires_at"].as_i64(),
            starts_at: json["starts_at"].as_i64(),
            max_clicks: json["max_clicks"].as_i64().map(|n| n as i32),
            click_count: json["click_count"].as_i64()?,
            user_id: json["user_id"].as_i64().map(|n| n as i32),
            org_id: json["org_id"].as_i64().map(|n| n as i32),
            safe_link_interstitial: json["safe_link_interstitial"].as_bool().unwrap_or(false),
        })
    }
}

/// How long a redirect waits for Redis before it is served from the database.
/// Without a limit of its own a redirect waits as long as the connection
/// manager needs to reconnect, up to 12.6 s, and does so again and again while
/// Redis is away.
const REDIRECT_WAIT: Duration = Duration::from_millis(250);

/// How long any one command, or one attempt to connect, may take. This bounds
/// the callers that must know the answer, such as an edit that has to clear a
/// cached redirect.
const COMMAND_TIMEOUT: Duration = Duration::from_secs(2);

/// Pause between attempts while Redis has not been reached since startup.
const FIRST_CONNECT_RETRY: Duration = Duration::from_secs(2);

/// Redis cache manager for link lookups
pub struct RedisCache {
    client: Option<Client>,
    /// Empty until Redis has been reached for the first time.
    connection: Arc<RwLock<Option<redis::aio::ConnectionManager>>>,
    ttl_seconds: u64,
}

/// Run `command` for a redirect: give up after [`REDIRECT_WAIT`]. Giving up is
/// an error, never a result.
async fn for_a_redirect<T>(
    command: impl Future<Output = Result<T, redis::RedisError>>,
) -> Result<T, redis::RedisError> {
    match tokio::time::timeout(REDIRECT_WAIT, command).await {
        Ok(result) => result,
        Err(_) => Err(std::io::Error::from(std::io::ErrorKind::TimedOut).into()),
    }
}

fn not_connected() -> redis::RedisError {
    std::io::Error::from(std::io::ErrorKind::NotConnected).into()
}

impl RedisCache {
    /// Create a new Redis cache instance
    /// Returns None if REDIS_URL is not set (cache disabled)
    pub async fn new() -> Option<Self> {
        let redis_url = env_nonempty("REDIS_URL")?;
        let ttl = std::env::var("REDIS_CACHE_TTL")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(300); // Default 5 minutes

        Self::connect(&redis_url, ttl).await
    }

    /// Connect to the Redis server at `redis_url`. Returns None (cache
    /// disabled) only when the URL is invalid. A server that does not answer
    /// is tried again in the background; until it does, lookups fail, `ping`
    /// is false and redirects are served from the database.
    pub async fn connect(redis_url: &str, ttl: u64) -> Option<Self> {
        let client = match Client::open(redis_url) {
            Ok(client) => client,
            Err(e) => {
                warn!("Failed to create Redis client: {}. Cache disabled.", e);
                return None;
            }
        };
        let cache = Self {
            client: Some(client.clone()),
            connection: Arc::new(RwLock::new(None)),
            ttl_seconds: ttl,
        };
        match Self::open(&client).await {
            Ok(conn) => {
                info!("Redis cache connected successfully");
                *cache.connection.write().await = Some(conn);
            }
            Err(e) => {
                warn!(
                    "Failed to connect to Redis: {}. Retrying in the background.",
                    e
                );
                Self::connect_in_background(client, &cache.connection);
            }
        }
        Some(cache)
    }

    /// One attempt to reach the server, then a manager that reconnects by
    /// itself. The manager's own first connection would retry for 12 s and
    /// keep the backend from starting.
    async fn open(client: &Client) -> Result<redis::aio::ConnectionManager, redis::RedisError> {
        client
            .get_multiplexed_async_connection_with_timeouts(COMMAND_TIMEOUT, COMMAND_TIMEOUT)
            .await?;
        // The library's backoff: base 2, factor 100 ms, 6 retries.
        redis::aio::ConnectionManager::new_with_backoff_and_timeouts(
            client.clone(),
            2,
            100,
            6,
            COMMAND_TIMEOUT,
            COMMAND_TIMEOUT,
        )
        .await
    }

    /// Fill the empty `connection` once the server answers. Ends when the
    /// cache is dropped.
    fn connect_in_background(
        client: Client,
        connection: &Arc<RwLock<Option<redis::aio::ConnectionManager>>>,
    ) {
        let slot = Arc::downgrade(connection);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(FIRST_CONNECT_RETRY).await;
                if slot.strong_count() == 0 {
                    return;
                }
                let connected = async {
                    let mut conn = Self::open(&client).await?;
                    // Edits made so far had no connection to clear a cached
                    // redirect over, so whatever an earlier process left there
                    // may be out of date.
                    Self::clear_links(&mut conn).await?;
                    Ok::<_, redis::RedisError>(conn)
                };
                match connected.await {
                    Ok(conn) => {
                        if let Some(slot) = slot.upgrade() {
                            *slot.write().await = Some(conn);
                            info!("Redis cache connected");
                        }
                        return;
                    }
                    Err(error) => debug!("Redis is still unreachable: {}", error),
                }
            }
        });
    }

    /// Delete every cached redirect.
    async fn clear_links(
        conn: &mut redis::aio::ConnectionManager,
    ) -> Result<(), redis::RedisError> {
        let mut cursor = 0u64;
        loop {
            let (next, keys): (u64, Vec<String>) = redis::cmd("SCAN")
                .arg(cursor)
                .arg("MATCH")
                .arg(Self::link_key("*"))
                .arg("COUNT")
                .arg(1000)
                .query_async(conn)
                .await?;
            if !keys.is_empty() {
                let _: i64 = redis::cmd("DEL").arg(keys).query_async(conn).await?;
            }
            if next == 0 {
                return Ok(());
            }
            cursor = next;
        }
    }

    fn link_key(code: &str) -> String {
        format!("link:{}", code)
    }

    fn generation_key(code: &str) -> String {
        format!("link_generation:{}", code)
    }

    /// Floor so a tiny `REDIS_CACHE_TTL` cannot expire the generation key
    /// while a redirect is still in flight (DB load, block check, routing).
    const MIN_GENERATION_TTL_SECS: u64 = 3600;

    /// Generation keys must outlive the cached row so a slow writer cannot
    /// observe generation 0 again, but they cannot live forever: every cached
    /// redirect `INCR`s one. 2× the link TTL, with a one-hour floor.
    fn generation_ttl_secs(&self) -> u64 {
        self.ttl_seconds
            .saturating_mul(2)
            .max(Self::MIN_GENERATION_TTL_SECS)
    }

    /// Read a cached link and its invalidation generation in one Redis command.
    ///
    /// Writers capture this generation before loading from Postgres and may only
    /// populate the cache if it is unchanged. An invalidation that races the DB
    /// lookup therefore prevents the stale row from being written back.
    ///
    /// Runs on every redirect, so it fails rather than wait for a Redis that
    /// is slow or away (see [`REDIRECT_WAIT`]). After an error the caller has
    /// no generation and must not write the row back.
    pub async fn get_link_versioned(
        &self,
        code: &str,
    ) -> Result<(Option<CachedLink>, u64), redis::RedisError> {
        for_a_redirect(self.read_link_versioned(code)).await
    }

    async fn read_link_versioned(
        &self,
        code: &str,
    ) -> Result<(Option<CachedLink>, u64), redis::RedisError> {
        let conn = self.connection.read().await.clone();
        let Some(mut conn) = conn else {
            return Err(not_connected());
        };

        let (value, generation): (Option<String>, Option<u64>) = redis::cmd("MGET")
            .arg(Self::link_key(code))
            .arg(Self::generation_key(code))
            .query_async(&mut conn)
            .await?;

        let generation = match generation {
            Some(g) => g,
            None => {
                // Seed 0 on first fill so `set_link_if_generation` can tell a
                // real generation-0 from a key that expired after an INCR.
                let seeded: Option<String> = redis::cmd("SET")
                    .arg(Self::generation_key(code))
                    .arg(0)
                    .arg("NX")
                    .arg("EX")
                    .arg(self.generation_ttl_secs())
                    .query_async(&mut conn)
                    .await?;
                if seeded.is_some() {
                    0
                } else {
                    let current: Option<u64> = redis::cmd("GET")
                        .arg(Self::generation_key(code))
                        .query_async(&mut conn)
                        .await?;
                    current.unwrap_or(0)
                }
            }
        };

        Ok((
            value.as_deref().and_then(CachedLink::from_redis_value),
            generation,
        ))
    }

    /// Cache a link only if no invalidation occurred since the caller's read.
    /// Bounded like [`Self::get_link_versioned`].
    pub async fn set_link_if_generation(
        &self,
        code: &str,
        expected_generation: u64,
        link: &CachedLink,
    ) -> Result<bool, redis::RedisError> {
        for_a_redirect(self.write_link_if_generation(code, expected_generation, link)).await
    }

    async fn write_link_if_generation(
        &self,
        code: &str,
        expected_generation: u64,
        link: &CachedLink,
    ) -> Result<bool, redis::RedisError> {
        let conn_guard = self.connection.read().await;
        let Some(conn) = conn_guard.as_ref() else {
            return Ok(false);
        };

        let mut conn = conn.clone();
        let wrote: i32 = Script::new(
            r#"
            local raw = redis.call('GET', KEYS[1])
            if not raw then
                return 0
            end
            local current = tonumber(raw)
            if current ~= tonumber(ARGV[1]) then
                return 0
            end
            redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[3])
            return 1
            "#,
        )
        .key(Self::generation_key(code))
        .key(Self::link_key(code))
        .arg(expected_generation)
        .arg(link.to_redis_value())
        .arg(self.ttl_seconds)
        .invoke_async(&mut conn)
        .await?;

        Ok(wrote == 1)
    }

    /// Atomically advance the invalidation generation and delete the cached row.
    ///
    /// The generation key is given a TTL of max(2× link cache, one hour) so it
    /// outlives in-flight writers without accumulating forever under
    /// `volatile-*` / `noeviction`.
    ///
    /// An error, a timeout included, means the entry may still be there. While
    /// Redis has not been reached since startup this is `Ok`: nothing has been
    /// cached yet, and every entry is cleared before the first use.
    pub async fn invalidate_link(&self, code: &str) -> Result<(), redis::RedisError> {
        let conn_guard = self.connection.read().await;
        if let Some(conn) = conn_guard.as_ref() {
            let mut conn = conn.clone();
            let _: i32 = Script::new(
                r#"
                redis.call('INCR', KEYS[1])
                redis.call('EXPIRE', KEYS[1], ARGV[1])
                return redis.call('DEL', KEYS[2])
                "#,
            )
            .key(Self::generation_key(code))
            .key(Self::link_key(code))
            .arg(self.generation_ttl_secs())
            .invoke_async(&mut conn)
            .await?;
        }
        Ok(())
    }

    /// [`Self::invalidate_link`] for a redirect that found a stale entry. The
    /// visitor's answer does not depend on it, so it gets no longer than any
    /// other command on that path.
    pub async fn invalidate_link_briefly(&self, code: &str) -> Result<(), redis::RedisError> {
        for_a_redirect(self.invalidate_link(code)).await
    }

    /// Update click count in cache
    pub async fn increment_clicks(&self, code: &str) -> Result<(), redis::RedisError> {
        // Invalidate the cache so the next request fetches fresh data
        self.invalidate_link(code).await
    }

    /// Check if Redis is connected
    pub fn is_connected(&self) -> bool {
        self.client.is_some()
    }

    /// Whether Redis answers a PING within `timeout`. `is_connected` only says
    /// a client was built at startup; this says the server is there now.
    pub async fn ping(&self, timeout: Duration) -> bool {
        let Some(mut conn) = self.connection.read().await.clone() else {
            return false;
        };
        let reply: Result<Result<String, redis::RedisError>, _> =
            tokio::time::timeout(timeout, redis::cmd("PING").query_async(&mut conn)).await;
        matches!(reply, Ok(Ok(_)))
    }
}

impl Clone for RedisCache {
    fn clone(&self) -> Self {
        Self {
            client: self.client.clone(),
            connection: self.connection.clone(),
            ttl_seconds: self.ttl_seconds,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cached(url: &str) -> CachedLink {
        CachedLink {
            id: 1,
            original_url: url.to_string(),
            has_password: false,
            expires_at: None,
            starts_at: None,
            max_clicks: None,
            click_count: 0,
            user_id: Some(1),
            org_id: Some(2),
            safe_link_interstitial: false,
        }
    }

    /// The Redis at `REDIS_URL`, or None when there is none to test against.
    async fn live_cache() -> Option<RedisCache> {
        let cache = RedisCache::new().await?;
        cache.ping(COMMAND_TIMEOUT).await.then_some(cache)
    }

    #[test]
    fn cached_link_roundtrips() {
        let original = cached("https://example.com/path");
        let decoded = CachedLink::from_redis_value(&original.to_redis_value()).unwrap();
        assert_eq!(decoded.id, original.id);
        assert_eq!(decoded.original_url, original.original_url);
        assert_eq!(decoded.user_id, original.user_id);
        assert_eq!(decoded.org_id, original.org_id);
    }

    #[tokio::test]
    async fn invalidation_generation_rejects_stale_writer() {
        let Some(cache) = live_cache().await else {
            eprintln!("skipping Redis race test: REDIS_URL is not set or unavailable");
            return;
        };
        let code = format!("cache-race-{}", uuid::Uuid::new_v4());

        let (_, generation) = cache.get_link_versioned(&code).await.unwrap();
        cache.invalidate_link(&code).await.unwrap();

        assert!(
            !cache
                .set_link_if_generation(&code, generation, &cached("https://stale.example"))
                .await
                .unwrap(),
            "a writer that started before invalidation must not repopulate stale data"
        );

        let (value, new_generation) = cache.get_link_versioned(&code).await.unwrap();
        assert!(value.is_none());
        assert!(new_generation > generation);

        cache.invalidate_link(&code).await.unwrap();
    }

    #[tokio::test]
    async fn invalidation_generation_key_expires() {
        // Do not default REDIS_URL here: set_var mutates process-global env
        // for every other test in this binary. CI exports REDIS_URL; a local
        // run without Redis skips below.
        let Some(cache) = live_cache().await else {
            eprintln!("skipping Redis TTL test: REDIS_URL is not set or unavailable");
            return;
        };
        let code = format!("cache-ttl-{}", uuid::Uuid::new_v4());
        cache.invalidate_link(&code).await.unwrap();

        let client = redis::Client::open(std::env::var("REDIS_URL").unwrap()).unwrap();
        let mut conn = client.get_multiplexed_async_connection().await.unwrap();
        let ttl: i64 = redis::cmd("TTL")
            .arg(format!("link_generation:{code}"))
            .query_async(&mut conn)
            .await
            .unwrap();
        let expected = cache.generation_ttl_secs() as i64;
        assert!(
            ttl > 0,
            "generation key must have a TTL, got {ttl} (no expiry is -1)"
        );
        assert!(
            ttl <= expected,
            "generation TTL {ttl} must not exceed 2× link TTL ({expected})"
        );
        assert!(
            ttl >= expected - 5,
            "generation TTL {ttl} should be about {expected}"
        );
    }

    #[test]
    fn generation_ttl_floors_tiny_link_ttl() {
        let cache = RedisCache {
            client: None,
            connection: Arc::new(RwLock::new(None)),
            ttl_seconds: 1,
        };
        assert_eq!(cache.generation_ttl_secs(), 3600);
    }

    #[tokio::test]
    async fn missing_generation_key_does_not_match_stale_zero() {
        let Some(cache) = live_cache().await else {
            eprintln!("skipping Redis expiry test: REDIS_URL is not set or unavailable");
            return;
        };
        let code = format!("cache-expired-{}", uuid::Uuid::new_v4());
        let (_, generation) = cache.get_link_versioned(&code).await.unwrap();
        assert_eq!(generation, 0);
        cache.invalidate_link(&code).await.unwrap();

        let client = redis::Client::open(std::env::var("REDIS_URL").unwrap()).unwrap();
        let mut conn = client.get_multiplexed_async_connection().await.unwrap();
        let _: i64 = redis::cmd("DEL")
            .arg(format!("link_generation:{code}"))
            .query_async(&mut conn)
            .await
            .unwrap();

        assert!(
            !cache
                .set_link_if_generation(&code, 0, &cached("https://stale.example"))
                .await
                .unwrap(),
            "a writer holding generation 0 must not win after the key has expired"
        );
    }
}
