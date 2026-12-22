# Releasing

Load when: bumping the version, publishing images, or changing CI or the toolchain.

## Version bump

Backend and frontend share one version number. Bumping it means editing exactly these places — everything else derives:

| Place | Note |
|-------|------|
| `backend/Cargo.toml` (`version`) | Source of truth for the backend. |
| `backend/Cargo.lock` | Run `cargo update -p opn_onl_backend --offline` (or any cargo command) so the lock records the new version. |
| `frontend/package.json` (`version`) | Read at build time only, for the structured data's `softwareVersion` in `SEO.tsx`. Keep it in lockstep so an image tag means one thing. |
| `README.md` | The "pin a release tag such as `:X.Y.Z`" example, so copy-pasters don't pin a stale tag. |

Deliberately **not** a place to edit: the OpenAPI `info.version` (reads `CARGO_PKG_VERSION`, see the Backend notes), image tags and release-notes versions (CI derives both from the git tag).

**What PR CI does not see.** The backend toolchain is pinned to 1.98.1 in
`backend/rust-toolchain.toml`, in every CI job that installs Rust, and in the release image
(`rust:1.98.1-alpine3.21`, same Alpine release as the runtime stage). PR CI builds
`backend/Dockerfile` for linux/amd64 only, does not push it, and skips that build when the diff
does not touch `backend/` or `.github/workflows/`. It does not build linux/arm64, so a musl
failure that exists only on that architecture still waits for the release workflow. The frontend
job runs `npm run build` (typecheck, Vite, prerender, and `verify-prerender: OK`). It does not
build the frontend image; the headers job builds only the nginx config stage. Migrations run at
backend start, before it serves anything, so a migration that rewrites a large table (a column
type change on `click_events`, say) is downtime. Check the table size and say so in the release
notes.

Release flow, in order:

1. Feature branch → PR → all CI checks green → merge to `main`. **Branch from `main`** — cutting a branch while still checked out on `release` drags release-only history into the next PR (that is how the deploy host's postgres port leaked into `main` before 1.3.1).
2. `git checkout release && git merge main -m "chore(release): sync main for vX.Y.Z"`. `release` carries no deliberate deviation from `main` any more — host-specific settings are env vars (e.g. `POSTGRES_HOST_PORT`), so `git diff main release` should come back empty. A conflict here means someone re-introduced a branch-local difference; fix that rather than resolving it every release.
3. Push `release` — this builds and publishes multi-arch `:latest`, but only after CI has passed on that commit: the workflow's first job (`CI passed on this commit`, `.github/scripts/wait-for-ci.sh`) waits for a push-started CI run on the same SHA and fails if none succeeds, so the images appear about one CI run later than the push. The tag and release runs gate the same way (CI ran on the commit through `main` / `release`). After a red CI is fixed by a re-run, re-run the image workflow too. `docker-build.yml` keeps one concurrency group per ref, so the tag and release runs can no longer cancel the `release` run that publishes `:latest` (they did on 1.4.0, when the group was repo-wide). Two pushes to `release` in quick succession still collapse into one run for the newer commit.
4. Tag `vX.Y.Z` on the release merge commit, push the tag, then `gh release create` (notes follow the shape of the previous releases: Summary / themed sections / Images / Upgrade).
5. Both the tag push and the release publication trigger `docker-build.yml` for the same tag ref, so they share a concurrency group and **the earlier queued run reports `cancelled`** — expected, not a failure. The surviving run publishes the `X.Y.Z` tags.
6. Verify before declaring done: `docker manifest inspect ghcr.io/ysalitrynskyi/opn-backend:X.Y.Z` (and `opn-frontend`) must list both `linux/amd64` and `linux/arm64`, and the same for `:latest`. Check that `:latest` is really the new build, not only multi-arch: `docker buildx imagetools inspect ghcr.io/ysalitrynskyi/opn-backend:latest --format '{{ with (index .Image "linux/arm64") }}{{ index .Config.Labels "org.opencontainers.image.revision" }}{{ end }}'` must print the release commit.

Deployment to production is a manual Portainer redeploy by the operator; a green release workflow only means the images exist.
