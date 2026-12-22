# AGENTS.md — opn.onl

opn.onl is a privacy-focused, self-hostable URL shortener: a Rust / Axum / SeaORM / PostgreSQL backend (`backend/`) and a React 19 / TypeScript / Vite / Tailwind frontend (`frontend/`). AGPL-3.0. Production runs on docker-compose behind a Cloudflare Tunnel. **Pushing `release` publishes the multi-arch images, including `:latest`**; `main` is the development branch.

Local machine context, when this checkout sits under `~/work`: read `~/work/AGENTS.md` first.

## Hard rules

**Releasing and data**
- Push `release` only when asked: it publishes `:latest`. Branch from `main`, never from `release`. Deploying to production is a manual redeploy by the operator.
- Migrations run at backend start, before it serves anything: one that rewrites a large table is downtime. Check the size and say so in the release notes.
- This repository is public: never commit secrets, host names, addresses or private notes.

**Privacy and security**
- **nginx logs no visitor data.** Keep the `privacy` log format; never add client address, forwarded-for, referrer, user agent or the full request line to a `log_format`.
- Link access is org-first: authorize with `authorize_link` / `CallerAccess`, never `link.user_id == caller`.
- A missing, deleted and foreign link id all answer the same 403: never add a 404 that lets callers probe ids.
- There is no auth middleware: every handler authenticates itself, and admin handlers gate on `require_admin`.
- Hash and verify passwords only through `utils::jwt` (async, blocking pool); never call `bcrypt` inline.
- When an email send is refused, send nothing **and do not rotate the stored token**.
- Redirect Referrer-Policy comes from the backend alone.

**Correctness**
- Soft delete is the norm (`users`, `links`): filter `DeletedAt.is_null()`, and do related cleanup explicitly (cascades do not fire).
- In `build_router` do not reorder middleware; `/:code` routes are registered last.
- Never compare email with `Column::Email.eq`; use `email_domain_policy::live_users_by_email`.
- Change a link's expiry only through `links::set_link_expiry`; handlers that change link state invalidate the Redis cache.
- Emit timestamps with `utils::time::utc_rfc3339`; errors are JSON `{"error": "..."}`.
- Runtime config is injected at container start, never at build time.
- Frontend: a new page route touches up to four places (see the frontend file); never read `localStorage` directly; never hard-code `opn.onl` in a short link.
- Mutation-check new regression tests.

## Commands

### Backend (`backend/`)

```bash
docker-compose -f docker-compose.dev.yml up -d   # Postgres + Redis for local dev (run from repo root)
cargo run                                        # dev server on :3000 (migrations run automatically on startup)
cargo clippy                                     # lint
cargo build --release

# Tests are real integration tests against Postgres — DATABASE_URL must point
# at a throwaway database (migrations run automatically, once per process):
createdb opn_test
DATABASE_URL=postgres://localhost/opn_test cargo test
DATABASE_URL=postgres://localhost/opn_test cargo test --test integration admin_tests::   # one test file
```

### Frontend (`frontend/`)

Needs Node `^20.19.0 || >=22.12.0` (the `engines` field; `frontend/.nvmrc` is 22): the locked Vite 8 / rolldown declare it, and `npm ci` still installs on older Node before the toolchain fails.

```bash
npm run dev        # Vite dev server on :5173 (honors PORT env var)
npm run build      # tsc -b && vite build (production build also prerenders static pages via Puppeteer)
npm run lint       # ESLint
npm run test       # Vitest unit tests (watch mode; `vitest run` for one-shot)
npx vitest run src/pages/Admin.test.tsx   # single test file
npm run test:e2e:ci   # Playwright, whole Chromium suite (what CI runs on every PR)
```

The Playwright suite runs against the real backend: start it on `:3000` with a **fresh database** and
`TRUST_PROXY_HEADERS=true` first. `frontend/e2e/README.md` has the exact commands.

Before a push, run what CI will run for the side you changed: `cargo clippy` and `cargo test` against a throwaway database; `npm run lint`, `npx vitest run`, `npm run build` and `npm run test:e2e:ci`. The exact CI jobs are in `.github/workflows/ci.yml`.

## Map

| Path | What |
|---|---|
| `backend/src/lib.rs` | `AppState` + `build_router()`, the single source of truth for the app |
| `backend/src/main.rs` | thin wrapper: env, DB, migrations, serve |
| `backend/src/handlers/` | one module per domain; `link_access.rs` decides link permissions |
| `backend/src/entity/`, `backend/migration/` | SeaORM models and migrations |
| `backend/src/utils/` | click buffer, cache, email, backups, rate limits, JWT, privacy sweep |
| `backend/tests/` | integration tests against real Postgres |
| `frontend/src/App.tsx`, `frontend/src/config/api.ts` | routes; API access |
| `frontend/nginx.conf`, `frontend/docker-entrypoint.sh` | production serving and runtime config |
| `frontend/e2e/` | Playwright specs (`README.md` there) |
| `.github/workflows/` | CI and image builds |
| `docker-compose*.yml`, `.env.example` | deployment and every option |

## Need → read

| Task | Open |
|---|---|
| Handlers, access rules, soft delete, rate limits, email, backups, auth | `docs/agents/backend.md` |
| Pages, prerender, sitemap, nginx headers, images | `docs/agents/frontend-and-deployment.md` |
| Version bump, release steps, what PR CI does not see | `docs/agents/releasing.md` |
| Writing or placing a test | `docs/agents/testing.md` |
| Running the whole stack, configuration | `README.md` |
| Reporting a vulnerability | `SECURITY.md` |
