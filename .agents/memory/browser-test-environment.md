---
name: Browser testing environment
description: Limits and verification evidence for local Chromium testing when the testing worker is unavailable
---
This project's testing-worker callback has rejected the documented testing
configuration. An installed Chromium can still exercise anonymous journeys
through its local debugging interface. Its initial targets can include
background extension pages, not just the visible application.

**Why:** A debugging connection can succeed while controlling an extension
instead of the app, giving misleading timeouts and no application errors.

**How to apply:** Verify the target's type and URL before interpreting browser
results. Distinguish anonymous browser evidence from mocked owner-bound service
tests; neither proves a signed-in production journey. Do not introduce an
authentication bypass to close that evidence gap.
