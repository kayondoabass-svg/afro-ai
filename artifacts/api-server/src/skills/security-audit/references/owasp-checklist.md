# OWASP & 10-Category API Security Checklist

1. **Frontend:** No secret keys (`sk_live_`, `AIza`, private tokens) in client bundles; use `textContent` or DOM element creation instead of `innerHTML` / `dangerouslySetInnerHTML`; avoid `javascript:` URLs; store session tokens in `httpOnly` cookies, not `localStorage`.
2. **Access Control:** Enforce authentication on every non-public route; enforce row-level ownership (`row.userId === callerId`) on every ID-addressed resource; keep admin/founder gates server-side and case-insensitive.
3. **Business Logic Abuse:** Never trust client-supplied prices, credits, roles, or plan tiers; verify payment/webhook callbacks server-side with the payment provider; guard against double-spend and replay.
4. **External APIs:** Set strict timeouts (`AbortSignal.timeout`), cap response body bytes before parsing, verify inbound webhook signatures (HMAC / SNS), and avoid unvalidated redirect chains.
5. **SSRF:** For any server-side `fetch()` on a user-supplied URL, allow only `http:` / `https:`, block `localhost`, `.local`, `.internal`, and resolved IPv4/IPv6 private, loopback, link-local (`169.254.169.254`), and CGNAT ranges on every redirect hop.
6. **Sensitive Data:** Never return password hashes, API secret keys, or raw webhook secrets on `GET`; never probe host `process.env` for non-admin callers; return generic messages on 5xx errors instead of raw database/stack strings.
7. **Input Validation:** Allowlist fields explicitly (e.g., Zod schemas) instead of passing raw `req.body` to database `create`/`update`; use parameterized SQL queries; cap payload sizes and array lengths.
8. **Rate Limiting:** Apply a baseline limiter across `/api/*` plus stricter per-user/IP limits on auth, AI, email, upload, typecheck, import, webhook-test, and payment IPN endpoints.
9. **API Inventory:** Retire or protect legacy/debug routes with the same auth, ownership, and rate-limit middleware as primary endpoints.
10. **Configuration:** Set security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy`, `Strict-Transport-Security`, CSP); use a strict CORS allowlist (never `*` with credentials); set `trust proxy` to the exact hop count rather than `true`; keep default JSON body limits small (1–2 MB) except on explicit upload routes.
