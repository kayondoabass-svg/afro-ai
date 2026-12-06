# Agent workspace responsive correction

## Scope

The existing `/chat` and `/agent` workspace was corrected in place. No provider,
hosting, authentication system, customer record or database schema was replaced.
This work has not yet been deployed to the live VPS.

## Changes

- One workspace header; the existing sidebar toggle, language and theme controls
  remain available. Other application pages keep their existing global header.
- One primary Publish action (or GitHub export for full-stack projects).
  Code cards retain sandboxed local Preview, Code and Copy without duplicated
  search/publish buttons. Historical versions remain accessible.
- Optional project tools are collapsed by default; opening a saved conversation
  no longer adds a success toast that covers the mobile header.
- Services open in a separate accessible sheet, not above the composer.
  Reading the account does not opt the owner into Services mode.
- Temporary account-read errors get at most two bounded read-only retries and
  plain-language recovery guidance. Mutations, payments and uncertain service
  actions are never automatically replayed.
- Sidebar navigation uses an overlay below 1024px in the Agent workspace.
  Phone chat/preview selection and tablet/laptop split panes remain.
- The composer retains safe-area padding and its visual-viewport height limit.
  Mobile input text is 16px to avoid automatic input-focus zoom; user zoom stays
  enabled. Code-card touch targets were enlarged.
- New saved-version guidance points to the top-bar Publish action.

## Services error

A read-only production investigation found a verification-date column compared
with boolean `true` in MCP access checks. Both queries now use date-presence
semantics. Integration fixtures now match the timestamp storage type and test
that absent verification still blocks access. No data migration is required.

## Evidence

- Workspace TypeScript, legacy TypeScript and the complete VPS build passed.
- 37 isolated PostgreSQL MCP tests passed, including verified/unverified access.
- Focused Agent, generated-code, service-availability, owner-isolation, visual
  activity and chat-route regression tests passed.
- All five opt-in signed-in Chromium journeys passed using the production-built
  frontend and real password/session/ownership implementations with isolated
  PostgreSQL and SQLite storage.
- The Agent journey checked 390×844, 820×1024, 1366×900, 320×640 and 390×420:
  no page overflow, visible composer, usable conversation height, single header,
  single Publish/search action, tablet overlay sidebar and preserved unsent text.
- The same browser journey checked Services failure containment and bounded reads,
  Files, Preview, opening the real publishing dialog and returning to the draft.
- Existing template save/reopen, AI review/apply/save, isolated publish/update/
  read-back and logout journeys still passed.
- Both managed frontend and API workflows are running; API readiness and health
  were checked after restart.
- Screenshots of the signed-in synthetic project are in
  `generated-artifacts/agent-ux/` (ignored generated output).

## Limits

Reduced viewport height simulates keyboard space; this is not physical iOS or
Android keyboard certification. Optional workbench status and the Services outage
are explicit fixtures in the browser test, not live customer-service checks.
AI, CAPTCHA, DNS, mail and object storage use isolated fixtures or are blocked.
No paid request or customer-site publication was made.

The unrestricted full-suite attempt exceeded its five-minute command budget and
produced no final result. It is not reported as passing. The focused tests and
the complete signed-in browser file have final passing results.
