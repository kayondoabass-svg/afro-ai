---
name: build vs typecheck reality
description: Why tsc is not a gate in this project and what CI must do about it
---

The production build (`tsx script/build.ts`) bundles with esbuild, which does **not** type-check. Build success alone is not evidence of TypeScript correctness. Do not rely on historical diagnostic counts; capture the current baseline for each change.

**Why:** An informational typecheck previously allowed a green CI result despite a failed TypeScript command. Duplicate dependency contexts also made local and clean-runner error counts differ.

**How to apply:**
- Don't claim "tsc clean" after editing — run the configured legacy check and `pnpm run typecheck`; never substitute the production build for either.
- Keep both CI typechecks blocking. Do not restore `continue-on-error`, disable strictness, exclude failing production modules or add broad casts to get a green result.
- Afro AI's artifact checks must use its production type-resolution context rather than the unrelated default scaffold configuration. Keep product-specific aliases scoped; other products retain their own runtime contexts.

**CI test gotcha — import-only database placeholder:** Legacy Vitest setup sets a dummy `DATABASE_URL` when CI has none, so server modules can be imported without connecting. DB-backed acceptance tests must not mistake that placeholder for a real PostgreSQL service. A guard on `DATABASE_URL` alone is insufficient: use the CI/non-CI distinction (or an explicit available-service signal) before connecting. To reproduce GitHub's no-database runner, unset `DATABASE_URL` and set `CI=true`; without CI, the dummy placeholder can make SQL tests attempt a refused connection.
