---
name: ussd-flows
description: Use when designing, building, or debugging USSD menus, telco webhook callbacks, mobile session state machines, or text-based interactive flows. Do not use for standard web pages.
---

# USSD Flow Conventions

## Core Rules
1. **Respect screen limits:** Keep every menu screen short, scannable, and under **160–182 characters** including line breaks so it never truncates on basic phones.
2. **Clear session prefixes:** Follow the gateway's exact response convention (e.g., `CON ` to continue the session and `END ` to terminate). Never leave a session hanging.
3. **Stateless-safe routing:** Parse the session input path (e.g., `1*2*3`) or look up session state by `sessionId` deterministically. Handle empty initial requests cleanly.
4. **Always offer navigation:** Include `0. Back` or `00. Main Menu` on sub-menus, and gracefully handle invalid input by re-prompting the current screen with a short hint.
5. **Fast response times:** Keep USSD handlers fast and lightweight; defer slow external calls (emails, webhooks, heavy DB writes) to async jobs so the telco does not time out.

## Verification Checklist
- [ ] Root menu, sub-menus, back/exit paths, and invalid inputs are all handled.
- [ ] Every screen fits comfortably within character limits.
- [ ] Every terminal step closes the session cleanly with `END`.
