---
name: afro-auth
description: Always apply when building or updating authentication, login/signup forms, sessions, JWT verification, protected routes, API keys, or role-based access in Afro AI apps.
---

# Afro Auth & Security Conventions

## Core Rules
1. **Use Afro Auth endpoints accurately:** Customer apps authenticate end users via `POST /cf-auth/t/:slug/signup`, `POST /cf-auth/t/:slug/login`, and `GET /cf-auth/t/:slug/me` (returning a JWT in the response body; enforce `allowed_origins` CORS per tenant). Server-to-server verification uses `Authorization: Bearer sk_live_...` against `/cf-auth/v1/sessions/verify` and `/cf-auth/v1/users`.
2. **Never expose secret keys in client code:** `sk_live_...` API keys, signing secrets, and webhook secrets belong strictly on the backend (environment variables / Secrets Manager). Only public tenant slugs or publishable identifiers may appear in browser bundles.
3. **Fail closed on protected routes:** Verify the session token or JWT server-side on every protected API endpoint and scope every database query by the authenticated user's verified ID — never trust `userId`, `role`, or `isAdmin` sent in the request body.
4. **Enforce email verification & safe password resets:** Require verified email before granting privileged actions, use short-lived single-use reset tokens, and return generic messages on login/reset failures so attackers cannot enumerate accounts.
5. **Respect MAU plan limits cleanly:** Handle plan quota responses (`402` / `429`) gracefully with a plain-language message instead of crashing the sign-up screen.

## Verification Checklist
- [ ] No `sk_live_` keys or secrets appear in HTML, client JS, or public logs.
- [ ] Unauthenticated requests to protected routes return `401` and redirect cleanly to login.
- [ ] Per-user records are scoped by verified server-side user identity (no IDOR).
