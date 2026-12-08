---
name: project-kickoff
description: Initialize or plan a new app in the Afro AI IDE using project markdown specs, built-in templates, auth, or chatbot modules. Use when starting a new project or scaffolding features.
---

# New Project Kickoff Workflow

1. **Read Specs First:** Call `list_files` and `read_file` on any `.md` files in the workspace (such as `README.md`, `PRD.md`, or `specs.md`) to understand the user's requirements and brand name. Never invent "Afro AI" or "KEYO" as a customer's brand name.
2. **Inspect Built-In Templates:** Call `list_templates()` to check Afro AI's validated starter templates and pick the closest structural match instead of starting from scratch when a template fits.
3. **Follow Secure Coding Rules:** Call `load_skill("secure-codegen")` before drafting new routes or interactive code.
4. **Wire Requested Platform Modules:**
   - If the spec asks for user accounts, login, or protected dashboards, call `load_skill("add-auth")`.
   - If the spec asks for an AI assistant or customer support widget, call `load_skill("build-chatbot")`.
   - If the spec asks for search visibility or landing-page metadata, call `load_skill("seo-optimizer")`.
5. **Propose & Verify:** Present proposed file edits via `propose_edits` (for explicit user review) and run `scan_project_security` / `typecheck_project_file` on key files so the user receives clean, verified code.
