# Owner-approved MCP project context

Status: specification for review, not implemented or published.

This document defines a proposed optional extension to the existing MCP setup.
It does not authorize backend changes, database migrations, or publication.

## 1. Product boundaries

- Share only a minimal, owner-approved project summary per connection.
- Sharing is off by default for new and existing connections.
- No raw chat history, external assistant memory imports, customer records,
  private knowledge, credentials, or assistant-written memory.
- Preserve existing OAuth, tools, billing approvals, and normal chat.
- The founder manages personal context at `/mcp` under their own identity.

## 2. Outbound data contract

Reject unknown fields; limit the complete UTF-8 payload to 8 KiB and ten projects.

| Field | Rule |
| --- | --- |
| `schemaVersion` | Server-defined version |
| `revision` | Opaque approved revision, not an account/session identifier |
| `approvedAt` | Server-recorded timestamp |
| `projects[].product` | `auth`, `chatbots`, or `ussd` |
| `projects[].projectId` | A currently owned project already granted to this assistant |
| `projects[].label` | Owner-reviewed plain text, up to 80 characters |
| `projects[].purpose` | Optional owner-written plain text, up to 240 characters |
| `projects[].setup` | Only selected, approved product-specific fields below |
| `preferredProject` | Optional reference within this approved project set |
| `preferences.language` | Optional supported language code |
| `preferences.answerStyle` | Optional `concise`, `standard`, or `detailed` |

Setup allowlist:
- Auth: `websiteOwnershipVerified`, `allowedOriginsConfigured`,
  `activeKeyConfigured` booleans.
- Chatbots: `knowledgeConfigured` boolean; never knowledge content.
- USSD: `menuConfigured` boolean and `testMode` of `simulated` or
  `gateway-configured`. Configured does not prove live telecom readiness.

Exclude emails, account/connection IDs, balances, subscriptions, customer
records, domains/URLs, files, arbitrary configuration, secrets, tokens and headers.
Reject detected secret-shaped text before storage and again before output;
never silently retain an original behind a redacted preview. Plain-text content
remains untrusted data, not executable instructions or permission.

## 3. Existing setup integration

New connection: use the current consent screen with an optional collapsed
**Share project context** section, off by default. It never blocks ordinary setup.

Existing connection: add **Review context** within its existing Connected
assistants card. Do not add a navigation item, a second login, or another dashboard.

Use a desktop side panel and mobile full-height sheet:
1. **Choose details:** unchecked projects and setup fields within current grants;
   optional purpose and preference editors.
2. **Review:** human-readable summary and the complete structured outbound
   payload, with version and assistant callback host.
3. **Approve:** explicit confirmation for that exact version and connection.

Use a sticky primary action, keyboard focus containment/restoration, accessible
labels, adequate touch targets, and back/close controls. Preserve drafts between
steps and warn before discarding unsaved edits.

Saving a draft never enables sharing. Show distinct **Unsaved changes**,
**Draft saved**, **Sharing**, **Paused**, and **Needs review** states.
Show success only after the server acknowledges it.

Missing `context:read` requires explicit incremental OAuth consent; never add it
through refresh tokens. Preserve drafts using an opaque server-side reference,
not context or tokens in URLs. Preserve existing grants until any explicitly
approved replacement succeeds.

Reuse Afro AI chat's popup-and-return flow. External hosts control their own
OAuth windows; do not promise a popup for every provider. Supply a safe return
link when automatic return/closure is unavailable. Recover from popup blocking,
cancelled login, expired requests, conflicts and connectivity loss inline.

## 4. Lifecycle and authorization

States: off, draft, approved-and-sharing, paused, needs-review, deleted.

- Editing creates a draft and suspends sharing until reviewed again.
- Pause stops new context reads after the save commits; no second modal needed.
- Resume requires a fresh review and explicit approval.
- Delete confirms removal of stored draft and approved content.
- Revoke assistant remains a separate whole-connection action.
- Relevant project configuration changes require a diff and reapproval.
  Changes never silently expand an approved snapshot.
- Removing access, ownership loss, deletion, expiry and revocation block reads.
- Other MCP tools remain available according to their existing permissions.

Each context read must revalidate the bearer grant, current owner, connection,
`context:read`, product read scopes, exact resource IDs, ownership, expiry,
sharing state and approved version. Never trust client-supplied owner IDs.
Check policy atomically with lifecycle transitions; fail closed on unavailable
storage. A request already authorized/in flight cannot be recalled.

## 5. Data flow and implementation boundary

Owner opens connection → server loads current permitted projects → owner selects
allowed fields → server validates a private draft → owner reviews exact payload
and grants context permission → server atomically approves that version →
assistant explicitly calls a read-only summary tool → server revalidates and
returns only the approved payload with `private, no-store` caching.

Prefer `context_get_summary` for the first release. An optional MCP resource
must use the same authorization path and be justified by real client testing.
MCP resources/prompts are protocol methods, not new `/mcp/resources` HTTP routes;
do not claim hosts automatically fetch them or supply memory headers.

Extend existing code incrementally behind an off-by-default feature gate.
No replacement server, new database provider, or unapproved write permissions.

## 6. Storage and retention

Keep one per-connection structured draft/approved record with revision, state,
owner association and timestamps; do not accumulate historical summary text.
Delete active content when the owner deletes it or its connection expires or
is revoked. Lifecycle cleanup needs a bounded schedule in addition to read-time
denial; recommend no more than 24 hours for automatic expired-record cleanup.

Audit metadata only: revision/identifiers, timestamp and allowed/denied outcome.
Proposed audit retention: 30 days, pending owner approval. Do not log context
content, headers, tokens or raw request arguments.

Deletion stops future access, not data already retained by an external provider.
Before release, disclose actual backup retention; do not promise immediate
backup erasure. Any policy change is an explicit review decision.

## 7. Founder dashboard

No founder adjustment is needed for personal setup. A separately approved
operational addition could extend existing founder operations with aggregate
sharing/paused/error counts and a context-only emergency stop.

Never provide customer summary browsing, impersonated approvals, auto-enablement
or ownership bypass. The emergency stop must preserve ordinary MCP connections,
explain its impact, require confirmation, and create only a metadata audit.

## 8. Review and release gates

The specification and proposed limits/retention must be accepted before coding.
Implementation, when separately approved, must pass:
- Off/default/no-scope denial and unchanged legacy OAuth/tool behavior.
- Cross-owner/account-switch and cross-connection isolation.
- Refresh not broadening permissions; expiry/revoke/pause/delete denial.
- Stale draft/approval conflicts, ownership changes and configuration diffs.
- Secret rejection, unknown fields, byte limits and cache isolation.
- Desktop/mobile accessibility, back/close/draft recovery and all error states.
- Dedicated isolated database tests; no production writes or paid test calls.
- Real read-only client testing before provider compatibility claims.

Preview acceptance and explicit production publishing approval remain separate
from specification approval.
