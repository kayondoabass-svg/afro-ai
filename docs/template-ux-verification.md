# Template editor UX cleanup and verification

## Scope

Improved the existing 21-template journey without replacing the JSON manifest,
HTML/CSS renderer, project storage, authentication, assets, publishing service
or infrastructure. No production deployment was performed for this cleanup.

## Implemented

- Bare `/template-builder` uses the existing template library, not a second
  catalogue or empty preview. Recoverable drafts and old starter/site links
  retain their original editor behavior.
- Template previews have one starting action. Optional AI suggestions remain
  inside the same saved project rather than starting an unrelated chat.
- The editor emphasizes project name, truthful save status, Save and Publish.
  Downloads and imports are retained in an accessible More options menu.
  An empty library entry also supports restoring a downloaded draft.
- Mobile Edit/Preview tabs replace vertically stacked editor and preview
  panels. The phone-width preview is constrained to its available space.
- Numeric Form ID entry is replaced by an account-scoped list of active forms
  selected by name. Loading, retry, empty, malformed-response, signed-out,
  paused and missing-selection states are explicit. Existing selections are
  never silently discarded. Server ownership validation remains unchanged.
- Technical shortcuts, saved projects and service-setup explanations remain
  available without dominating the initial editor.

## Verification results

| Check | Evidence | Result |
| --- | --- | --- |
| All 21 starter actions | Template catalogue component tests | Passed |
| All 21 render without providers/external fonts | Renderer/proposal tests | Passed |
| Create/retry without duplicate project creation | Import and editor tests using isolated fixtures | Passed |
| Save races, failed saves, recovery and conflicts | Editor/service tests using isolated fixtures | Passed |
| Account and asset isolation | Editor, picker, route and service tests | Passed |
| Named forms, unavailable selections, retry and account changes | Form-picker tests | Passed |
| Manual/AI continuity, review-before-apply and stale output | Editor and proposal tests with mocked providers | Passed |
| Provider out of credit leaves manual work available | Editor/proposal tests with mocked failure | Passed |
| Unsaved publishing blocked; exact saved source/revision sent | Editor tests with mocked publisher | Passed |
| Publishing success versus failure/missing confirmation | Editor tests with mocked event streams | Passed |
| Navigation guard behavior | Existing navigation-guard unit tests | Passed |
| Public select/edit/reload/export journey | Installed Chromium against running development app | Passed |
| Mobile panels, phone preview and no page overflow | Installed Chromium at mobile and desktop sizes | Passed |
| Public manual editing with provider hosts blocked | Browser run: zero model endpoint requests, no uncaught errors | Passed |
| Mobile editor and desktop restored-draft layout | Preview screenshots | Reviewed |
| Frontend and legacy TypeScript checks | Package typecheck and `pnpm run check` | Passed |
| Existing complete production build | `pnpm exec tsx script/build.ts` | Passed, existing size warnings |
| Signed-in save/reopen/My Apps journey | Disposable Chromium against the production build, real Worker login/session bridge and isolated PostgreSQL/SQLite storage | Passed |
| Owned active form selection and persistence | Same signed-in browser journey; another account's form and paused forms excluded | Passed |
| Cross-account source/export access and session revocation | Second fixture account logged in normally; unauthorized reads/exports rejected; logout removed access | Passed |
| Authenticated AI review journey | Component/proposal evidence exists; signed-in browser journey not yet extended to AI | Not verified in browser |
| Actual isolated publish/update/read-back journey | Publisher component evidence exists; real publisher not mounted in the isolated test process | Not verified |
| Production release | Not requested in this cleanup turn | Not performed |

The final focused regression pass ran **128 tests in 10 files**. The opt-in
authenticated browser suite passed separately against the complete production
build, with no uncaught errors. Server-side outbound services were blocked
apart from the explicit local CAPTCHA-verifier fixture; browser third-party
requests were intercepted rather than sent:

```sh
pnpm exec vitest run \
  client/src/pages/template-builder.test.tsx \
  client/src/components/template-form-select.test.tsx \
  client/src/__tests__/templates.test.tsx \
  client/src/lib/template-workflow.test.ts \
  client/src/lib/template-builder.test.ts \
  client/src/hooks/use-unsaved-guard.test.ts \
  server/site-harness/harness.test.ts \
  server/site-harness/routes.test.ts \
  server/site-harness/proposal.test.ts \
  server/site-harness/import.test.ts

node scripts/test-template-browser.mjs

# Build current source before verifying the production bundle:
pnpm exec tsx script/build.ts
AFRO_ISOLATED_BROWSER_TEST=1 pnpm exec vitest run scripts/template-auth-browser.test.ts
```

## Isolated test sign-in

Preview does not currently mount the Cloudflare authentication Worker and
does not have its session-verification secret. Device-session checks normally
target the live authentication database. Supplying credentials alone would
therefore not make Preview sign-in work, and copying production signing
credentials into Preview was deliberately avoided.

The opt-in test process instead:

- Creates random fixture credentials in memory and real password hashes.
  No customer account, password, session cookie or live signing key is used.
- Runs the existing Worker login/password/session code and Express session
  bridge/authorization middleware. It never injects an authenticated user or
  accepts a test-owner header.
- Binds auth and file-storage D1 calls to separate temporary SQLite databases,
  using the existing schema/migrations and real file-command triggers.
- Uses real Drizzle storage against new empty PostgreSQL fixture tables in a
  random test-only schema. Its search path excludes public tables and its
  sequences are independent. No customer rows are copied.
- Uses explicit CAPTCHA provider fixtures in both the browser and verifier.
  This does **not** certify live Turnstile, OAuth, mail or platform deployment.
- Serves the built application on a private loopback-only ephemeral test
  listener, not a replacement application workflow.
- Blocks outbound services and unmounted APIs rather than forwarding them
  to production; no real DNS, publishing, object storage, email or paid AI runs.
- Removes its PostgreSQL schema, SQLite databases, browser profile and sessions
  on normal completion/failure. An abruptly terminated process may need
  operator cleanup of its uniquely named test schema.

Requires development `DATABASE_URL`, installed Chromium and `sqlite3`. It is
skipped unless explicitly enabled and refuses deployed/production mode and CI.
Normal Preview authentication and all production auth configuration are
unchanged. This is repeatable automated test access, not a permanent shared
test account for users to sign into.

This browser run found and fixed two real issues: generated README metadata
failed the file validator, and optional-field insertion order falsely marked
a confirmed save as unsaved. Service tests now retain the real file validator;
manifest comparison preserves values and array ordering without depending on
object-key order.

## Remaining release gate

Complete the signed-in AI review and isolated publisher/update/read-back
journeys without modifying customer sites or spending on real jobs. The
authenticated suite currently proves manual editing, save/reopen, named form
ownership and access/session isolation, not those remaining journeys.

The managed browser-testing service rejected its documented test configuration;
the installed Chromium was used for public and isolated authenticated journeys
instead. Anonymous/mocked tests alone do not establish signed-in success.
The authenticated suite verifies real password/session handling with explicit
isolated infrastructure and CAPTCHA fixtures, not signed-in production.

## Preservation

Changes are frontend presentation, a read-only consumer of the existing Forms
API, manifest-value comparison, one generated-file metadata correction in the
existing template service, regression tests and browser test support.
Persistent schemas, backend API contracts, authentication code/configuration,
payment rules, provider routing, infrastructure and customer records were not
changed. Temporary test schemas were created and removed during verification.
This is a source/test-scope statement, not a production data inventory.
