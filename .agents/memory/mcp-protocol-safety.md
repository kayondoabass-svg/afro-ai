---
name: MCP protocol safety boundary
description: SDK-side validation can run before tool callbacks and must not bypass secrecy or strict input contracts
---
Treat SDK validation and error responses as part of the MCP secrecy boundary,
not just the application tool callback.

**Why:** The SDK can reconstruct an object schema from a raw shape, dropping
strict-object behavior. Its pre-callback validation errors can also include
rejected field names or enum values. Protecting only successful tool results
does not cover those responses.

**How to apply:** Preserve the full strict validation contract when registering
tools, sanitize protocol-level outputs including SDK-generated errors, and test
these behaviors with the real SDK client rather than only calling tool handlers.

Also verify published OAuth discovery metadata against the actual registered
client types. SDK defaults can advertise confidential-client authentication even
when the provider intentionally registers only public PKCE clients; exercise
token revocation using the advertised method.

## First-party chat execution

Use the same consented product-tool and owner-approval boundaries for in-app chat
as for external agents. A signed-in session is not blanket permission to select
all resources or execute writes. Keep account/service tools separate from file
editing, and recover saved actions without another model request.

For the in-app Services connection, open the explicit permission screen in a
small approval window and return to the same chat after the decision. Keep every
permission and resource unchecked by default; show blocked or cancelled states
without claiming a connection.

**Why:** The user requires useful task execution, not just product guidance,
while preserving the existing infrastructure and avoiding duplicate payments.
They also asked that connecting not navigate away or open a normal tab: choose
what is needed, authorize it, then return to the original chat.

**How to apply:** Bind first-party access to explicit resource/scoped consent;
derive identity and stable operation keys on the server. Never let model text,
checkout creation, a redirect, or an uncertain timeout stand in for owner
approval, verified payment, or activation. Account changes must invalidate late
UI results before opening checkout or following consent redirects.
Use a synchronously opened, same-origin popup for first-party consent; notify
only its opener using a validated same-origin completion message. Keep a manual
return path for browsers that cannot close or message the popup.

Payment verification and service activation are separate proofs. Never tell an
owner to pay again merely because activation is delayed or a paid plan expired.
**Why:** Auth can receive a verified payment before its access mirror is ready;
confusing access state with payment state can cause duplicate purchases.
**How to apply:** Present both states honestly and recover the saved checkout
instead of creating or charging a replacement purchase.

## Isolate middleware as well as database fixtures

Resetting SQL fixtures does not reset the MCP SDK's in-memory OAuth rate-limit
stores. Give independent protocol test cases independent HTTP middleware state.

**Why:** An expanded suite can otherwise hit the shared connection limit and
fail later cases despite clean database fixtures.

**How to apply:** Keep the real SDK, consent flow and production limits intact;
isolate the test server rather than increasing or disabling release safeguards.
