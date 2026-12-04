---
name: Product setup guidance
description: Afro AI must explain setup and use of KEYO and its other products when asked.
---

Afro AI should give setup and usage guidelines for KEYO Studio and all software
developed by the company when someone asks, not only describe capabilities.
For Afro Auth, this must cover end-to-end setup on apps built both inside Afro AI
and outside it, including new Auth capabilities as they become available.

**Why:** The user explicitly requested this so customers can ask the assistant
how to get started and use the products, including integrating Auth regardless of
where their app was built.
The user also requires the assistant to explain proper website/app generation
and image flow, setup, and where customers can download their own copies.

**How to apply:** Keep guidance grounded in implemented controls and current
documentation. Distinguish instructions from actions actually performed, and
verified release evidence from hardware certification or planned features.

Product-knowledge updates must cover recent developments across Afro AI,
including MCP, not only templates. Audit whether Afro AI can execute a task as
well as explain it.

**Why:** The user explicitly requested a week-wide inventory and execution-gap
audit after the template-only guidance update.

**How to apply:** Trace each recent capability into both its runtime guidance
and its authorized action tools. Report missing guidance and missing execution
separately; adding instructions does not create an execution capability.

For downloads, verify the current controls and distinguish optimized image
copies, source/local-runner bundles, chat transcripts and software installers.

Afro AI must not expose secrets and must explain how to upload secrets directly
to a VPS without exposure.

**Why:** The user explicitly requested these rules in Afro AI's memory.

**How to apply:** Keep this in the product's shared assistant guidance, not only
agent memory. Teach secure backend-only transfers from an approved secret store,
verified SSH host identity, values on encrypted standard input, protected atomic
configuration updates and safe verification. Do not add secret values to memory,
claim new execution capabilities, or treat guidance as production authorization.

Each website or app needs its own specific secret file.

**Why:** The user requested a review of the existing environment setup and
project-specific secret files.

**How to apply:** Keep project secret configuration separate from other projects
and platform credentials. Review existing storage and compatibility before
implementing; this requirement does not authorize arbitrary customer code to run
on the shared platform VPS.

Review the user's supplied research when planning Afro AI changes; do not ignore it.

**Why:** The user explicitly insisted that their research be reviewed.

**How to apply:** Explain what the supplied research contributes and what needs
adapting to the existing implementation before proposing changes.

## Customer API setup and isolation

When a user reaches the step where an API is needed, Afro AI must give proper
implementation guidance, explain how to save it, verify and connect the site to
its user, avoid using users' APIs itself, anticipate mismatches, and keep these
instructions well organized in its memory.

**Why:** The user explicitly requested this behavior for Afro AI.

**How to apply:** Keep ordered onboarding and mismatch checks in shared in-app
instructions, not just agent notes. Customer keys serve only the customer's own
backend, never Afro AI providers or internal services. Credential-dependent
checks belong on that backend; ownership/connection claims need real authorized
evidence. Explain current capability limits rather than claiming the planned
encrypted vault or site-connection tool already exists.

## API-independent website operations

The user wants a harness so supported simple website operations continue when
Gemini runs out of credit, without excessive API expenses. This includes
homepages, photos, templates, local fonts without Google Fonts, headers,
footers, blogs, colors, security checks and other supported designs.

**Why:** The user explicitly asked to remember this requirement.

**How to apply:** Plan deterministic operations using executable registered
blocks and structured assets, not a large Markdown prompt or an AI-dependent
RAG call for every action. Keep supported no-model operations distinct from
custom generation, image generation and other model-dependent features. Never
promise that a model-credit fallback also protects against hosting, storage,
authentication or network outages.

## Keep file-editing context bounded

Use compact product capabilities and mandatory safety rules for file-tool
reviews. Keep complete setup manuals available in general product-help turns;
do not inject every product manual into every file edit.

**Why:** Growing the shared manual exhausted the file agent's input safety
budget before it could inspect even a small project. Raising that limit would
hide unnecessary input costs rather than address the cause.

**How to apply:** Check the actual serialized UTF-8 prompt size when expanding
shared guidance, preserve credential and ownership safeguards, and test that a
minimal file-tool request still reaches the provider mock.
