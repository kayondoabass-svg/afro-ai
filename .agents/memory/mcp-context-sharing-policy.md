---
name: MCP context sharing policy
description: Owner's boundaries for optional project context shared with connected assistants
---

MCP context sharing must contain only a minimal owner-approved project summary and non-sensitive setup parameters, never raw chat logs, session tokens, passwords or API keys.

**Why:** The user explicitly required sanitized summaries rather than importing the draft's claimed external memory-sharing behavior.

**How to apply:** Keep sharing opt-in and let the owner view, edit or disable it from /mcp. Review specification, fields and controls before implementation. Extend the existing working MCP incrementally; do not overwrite it with generated server code.

Keep setup within existing flows with proper, smooth UX, and tell the user if founder-dashboard adjustments are needed.

**Why:** The user explicitly emphasized integration with existing setups and requested notice of founder-dashboard changes.

**How to apply:** Avoid a separate setup wizard or dashboard for context sharing. Distinguish the founder's personal context controls from platform operations; explain proposed founder changes before implementing them.

Keep the approved snapshot separate from the working draft, with explicit Needs review differences. Scope popup-and-return recovery strictly to Afro AI's own flow; external clients need retry/re-consent guidance.

**Why:** The user explicitly highlighted versioned approval behavior and external versus first-party OAuth as requirements before coding.

**How to apply:** Do not mutate approved content with edits or reuse first-party window handlers for external providers. The reviewed specification defines when saved edits pause reads and how reapproval resumes them.

The Founder Command Centre is intended to manage and improve Afro AI itself with owner-approved actions, not just the founder's selected customer-product projects. The user also wants support/complaint email replies and business/affiliate application handling there.

**Why:** The user confirmed this broader founder purpose and explicitly requested email replies alongside existing infrastructure.

**How to apply:** Plan dedicated, narrowly scoped founder operations and reuse existing product, programme, mail and approval services. Do not mistake product MCP integration for complete founder-platform access.

For email replies, the user clarified that existing in-app email records need a typing/reply area near approval controls and history for that particular email. Gmail is the only personal mailbox provider they use; a new mailbox connection is not a prerequisite for replying through existing platform mail.

**Why:** The user corrected a proposed mailbox-onboarding dependency and explicitly requested the reply experience within the existing flow.

**How to apply:** Extend existing records and preserve linked reply history first. Distinguish platform-sent replies from personal Gmail sending, inbound Gmail synchronization and actual provider conversation threading.

Founder email access and project context sharing require separate consent descriptions. Email history can contain personal message content and recipient addresses; it must never be described as sanitized project-summary sharing.

**Why:** The founder requested operational email access while retaining the earlier minimal-summary-only context-sharing policy. Treating these as the same permission would misrepresent what an external assistant receives.

**How to apply:** Explain exactly which email data the selected founder permission shares. Keep personal Gmail consent separate and never infer Gmail access from a platform reply approval.
