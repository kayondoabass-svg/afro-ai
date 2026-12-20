---
name: hosting-publishing
description: Use when configuring deployment, publishing flows, custom domains, SSL checks, environment variables, or live preview URLs in Afro AI.
---

# Hosting & Publishing Conventions

## Core Rules
1. **Pre-flight checks before publish:** Validate required environment variables, build status, and database/storage bindings *before* triggering a live deploy.
2. **Never expose secrets:** Keep server keys out of client bundles, static assets, logs, and error responses.
3. **Clear status timeline:** Show explicit publish states (*Validating → Building → Deploying → Live* or *Failed* with a plain-language fix step).
4. **Custom domain guidance:** Display exact DNS records (`A` / `CNAME` / `TXT`) with one-click copy buttons and clear verification status (*Pending*, *Verified*, *SSL Active*).
5. **Safe rollbacks:** Warn users before overwriting a live production version and preserve the last known-good URL/build if a deploy fails.

## Verification Checklist
- [ ] Missing env vars fail clearly before deployment starts.
- [ ] Live URL opens cleanly over HTTPS with working asset paths.
- [ ] Failed builds preserve the previous working deployment.
