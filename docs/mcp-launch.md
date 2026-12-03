# Afro AI MCP: implementation and release checks

## What is implemented

The existing Afro AI service now exposes remote Streamable HTTP MCP at
`/api/mcp`. The customer control surface is `/mcp`, using the existing platform
login. The only product groups are Afro Auth, chatbots and USSD.

- OAuth discovery, public-client registration, PKCE S256, exact registered
  callbacks, resource-bound tokens, rotating refresh tokens and connection
  revocation. Only hashes of authorization codes and bearer/refresh tokens are
  stored. These are not customer Auth API keys or customer end-user sessions.
- Explicit product permissions and exact owned-resource selections. Optional
  creation permission covers only individually approved creations, not other
  future projects.
- Owner-only, same-origin approval of frozen arguments and server-priced
  purchases. Approval expires after ten minutes; an agent cannot approve
  itself. Idempotency keys and durable operation states prevent blind repeats.
- Auth project listing, setup/readiness, creation, revision-checked configuration,
  website DNS proof and safe integration guidance.
- Chatbot listing, creation, revision-checked configuration, version-checked
  private knowledge publication and bounded, separately approved AI tests.
- USSD listing, creation, configuration, free deterministic simulation and
  separately approved AI tests. New MCP-created USSD apps start paused.
- Existing product offers, local-currency conversion, saved-before-dispatch
  Pesapal checkout and verified settlement. No parallel payment ledger, wallet,
  generic webhook-HMAC verifier, recurring debit or agent-supplied paid flag.
- Existing reply allowances and the existing USSD credit wallet/daily budget.
  Read/configuration operations never call a model. Customer API credentials
  are never used as the platform's inference credentials.
- Connection management, exact action review, payment recovery, rate limits,
  redacted protocol results (including SDK validation errors) and periodic
  expiry cleanup.

### Deliberate secure-dashboard handoffs

Private product key creation/copying/rotation, legacy chatbot embed copying,
advanced Auth email branding and live telecom gateway configuration/activation
remain in their existing owner dashboards. Agents receive links, never the keys.
The USSD handoff is **`/ussd/apps`**, not the public USSD marketing page.
MCP refuses to turn an inactive USSD service into a supposedly verified live
gateway. An owner can configure and activate it using the existing dashboard.
Simulator output is explicitly labelled as simulation.

These handoffs are not evidence that a customer's website, mail or telecom
gateway was tested live.

## Preservation audit

| Existing infrastructure | Treatment |
|---|---|
| Platform Cloudflare login, session bridge and verified-email requirement | Reused; not replaced |
| Customer Auth D1 and website-ownership rules | Reused; no replacement database or key migration |
| PostgreSQL/Drizzle product storage and ownership | Reused, with additive MCP-only tables |
| Chatbot private knowledge storage and legacy embeds | Preserved; no silent credential migration |
| Product tariffs, prepaid periods, quotas, wallet and founder access | Existing services reused; tariff definitions shared with dashboard checkout |
| Pesapal orders, callbacks, IPNs, settlement and reversal review | Reused; no second billing system |
| Website publishing, templates, deployment, R2 and existing secrets | Not replaced or deleted |
| Preview routing | Existing API service extended with OAuth/discovery paths |

This is a source-change audit, not a historical production-data comparison.
No production deployment or real customer payment is implied.

## Verification that can run without real purchases

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run check
pnpm exec vitest run
pnpm exec tsx script/build.ts
```

The MCP integration suite uses a randomly named, isolated PostgreSQL schema,
two synthetic owners, the **actual SDK HTTP client/server**, actual approval
transactions, actual wallet reservations, actual saved-order recovery and actual
payment-identity/settlement checks. D1, model inference and Pesapal network
responses are mocked. It never creates ordinary fixture users in the application
schema or sends customer mail, telecom requests or real payment orders.

```sh
pnpm exec vitest run server/mcp/mcp.integration.test.ts \
  server/mcp/policy.test.ts client/src/pages/mcp.test.tsx
```

The database integration suite requires an explicit `MCP_TEST_DATABASE_URL`;
it skips when that variable is absent rather than connecting to the global
unit-test placeholder. CI supplies its own temporary PostgreSQL service and
passes that URL only to the test step.
Policy and UI tests run without a database.

Tests cover discovery, SDK negotiation, owner/resource denials, strict tool
arguments, secret-safe output, owner approval, concurrency, idempotency,
configuration conflicts, wallet deduction, token audience/code replay,
refresh reuse, revocation, expiry, payload limits, atomic rate limits,
three-product payment settlement, delayed Auth entitlement mirroring and
ambiguous checkout recovery.

## Checks still required before claiming a paid production launch

1. Sign in through the actual platform, connect a dedicated test account and
   exercise desktop/mobile consent, approval and revocation.
2. Use the remote endpoint shown in `/mcp` with the selected third-party client
   (for example Claude Code). Record its actual version and successful
   discovery, authorization, tool call and revocation. SDK success alone is not
   proof of that client's compatibility or a directory/registry listing.
3. On an isolated staging service with Pesapal sandbox configuration, complete
   one purchase for each product and verify the actual entitlement. Never
   switch the shared production merchant configuration to sandbox.
4. Verify the external reverse proxy routes MCP **and** OAuth/discovery paths
   to the same Node service. The authenticated management pages remain frontend
   routes. Confirm HTTPS and the exact advertised resource URL.
5. Separately approve a production rollout. After rollout, explicitly approve
   any small real purchase and check both the backend record and merchant
   receipt. Do not claim a merchant payout from a browser redirect or mock.
6. Configure and verify any real USSD gateway separately. No paid live telecom
   test is run automatically.

`PESAPAL_ENV=production` selects the existing live provider; other values select
its existing sandbox base. Do not print or copy environment values, merchant
credentials, signing keys, API keys or session cookies into logs, source or chat.

For an uncertain operation, inspect its action ID and the existing payment or
owned resource. Do not replay an action by changing its idempotency key.
