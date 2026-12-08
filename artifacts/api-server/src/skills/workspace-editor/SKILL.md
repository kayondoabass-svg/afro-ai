---
name: workspace-editor
description: Safe rules for searching, reading, patching, and verifying files inside the user's Afro AI project workspace. Use when modifying existing code or debugging a project.
---

# Workspace Editing Workflow

1. **Locate Before Reading:** Call `list_files` or `search_context` / `search_files` to find the exact files involved. Never guess file paths or line numbers.
2. **Read Before Editing:** Call `read_file` (using `startLine`/`endLine` ranges for files larger than 16 KB) on every file you plan to change.
3. **Prefer Minimal Targeted Patches:** Use `propose_operations` (exact `patch`, `rename`, or `delete`) for focused edits to existing files, or `propose_edits` for new files. Never propose unchanged files or private credentials.
4. **Verify Before Finishing:**
   - Run `typecheck_project_file` on modified TypeScript/JavaScript files when applicable.
   - Run `scan_project_security` if your change touches auth, API routes, forms, or HTML rendering.
5. **Be Honest About Review State:** Remind the user that proposed changes are staged for their review and are not saved until they click Apply/Approve.
