# Afro AI Agent Skills

This directory holds modular `SKILL.md` playbooks conforming to the open Agent Skills specification. Afro AI loads each skill's `name` and `description` into memory at startup and injects full rules only when a task's intent and prompt match — keeping context lean while enforcing consistent quality across `afroaigroup.com`.

## Skill Catalog

| Skill | Default Policy | Scope & Trigger |
|---|---|---|
| `afro-auth` | **Required** | Auth, login/signup, sessions, JWT/token checks, protected routes, roles |
| `afro-ux-polish` | **Required** | All user-facing UI: loading/empty/error states, mobile responsiveness, accessibility |
| `web-app-templates` | Available | Scaffolding websites, landing pages, SaaS dashboards, starter templates |
| `ussd-flows` | Available | USSD menus, telco webhooks, character-limited text session state machines |
| `email-quota-api` | Available | Transactional email sending, templates, rate limits, quota tracking |
| `hosting-publishing` | Available | Deploys, env validation, custom domains, SSL checks, live preview URLs |
| `video-generation` | Available | Async video render queues, credit checks, progress UX, media previews |
| `document-generator` | Available | Structured PDF, DOCX, CSV reports, invoices, printable layouts |
| `web-games` | Available | HTML5 Canvas/WebGL loops, game states, desktop/mobile controls, audio |

## Folder Structure

```text
/.agents/skills/
├── README.md
└── <skill-name>/
    ├── SKILL.md          # Required: frontmatter (name, description) + rules
    ├── references/       # Optional: API specs, limits, sample payloads
    └── assets/           # Optional: starter templates or boilerplate
```

## Adding a New Skill

1. Create a lowercase, hyphenated folder inside `/.agents/skills/<skill-name>/`.
2. Add a `SKILL.md` with YAML frontmatter (`name` and `description` stating when to use and when not to use it).
3. Keep `SKILL.md` focused and scannable (under 500 lines). Move large schemas or examples into `references/`.
4. Commit to Git and manage its runtime policy (**Required**, **Available**, or **Disabled**) in `/founder/chat-reviews`.
