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
