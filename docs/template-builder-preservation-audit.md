# Existing infrastructure preservation audit

## Scope

Reviewed the no-model builder changes against the preceding production release,
including server integration, dependencies and the deployment runbook.
This is a targeted preservation audit, not a complete security audit or a
record-by-record comparison of all production data.

## Findings

- **No source files were deleted.** The new builder is additive.
- **No infrastructure configuration was replaced.** This change did not edit
  the deployment script, systemd configuration, DNS, storage provisioning,
  backup configuration, existing authentication or secret-vault implementation.
- **Existing storage was reused.** Template workspaces use the existing owned
  project-files service and its D1 storage, locks, file limits and atomic saves.
  Writes merge files instead of replacing the workspace.
- **Existing projects are protected.** The service rejects non-template
  projects rather than converting an existing website into a template.
  New templates create separate projects and conversations.
- **Existing media and publishing were reused.** Uploads use the existing
  owned website-image service. Publishing uses the existing `/api/publish`
  endpoint, including ownership, branding and quota enforcement.
- **Existing authentication remains required.** Anonymous requests to the
  saved-workspace and founder diagnostic endpoints returned 401 in production.
- **No dependencies were removed or upgraded.** The frontend added only a
  workspace link to the existing API client. Package entry reordering did not
  change dependency versions.
- **Provider changes are bounded.** The recovery guard affects explicitly
  budget-bounded generation. It does not replace the existing chat service,
  change tariffs or move customer credentials into platform providers.
- **No customer deletion was requested or run.** The deployment used the
  existing rollback-capable runner. Its prerequisite output reported existing
  image/project/knowledge schemas ready and preserved legacy integrations.

## Deployment issue caught and corrected

The first live browser check caught a `No QueryClient set` failure. The artifact
preview configuration already deduplicated React and React Query, but the
separate legacy VPS Vite configuration did not. Both configurations now apply
the same context deduplication. The production-artifact browser journey passed
after this correction, with no model requests. The browser test now also
recognizes context failures caught by React error boundaries.

## Evidence limits

No authenticated customer session was used, no real customer application was
published, and no production form or email was submitted during verification.
There was no pre-deployment database inventory for a complete before/after row
comparison; this report does not claim a full data-integrity or restore test.
The focused test suite passed, but the broader suite had unrelated Auth/SQLite
fixture failures/timeouts, which remain disclosed.
