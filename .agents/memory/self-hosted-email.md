---
name: Self-hosted email plan
description: User plans to replace Resend with their own mail server; read before changing how mail is sent
---

The user uses Resend now and wants to self-host email within a few weeks (stated late December 2026).

**Why:** mail features must not deepen the Resend dependency.

**How to apply:** send through the shared provider layer (sign-in service through its mail transport), not direct Resend calls. See docs/self-hosted-email.md. DigitalOcean blocks outbound 25/465/587, so the mail server needs another host that opens port 25. Customer sending domains still depend on Resend.
