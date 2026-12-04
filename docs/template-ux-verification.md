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
| Signed-in save/reopen/My Apps journey | No authorized browser test session available | Not verified |
| Authenticated AI suggestion and form connection journey | No authorized browser test session available | Not verified |
| Actual isolated publish/update/read-back journey | No authorized browser test session available | Not verified |
| Production release | Not requested in this cleanup turn | Not performed |

The final focused regression pass ran **122 tests in 9 files**:

```sh
pnpm exec vitest run \
  client/src/pages/template-builder.test.tsx \
  client/src/components/template-form-select.test.tsx \
  client/src/__tests__/templates.test.tsx \
  client/src/lib/template-workflow.test.ts \
  client/src/hooks/use-unsaved-guard.test.ts \
  server/site-harness/harness.test.ts \
  server/site-harness/routes.test.ts \
  server/site-harness/proposal.test.ts \
  server/site-harness/import.test.ts

node scripts/test-template-browser.mjs
```

## Remaining release gate

Complete the signed-in checklist with a dedicated, authorized test identity
and isolated non-delivering fixtures. Verify Save -> reload -> My Apps ->
reopen, named form selection, manual/AI review boundaries, and publishing
confirmation/read-back without modifying a customer site or spending money
on real AI jobs.

The managed browser-testing service rejected its documented test configuration;
the installed Chromium was used for the public journey instead. Neither that
anonymous journey nor mocked component/service tests establish authenticated
end-to-end success. Authentication was not bypassed.

## Preservation

Changes for this cleanup are frontend presentation, a read-only consumer of
the existing Forms API, regression tests, the public browser script and this
report. No backend routes, database schemas, secret values, payment rules,
provider routing, infrastructure configuration or customer records were
modified. This is a source-scope statement, not a production data inventory.
