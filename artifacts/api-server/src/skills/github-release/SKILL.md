---
name: github-release
description: Run deterministic security scanning and TypeScript verification before guiding a reviewed GitHub export or push. Use when the user asks to push to GitHub, prepare a release, or check if a project is ready to ship.
---

# GitHub Release & Pre-Push Verification Playbook

1. **Inspect Workspace Files:** Call `list_files` to confirm all expected source files, `README.md`, and configs are present and that no `.env`, private key, or credential files are staged.
2. **Run Deterministic Security Scan:** Call `scan_project_security()` and report any High or Medium findings. Block recommending a push if hardcoded secrets or High-severity issues remain unresolved.
3. **Run TypeScript Verification:** Call `typecheck_project_file` on key `.ts` / `.tsx` entry files to catch syntax or type errors before export.
4. **Review-First GitHub Handoff:**
   - Chat tools never push directly to external GitHub repositories without owner review.
   - Summarize what passed (and any remaining warnings), suggest a clear commit message, and direct the owner to **Export to GitHub** in Afro AI to complete the reviewed push.
   - Never claim code was pushed or deployed to a hosting provider when only a pre-push check ran.
