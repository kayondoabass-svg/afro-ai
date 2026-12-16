---
name: Day-one client UX over sample patches
description: Solve root UX problems for all first-time customers rather than patching only the specific example repo or screenshot provided
---

Every fix must be designed for first-time client retention across all real-world users, not just the specific sample repository, prompt, or screenshot used to report the bug.

**Why:** The user explicitly called out that fixing only the specific example they tested (such as one folder name or one repo) fails real clients on Day 1 and causes churn.

**How to apply:** Whenever a bug is reported via a screenshot or sample repo, generalize the root cause across all client stacks and workflows (e.g. non-technical creators, Lovable/Bolt/Next.js/monorepo users, clear onboarding copy, zero dead-end errors, and discoverable next steps) before proposing or writing the fix.
