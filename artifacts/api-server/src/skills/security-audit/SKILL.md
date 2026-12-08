---
name: security-audit
description: Perform a structured 10-category API and application security audit combining deterministic static scanning with code-level logic review. Use when the user asks for a security review, vulnerability check, or hardening audit.
---

# Afro AI Security Audit Playbook

## Workflow (Follow in Order)
1. **Run Deterministic Scan First:** Call `scan_project_security()` on the workspace to catch hardcoded secrets, `eval()`, `innerHTML` / `dangerouslySetInnerHTML`, raw SQL interpolation, mass-assignment (`req.body`), SSRF `fetch()` calls, and insecure cookie/CORS flags.
2. **Load Deep Checklist When Needed:** If the project has backend API routes, auth, webhooks, or payments, call `load_skill_reference("security-audit", "owasp-checklist.md")` for the 10-category verification checklist.
3. **Inspect High-Risk Files:** Call `list_files` and `read_file` on route handlers, auth middleware, database queries, and frontend form/HTML rendering files. Never guess—verify every finding directly from code.
4. **Check Logic Flaws Beyond Static Patterns:**
   - **Access Control (IDOR / BOLA):** Does every `GET`/`PATCH`/`DELETE` verify `record.userId === req.user.id`?
   - **Business Logic:** Are prices, quotas, and roles enforced server-side rather than trusted from request bodies?
   - **Rate Limiting & Payload Bounds:** Are expensive, auth, upload, and outbound-fetch endpoints rate-limited and size-capped?
   - **Sensitive Data:** Are passwords, API keys, and tokens masked or omitted from API responses and 5xx errors?
5. **Report Clearly:** Group findings by severity (**High**, **Medium**, **Low**) with exact file paths, line numbers, impact, and concrete fixes.
6. **Propose Fixes Only When Asked:** If the user asks to fix findings, read the target files first and submit changes via `propose_edits` or `propose_operations` for explicit review.
