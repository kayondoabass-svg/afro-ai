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
  packageSummary: string | null;
}

const ROOT_README_RE = /^readme(?:\.(?:md|mdx|txt))?$/i;
const NESTED_README_RE = /^(?:client|server|app|apps\/[^/]+|packages\/[^/]+)\/readme(?:\.(?:md|mdx|txt))?$/i;
const ALT_MANIFEST_RE = /^(?:pyproject\.toml|pubspec\.yaml|cargo\.toml|go\.mod|composer\.json)$/i;

const MAX_README_CHARS = 4000;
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
    }));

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
