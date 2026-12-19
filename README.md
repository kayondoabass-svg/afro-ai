# Afro AI

**Afro AI** — built by **KEYO TECHNOLOGIES** — is an AI-powered platform for building, publishing, and scaling websites, web apps, tools, and developer infrastructure from Africa for the world.

Live platform: [afroaigroup.com](https://afroaigroup.com)

---

## Core Products

- **AI Website & App Builder (`/chat`, `/ai-chat`)** — Conversational builder with automatic intent routing (general chat, documents, workspace Q&A, and full website/app generation), live preview, version history, and GitHub import/export.
- **Templates & Visual Block Builder (`/templates`, `/template-builder`, `/builder`)** — 21 African business templates and 27 pre-built visual page blocks for launching sites with or without AI credits.
- **One-Click Publishing & Custom Domains (`/my-apps`, `/domains`)** — Instant subdomains on Cloudflare DNS, custom domain registration (`.africa`, `.co.ug`, `.co.ke`, `.ng`, `.com`, and more), and HTML mirrored to Cloudflare R2.
- **Afro Auth (`/afro-auth`, `/dashboard/auth`)** — Multi-tenant authentication-as-a-service powered by Cloudflare Workers + D1 for customer apps worldwide.
- **Email API (`/developer-email`, `/email-api`)** — Transactional email sending backed by AWS SES with domain verification, API keys, bounce/complaint suppression, and sending logs.
- **Chatbot API (`/chatbot-api`, `/chatbots`)** — Embeddable AI chatbots with custom knowledge bases, branding, and separated public embed IDs / private API credentials.
- **USSD Builder (`/ussd-builder`, `/ussd`)** — Visual USSD flow builder and simulator for African mobile networks.
- **AI Media Studio (`/media`)** — Image and short video generation with 72-hour retention for temporary outputs and permanent copies when saved to a website.
- **MCP Integrations (`/mcp`)** — Owner-approved Model Context Protocol connections across domains, chatbots, email, web design, and USSD.
- **KEYO Studio (`packages/keyo-studio`, `/keyo-studio`)** — Open-source, offline-capable local model runner and developer studio.

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Wouter, TanStack Query
- **Backend:** Express.js, Node.js, TypeScript, Drizzle ORM, PostgreSQL
- **Edge & Storage:** Cloudflare Workers (`cf-auth`), Cloudflare D1, Cloudflare R2, Cloudflare DNS
- **Payments:** Pesapal API 3.0 (Mobile Money, Visa, Mastercard, bank transfers) with local currency conversion
- **Email & SMS:** AWS SES (with SNS bounce/complaint handling), Africa's Talking
- **AI Providers:** Google Gemini (primary) with OpenAI automatic fallback

---

## Repository Structure

```text
.
├── artifacts/
│   ├── afro-ai/          # Main Afro AI React + Vite web application
│   ├── api-server/       # Express API server & AI/chat/payment/publishing routes
│   ├── keyo-mobile/      # KEYO Studio portable web app
│   └── mockup-sandbox/   # Component preview sandbox
├── cloudflare/           # Cloudflare Worker (afro-ai-auth & Afro Auth multi-tenant API)
├── packages/
│   └── keyo-studio/      # KEYO Studio open-source runner & desktop/native sources
├── shared/               # Shared Drizzle schema and constants
├── script/               # Production build script (script/build.ts)
└── scripts/              # VPS deployment, rollback, and maintenance scripts
```

> Root `client/`, `server/`, and `shared/` compatibility links are preserved for the production VPS release build, tests, and KEYO Studio packaging.

---

## Local Development

### Prerequisites
- Node.js 22+
- `pnpm`
- PostgreSQL database (`DATABASE_URL`)

### Install Dependencies
```bash
pnpm install --frozen-lockfile
```

### Run Services
```bash
# API server
pnpm --filter @workspace/api-server run dev

# Main Afro AI web app
pnpm --filter @workspace/afro-ai run dev

# KEYO Studio portable web app
pnpm --filter @workspace/keyo-mobile run dev
```

### Run Tests
```bash
# Run a focused test file
npx vitest run server/services/chatRouter.test.ts

# Run the full test suite
pnpm test
```

### Production Build
```bash
pnpm exec tsx script/build.ts
```
This outputs the complete release bundle:
- `dist/public` — Afro AI frontend
- `dist/keyo-studio` — KEYO Studio portable app
- `dist/index.cjs` — Express API server

---

## Deployment

- **CI/CD:** `.github/workflows/ci.yml` runs on pushes to `main` and pull requests (`verify` job runs install, typecheck, tests, and production build; `deploy` job updates the production droplet after `verify` passes on `main`).
- **Production VPS:** Runs behind Caddy + Cloudflare on `afroaigroup.com` as `afro-ai.service`, with runtime secrets stored outside the repository in `/srv/afro-ai/shared/.env`.
- **Manual deploy on the droplet:**
  ```bash
  bash /opt/afro-ai/scripts/deploy.sh
  ```

---

## Support & Security

- **FAQ:** [afroaigroup.com/faq](https://afroaigroup.com/faq)
- **Support:** `support@afroaigroup.com`
- **Security disclosures:** [afroaigroup.com/.well-known/security.txt](https://afroaigroup.com/.well-known/security.txt)
