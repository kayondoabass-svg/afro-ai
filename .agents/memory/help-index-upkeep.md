---
name: Help index upkeep
description: User wants new customer-facing developments added to the indexed help content, starting late December 2026.
---
When shipping customer-facing changes, add them to the "What's new" product guide (and fix FAQ lines they make stale), then have the user re-run the platform docs indexer on the VPS after deploying.

**Why:** deploy does not re-index, so the in-app assistant keeps answering from old help text.

**How to apply:** only customer-visible, verified behaviour; never founder-only or infrastructure work, because the content is public.
