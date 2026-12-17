/**
 * Shared GitHub repository import intent detection and capability guidance
 * for Afro AI chat routes (/agent and /ai-chat).
 */

export interface GithubImportIntent {
  kind: "import";
  repoUrl: string | null;
}

export const GITHUB_CHAT_CAPABILITY_NOTE = [
  "- GitHub import: Afro AI CAN pull and import files from a public or OAuth-connected GitHub repository URL (https://github.com/owner/repo or https://github.com/owner/repo/tree/branch/subfolder) into the active project conversation.",
  "- Import supports merge (overwrite matching paths) or replace (replace all project files), optional branch and subfolder targeting, Source code only mode, and up to 2 MB per file, 15 MB per project, and 500 files, including supported image/font binaries. Generated directories, large lockfiles, Git LFS pointers, and blocked paths are automatically excluded.",
  "- Importing loads files into the workspace for viewing, editing, and exporting back to GitHub; it does not automatically run imported code or deploy to a VPS.",
  "- Never tell a user Afro AI cannot pull or import a project from GitHub. Guide them to open and confirm the Import GitHub project dialog.",
].join("\n");

/**
 * Extracts a strict GitHub repository root URL (https://github.com/owner/repo)
 * or branch/subfolder tree URL (https://github.com/owner/repo/tree/branch[/subfolder]).
 * Rejects /blob, query params, fragments, and dot segments.
 */
export function extractGithubRepoRootUrl(text: string): string | null {
  for (const match of text.match(/https:\/\/github\.com\/[^\s<>"']+/g) || []) {
    const candidate = match.replace(/[.,)!?]+$/, "");
    try {
      const url = new URL(candidate);
      if (url.origin !== "https://github.com" || url.search || url.hash) continue;
      const segments = url.pathname.replace(/^\/+|\/+$/g, "").split("/");
      if (segments.some(seg => !seg || seg === "." || seg === "..")) continue;
      if (
        /^\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/?$/.test(url.pathname) ||
        /^\/[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+\/tree\/[^/]+(?:\/.+)?\/?$/.test(url.pathname)
      ) {
        return candidate.replace(/\/$/, "");
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return null;
}

const IMPORT_VERB_RE = /\b(pull|import|clone|fetch|load|bring|sync\s+from|get)\b/i;
const EXPORT_ONLY_RE = /\b(push|export|publish|upload)\b/i;
const GITHUB_MENTION_RE = /\bgithub\b/i;
const REPO_NOUN_RE = /\b(repo|repository|project|code|codebase|app|files?)\b/i;

/**
 * Detects when a customer asks to pull/import a GitHub repository in chat,
 * either with a repository root URL or in plain English without a URL yet.
 */
export function detectGithubImportIntent(text: string): GithubImportIntent | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const repoUrl = extractGithubRepoRootUrl(trimmed);
  if (repoUrl) {
    // Explicit repo root URL: trigger import unless the user is clearly asking only to push/export.
    if (EXPORT_ONLY_RE.test(trimmed) && !IMPORT_VERB_RE.test(trimmed)) {
      return null;
    }
    return { kind: "import", repoUrl };
  }

  // Plain-English pull/import request mentioning GitHub without a URL yet.
  if (
    GITHUB_MENTION_RE.test(trimmed) &&
    IMPORT_VERB_RE.test(trimmed) &&
    !(EXPORT_ONLY_RE.test(trimmed) && !/\b(pull|import|clone)\b/i.test(trimmed)) &&
    (REPO_NOUN_RE.test(trimmed) || /\b(pull|import|clone)\s+(?:a\s+|my\s+|the\s+|this\s+)?(?:from\s+)?github\b/i.test(trimmed) || /\bfrom\s+github\b/i.test(trimmed))
  ) {
    return { kind: "import", repoUrl: null };
  }

  return null;
}

export function buildGithubImportAssistantReply(repoUrl: string | null): string {
  if (repoUrl) {
    return [
      `Afro AI can import **${repoUrl}** directly into this project workspace.`,
      "",
      "I've opened the **Import GitHub project** dialog prefilled with that repository URL:",
      "1. Click **Connect GitHub with OAuth** if your repository is private or not yet connected.",
      "2. Choose **Merge** (overwrite matching paths) or **Replace** (replace all project files) and an optional branch.",
      "3. Check the confirmation box and click **Import project files**.",
      "",
      "_Limits: up to 2 MB per file, 15 MB per project, 500 files (text + safe image/font binaries; generated folders and Git LFS pointers are excluded). Importing loads files for editing and does not execute code._",
    ].join("\n");
  }

  return [
    "Yes — Afro AI can pull and import a GitHub repository directly into this project workspace.",
    "",
    "I've opened the **Import GitHub project** dialog for you:",
    "1. Paste your repository URL (for example `https://github.com/owner/repo` or a `/tree/branch/subfolder` link).",
    "2. Click **Connect GitHub with OAuth** if the repository is private or not yet connected.",
    "3. Choose **Merge** or **Replace**, confirm, and click **Import project files**.",
    "",
    "_Limits: up to 2 MB per file, 15 MB per project, 500 files (generated folders and Git LFS pointers excluded). Importing saves the files into your project for viewing, editing, and exporting back to GitHub — it does not automatically run imported code._",
  ].join("\n");
}
