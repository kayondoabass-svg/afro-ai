---
name: MCP product scope
description: Standing user requirement for AI discoverability across the product suite
---
As we build, remember the AI-discoverable MCP requirement and apply it to all our products: domains, chatbot, emails, web and app designs, and USSD builder.
The user expects the future to be about agents and wants AI agents to discover and automatically use the platform.

**Why:** The user explicitly asked to remember this requirement and apply it across these products.

**How to apply:** Include MCP discovery and integration when scoping these products. Do not equate saving this requirement with implementing MCP; report actual implementation separately.

## Current launch scope

Focus the current MCP rollout only on Afro Auth, chatbots and USSD. Standalone
email, domain and website/app-building MCP tools are outside this launch.

**Why:** The user narrowed the launch to these three products and asked to review
the plan before implementation.

**How to apply:** Keep the broader agent-discoverability vision, but do not add
other product tool sets to this rollout. Preserve existing infrastructure and
operational dependencies such as Auth verification emails.

## Research and review completeness

Read the user's supplied MCP research and account for its recommendations
explicitly. When asked for all proposed code, do not substitute a read-only
foundation for the complete Auth, chatbot and USSD integration.

**Why:** The user repeatedly said their research and required capabilities were
being ignored, and rejected empty promises.

**How to apply:** Distinguish useful recommendations from incompatible or unsafe
sample code. State what is proposed, implemented, tested and deployed separately;
do not label a partial draft as the full deliverable.

Do not call MCP active or complete from deployed code, public discovery responses,
unauthenticated challenges or isolated tests alone.

**Why:** The user challenged a completion claim because customers still had no
usable MCP connection; the release checks had not exercised live consent.

**How to apply:** Require an authorized verified-account consent flow followed by
a harmless authenticated tool call before claiming live usability. Keep session
and owner approvals intact, never mint production sessions to bypass this check,
and state the missing verification plainly when no test account is available.