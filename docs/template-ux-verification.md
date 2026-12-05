# Template editor UX cleanup and verification

## Scope

Improved the existing 21-template journey without replacing the JSON manifest,
HTML/CSS renderer, project storage, authentication, assets, publishing service
or infrastructure. No production deployment was performed for this cleanup.

## Distinct design versions

The existing library still contains 21 starters and uses the same validated
JSON document, editor, project storage and HTML/CSS delivery path. Each starter
now has an explicitly selected structural combination, rather than cycling
colours by its position in the list.

In **Style**, owners can apply five curated designs or adjust:

- Introduction: text-led, split story, centered welcome or image-led poster.
- Highlights: cards, list, grid, bento or numbered editorial rows.
- Gallery: grid, mosaic or a keyboard-scrollable strip.
- Contact: stacked, split or a colour banner.
- Footer: simple, columns or a large-name statement.

These controls change validated settings, not customer text, photographs,
articles, form selection or section order. Applying a design clears an old
custom accent so the selected palette takes effect. Colours, local fonts and
the existing header controls remain editable. These changes use no AI calls.

The four new layout/style fields are optional and have no parsing defaults.
An exact pre-change HTML fixture confirms that an older saved site remains
unchanged until the owner explicitly selects a new design/layout. Choosing
only a new bento/editorial layout or statement footer also works on an older
document. No database migration is needed.

Browser checks cover all 21 complete pages, including configured form panels,
at 1440, 390 and 320 pixels. They check full-page stacking and content width,
not just absence of overflow; visual review caught and corrected a hero class
also affecting the body. Desktop restaurant, phone portfolio and the real
editor Style controls were visually inspected. Built-in artwork remains
labelled illustration, not customer photography.

The canvas comparison uses snapshots from the actual renderer, not separately
invented mockups. `scripts/snapshot-template-designs.ts` refreshes the three
new examples; its `--baseline` capture refuses to overwrite the old reference.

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
| Signed-in AI suggestion review | Isolated Chromium login, stale-revision refusal, protected-form refusal, review/reject, apply, then explicit save; provider fixture only | Passed |
| Isolated publish, update and read-back | Signed-in Chromium with the existing publisher route, isolated PostgreSQL, DNS/email fixtures and R2 disabled; checks saved-source enforcement, same-address update, version snapshot, project status and My Apps | Passed |
| Logout revokes the signed-in session | Same isolated browser; protected API returns 401 after logout | Passed |
| Production release | Not requested in this cleanup turn | Not performed |

The existing focused regression checks ran **179 tests in 12 files**. The
extended opt-in authenticated browser suite passed **4 tests**, including the
AI review and publisher/update read-back journeys. The targeted editor checks
passed **26 tests**, the API server typecheck passed, and the complete build
passed. Server-side outbound services were blocked apart from the explicit
local CAPTCHA-verifier fixture; AI, DNS, email and object storage used
non-delivering fixtures or were disabled. Browser third-party requests were
intercepted rather than sent:

```sh
pnpm exec vitest run \
  client/src/pages/template-builder.test.tsx \
  client/src/components/template-form-select.test.tsx \
  client/src/components/template-design-controls.test.tsx \
  client/src/__tests__/templates.test.tsx \
  client/src/lib/template-workflow.test.ts \
  client/src/lib/template-builder.test.ts \
  client/src/hooks/use-unsaved-guard.test.ts \
  server/site-harness/harness.test.ts \
  server/site-harness/designs.test.ts \
  server/site-harness/routes.test.ts \
  server/site-harness/proposal.test.ts \
  server/site-harness/import.test.ts

node scripts/test-template-browser.mjs
AFRO_TEMPLATE_DESIGN_BROWSER=1 pnpm exec vitest run scripts/template-design-browser.test.ts

# Build current source before verifying the production bundle:
pnpm exec tsx script/build.ts
AFRO_ISOLATED_BROWSER_TEST=1 pnpm exec vitest run scripts/template-auth-browser.test.ts
```

The additional renderer browser suite passed both tests, covering all 21
templates at three widths and checking distinct hero geometry without external
services. The signed-in suite selected a design and custom hero layout, saved
them with the owned form, checked stored HTML, reloaded and reopened the same
project from My Apps, reviewed an AI proposal without auto-applying it,
explicitly saved the accepted change, and published/updated the saved source
through the existing publisher against isolated side-effect fixtures. The
public journey exported HTML and restored a local draft without model requests.
These are development/isolated results, not certification of the live
production site.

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
  to production. The publisher route runs against the isolated database, but
  DNS/email use fixtures, object storage is disabled, and AI uses a fixture;
  no customer site is published and no paid provider is contacted.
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

## Verification boundary

The signed-in AI and isolated publish/update/read-back journeys are verified
in the development test harness. Live production authentication, DNS, email,
object storage and public hosting were not exercised; no production release
was performed.

The managed browser-testing service rejected its documented test configuration;
the installed Chromium was used for public and isolated authenticated journeys
instead. Anonymous/mocked tests alone do not establish signed-in success.
The authenticated suite verifies real password/session handling with explicit
isolated infrastructure and CAPTCHA fixtures, not signed-in production.

## Preservation

Changes are frontend presentation, optional validated template settings and
bounded rendering variations, a read-only consumer of the existing Forms
API, manifest-value comparison, one generated-file metadata correction in the
existing template service, regression tests and browser test support.
Persistent schemas, backend API contracts, authentication code/configuration,
payment rules, provider routing, infrastructure and customer records were not
changed. Temporary test schemas were created and removed during verification.
This is a source/test-scope statement, not a production data inventory.
