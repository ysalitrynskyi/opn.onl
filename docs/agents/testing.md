# Testing conventions

Load when: writing or moving a test.

## Testing conventions

- Backend integration tests use `common::spawn_real_app()` (real router + real Postgres via `axum_test::TestServer`). Write new tests this way — do not stub the router or hit a running server with shell scripts.
- **Where a test file goes.** Every top-level file in `backend/tests/` is a test binary that links the whole app, and one per file made a debug build 20–30 GB (2026-10). So:
  - New files go in `backend/tests/integration/`, one test binary: add a `mod` line to its `main.rs`. Its tests run in parallel on one fixed environment (`common::baseline_env`), so they may not change an environment variable or sweep the whole database.
  - A test that changes an environment variable (link caps, public URLs, retention windows, switches turned off) or sweeps the whole database (purges, retention scrubs) goes in `backend/tests/integration_serial/` and starts with `let _serial = common::serial_guard().await;`, which runs it alone and puts the environment back afterwards.
  - The files left at the top of `tests/` need a process of their own, and their headers say why: a counting global allocator, log capture that depends on `tracing`'s per-process callsite cache, and proxy-header trust, which the app reads once per process. Add a new one only for the same kind of reason.
- For WebSocket/SSE tests use `common::spawn_real_app_ws()`, which builds the router over an HTTP transport (mock transport can't upgrade) with a real `WsState` so you can broadcast and observe what a `/ws` subscriber receives (see `tests/integration/websocket_comprehensive_tests.rs`). Requires the `axum-test` `ws` feature.
- **Tests take only `DATABASE_URL` from `.env`, never load the whole file**: `common::load_database_url` does that. The rest of the file may name a real mail server or backup bucket, and a test run once deleted the backups in one. `env_file_guard_tests` fails when a file in `backend/tests/` calls `dotenvy` in any other way.
- Tests run in parallel against one shared database: generate unique emails/codes via `common::unique_email()` / `unique_code()`, and don't assert on global counts.
- Frontend unit tests colocate as `*.test.tsx` next to the component (Vitest + Testing Library, jsdom).
- Playwright specs in `frontend/e2e/` run against the real stack. Use `e2e/support/api.ts`:
  `createUser` (registers through the API and verifies through the admin endpoint; there is no SMTP),
  `signIn(page, user)`, `createLink`, and `page.setExtraHTTPHeaders(clientIpHeader())` so a spec never
  spends the per-address rate-limit budget another spec asserts on. Mock with `page.route` only what
  cannot be produced for real (a 500, a network failure, GeoIP data), with a comment saying why. Never
  write `if (await el.isVisible()) { … }`: it passes when the element never renders, and dozens of
  the old specs could not fail because of it.
- Mutation-check new regression tests: break the production code, watch the test fail, restore.
