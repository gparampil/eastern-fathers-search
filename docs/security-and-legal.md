# Security and legal review record

Reviewed 2026-12-12. Scope: the Worker (`src/worker.js`, `functions/`), the static site, D1, Workers AI and Vectorize on the Cloudflare free plan.

## Threats and protections

| Threat | What protects against it |
|---|---|
| Admin access bypass | Every `/admin` path, static files included, goes through `functions/admin/_middleware.js` first; each admin function re-checks. Cloudflare Access JWT (RS256, `aud`, issuer, expiry) is verified with WebCrypto. Unset `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` answers 503, never open. Cloudflare Access also sits in front on `admin*`. Tests cover odd paths (`//`, trailing slash, unknown). |
| XSS | Site CSP: `script-src 'self'`, no inline script, `object-src 'none'`, `base-uri 'none'`. Visitor text is stored redacted and capped, and rendered as text. The admin page needs `style-src 'unsafe-inline'` for one inline `<style>` block until it moves to a file; scripts stay `'self'` only. |
| CSRF | State-changing calls accept only `application/json` (415 otherwise), which a cross-site form cannot send without a CORS preflight the Worker does not grant. The admin write also checks `Origin` against the host and needs the Access token. |
| Injection | All SQL is prepared with bound values. Inputs are validated against allow-lists and patterns (`functions/_lib/validate.js`), bodies capped at 2 KB. |
| Abuse and cost (free plan) | Workers Free stops at its request and Workers AI neuron limits rather than billing, so the worst case is the service pausing for the day. Per-isolate token buckets slow bursts. `/api/semantic` is the only endpoint that spends AI allowance and has its own bucket. |
| Spam to the request forms | Five per page load in the browser (one shared count for every request form on the page), per-isolate bucket (5, refill 1 per 12 s) on the server, redaction of contact details and links, triage by status in the admin page. |
| Data exposure | No IP, user agent, cookie or identifier is stored. Admin data is behind Access. API answers are `no-store`. Retention is 12 months (daily cron). |
| Clickjacking | `frame-ancestors 'none'` and `X-Frame-Options: DENY` on every response. |
| Supply chain | No third-party scripts, fonts or analytics on the site. The only dev dependency is `wrangler`, pinned by `package-lock.json`. Runtime code uses only platform APIs. |

Also set on every response: `Strict-Transport-Security` (1 year, includeSubDomains), `Permissions-Policy` (sensors, payment, USB and FLoC off), `Cross-Origin-Opener-Policy: same-origin`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`. Worker JSON and text answers use `default-src 'none'; frame-ancestors 'none'`. The static-file block is in `docs/headers-for-site.txt`.

## Residual risks

- The rate limit is per isolate and in memory. It is a speed bump, not a guarantee; many isolates each allow a burst.
- A `workers.dev` site has no zone of its own, so no WAF or Cloudflare rate-limiting rules. Moving to a custom domain would allow them.
- City plus query text could single out a visitor in a small town. Mitigations: timestamps are cut to the hour, queries are redacted for contact details, rows are deleted after 12 months, and only the admin can read them.
- The admin CSP allows inline styles (see XSS above).
- A compromised Cloudflare account or Access policy defeats the admin controls; use a strong login with a second factor.

## Legal position

Texts. The texts are in the public domain in the United States (published before 1931). Outside the United States, the 28 searchable volumes were published between 1859 and 1923 (the manifest has each year). The only twentieth-century translators among them that were checked are W. J. Ferrar (d. 1945), A. J. Wensinck (d. 1939) and R. H. Connolly (d. 1948), all beyond life plus 70 years. John of Damascus, The Orthodox Faith is excluded pending a rights review (the translation appears to be from 1958). Copyright and privacy concerns go by email to George P at gparampil@hotmail.com (the same contact is on the site and in `NOTICE`); a text that is questioned is removed promptly while it is checked. This is the owner's working review, not legal advice.

Privacy. No visitor cookies. No IP address is stored. Query and request text is redacted for contact details and links before storage. Cloudflare acts as processor for hosting and D1. Workers AI is used with zero data retention, and the semantic endpoint stores nothing. Timestamps are kept to the hour and rows are deleted after 12 months. India's Digital Personal Data Protection Act 2023 and the GDPR are noted; because the stored data carries no identifier and is minimised, the exposure is small, but the position should be rechecked if fields are added. The public statement is `site/privacy.html`.
