---
name: secure-codegen
description: Enforce secure coding standards whenever generating or modifying frontend or backend code in Afro AI. Use when writing new routes, forms, auth flows, database queries, or HTML/JS apps.
---

# Secure Code Generation Rules

Apply these non-negotiable rules to every file you write or edit:

1. **No DOM XSS:** Use `textContent`, `createElement`, or safe React JSX expressions—never `innerHTML`, `document.write`, `eval`, or `new Function`.
2. **Strict Input Validation & No Mass Assignment:** Explicitly pick allowlisted fields (or validate with Zod) before writing to any database. Never pass raw `req.body` into `insert()` or `update()`.
3. **Parameterized Queries Only:** Never interpolate variables into SQL strings or shell commands.
4. **Row-Level Ownership:** Every endpoint that reads, updates, or deletes a user resource by ID must verify the record belongs to the authenticated caller.
5. **SSRF-Safe Outbound Requests:** Never call `fetch()` on a user-provided URL without validating protocol (`http:`/`https:`), blocking private/loopback/metadata IPs, and bounding response size and timeout.
6. **Zero Hardcoded Secrets:** Reference API keys via environment variables or Afro AI Secrets (`process.env.KEY`), never embed live keys in client or server source code.
7. **Honest Verification:** After proposing edits to TypeScript/JavaScript files, run `typecheck_project_file` and `scan_project_security` when available before finishing. Never claim tests or builds passed if they did not run.
