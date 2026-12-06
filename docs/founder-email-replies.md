# Founder application replies

## Current scope

The founder clarified that they need to type replies alongside existing approval
controls and save history against each email, rather than connect a personal
mailbox as a prerequisite. Gmail is their only personal mailbox provider.

The existing founder programme review now contains **Reply & email history**
immediately after approval controls, for business and affiliate applications.
Replies can be associated with an existing email event in that application.
The application conversation option is for messages without a specific email.

Saved drafts are encrypted and versioned. The UI requires saving the draft,
reviewing its recipient, sender and content, then explicitly approving sending.
Any edited content must be saved and reviewed again. Sending does not change
application approval, tier, registration verification or financial records.

The existing programme queue and suppression-aware platform mail sender deliver
approved replies. Sending remains disabled for drafts; replaying the same approval
returns the same queue job. Generic resend is blocked for these replies to avoid
duplicating uncertain sends. A sender change between approval and dispatch blocks
dispatch rather than silently changing the approved identity.

## Boundaries

- This is **platform sending**, not personal Gmail sending.
- A selected email event is an in-app relationship, not a guarantee that Gmail
  groups the outgoing message into a provider conversation.
- The sender adds its existing standard branding and programme dashboard link;
  the send review explains this.
- Incoming Gmail replies are not imported. Other support/complaint inbox sources
  are not yet added.
- Founder MCP tools require separately selected `founder:read`, `founder:draft`
  or `founder:reply` permissions. Product-only grants gain no founder privileges.
  Founder identity is rechecked for tool use and action approval. The applicant
  portal cannot fetch these drafts.
- History is persisted, not browser-only, and the view polls for updated queue
  outcomes. `sent` is labeled **Accepted by sender**, not Delivered.
- No real message was sent and no production publication performed for testing.

## Setup and checks

The additive `prepareProgrammes` startup migration creates the draft table and
index before the API serves routes. Existing mail records are retained.
No new credentials, mailbox connection or DNS changes are required.

Tests cover founder checks, exact application/email linking, encrypted storage,
draft recovery, revision conflicts, immutable queued messages, recipient/sender
changes, duplicate approvals, generic resend prevention, HTML rendered as text,
and persistence/one queued job in temporary PostgreSQL tables.

Run:

    pnpm exec vitest run client/src/__tests__/founder-reply.test.tsx server/__tests__/programme-replies.test.ts server/__tests__/programme-founder-mail.test.ts server/__tests__/programme-schema.test.ts

Frontend and API artifact typechecks also pass. Anonymous Preview captures the
sign-in screen; the signed-in founder layout was not verified in a live browser.

## Founder Command Centre and MCP

Open **Services** in the existing Command Centre. **Connect founder MCP** opens
the existing same-origin OAuth consent in a popup with a same-tab fallback.
No permissions start checked. Callback recovery permits only the original chat
or the exact Command Centre path. External clients retain their own consent
windows; reconnect there to request the new founder scopes.

Three independent permissions are available:

- `founder:read`: application names/statuses and a selected application's saved
  email history, including reply bodies. This shares personal data with the
  chosen assistant; it is not sanitized project-summary sharing.
- `founder:draft`: request approval to save an exact versioned reply draft.
- `founder:reply`: request approval to queue an exact saved reply. Sender,
  recipient, body, subject and revision are frozen for review. A subsequent edit
  fails the older request rather than substituting new content.

Turning on **Use founder services in this chat** routes text through the existing
MCP runner. It does not grant file, shell, surgery, payout or application-decision
permissions. Turn it off for existing build commands. Attachments are not sent
to the service runner.

The selected application's direct reply card is reused in this panel. A saved
draft can also be selected for an MCP send request; its pending approval is
reviewed in the Command Centre or the existing MCP action page. No assistant can
approve its own action. Approvals expire after ten minutes. Existing revocation
invalidates pending execution. Connection replacement does not silently upgrade
external clients.

Founder action arguments and successful outcomes are encrypted before storage
in the existing MCP operation table, avoiding another plaintext copy of email
bodies or recipient addresses. The approval view decrypts only for the owner.
The separate `/founder-inbox` Socket.IO namespace uses the existing `/shell-ws`
transport and session middleware, but **not** shell-key authorization. It sends
refresh metadata only, rechecks device-session revocation and founder identity,
and reads database change indicators so worker/process changes are recoverable.
The UI re-fetches on reconnect and polls every fifteen seconds as a fallback.

Additional checks:

    MCP_TEST_DATABASE_URL="$DATABASE_URL" pnpm exec vitest run server/mcp/mcp.integration.test.ts server/mcp/founder-tools.test.ts server/mcp/founder-socket.test.ts server/mcp/policy.test.ts
    pnpm exec vitest run client/src/components/founder/FounderMcp.test.tsx client/src/pages/mcp.test.tsx

These tests create isolated test data and mock provider execution; they never
send a real message or import Gmail. **Gmail consent/import and production
publication remain separate operations**, not results of passing these checks.
