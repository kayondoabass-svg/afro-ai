# API-independent Template Builder

Open **Template Builder** from Templates or the AI chat link, or visit
`/template-builder`. This is a separate, opt-in workspace; existing custom
projects are not converted.

## No-model operations

Choose one of five presets and your own brand name. Use controls or exact local
commands to edit text, change colors/fonts, reorder sections, add static blog
articles, and select illustrations. System fonts need no font service; Inter is
served locally under the included SIL Open Font License.

Examples: `palette ocean`, `font serif`, `add blog`, `move blog up`,
`header centered`, `headline A new beginning`. Unknown commands display help;
they are not classified by a model or silently escalated to one.

Original stock illustrations are not photographs. Saved workspaces may use the
existing licensed-photo search or upload their own photos. Both save exact
project-owned copies; no paid image generation is started.

## Saving and restoring

Anonymous drafts are temporary and can be downloaded as self-contained HTML.
Sign in to save a dedicated workspace. Saved workspaces appear in the editor;
the workspace URL can be reopened. Every save checks the previous revision so
stale sessions cannot silently overwrite newer work. Loading an old revision
changes the draft; saving creates another revision rather than destroying the
newer version.

Storage failures leave local drafts intact. Do not navigate away before saving
or downloading. Hosting and storage limits still apply; no-model does not mean
no infrastructure cost.

## Actions, exporting and publishing

Contact links need your email address. Forms require an existing active form you
own; enter its ID from the Forms service. Saved form actions are verified by the
server and use the platform's real form endpoint. Preview submissions are
disabled. Native published submissions show the endpoint's actual result, not a
claim that a notification email was delivered.

The blog is static content, not a hosted CMS or AI copywriter. Unsupported
integrations need setup rather than invented working buttons.

HTML download embeds available selected images and fonts. Source ZIP includes
saved project assets, manifest, revisions and licence notices. Publish only
after saving, using the existing subdomain publishing flow and its unchanged
free/paid limits. A saved site is not automatically live.

## Failure and security boundaries

Gemini credit exhaustion does not affect template operations. Custom AI chat,
AI-written copy and generated media still require a working provider. No
automatic paid-provider substitution or KEYO/Ollama deployment is performed.
Budget-bounded custom generation disables SDK retries and cross-provider
fallback, applies a 45-second request timeout and provider-specific backoff,
and permits one deliberate recovery request after a pause. Ordinary legacy
chat paths retain their existing policy. Founder diagnostics distinguish
process-local template counters from bounded-generation provider backoff;
neither is a provider-credit balance or a billing ledger.

The catalog, manifest and known credential-pattern checks are local bounded
validation, not a complete security audit. API handlers authenticate exact
project owners; client previews are sandboxed without scripts/forms. Export
uses the same renderer as preview with owned local asset references.

This does not protect against server, storage, database, login or network
outages. The ordinary no-model routes return `aiRequests: 0`; they never import
provider clients. Existing per-user accounting and customer tariffs are not
changed.
