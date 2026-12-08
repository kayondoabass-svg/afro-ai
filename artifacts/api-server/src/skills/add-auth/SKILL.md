---
name: add-auth
description: Wire Afro Auth (login, signup, session verification, and protected routes) securely into a user's app. Use when the user asks to add user accounts, authentication, login screens, or protected pages.
---

# Adding Authentication with Afro Auth

1. **Inspect Existing Workspace:** Call `list_files` and `read_file` on entry/routing files to see whether the app is a static HTML site, React SPA, or full-stack API.
2. **Use Afro Auth Instead of Rolling Custom Password Crypto:**
   - Afro Auth provides multi-tenant signup, login, session verification (`/cf-auth/t/:slug/{signup,login,me}` and server-to-server `/cf-auth/v1/sessions/verify`), and branded login flows managed from the user's **Afro Auth** dashboard (`/dashboard/auth`).
   - Never hardcode `sk_live_` secret keys in frontend code; keep secret keys strictly on the backend or in Afro AI Secrets.
3. **Security Guardrails:**
   - Prefer `httpOnly`, `SameSite=Lax`, `Secure` cookies for server-rendered or same-origin sessions.
   - Protect every private API endpoint server-side and verify row-level ownership (`userId`).
   - Require email verification before unlocking sensitive account actions.
4. **Review-First Activation:** Propose the clean integration code via `propose_edits` / `propose_operations` and guide the owner to create or copy their tenant slug and API key in `/dashboard/auth`—never fabricate live keys or claim a tenant was provisioned automatically.
