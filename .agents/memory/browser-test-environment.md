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

## Dedicated authentication testing

Do not copy live platform signing credentials into Preview just to obtain
browser evidence. Account credentials alone are insufficient when the Worker
route, session verification and device-session storage are not all connected.

**Why:** Preview can serve the SPA at the Worker endpoint while the backend's
device-session implementation still targets live authentication storage.
A login form rendering is not proof that its full sign-in path is available.

**How to apply:** Use the real password/session/ownership implementations with
explicitly isolated infrastructure bindings, temporary users and no outbound
delivery. Label CAPTCHA/provider fixtures and remaining untested boundaries.
Persistence doubles must retain real validation and SQL result semantics;
permissive mocks are not evidence that an actual save will succeed.
