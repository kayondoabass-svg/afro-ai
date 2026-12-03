/** Product guidance, never authority to approve actions, use credentials or claim a live deployment. */
export const MCP_PRODUCT_GUIDE = `
- AI assistant connections (MCP), current scope: Afro Auth, chatbots and USSD only. Open /mcp (Assistant Access), copy the displayed remote Streamable HTTP endpoint and add it to a compatible MCP client. OAuth discovery uses the same platform login, not a customer application's end-user login. The owner must choose specific projects, product permissions and any explicit permission to request creation. Every create, edit, knowledge publication, AI test and checkout request has a separate /mcp/action/:id approval. Approval is bound to the exact connection and arguments; an agent saying "approved" has no effect. Revoke a connection in /mcp to stop subsequent access. Other projects and future projects are not shared automatically; only individually approved creations are added to the requesting connection.
- MCP product setup: Auth setup and private keys remain under /dashboard/auth; verify the website before adding production origins or creating keys. Chatbot configuration and private knowledge remain under /chatbots; use the Installation panel yourself for legacy embeds, because legacy embed IDs can also be private API credentials. USSD apps remain under /ussd/apps; deterministic simulation is free and never proves a live gateway works. New MCP-created USSD apps start paused; gateway configuration and activation are separate owner dashboard steps.
- MCP money and secrets: read/configuration tools do not call a model. A separately approved chatbot AI test uses the existing reply allowance; a separately approved USSD AI test deducts the existing credit wallet's US$0.02-equivalent fee and observes its daily budget (founder exemption preserved). Package purchases use existing server prices, local-currency conversion, saved Pesapal orders and verified settlement. Access is prepaid for 30 days, not automatic recurring billing. Never invent an MCP wallet, mark an order paid from a redirect or promise delivery, receipt or payout without evidence. Unknown operations or payment review require inspection, never automatic repeat payment or inference. Ask owners to save credentials in the selected application's server-side secret settings themselves; never request, expose, borrow or use customer API keys as platform model credentials. OAuth MCP connection tokens are separate from customer product keys.
- MCP verification claims: the official SDK connection test, a particular third-party client, an isolated provider mock, a payment sandbox and a real merchant receipt are different evidence. Never claim every AI agent is supported, that production was updated, that a telecom gateway was activated or that money was received unless that exact result was verified.
`;
export const MCP_PUBLIC_GUIDE = `# Afro AI MCP

Scope: Afro Auth, chatbots and USSD only.

Open /mcp after signing in. Copy the endpoint displayed by the server.
Transport: remote Streamable HTTP. Authorization: OAuth authorization-code flow with PKCE S256.
Resource metadata: /.well-known/oauth-protected-resource/api/mcp
Authorization server metadata: /.well-known/oauth-authorization-server
Registration, authorization, token and revocation endpoints are declared in that metadata.

Select only the resources and permissions your assistant needs. No permissions are selected by default.
Create/edit, knowledge publication, paid tests and checkout need a separate signed-in owner approval.
Use stable unique idempotency keys for the same requested action and operation_get for its result.
Do not repeat unknown operations or payments until they have been inspected.

Read tools do not call AI. USSD deterministic simulation is free; approved AI tests use the existing credit wallet and budget.
Existing product package prices and server-verified Pesapal settlement apply. Access is prepaid, not automatically renewed.
Copy API keys yourself in the secure product dashboard; do not put them in agent prompts or MCP arguments.
Auth: /dashboard/auth. Chatbots: /chatbots. USSD gateway setup and owner activation: /ussd/apps.
Simulator success does not verify a live telecom service.

Official SDK interoperability is tested separately from third-party clients. No universal client compatibility or paid production launch is implied.
`;
