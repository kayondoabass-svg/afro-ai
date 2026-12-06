---
name: Migration install parity
description: Why frontend preview success alone does not establish a safe package-layout migration.
---

## Verify the production build configuration

Artifact preview and the legacy VPS build can use different Vite configurations.
Shared workspace hooks must resolve the same React and query context as the app
in both configurations and in Vitest.

**Why:** A passing artifact browser journey did not catch a production-only
duplicate query context; the real production page rendered its error boundary.
The same workspace split also caused a test to report a missing QueryClient
despite already having a real QueryClientProvider.

**How to apply:** Exercise the actual production-built frontend, not just the
development server. Capture React console errors as well as uncaught exceptions,
since an error boundary can consume the latter. Keep singleton resolution
consistent in the test runner too; do not add fake markup, mock away the hooks,
or nest extra providers to conceal a duplicate context.

Matching an ORM version is not enough: shared schemas and database consumers
must also resolve the same driver peer context.

**Why:** Identical ORM versions installed against different PostgreSQL peers
produced incompatible column/table types and hundreds of cascading errors.
Linked workspace packages did not automatically inherit the host's driver.

**How to apply:** Check the real resolved dependency paths, not just version
strings. Keep the shared schema's driver context explicit and compatible with
its consumers. Never migrate or replace a database to solve a type mismatch.

Keep Afro AI's React 18 type context separate from KEYO's React 19 context.

**Why:** Hoisted declaration packages can make valid React 18 components appear
incompatible even when their runtime dependency is unchanged.

**How to apply:** Scope declaration resolution to the product being checked;
do not globally force every artifact to one React version. Use clean-runner
verification in addition to the local checker.

# Deployment runner transitions

Run the new deployment script when changing package managers, without advancing
the production checkout before it records the previous revision.

**Why:** A running Bash script keeps its old implementation after `git pull`;
an npm-era runner can pull pnpm sources and still execute `npm ci`. Pulling
before starting the new runner can instead hide the dependency change.

**How to apply:** Fetch the authorized revision, extract its deployment script
to a temporary file, and run that script against the unchanged checkout. Verify
the fetched revision first and retain normal locking, health and rollback checks.

Do not equate a running service with uninterrupted static-page availability
during an in-place production build.

**Why:** Rebuilding the live distribution can temporarily remove files that the
old process still serves, even while its health endpoint remains successful.

**How to apply:** Verify public static routes after promotion and distinguish
rollback protection from zero-downtime deployment. Uninterrupted delivery
requires building separately and atomically promoting the complete output.

Check a clean dependency install, backend cold start and the full legacy release
pipeline before accepting a package-layout migration.

**Why:** npm hoisting concealed undeclared direct imports, and compatibility
symlinks resolved differently in the dev server, TypeScript and production
bundler. A correctly rendered frontend did not establish backend/build parity.

**How to apply:** retain existing dependency versions, declare formerly implicit
imports, and exercise server startup, production bundling and source exports
separately. Do not infer all three from a working Vite preview.

Preserve the migrated workspace's existing environment and lifecycle
configuration when adding artifacts or recovering a preview.

**Why:** A legacy configuration replacement restored a working preview but
dropped the production payment mode, database identity and merge setup.
Preview success did not reveal these regressions.

**How to apply:** Compare against the pre-recovery workspace configuration,
make additive artifact changes only, and verify production non-secret settings
and merge setup through the supported configuration tools before completion.

Inventory custom WebSocket/Socket.IO transport paths separately from Express
routes, and verify an actual gateway upgrade with the browser's real origin.
**Why:** route inventories and isolated transport tests can both pass while a
custom transport path is still sent to the SPA instead of its API handler.

Worker-backed development utilities need startup verification after any
working-directory change, even when their imports and production build pass.

**Why:** A development logging transport inherited a relative tsx configuration
after the legacy workspace runner changed directories. Its worker crashed the
otherwise listening API; the production logger did not use that transport.

**How to apply:** Exercise the managed development entry point as well as the
production bundle before adding worker-backed logging or tooling. Check inherited
loader configuration and avoid importing an unused transport just for diagnostics.
Resolve loader configuration absolutely before starting the loader whenever a
legacy runner changes directories; correct package-relative config paths can
still become invalid in inherited worker environments.

Publishing may run language-specific installers for enabled Replit modules
before any application build. A successful pnpm install and JavaScript release
build do not verify that Python dependency installation will succeed.

**Why:** Publishing invoked `uv sync` for this mixed-runtime workspace and stopped
because the root Python project manifest was absent. Python also supports the
backup restoration utility, so removing the runtime to skip installation would
have discarded a legitimate maintenance dependency.

**How to apply:** Keep root Python metadata compatible with the enabled runtime,
preserve existing declared dependencies, and validate uv resolution as well as
the Node build. Do not claim a publishing retry succeeded from local checks.
