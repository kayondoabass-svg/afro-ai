---
name: afro-ux-polish
description: Always apply when building or updating any user-facing UI, page, form, dashboard, or interactive flow in Afro AI. Enforces loading states, empty states, human-readable errors, mobile responsiveness, and clear next actions.
---

# Afro AI UX Polish Standards

## Core Rules
1. **Zero dead ends:** Every async view must handle 4 states: *loading* (skeleton or spinner), *empty* (helpful message + primary CTA), *error* (plain-language message + retry button), and *success*.
2. **Human errors only:** Never display raw JSON, HTTP codes alone, or stack traces to end users. Log technical details internally and show actionable recovery text.
3. **Mobile-first layout:** Ensure layouts, tables, modals, and buttons work cleanly on small screens (360px+) with tap targets of at least 44px height.
4. **Prevent double actions:** Disable submit buttons and show progress feedback immediately while a request is in flight.
5. **Visual hierarchy & contrast:** One clear primary action per screen/section. Maintain readable contrast and consistent spacing without crowding too many options at once.

## Verification Checklist
- [ ] Loading, empty, and error states are explicitly rendered and testable.
- [ ] Forms validate clearly inline and preserve user input on error.
- [ ] No horizontal overflow or clipped buttons on mobile viewports.
- [ ] Destructive actions (delete, revoke, overwrite) require confirmation.
