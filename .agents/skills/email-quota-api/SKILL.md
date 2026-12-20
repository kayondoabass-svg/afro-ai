---
name: email-quota-api
description: Use when building transactional email sending, HTML/text email templates, domain verification (DKIM/SPF/DMARC), rate-limit handling, or quota tracking with the Afro Email API.
---

# Afro Email API & Quota Conventions

## Core Rules
1. **Server-side sending only:** Call `POST /api/email-api/send` (or versioned `/api/v1/email/send`) strictly from backend code using `Authorization: Bearer sk_live_...`. Never embed Email API keys in frontend JavaScript.
2. **Respect rate limits & no blind retries:** The Email API enforces per-minute rate limits (`60 req/min`, returning `429` / `EMAIL_RATE_LIMIT`) and plan quotas. Never auto-retry ambiguous `202` accepted responses or rate-limited requests in a tight loop — surface a clear status and use idempotency where needed.
3. **Verified sending domains & DNS hygiene:** Send from a verified domain configured in `/email-api` with DKIM, SPF, and DMARC records. Preserve existing mailbox MX/SPF records and never create duplicate SPF TXT records.
4. **Honor bounce & complaint suppressions:** Never resend to hard-bounced or complained recipients (automatically suppressed via `/api/ses/sns`). Always include both sanitized HTML and plain-text bodies.
5. **Safe templates:** Escape all user-supplied variables before interpolating into HTML email templates to prevent HTML injection or broken layouts.

## Verification Checklist
- [ ] Email API keys are read from server environment variables only.
- [ ] Both HTML and plain-text bodies are provided with escaped user values.
- [ ] Rate-limit (`429`) and quota errors show human-readable recovery messages without duplicate sends.
