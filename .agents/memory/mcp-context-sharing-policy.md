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
