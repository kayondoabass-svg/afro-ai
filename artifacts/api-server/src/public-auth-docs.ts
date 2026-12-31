import { publicPage, type PublicPage } from "./public-pages";
import type { Express } from "express";
import { MCP_PUBLIC_GUIDE } from "./mcp-product-guide";

const base = "https://afroaigroup.com";
const intro = "Afro Auth is authentication for developers in Africa and worldwide, built by Afro AI. Integrate email/password login, email verification, password recovery, revocable sessions, and Google or GitHub sign-in through a tenant-scoped REST API.";
const endpoints = [
  ["post", "/signup", "Create an unverified account and send a confirmation email", ["email", "password"]],
  ["post", "/login", "Sign in after email confirmation; returns a 24-hour user token", ["email", "password"]],
  ["post", "/send-verification", "Request another verification email", ["email"]],
  ["post", "/forgot-password", "Request a password-reset email", ["email"]],
  ["post", "/verify-email", "Consume a single-use email verification token", ["token"]],
  ["post", "/reset-password", "Reset a password and revoke prior sessions and outstanding links", ["token", "password"]],
  ["get", "/me", "Read the signed-in user (null when unauthenticated)", []],
  ["get", "/sessions", "List this user's active sessions", []],
  ["delete", "/sessions/{id}", "Revoke an owned session", []],
  ["post", "/logout", "Revoke the current session", []],
  ["post", "/logout-all", "Revoke all sessions for this user in this project", []],
  ["post", "/oauth/exchange", "Exchange a one-use PKCE authorization code for a tenant token", ["code", "code_verifier", "redirect_uri"]],
] as const;
const protectedPaths = new Set(["/me", "/sessions", "/sessions/{id}", "/logout", "/logout-all"]);
const htmlEscape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export function authOpenApi() {
  const paths: Record<string, any> = {};
  for (const [method, path, summary, fields] of endpoints) {
    const properties = Object.fromEntries(fields.map(name => [name, {
      type: "string", ...(name === "email" ? { format: "email" } : {}),
      ...(name === "password" && path !== "/login" ? { minLength: 12, maxLength: 128 } : {}),
    }]));
    paths[`/cf-auth/t/{slug}${path}`] = { [method]: {
      summary, operationId: `${method}_${path.replace(/[/{}/-]/g, "_")}`,
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } },
        ...(path.includes("{id}") ? [{ name: "id", in: "path", required: true, schema: { type: "string" } }] : [])],
      security: protectedPaths.has(path) ? [{ userToken: [] }] : [],
      ...(method === "post" ? { requestBody: { required: fields.length > 0, content: { "application/json": { schema: {
        type: "object", properties, ...(fields.length ? { required: [...fields] } : {}),
      } } } } } : {}),
      responses: {
        "200": { description: path === "/signup" ? "verificationRequired=true and user; no login token" :
          path === "/login" || path === "/oauth/exchange" ? "token (string) and optional user; token expires after 24 hours" : summary },
        "400": { description: "Invalid input or expired/used action token" },
        "401": { description: "Missing, expired or revoked credentials" },
        "403": { description: "Origin denied, or email verification required at login" },
        "404": { description: "Project or owned resource not found" },
        "429": { description: "Rate limit exceeded; wait before retrying" },
        "503": { description: "Service or email delivery unavailable" },
        ...(path === "/signup" ? { "409": { description: "Account already exists" }, "402": { description: "Project active-user limit reached" } } : {}),
      },
    } };
  }
  paths["/cf-auth/v1/sessions/verify"] = { post: {
    summary: "Server-only live session verification, scoped to the API key's project",
    security: [{ secretKey: [] }],
    requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["token"], properties: { token: { type: "string" } } } } } },
    responses: { "200": { description: "valid boolean and user when valid" }, "401": { description: "Invalid secret key" } },
  } };
  for (const provider of ["google", "github"]) paths[`/cf-auth/${provider}/start`] = { get: {
    summary: `Start ${provider} OAuth in a browser with PKCE; do not use an API-key header`,
    parameters: ["tenant", "redirect_uri", "code_challenge"].map(name => ({ name, in: "query", required: true, schema: { type: "string" } })),
    responses: { "302": { description: "Redirect to provider; callback returns a one-use code to redirect_uri" }, "400": { description: "Invalid origin or S256 challenge" }, "404": { description: "Unknown tenant" } },
  } };
  for (const action of ["verify-email", "reset-password"]) {
    paths[`/cf-auth/t/{slug}/${action}`].get = {
      summary: "Open a hosted confirmation form; GET never consumes the token",
      parameters: [
        { name: "slug", in: "path", required: true, schema: { type: "string" } },
        { name: "token", in: "query", required: true, schema: { type: "string" } },
      ],
      responses: { "200": { description: "Hosted form, or an invalid/expired-link explanation", content: { "text/html": { schema: { type: "string" } } } }, "404": { description: "Unknown project" } },
    };
  }
  for (const [path, operations] of Object.entries(paths)) {
    if (path.startsWith("/cf-auth/t/")) {
      paths[path.replace("/cf-auth/t/", "/cf-auth/v1/t/")] = operations;
    }
  }
  return { openapi: "3.1.0", info: { title: "Afro Auth API", version: "1.0.0", description: intro + " Server-only keys must never be embedded in browsers. Hosted email forms also support GET. Legacy tenant URLs and explicit v1 aliases share the same contract; v1 aliases require the updated Auth Worker." },
    servers: [{ url: base }], paths,
    components: { securitySchemes: {
      userToken: { type: "http", scheme: "bearer", bearerFormat: "JWT", description: "24-hour revocable tenant user token" },
      secretKey: { type: "http", scheme: "bearer", description: "Server-only sk_live_ project key; never send from browser code" },
    } },
  };
}

const sections = [
  ["Quickstart", "Create or open your existing project in the Afro Auth dashboard. In Setup, add your website hostname, publish the provided TXT record at your DNS provider, and check ownership. New production key creation requires verified website ownership; do not replace an established project to upgrade it. Configure exact allowed origins in Settings. Generate a project API key and save its one-time secret only in your backend environment. Use the canonical project endpoint shown in Setup. POST email and a 12–128 character password to /cf-auth/v1/t/YOUR_SLUG/signup. Show a check-your-email screen: signup does not return a token. After the user confirms their email, POST the same credentials to /login. Keep the user token in memory or a secure server-managed session; never expose your project secret key."],
  ["Three different verification checks", "Website TXT ownership authorizes your website integration. Email-sending DNS authorizes a sender domain and is separate from website ownership. Customer mailbox confirmation proves the individual controls their email address. Afro Auth uses the platform sender for signup confirmation; you do not need a separate Email API key or sending domain. A project setup-ready status does not prove email delivery or that your application integration has been tested."],
  ["Email confirmation and recovery", "POST /send-verification or /forgot-password with an email address. Generic responses avoid revealing whether an account exists. Confirmation links last 24 hours and reset links last one hour. Links open hosted forms; simply fetching a confirmation link does not activate the account. Requests have a one-minute per-account email cooldown plus IP/email throttling. Password reset revokes this tenant user's sessions and outstanding links. Return to the customer app and sign in again; recovery does not silently verify an unconfirmed email."],
  ["Auth email branding and packages", "Auth packages are independent of app-builder, credits and Email API. Starter is free (5,000 MAU); Builder costs USD5/month (25,000 MAU, 1 app) with logo, colour, sender display name and verified support/reply-to; Business USD25/month (100,000 MAU, 5 apps) adds verified Resend sending domains, message copy and removal of visible Afro Auth branding; Scale USD100/month (500,000 MAU, unlimited apps) adds constrained HTML templates. Security actions and callback exchange are available on every tier. Open the project's Branding tab for settings, preview and explicit test sends. Payment unlocks 30 days of owner-wide Auth access through verified Pesapal checkout, with no automatic debit. Expiry preserves settings but sends essential mail using the standard platform template. Website TXT proof is not sending-domain proof. Install the customer backend before enabling a confirmation callback. Never put project secrets in frontend code."],
  ["Sessions and backend protection", "Send Authorization: Bearer USER_TOKEN to /me, /sessions, /logout, /logout-all or DELETE /sessions/:id. Sessions last 24 hours. On every protected backend operation, POST {token} to /cf-auth/v1/sessions/verify with your server-only sk_live_ key. Check valid=true and the returned user. Offline JWT signature checks cannot detect revocation. Stateless legacy tokens require a new login."],
  ["Google and GitHub with PKCE", "Generate a cryptographically random verifier of 43–128 characters. Retain it in the initiating browser session and derive its SHA-256 base64url challenge. Navigate to /cf-auth/google/start or /cf-auth/github/start with tenant, redirect_uri and code_challenge. The redirect origin must be registered. Exchange the returned code within 60 seconds at /oauth/exchange with code, code_verifier and the identical redirect_uri. Remove the code from the address bar. Provider callbacks return no platform cookie or long-lived token in the URL."],
  ["Allowed origins and errors", "Configure up to 10 exact HTTPS origins, without paths or wildcards. HTTP localhost and 127.0.0.1 are allowed for development. Empty lists block cross-origin browser calls, not authenticated server-to-server requests. Handle 400 invalid input/link, 401 invalid session/key, 403 origin or verification requirement, 404 missing project/session, 409 existing account, 402 signup usage limit, 429 throttling and 503 delivery/service failure. Honor Retry-After when supplied; otherwise wait rather than retrying in a loop."],
  ["If an email does not arrive", "Check the exact signup address and its Inbox, Spam and Trash. A signup 503 can leave a saved unverified account; do not repeatedly sign up, delete it or rotate API keys to fix email delivery. Request confirmation deliberately after the one-minute cooldown. A generic resend or recovery 200 response is not proof of provider acceptance, delivery or mailbox confirmation. Continued failures require platform support to inspect private mail diagnostics; provide the project slug, operation, approximate time and timezone, and status code, never passwords, secret keys or action links. Do not purchase a sending domain to work around a platform sender failure."],
  ["Test your integration before launch", "Use an account you control and explicitly request test emails. Confirm signup creates no login session, unverified login is blocked, the received link requires explicit form submission, and the same link cannot be reused. Confirm verified login and a protected backend operation work. Test password recovery, then sign in again; reset must invalidate earlier sessions. Revoke a session and confirm its token no longer authorizes operations. Confirm a different project's key cannot authorize this project's user. Test your actual customer-facing interface as well as the API; neither a setup badge nor a generic acknowledgement proves this full flow."],
  ["Replace a key without interrupting customers", "Create a replacement key in the existing project, save its one-time secret securely, deploy it to your backend and confirm your application works before explicitly revoking the old key. Replacement does not automatically revoke the old key. Do not recreate projects or remove customer accounts to update an integration. Never publish server secrets, passwords or email action links in screenshots or support messages."],
  ["Security and scope", "Users, recovery tokens and sessions are scoped to customer projects. This is not a B2B organizations/invitations product. Automatic signing-key rotation, MFA/passkeys, refresh-token rotation, signed webhook delivery, SMS/USSD authentication and enterprise SSO are not included in this release. Do not interpret deployment on an edge network as a data-residency or uptime guarantee."],
];
export function publicAuthMarkup(pathname: string) {
  if (!["/afro-auth", "/docs/auth"].includes(pathname)) return null;
  const title = pathname === "/docs/auth" ? "Afro Auth developer documentation" : "Afro Auth — authentication for developers worldwide";
  const body = `<main style="max-width:960px;margin:40px auto;padding:24px;font-family:system-ui"><nav><a href="/">Afro AI</a> · <a href="/about">About us</a> · <a href="/afro-auth">Authentication</a> · <a href="/docs/auth">Developer documentation</a></nav><h1>${title}</h1><p>${intro}</p>${sections.map(([h,p]) => `<section><h2>${h}</h2><p>${htmlEscape(p)}</p></section>`).join("")}<h2>API reference</h2><ul>${endpoints.map(([m,p,s]) => `<li><code>${m.toUpperCase()} /cf-auth/t/:slug${p}</code> — ${s}</li>`).join("")}</ul><p><a href="/openapi.json">Download OpenAPI JSON</a> · <a href="/llms.txt">AI-readable documentation index</a> · <a href="/dashboard/auth">Manage projects</a> · <a href="/.well-known/security.txt">Report a security issue</a></p></main>`;
  return { title, body, description: intro };
}
export function enhancePublicHtml(html: string, pathname: string) {
  const auth = publicAuthMarkup(pathname);
  const doc: PublicPage | null = auth ? { ...auth, jsonLd: { "@type": pathname === "/docs/auth" ? "TechArticle" : "SoftwareApplication", name: auth.title, url: `${base}${pathname}`, description: auth.description, ...(pathname === "/afro-auth" ? { applicationCategory: "DeveloperApplication", operatingSystem: "Web" } : {}) } } : publicPage(pathname);
  const canonical = htmlEscape(`${base}${pathname}`);
  html = html.replace(/<link[^>]*rel=["']canonical["'][^>]*>/gi, "").replace(/<meta[^>]*property=["']og:url["'][^>]*>/gi, "");
  if (doc) {
    // Replacement functions keep "$" in page text literal.
    const head = `<meta name="description" content="${htmlEscape(doc.description)}"><meta property="og:title" content="${htmlEscape(doc.title)}"><meta property="og:description" content="${htmlEscape(doc.description)}">`
      + (doc.jsonLd ? `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", ...doc.jsonLd }).replace(/</g, "\\u003c")}</script>` : "");
    html = html.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${htmlEscape(doc.title)}</title>`)
      .replace(/<meta[^>]*(?:name|property)=["'](?:description|og:description|og:title|twitter:title|twitter:description)["'][^>]*>/gi, "")
      .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/gi, "")
      // The homepage's no-JavaScript text must not stand in for this page.
      .replace(/<noscript>[\s\S]*?<\/noscript>/gi, "")
      // #root holds the loading spinner; replace it whole.
      .replace(/<div id="root">[\s\S]*?(?=\s*(?:<!--|<script|<\/body>))/, () => `<div id="root">${doc.body}</div>`)
      .replace("</head>", () => `${head}</head>`);
  }
  return html.replace("</head>", () => `<link rel="canonical" href="${canonical}"><meta property="og:url" content="${canonical}"></head>`);
}
export const SECURITY_TXT_BODY = [
  "# Afro AI / KEYO TECHNOLOGIES Security Disclosure Policy (RFC 9116)",
  "Contact: mailto:Support@afroaigroup.com",
  "Contact: https://afroaigroup.com/contact",
  "Expires: 2027-12-31T23:59:59.000Z",
  "Preferred-Languages: en",
  `Canonical: ${base}/.well-known/security.txt`,
  `Policy: ${base}/privacy`,
  "",
].join("\n");

const KEYO_REPO = "https://github.com/kayondoabass-svg/keyo-studio";
// Public claims that AI tools may repeat. Keep them to what has shipped, and
// update the alpha limits when KEYO's installers or server package change.
export const LLMS_TXT = `# Afro AI & KEYO Studio

> Afro AI is an AI workspace and document and media creation platform. KEYO Studio is an independent, open-source (MIT) local LLM/SLM runner with its own JavaScript engine and native C++ SIMD kernels (AVX2+FMA on x64, NEON on ARM64). It is not a wrapper around Ollama, llama.cpp or vLLM.

KEYO Studio is an early developer alpha with unsigned installers for Windows, macOS and Linux (and portable archives), plus a browser preview.

## KEYO Studio

- [Download page](${base}/keyo-studio): desktop downloads, platform details and release notes
- [Browser preview](${base}/keyo-studio/portable/): try the lightweight version without installing a desktop package
- [Install guide](${KEYO_REPO}/blob/main/desktop/install-guide.md): first-run steps for unsigned builds
- [Source code](${KEYO_REPO}): README, engine source and MIT licence
- [Releases](${KEYO_REPO}/releases): versioned archives and SHA-256 checksums
- [Verified models](${KEYO_REPO}/blob/main/docs/VERIFIED_MODELS.md): measured speed and accuracy checks, with the test hardware

## What works today

- Loads supported GGUF files and Safetensors folders, including Qwen2, Qwen3, Llama, Mistral, Phi-3 and Gemma families; unsupported variants are rejected
- Installers (Windows setup, macOS disk image, Linux AppImage) with a guided first start that downloads one small model and opens a chat
- Built-in model library with checksum-verified, resumable downloads; models are separate from the app
- Command-line server (\`keyo serve\`, Node.js 20+) with a token-protected, OpenAI-style \`/v1/chat/completions\` endpoint covering a subset of the API

## Current limits (alpha)

- Default context is 512 tokens, and the server returns at most 128 tokens per request
- Installers are not code signed or notarized, so Windows and macOS show a security warning
- The Linux server installer and Docker Compose files are in the public source code, not yet in a versioned release, and not yet tested on a real VPS
- No image input

Planned, not yet available: code-signed installers, a released and server-tested VPS package, and a vision model preview.

## Afro AI

- [Home](${base}/): chat, documents, mind maps, media generation and project workflows
- [About](${base}/about): company background and platform overview
- [FAQ](${base}/faq)
- [Pricing](${base}/pricing)
- [Articles](${base}/articles)

## Afro Auth developer resources

${intro}

- [Authentication](${base}/afro-auth)
- [Developer guide](${base}/docs/auth)
- [Plain-text guide](${base}/docs/auth.md)
- [OpenAPI](${base}/openapi.json)
- [API versioning](${base}/docs/api/versioning)
- [API version catalog](${base}/api/versions)
- [Security disclosure](${base}/.well-known/security.txt)
- [MCP setup and safety guide](/api/mcp/docs)
- [MCP resource discovery](/.well-known/oauth-protected-resource/api/mcp)

MCP supports Afro Auth, chatbots and USSD only, with scoped OAuth and separate owner approval for changes and purchases. Compatibility and payment verification limitations are in the MCP guide.

Read limitations in the guide. Private dashboards and customer data are not documentation. Do not place secret keys in generated client code.
`;

export function registerPublicAuthDocs(app: Express) {
  app.get("/api/mcp/docs", (_req, res) => res.type("text/plain").send(MCP_PUBLIC_GUIDE));
  app.get("/openapi.json", (_req, res) => res.json(authOpenApi()));
  app.get("/llms.txt", (_req, res) => res.type("text/plain").send(LLMS_TXT));
  app.get("/docs/auth.md", (_req, res) => res.type("text/markdown").send(`# Afro Auth\n\n${intro}\n\n${sections.map(([h,p])=>`## ${h}\n\n${p}`).join("\n\n")}\n\nOpenAPI: ${base}/openapi.json\n`));
  app.get("/.well-known/security.txt", (_req, res) => res.type("text/plain; charset=utf-8").send(SECURITY_TXT_BODY));
  app.get("/security.txt", (_req, res) => res.type("text/plain; charset=utf-8").send(SECURITY_TXT_BODY));
}