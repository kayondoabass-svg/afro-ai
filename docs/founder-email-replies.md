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
- Founder MCP inbox tools, Command Centre inbox controls and new Socket.IO inbox
  notifications have not been implemented by this focused change.
- Drafts and replies are founder-only; users cannot fetch them via public MCP or
  the applicant portal. Existing programme email-event metadata is unchanged.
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
