import { redactPrivateCredentials } from "./chat-credential-safety";

export interface WorkspaceFileEntry {
  path: string;
  content: string;
  encoding?: string | null;
}

export interface WorkspaceContextSummary {
  fileCount: number;
  topFolders: string[];
  fileSample: string[];
  readmePath: string | null;
  readmeExcerpt: string | null;
  securityPath: string | null;
  securityExcerpt: string | null;
  packageSummary: string | null;
}

const ROOT_README_RE = /^readme(?:\.(?:md|mdx|txt))?$/i;
const NESTED_README_RE = /^(?:client|server|app|apps\/[^/]+|packages\/[^/]+)\/readme(?:\.(?:md|mdx|txt))?$/i;
const ROOT_SECURITY_RE = /^(?:security(?:\.(?:md|mdx|txt))?|\.well-known\/security\.txt)$/i;
const NESTED_SECURITY_RE = /^(?:docs|\.github)\/security(?:\.(?:md|mdx|txt))?$/i;
const ALT_MANIFEST_RE = /^(?:pyproject\.toml|pubspec\.yaml|cargo\.toml|go\.mod|composer\.json)$/i;
const IGNORED_WORKSPACE_DIR_RE = /(?:^|\/)(?:node_modules|\.git|dist|build|\.next|\.nuxt|\.svelte-kit|\.turbo|\.cache|coverage|__pycache__|\.venv|venv)(?:\/|$)/i;
const SENSITIVE_WORKSPACE_FILE_RE = /(?:^|\/)(?:\.env(?:\.[^/]+)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|credentials(?:\.[^/]+)?|secrets?(?:\.[^/]+)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|service[-_]?account.*\.json)$|\.(?:pem|key|p12|pfx|keystore)$/i;

const MAX_README_CHARS = 4000;
const MAX_SECURITY_CHARS = 2500;
const MAX_ALT_MANIFEST_CHARS = 800;
const MAX_FILE_LIST_ITEMS = 80;

export function buildWorkspaceContextSummary(
  files: WorkspaceFileEntry[],
): WorkspaceContextSummary {
  const normalized = files
    .filter((f) => typeof f.path === "string" && f.path.trim().length > 0)
    .map((f) => ({
      path: f.path.replace(/^\/+/, ""),
      content: f.encoding === "base64" ? "" : typeof f.content === "string" ? f.content : "",
      isBinary: f.encoding === "base64",
    }))
    .filter((f) => !IGNORED_WORKSPACE_DIR_RE.test(f.path) && !SENSITIVE_WORKSPACE_FILE_RE.test(f.path));

  const folderSet = new Set<string>();
  for (const file of normalized) {
    const parts = file.path.split("/");
    if (parts.length > 1 && parts[0]) {
      folderSet.add(parts[0]);
    }
  }

  const textFiles = normalized.filter((f) => !f.isBinary);

  // Prefer root README first, then nested README in common workspace roots
  const readmeFile =
    textFiles.find((f) => ROOT_README_RE.test(f.path)) ??
    textFiles.find((f) => NESTED_README_RE.test(f.path)) ??
    textFiles.find((f) => /(?:^|\/)readme(?:\.(?:md|mdx|txt))?$/i.test(f.path));

  const readmeExcerpt = readmeFile && readmeFile.content.trim().length > 0
    ? redactPrivateCredentials(readmeFile.content.slice(0, MAX_README_CHARS).trim())
    : null;

  const securityFile =
    textFiles.find((f) => ROOT_SECURITY_RE.test(f.path)) ??
    textFiles.find((f) => NESTED_SECURITY_RE.test(f.path)) ??
    textFiles.find((f) => /(?:^|\/)security(?:\.(?:md|mdx|txt))?$/i.test(f.path));

  const securityExcerpt = securityFile && securityFile.content.trim().length > 0
    ? redactPrivateCredentials(securityFile.content.slice(0, MAX_SECURITY_CHARS).trim())
    : null;

  let packageSummary: string | null = null;
  const pkgFile =
    textFiles.find((f) => /^package\.json$/i.test(f.path)) ??
    textFiles.find((f) => /(?:^|\/)package\.json$/i.test(f.path));

  if (pkgFile) {
    try {
      const parsed = JSON.parse(pkgFile.content) as {
        name?: string;
        description?: string;
        scripts?: Record<string, string>;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
      };
      const scriptNames = Object.keys(parsed.scripts ?? {}).slice(0, 10);
      const depNames = Object.keys(parsed.dependencies ?? {}).slice(0, 15);
      const devDepNames = depNames.length === 0 ? Object.keys(parsed.devDependencies ?? {}).slice(0, 10) : [];
      packageSummary = redactPrivateCredentials(
        JSON.stringify({
          file: pkgFile.path,
          name: parsed.name,
          description: parsed.description,
          scripts: scriptNames,
          dependencies: depNames.length > 0 ? depNames : devDepNames,
        }),
      );
    } catch {
      packageSummary = null;
    }
  } else {
    const altManifest = textFiles.find((f) => ALT_MANIFEST_RE.test(f.path));
    if (altManifest && altManifest.content.trim().length > 0) {
      packageSummary = `${altManifest.path}:\n${redactPrivateCredentials(altManifest.content.slice(0, MAX_ALT_MANIFEST_CHARS).trim())}`;
    }
  }

  return {
    fileCount: normalized.length,
    topFolders: Array.from(folderSet).sort().slice(0, 25),
    fileSample: normalized
      .map((f) => f.path)
      .sort()
      .slice(0, MAX_FILE_LIST_ITEMS),
    readmePath: readmeFile?.path ?? null,
    readmeExcerpt,
    securityPath: securityFile?.path ?? null,
    securityExcerpt,
    packageSummary,
  };
}

export function formatWorkspaceSystemPrompt(
  summary: WorkspaceContextSummary,
  projectName?: string,
): string | null {
  if (summary.fileCount === 0) {
    return null;
  }

  const lines: string[] = [
    `The user has ${summary.fileCount} imported or saved files available inside their active Afro AI workspace${projectName ? ` ("${projectName}")` : ""}.`,
    "You DO have access to these workspace files via the project summary below. Never claim you cannot access project files or repository files when files are present in the workspace; answer directly from this context, and if the user asks to inspect or edit a specific file whose full contents are not shown below, note the file path and tell them they can open it in Project files & review or turn on Project tools to apply reviewed edits directly.",
  ];

  if (summary.topFolders.length > 0) {
    lines.push(`Top-level folders: ${summary.topFolders.join(", ")}`);
  }

  if (summary.packageSummary) {
    lines.push(`Manifest summary: ${summary.packageSummary}`);
  }

  lines.push(
    `Workspace file paths (up to ${MAX_FILE_LIST_ITEMS} of ${summary.fileCount}):\n${summary.fileSample.join("\n")}`,
  );

  if (summary.readmeExcerpt) {
    lines.push(
      `README (${summary.readmePath ?? "README"} excerpt):\n"""\n${summary.readmeExcerpt}\n"""`,
    );
  } else {
    lines.push("No README file was found among the imported workspace files.");
  }

  if (summary.securityExcerpt) {
    lines.push(
      `SECURITY (${summary.securityPath ?? "SECURITY.md"} excerpt):\n"""\n${summary.securityExcerpt}\n"""`,
    );
  }

  lines.push(
    [
      "WORKSPACE CONVERSATION PRIORITY:",
      "- If the user asks anything about their app or project — what it does, its README, security policy, architecture, files, features, bugs, or setup — answer directly using the workspace summary, README, and SECURITY excerpts above. Do NOT generate a replacement single-file HTML website, do NOT output [BUILD PLAN], and do NOT ask for a business name or coding experience level.",
      "- Follow the project's SECURITY guidelines above whenever advising on or generating edits for this project.",
      "- If the user asks to edit a specific file directly, tell them they can open it in Project files & review or turn on Project tools to apply reviewed edits.",
      "- Only follow single-file HTML builder instructions if the user explicitly asks to build a brand-new standalone HTML page from scratch.",
    ].join("\n"),
  );

  return lines.join("\n\n");
}

export async function buildConversationWorkspaceContext(params: {
  userId: string;
  conversationId: number;
  projectName?: string;
  listFiles: (userId: string, conversationId: number) => Promise<WorkspaceFileEntry[]>;
}): Promise<{
  fileCount: number;
  readmeFound: boolean;
  systemPrompt: string | null;
}> {
  try {
    const files = await params.listFiles(params.userId, params.conversationId);
    if (!Array.isArray(files) || files.length === 0) {
      return { fileCount: 0, readmeFound: false, systemPrompt: null };
    }
    const summary = buildWorkspaceContextSummary(files);
    const systemPrompt = formatWorkspaceSystemPrompt(summary, params.projectName);
    return {
      fileCount: summary.fileCount,
      readmeFound: Boolean(summary.readmeExcerpt),
      systemPrompt,
    };
  } catch (err) {
    console.warn("[workspace-context] could not load workspace files (non-fatal):", err instanceof Error ? err.message : err);
    return { fileCount: 0, readmeFound: false, systemPrompt: null };
  }
}
