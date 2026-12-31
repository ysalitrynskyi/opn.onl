# Security Policy

## Supported Versions

The latest release (and the multi-arch `latest` Docker images built from the
`release` branch / version tags) is the only supported version. Older tags do
not receive backported fixes.

## Reporting a Vulnerability

Please report vulnerabilities privately — do not open a public issue.

- Email: **abuse@opn.onl**
- Or use GitHub's private vulnerability reporting on this repository
  ("Security" → "Report a vulnerability"), if available to you.

Include reproduction steps and the affected endpoint or component. You can
expect an acknowledgement within a few days. Please give us reasonable time
to ship a fix before public disclosure.

## Scope notes for self-hosters

- Keep `JWT_SECRET` long and random (`openssl rand -hex 32`). The server
  refuses to start with a weak or known-placeholder secret; rotate it if it
  ever leaks (rotating it invalidates all sessions).
- Set `TRUST_PROXY_HEADERS=true` only behind a reverse proxy you control —
  otherwise clients can spoof their IP for rate limiting and analytics.
  `REAL_IP_HEADER` defaults to `cf-connecting-ip`; unless Cloudflare is in
  front, change it, or any client can choose its own rate-limit bucket by sending
  that header. Behind your own proxy, have it set a header of its own (for
  example `X-Client-IP`) on both the site and the API, replacing what the client
  sent, and name it in `REAL_IP_HEADER`. `x-real-ip` does not work through the
  bundled nginx when another proxy is in front of it. With no such header, set
  `none`.
- `FORCE_HTTPS=true` is expected in production behind TLS termination.
