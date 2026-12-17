import crypto from "crypto";
import { db } from "./db";
import { userGithubTokens, type UserGithubToken } from "@shared/schema";
import { eq } from "drizzle-orm";
import type { ProjectFile } from "./project-files";
import { validateProjectFiles, ProjectFileError, PROJECT_FILE_LIMITS, projectFileBytes, isBinaryProjectPath } from "./project-file-policy";

// @octokit/rest v22 is ESM-only. Our prod build outputs CommonJS, so a static
// `import { Octokit } from "@octokit/rest"` becomes a `require()` at runtime
// and crashes with ERR_REQUIRE_ESM. Load it lazily via dynamic import, which
// Node treats as a real ESM import even from a CJS bundle.
type OctokitCtor = new (opts?: { auth?: string }) => any;
let _OctokitCached: OctokitCtor | null = null;
async function getOctokit(auth?: string): Promise<any> {
  if (!_OctokitCached) {
    const mod = await import("@octokit/rest");
    _OctokitCached = mod.Octokit as unknown as OctokitCtor;
  }
  return new _OctokitCached(auth ? { auth } : undefined);
}

const CLIENT_ID = process.env.GITHUB_OAUTH_CLIENT_ID || "";
const CLIENT_SECRET = process.env.GITHUB_OAUTH_CLIENT_SECRET || "";
const REQUESTED_SCOPES = "repo";

export function isGithubOAuthConfigured(): boolean {
  return Boolean(CLIENT_ID && CLIENT_SECRET);
}

// ---- token encryption -------------------------------------------------------
// We never store raw GitHub tokens on disk. AES-256-GCM with a key derived from
// the existing SESSION_SECRET (set in prod via /srv/afro-ai/shared/.env). If
// SESSION_SECRET is missing we fall back to a deterministic dev-only key so
// the feature still works locally — but in that case the cipher is not really
// protecting against a leaked DB dump.
function getKey(): Buffer {
  // Prefer a dedicated key; fall back to SESSION_SECRET (already required in
  // prod). In production, REFUSE to start with the public-constant fallback
  // so a misconfigured deploy can never silently use a recoverable key.
  const seed = process.env.GITHUB_TOKEN_ENC_KEY || process.env.SESSION_SECRET;
  if (!seed) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Refusing to encrypt GitHub tokens: SESSION_SECRET (or GITHUB_TOKEN_ENC_KEY) is not set");
    }
    // Dev-only fallback. NEVER reached in prod because of the throw above.
    return crypto.createHash("sha256").update("gh-token:afro-ai-dev-only").digest();
  }
  return crypto.createHash("sha256").update(`gh-token:${seed}`).digest();
}

// Open-redirect guard for the OAuth returnTo parameter. We only allow paths
// on this same site — no protocol-relative URLs, no absolute URLs, no
// javascript: tricks. Anything sketchy falls back to /ai-chat.
export function safeReturnTo(input: unknown): string {
  if (typeof input !== "string" || input.length === 0 || input.length > 512) return "/ai-chat";
  // Must start with a single slash and NOT a second slash (which would be
  // protocol-relative, e.g. "//evil.com").
  if (!input.startsWith("/") || input.startsWith("//")) return "/ai-chat";
  // Block any URL scheme that snuck in.
  if (/^\/[a-z]+:/i.test(input) || /[\r\n]/.test(input)) return "/ai-chat";
  return input;
}
export function encryptToken(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64")}.${tag.toString("base64")}.${enc.toString("base64")}`;
}
export function decryptToken(packed: string): string {
  const [ivB64, tagB64, encB64] = packed.split(".");
  if (!ivB64 || !tagB64 || !encB64) throw new Error("Malformed token blob");
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const enc = Buffer.from(encB64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
}

// ---- OAuth helpers ----------------------------------------------------------
function callbackUrl(req: any): string {
  // In prod we ALWAYS use the public domain because that's the URL registered
  // on the GitHub OAuth App. In dev we use whatever host the request came in
  // on so Replit preview / localhost both work.
  if (process.env.NODE_ENV === "production") {
    return "https://afroaigroup.com/api/github/callback";
  }
  const proto = (req.headers["x-forwarded-proto"] as string) || req.protocol || "https";
  const host = req.get("host");
  return `${proto}://${host}/api/github/callback`;
}

export function buildAuthorizeUrl(req: any, state: string): string {
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: callbackUrl(req),
    scope: REQUESTED_SCOPES,
    state,
    allow_signup: "true",
  });
  return `https://github.com/login/oauth/authorize?${params.toString()}`;
}

export async function exchangeCodeForToken(code: string, req: any): Promise<{ accessToken: string; scopes: string }> {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Accept": "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl(req),
    }),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error_description || data.error || "GitHub token exchange failed");
  }
  return { accessToken: data.access_token, scopes: data.scope || "" };
}

// ---- token CRUD -------------------------------------------------------------
export async function saveUserToken(userId: string, accessToken: string, scopes: string): Promise<UserGithubToken> {
  const octokit = await getOctokit(accessToken);
  const { data: gh } = await octokit.users.getAuthenticated();
  const row = {
    userId,
    githubLogin: gh.login,
    githubUserId: String(gh.id),
    accessTokenEnc: encryptToken(accessToken),
    scopes,
  };
  const [saved] = await db
    .insert(userGithubTokens)
    .values(row)
    .onConflictDoUpdate({
      target: userGithubTokens.userId,
      set: {
        githubLogin: row.githubLogin,
        githubUserId: row.githubUserId,
        accessTokenEnc: row.accessTokenEnc,
        scopes: row.scopes,
        connectedAt: new Date(),
      },
    })
    .returning();
  return saved;
}

export async function getUserToken(userId: string): Promise<UserGithubToken | undefined> {
  const [row] = await db.select().from(userGithubTokens).where(eq(userGithubTokens.userId, userId));
  return row;
}

export async function deleteUserToken(userId: string): Promise<void> {
  await db.delete(userGithubTokens).where(eq(userGithubTokens.userId, userId));
}

// ---- push helper ------------------------------------------------------------
function sanitizeRepoName(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9._-]/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100);
}

const README_TEMPLATE = (title: string, publishedUrl?: string) => `# ${title}

Built with [Afro AI](https://afroaigroup.com) — the AI-powered platform that
helps creators build websites, apps, tools, and dashboards.

${publishedUrl ? `**Live demo:** ${publishedUrl}\n` : ""}
## Run it locally

Open \`index.html\` in your browser. That's it — it's a single-page app.

## Deploy it

You can host this for free on:

- **GitHub Pages** — Settings → Pages → Deploy from branch → main → root
- **Vercel** — drag-and-drop \`index.html\` to vercel.com
- **Netlify** — drag-and-drop to app.netlify.com/drop
`;

const GITIGNORE = `.DS_Store
node_modules/
.env
.env.local
*.log
.vercel
.netlify
`;

export interface PushResult {
  repoUrl: string;
  htmlUrl: string;
  owner: string;
  repo: string;
  created: boolean;
}

export async function pushHtmlToRepo(opts: {
  userId: string;
  repoName: string;
  htmlContent: string;
  title: string;
  visibility: "public" | "private";
  commitMessage?: string;
  publishedUrl?: string;
}): Promise<PushResult> {
  // The legacy single-HTML endpoint is create-only. Existing repositories must
  // use the preview + expectedSha + atomic export flow instead.
  if (typeof opts.title !== "string" || !opts.title.trim() || opts.title.length > 200 ||
      /[\x00-\x1f\x7f]/.test(opts.title)) {
    throw new GithubProjectError(400, "Title must contain 1–200 characters on one line.");
  }
  if (opts.commitMessage !== undefined &&
      (typeof opts.commitMessage !== "string" || !opts.commitMessage.trim() ||
       opts.commitMessage.length > 500 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(opts.commitMessage))) {
    throw new GithubProjectError(400, "Commit message must contain 1–500 characters.");
  }
  if (opts.publishedUrl !== undefined) {
    if (typeof opts.publishedUrl !== "string" || opts.publishedUrl.length > 2048 ||
        /[\x00-\x20\x7f]/.test(opts.publishedUrl)) {
      throw new GithubProjectError(400, "Published URL must be a valid HTTP(S) URL of at most 2048 characters.");
    }
    let url: URL;
    try { url = new URL(opts.publishedUrl); }
    catch { throw new GithubProjectError(400, "Published URL must be a valid HTTP(S) URL of at most 2048 characters."); }
    if (!["https:", "http:"].includes(url.protocol) || !url.hostname || url.username || url.password) {
      throw new GithubProjectError(400, "Published URL must be a valid HTTP(S) URL of at most 2048 characters.");
    }
  }
  if (opts.commitMessage) assertSafeGithubFiles([{ path: "message.txt", content: opts.commitMessage }]);
  // Scan every generated file before any remote mutation (including repo creation).
  assertSafeGithubFiles([
    { path: "index.html", content: opts.htmlContent },
    { path: "README.md", content: README_TEMPLATE(opts.title, opts.publishedUrl) },
    { path: ".gitignore", content: GITIGNORE },
  ]);
  const tokenRow = await getUserToken(opts.userId);
  if (!tokenRow) throw new GithubProjectError(401, "GitHub account not connected.");
  const token = decryptToken(tokenRow.accessTokenEnc);
  const octokit = await getOctokit(token);

  const { data: identity } = await octokit.users.getAuthenticated();
  const owner = identity.login;
  const repo = sanitizeRepoName(opts.repoName);
  if (!repo) throw new Error("Repository name is empty after cleaning");

  // 1. Refuse all existing repositories: Contents API updates are not atomic
  // and cannot be tied to a reviewed branch SHA.
  try {
    await octokit.repos.get({ owner, repo });
  } catch (e: any) {
    if (e.status !== 404) throw e;
    // A concurrent creation fails rather than turning into an overwrite.
    await octokit.repos.createForAuthenticatedUser({
      name: repo, description: `${opts.title} — built with Afro AI`,
      private: opts.visibility === "private", auto_init: false,
    });
    // Only this successful create may proceed to write contents.
    const commitMessage = opts.commitMessage || "Initial commit — built with Afro AI";
    const files: Array<{ path: string; content: string }> = [
      { path: "index.html", content: opts.htmlContent },
      { path: "README.md", content: README_TEMPLATE(opts.title, opts.publishedUrl) },
      { path: ".gitignore", content: GITIGNORE },
    ];
    let firstHtmlUrl = "";
    for (const f of files) {
      const put = await octokit.repos.createOrUpdateFileContents({
        owner, repo, path: f.path, message: commitMessage,
        content: Buffer.from(f.content, "utf8").toString("base64"),
      });
      if (f.path === "index.html") firstHtmlUrl = put.data.content?.html_url || "";
    }
    return {
      repoUrl: `https://github.com/${owner}/${repo}`,
      htmlUrl: firstHtmlUrl || `https://github.com/${owner}/${repo}`,
      owner, repo, created: true,
    };
  }
  throw new GithubProjectError(409, "Repository already exists. Review changed files in the project export flow before pushing.");
}

export class GithubProjectError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Never return Octokit request objects/messages: they can contain credentials or file contents. */
export function githubErrorResponse(error: unknown): { status: number; error: string } {
  if (error instanceof ProjectFileError) return { status: error.status, error: error.message };
  if (error instanceof GithubProjectError) return { status: error.status, error: error.message };
  const status = (error as any)?.status;
  if (status === 401) return { status: 401, error: "GitHub authorization expired. Reconnect GitHub." };
  if (status === 403 || status === 429) return { status, error: "GitHub denied this request or its rate limit was reached." };
  if (status === 404) return { status: 404, error: "GitHub repository or branch not found, or access denied." };
  if (status === 409 || status === 422) return { status: 409, error: "Remote repository changed. Preview again before exporting." };
  return { status: 502, error: "GitHub operation failed. Please retry." };
}

const MAX_FILES = PROJECT_FILE_LIMITS.count;
const MAX_FILE_BYTES = PROJECT_FILE_LIMITS.fileBytes;
const MAX_TOTAL_BYTES = PROJECT_FILE_LIMITS.totalBytes;
const MAX_LOCKFILE_BYTES = 500_000;

const IGNORED_DIRECTORY_RE = /(^|\/)(?:\.git|node_modules|vendor|dist|build|\.next|\.nuxt|\.svelte-kit|\.turbo|\.cache|\.vite|\.parcel-cache|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.nyc_output|storybook-static|coverage|out|target|__pycache__|\.venv|venv|\.gradle|\.idea)(\/|$)/i;
const UNSUPPORTED_BINARY_RE = /\.(?:pdf|zip|gz|tar|tgz|7z|rar|mp[34]|mov|avi|mkv|wav|flac|exe|dll|so|dylib|jar|apk|ipa|dmg|sqlite|db|wasm|psd|ai|sketch|bin|pyc|o|a|map)$/i;
const LOCKFILE_RE = /(^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i;
const CHAT_PASTE_RE = /(^|\/)attached_assets\/Pasted-.*\.txt$/i;

function formatBytesMb(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

function summarizeLargestPaths(sized: Array<{ path: string; bytes: number }>): string {
  return [...sized]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 5)
    .map(item => `${item.path} (${formatBytesMb(item.bytes)})`)
    .join(", ");
}

/** Defense in depth for legacy HTML push as well as full project export. */
export function assertSafeGithubFiles(files: Array<{ path: string; content: string; encoding?: "base64"; name?: string; language?: string }>): void {
  const checked = validateProjectFiles(files.map(file => ({
    ...file, name: file.name ?? file.path?.split("/").pop(),
    language: file.language ?? (file.encoding === "base64" ? "binary" : "plaintext"),
  })));
  let bytes = 0;
  if (!files.length || files.length > MAX_FILES) throw new GithubProjectError(413, `Project must contain 1–${MAX_FILES} files.`);
  const seen = new Set<string>();
  for (const file of checked) {
    if (typeof file.path !== "string" || typeof file.content !== "string" ||
        !file.path || file.path.length > 512 || /[\\\x00-\x1f]/.test(file.path) ||
        file.path.startsWith("/") || file.path.split("/").some(p => !p || p === "." || p === "..") ||
        seen.has(file.path.toLowerCase())) {
      throw new GithubProjectError(400, "Project contains an invalid or duplicate file path.");
    }
    seen.add(file.path.toLowerCase());
    if (/(^|\/)(?:\.git|node_modules)(\/|$)/i.test(file.path) ||
        /(^|\/)(?:\.env(?!\.example$)(?:\..*)?|id_rsa|id_ed25519|credentials(?:\.json)?|\.npmrc|\.pypirc)$/i.test(file.path) ||
        /\.(?:pem|key|p12|pfx)$/i.test(file.path)) {
      throw new GithubProjectError(400, "Project contains a sensitive or excluded file. Remove it before exporting.");
    }
    const data = projectFileBytes(file);
    const scan = file.encoding === "base64" ? data.toString("latin1") + "\n" + data.toString("utf8") : file.content;
    if (/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[A-Z0-9]{16}|sk-(?:proj-)?[A-Za-z0-9_-]{20,})/.test(scan) ||
        /(?:api[_-]?key|secret|password|access[_-]?token|auth[_-]?token)\s*["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i.test(scan)) {
      throw new GithubProjectError(400, "Potential secret detected. Remove credentials before exporting.");
    }
    const size = data.length;
    bytes += size;
    if (size > MAX_FILE_BYTES || bytes > MAX_TOTAL_BYTES) throw new GithubProjectError(413, "Project exceeds the GitHub transfer size limit.");
    if (!file.encoding && file.content.includes("\0")) throw new GithubProjectError(400, "Unsupported binary file.");
  }
}

export function createGithubTransferRateLimiter(opts: { maxPerWindow?: number; windowMs?: number; maxTrackedUsers?: number } = {}) {
  const maxPerWindow = opts.maxPerWindow ?? 20;
  const windowMs = opts.windowMs ?? 60 * 60 * 1000;
  const maxTrackedUsers = opts.maxTrackedUsers ?? 2000;
  const hits = new Map<string, number[]>();
  return function checkGithubTransferLimit(userId: string, now = Date.now()): boolean {
    const recent = (hits.get(userId) || []).filter(ts => now - ts < windowMs);
    if (recent.length >= maxPerWindow) {
      hits.set(userId, recent);
      return false;
    }
    recent.push(now);
    hits.set(userId, recent);
    if (hits.size > maxTrackedUsers) {
      for (const [key, timestamps] of hits) {
        if (timestamps.every(ts => now - ts >= windowMs)) hits.delete(key);
        if (hits.size <= maxTrackedUsers) break;
      }
    }
    return true;
  };
}

async function githubClient(userId: string) {
  const token = await getUserToken(userId);
  if (!token) throw new GithubProjectError(401, "GitHub account not connected.");
  return getOctokit(decryptToken(token.accessTokenEnc));
}

async function githubImportClient(userId: string): Promise<{ api: any; authenticated: boolean }> {
  const token = await getUserToken(userId);
  if (token) return { api: await getOctokit(decryptToken(token.accessTokenEnc)), authenticated: true };
  return { api: await getOctokit(), authenticated: false };
}

function repoName(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_.-]{1,100}$/.test(value) || value === "." || value === "..") {
    throw new GithubProjectError(400, "Invalid repository name.");
  }
  return value;
}

function branchName(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 200 ||
      /[\s~^:?*\[\\\x00-\x1f]/.test(value) || value.includes("..") || value.includes("@{") ||
      value.split("/").some(p => !p || p.startsWith(".") || p.endsWith(".") || p.endsWith(".lock"))) {
    throw new GithubProjectError(400, "Invalid branch name.");
  }
  return value;
}

export function parseGithubRepository(input: unknown): { owner: string; repo: string } {
  if (typeof input !== "string") throw new GithubProjectError(400, "A GitHub repository URL is required.");
  let url: URL;
  try { url = new URL(input); } catch { throw new GithubProjectError(400, "Invalid GitHub repository URL."); }
  const match = url.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/?$/);
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port || url.username || url.password || url.search || url.hash || !match) {
    throw new GithubProjectError(400, "Use an https://github.com/owner/repository URL.");
  }
  return { owner: match[1], repo: repoName(match[2].replace(/\.git$/, "")) };
}

export function normalizeImportSubpath(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new GithubProjectError(400, "Subfolder must be a text path.");
  const cleaned = value.trim().replace(/^\/+|\/+$/g, "");
  if (!cleaned) return "";
  if (cleaned.length > 240 || /[\\\x00-\x1f]/.test(cleaned) || cleaned.split("/").some(seg => !seg || seg === "." || seg === "..")) {
    throw new GithubProjectError(400, "Invalid subfolder path.");
  }
  return cleaned;
}

export function parseGithubImportTarget(input: unknown): { owner: string; repo: string; branch?: string; subpath?: string } {
  if (typeof input !== "string") throw new GithubProjectError(400, "A GitHub repository URL is required.");
  let url: URL;
  try { url = new URL(input.trim()); } catch { throw new GithubProjectError(400, "Invalid GitHub repository URL."); }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port || url.username || url.password || url.search || url.hash) {
    throw new GithubProjectError(400, "Use an https://github.com/owner/repository URL.");
  }
  const rootMatch = url.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/?$/);
  if (rootMatch) {
    return { owner: rootMatch[1], repo: repoName(rootMatch[2].replace(/\.git$/, "")) };
  }
  const treeMatch = url.pathname.match(/^\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/tree\/([^/]+)(?:\/(.+))?\/?$/);
  if (treeMatch) {
    const owner = treeMatch[1];
    const repo = repoName(treeMatch[2].replace(/\.git$/, ""));
    const branch = branchName(decodeURIComponent(treeMatch[3]));
    const subpath = treeMatch[4] ? normalizeImportSubpath(decodeURIComponent(treeMatch[4])) : "";
    return { owner, repo, branch, ...(subpath ? { subpath } : {}) };
  }
  throw new GithubProjectError(400, "Use an https://github.com/owner/repository or /tree/branch/folder URL.");
}

export async function listUserRepositories(userId: string) {
  const api = await githubClient(userId);
  const { data } = await api.repos.listForAuthenticatedUser({
    sort: "updated",
    direction: "desc",
    per_page: 50,
    affiliation: "owner,collaborator,organization_member",
  });
  return (Array.isArray(data) ? data : []).map((r: any) => ({
    fullName: String(r.full_name || `${r.owner?.login}/${r.name}`),
    owner: String(r.owner?.login || ""),
    name: String(r.name || ""),
    url: `https://github.com/${r.owner?.login}/${r.name}`,
    defaultBranch: String(r.default_branch || "main"),
    private: Boolean(r.private),
    updatedAt: r.updated_at ? String(r.updated_at) : null,
    description: typeof r.description === "string" ? r.description.slice(0, 140) : "",
  })).filter(r => r.owner && r.name);
}

export async function listRepositoryBranches(userId: string, ownerInput: unknown, repoInput: unknown) {
  const owner = repoName(ownerInput);
  const repo = repoName(repoInput);
  const api = await githubClient(userId);
  const { data } = await api.repos.listBranches({ owner, repo, per_page: 50 });
  return (Array.isArray(data) ? data : []).map((b: any) => ({ name: String(b.name || "") })).filter(b => b.name);
}

export type ImportedProjectKind = "static-html" | "react-vite" | "nextjs" | "node-fullstack" | "python" | "generic";

export function detectImportedProjectKind(files: Array<{ path: string; content?: string; encoding?: string }>): {
  kind: ImportedProjectKind;
  label: string;
} {
  const paths = new Set(files.map(f => f.path.toLowerCase()));
  const pkgFile = files.find(f => f.path.toLowerCase() === "package.json" && f.encoding !== "base64");
  let deps: Record<string, string> = {};
  if (pkgFile?.content) {
    try {
      const parsed = JSON.parse(pkgFile.content);
      deps = { ...(parsed.dependencies || {}), ...(parsed.devDependencies || {}) };
    } catch {}
  }
  if (paths.has("next.config.js") || paths.has("next.config.mjs") || paths.has("next.config.ts") || "next" in deps) {
    return { kind: "nextjs", label: "Next.js App" };
  }
  const hasServer = [...paths].some(p => p.startsWith("server/") || p.startsWith("api/")) || "express" in deps || "fastify" in deps || "hono" in deps;
  const hasClient = [...paths].some(p => p.startsWith("client/") || p.startsWith("src/")) || "react" in deps || "vite" in deps;
  if (hasServer && hasClient) {
    return { kind: "node-fullstack", label: "Full-Stack App" };
  }
  if ([...paths].some(p => /^vite\.config\./.test(p)) || "vite" in deps || "react" in deps) {
    return { kind: "react-vite", label: "React / Vite App" };
  }
  if (paths.has("requirements.txt") || paths.has("pyproject.toml") || [...paths].some(p => p.endsWith(".py"))) {
    return { kind: "python", label: "Python Project" };
  }
  if (paths.has("index.html") || [...paths].some(p => !p.includes("/") && /\.html?$/i.test(p))) {
    return { kind: "static-html", label: "Static Website" };
  }
  return { kind: "generic", label: "Multi-file Project" };
}

function languageFor(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() || "";
  return ({ ts: "typescript", tsx: "typescript", js: "javascript", jsx: "javascript", html: "html", css: "css", json: "json", md: "markdown", py: "python", yml: "yaml", yaml: "yaml" } as Record<string, string>)[ext] || "plaintext";
}

export async function importGithubProject(opts: {
  userId: string;
  url: string;
  branch?: string;
  subpath?: string;
  sourceCodeOnly?: boolean;
}) {
  const parsed = parseGithubImportTarget(opts.url);
  const { owner, repo } = parsed;
  const subpath = normalizeImportSubpath(opts.subpath ?? parsed.subpath ?? "");
  const sourceCodeOnly = Boolean(opts.sourceCodeOnly);
  const { api, authenticated } = await githubImportClient(opts.userId);
  let repository: any;
  try {
    repository = (await api.repos.get({ owner, repo })).data;
  } catch (error: any) {
    if (!authenticated && (error?.status === 404 || error?.status === 401 || error?.status === 403)) {
      throw new GithubProjectError(401, "Could not read this repository without GitHub OAuth. Connect your GitHub account if the repository is private or rate-limited.");
    }
    throw error;
  }
  const branch = branchName(opts.branch ?? parsed.branch ?? repository.default_branch);
  const { data: ref } = await api.git.getRef({ owner, repo, ref: `heads/${branch}` });
  const sha = ref.object.sha;
  const { data: commit } = await api.git.getCommit({ owner, repo, commit_sha: sha });
  const { data: tree } = await api.git.getTree({ owner, repo, tree_sha: commit.tree.sha, recursive: "1" });
  if (tree.truncated || tree.tree.length > 5000) throw new GithubProjectError(413, "Repository tree is too large; try importing a specific subfolder (for example apps/web or src). Import was not saved.");
  const files: ProjectFile[] = [];
  const sizedFiles: Array<{ path: string; bytes: number }> = [];
  const excluded: Array<{ path: string; reason: string }> = [];
  const eligibleTextEntries: Array<{ entry: any; localPath: string }> = [];
  const eligibleBinaryEntries: Array<{ entry: any; localPath: string }> = [];
  const subpathPrefix = subpath ? `${subpath}/` : "";
  for (const entry of tree.tree) {
    if (entry.type === "tree") continue;
    const rawPath = String(entry.path || "");
    if (subpathPrefix) {
      if (!rawPath.startsWith(subpathPrefix)) continue;
    }
    const path = subpathPrefix ? rawPath.slice(subpathPrefix.length) : rawPath;
    if (!path) continue;
    let reason = "";
    if (entry.type === "commit" || entry.mode === "160000") reason = "Submodule is not imported";
    else if (entry.mode === "120000") reason = "Symbolic link is not imported";
    else if (entry.type !== "blob") reason = "Unsupported tree entry";
    else if (IGNORED_DIRECTORY_RE.test(path)) reason = "Dependency or generated directory";
    else if (CHAT_PASTE_RE.test(path)) reason = "Chat paste attachment excluded";
    else if (UNSUPPORTED_BINARY_RE.test(path)) reason = "Unsupported binary or generated file";
    else if (sourceCodeOnly && isBinaryProjectPath(path)) reason = "Skipped (Source code only mode)";
    else if (LOCKFILE_RE.test(path) && (entry.size ?? 0) > MAX_LOCKFILE_BYTES) reason = "Large lockfile excluded (> 500 KB)";
    else if ((entry.size ?? 0) > MAX_FILE_BYTES) reason = `File exceeds ${Math.round(MAX_FILE_BYTES / 1_000_000)} MB limit`;
    if (reason) { excluded.push({ path, reason }); continue; }
    if (isBinaryProjectPath(path)) eligibleBinaryEntries.push({ entry, localPath: path });
    else eligibleTextEntries.push({ entry, localPath: path });
  }
  if (subpath && eligibleTextEntries.length === 0 && eligibleBinaryEntries.length === 0 && excluded.length === 0) {
    throw new GithubProjectError(404, `Subfolder "${subpath}" was not found on branch ${branch}; import was not saved.`);
  }
  // Prioritize app binary assets (e.g. public/, src/) and smaller icons/fonts
  // before attached_assets/ screenshots so source code and key assets always fit.
  eligibleBinaryEntries.sort((a, b) => {
    const aAttached = /(^|\/)attached_assets\//i.test(a.localPath) ? 1 : 0;
    const bAttached = /(^|\/)attached_assets\//i.test(b.localPath) ? 1 : 0;
    if (aAttached !== bAttached) return aAttached - bAttached;
    return (a.entry.size ?? 0) - (b.entry.size ?? 0);
  });

  let total = 0;
  let skippedForBudgetCount = 0;
  for (const { entry, localPath: path } of [...eligibleTextEntries, ...eligibleBinaryEntries]) {
    const isBinary = isBinaryProjectPath(path);
    if (isBinary && (files.length + 1 > MAX_FILES || total + (entry.size ?? 0) > MAX_TOTAL_BYTES)) {
      excluded.push({ path, reason: `Skipped: ${Math.round(MAX_TOTAL_BYTES / 1_000_000)} MB project budget reached (source code preserved)` });
      skippedForBudgetCount++;
      continue;
    }
    const { data: blob } = await api.git.getBlob({ owner, repo, file_sha: entry.sha });
    if (blob.encoding !== "base64" || typeof blob.content !== "string") throw new GithubProjectError(502, "Unsupported GitHub blob encoding; import was not saved.");
    if (blob.content.length > Math.ceil(MAX_FILE_BYTES / 3) * 4 + 1024) {
      excluded.push({ path, reason: `File exceeds ${Math.round(MAX_FILE_BYTES / 1_000_000)} MB limit` });
      continue;
    }
    const encoded = blob.content.replace(/\s/g, "");
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw new GithubProjectError(502, "Invalid GitHub blob encoding; import was not saved.");
    }
    const buffer = Buffer.from(encoded, "base64");
    if (buffer.toString("base64") !== encoded) throw new GithubProjectError(502, "Invalid GitHub blob encoding; import was not saved.");
    if (buffer.length > MAX_FILE_BYTES) {
      excluded.push({ path, reason: `File exceeds ${Math.round(MAX_FILE_BYTES / 1_000_000)} MB limit` });
      continue;
    }
    if (LOCKFILE_RE.test(path) && buffer.length > MAX_LOCKFILE_BYTES) {
      excluded.push({ path, reason: "Large lockfile excluded (> 500 KB)" });
      continue;
    }
    // Pointer detection precedes extension-based binary handling: an image.png
    // containing an LFS pointer must never be treated as the image itself.
    if (buffer.toString("utf8", 0, 64).startsWith("version https://git-lfs.github.com/spec/v1")) {
      excluded.push({ path, reason: "Git LFS pointer (object not imported)" }); continue;
    }
    let content: string;
    let candidate: ProjectFile;
    if (isBinary) {
      candidate = { path, name: path.split("/").pop()!, language: "binary", encoding: "base64", content: buffer.toString("base64") };
    } else {
      try { content = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
      catch { excluded.push({ path, reason: "Non-UTF-8 or unsupported binary file" }); continue; }
      if (content.includes("\0")) { excluded.push({ path, reason: "Unsupported binary file" }); continue; }
      candidate = { path, name: path.split("/").pop()!, language: languageFor(path), content };
    }
    try { assertSafeGithubFiles([candidate]); }
    catch (error) {
      if (!(error instanceof GithubProjectError) && !(error instanceof ProjectFileError)) throw error;
      const reason = path.split("/").at(-1)?.toLowerCase() === ".gitattributes" &&
        /(?:^|\s)filter\s*=\s*lfs(?:\s|$)/im.test(buffer.toString("utf8"))
        ? "Git LFS tracking attributes are unsupported" : "Sensitive content or unsafe project file excluded";
      excluded.push({ path: /^[A-Za-z0-9_./@()+ -]{1,240}$/.test(path) ? path : "[redacted path]", reason }); continue;
    }
    const nextCount = files.length + 1;
    const nextTotal = total + buffer.length;
    if (isBinary && (nextCount > MAX_FILES || nextTotal > MAX_TOTAL_BYTES)) {
      excluded.push({ path, reason: `Skipped: ${Math.round(MAX_TOTAL_BYTES / 1_000_000)} MB project budget reached (source code preserved)` });
      skippedForBudgetCount++;
      continue;
    }
    if (nextCount > MAX_FILES) {
      throw new GithubProjectError(413, `Repository exceeds ${MAX_FILES} supported files; import was not saved. Largest files: ${summarizeLargestPaths([...sizedFiles, { path, bytes: buffer.length }])}.`);
    }
    if (nextTotal > MAX_TOTAL_BYTES) {
      const largest = summarizeLargestPaths([...sizedFiles, { path, bytes: buffer.length }]);
      throw new GithubProjectError(413, `Repository exceeds the ${Math.round(MAX_TOTAL_BYTES / 1_000_000)} MB transfer limit (${formatBytesMb(nextTotal)} across ${nextCount} files; largest: ${largest}); import was not saved.`);
    }
    total = nextTotal;
    files.push(candidate);
    sizedFiles.push({ path, bytes: buffer.length });
  }
  if (!files.length) throw new GithubProjectError(400, "Repository contains no supported, safe files.");
  validateProjectFiles(files);
  const detected = detectImportedProjectKind(files);
  return {
    files,
    repo: { owner, name: repo, branch, sha, ...(subpath ? { subpath } : {}) },
    summary: {
      importedCount: files.length,
      excludedCount: excluded.length,
      totalBytes: total,
      projectKind: detected.kind,
      projectKindLabel: detected.label,
      skippedForBudgetCount,
      sourceCodeOnly,
    },
    excluded: excluded.map(entry => ({
      ...entry,
      path: /^[A-Za-z0-9_./@()+ -]{1,240}$/.test(entry.path) &&
        !/(?:gh[pousr]_|github_pat_|AKIA|ASIA|sk-|AIza|eyJ)/.test(entry.path) ? entry.path : "[redacted path]",
    })),
  };
}

type ExportOptions = { userId: string; repoName: string; branch?: string; visibility: "public" | "private"; files: ProjectFile[] };

async function exportContext(opts: ExportOptions) {
  assertSafeGithubFiles(opts.files);
  const repo = repoName(opts.repoName);
  if (!["public", "private"].includes(opts.visibility)) throw new GithubProjectError(400, "Visibility must be public or private.");
  const api = await githubClient(opts.userId);
  const { data: identity } = await api.users.getAuthenticated();
  const owner = identity.login;
  let repository: any;
  try { repository = (await api.repos.get({ owner, repo })).data; }
  catch (error: any) { if (error.status !== 404) throw error; }
  if (repository && repository.owner.login.toLowerCase() !== owner.toLowerCase()) throw new GithubProjectError(403, "Only repositories owned by your connected account can be exported.");
  if (repository && repository.permissions && repository.permissions.push === false) {
    throw new GithubProjectError(403, "Your connected GitHub account does not have push permission for this repository.");
  }
  const branch = branchName(opts.branch ?? repository?.default_branch ?? "main");
  let baseSha: string | null = null;
  let baseTree: string | undefined;
  let entries: any[] = [];
  if (repository) {
    // Missing branches are deliberately not created on existing repositories.
    baseSha = (await api.git.getRef({ owner, repo, ref: `heads/${branch}` })).data.object.sha;
    const commit = (await api.git.getCommit({ owner, repo, commit_sha: baseSha })).data;
    baseTree = commit.tree.sha;
    const tree = (await api.git.getTree({ owner, repo, tree_sha: baseTree, recursive: "1" })).data;
    if (tree.truncated || tree.tree.length > 5000) throw new GithubProjectError(413, "Remote tree is too large to safely preview.");
    entries = tree.tree;
    // A remote LFS attribute rule can silently turn raw blob uploads into LFS
    // pointers on subsequent clones. Refuse the export before any mutation.
    for (const entry of entries) {
      if (entry.type !== "blob" || !/(^|\/)\.gitattributes$/i.test(entry.path)) continue;
      if (entry.mode !== "100644" && entry.mode !== "100755") {
        throw new GithubProjectError(409, "Remote Git attributes are unsafe for project export.");
      }
      if (entry.size > MAX_FILE_BYTES) throw new GithubProjectError(409, "Remote Git attributes are too large to verify.");
      const { data: blob } = await api.git.getBlob({ owner, repo, file_sha: entry.sha });
      if (blob.encoding !== "base64" || typeof blob.content !== "string") throw new GithubProjectError(409, "Remote Git attributes cannot be verified.");
      const encoded = blob.content.replace(/\s/g, "");
      if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
        throw new GithubProjectError(409, "Remote Git attributes cannot be verified.");
      }
      const data = Buffer.from(encoded, "base64");
      if (data.toString("base64") !== encoded) throw new GithubProjectError(409, "Remote Git attributes cannot be verified.");
      if (data.length > MAX_FILE_BYTES || /(?:^|\s)filter\s*=\s*lfs(?:\s|$)/im.test(data.toString("utf8"))) {
        throw new GithubProjectError(409, "Remote Git LFS tracking is unsupported.");
      }
    }
  }
  for (const file of opts.files) {
    if (entries.some(entry => (entry.path === file.path && (entry.type !== "blob" || entry.mode === "120000")) ||
        (file.path.startsWith(`${entry.path}/`) && entry.type !== "tree") || entry.path.startsWith(`${file.path}/`))) {
      throw new GithubProjectError(409, "A project path conflicts with a remote directory, symlink, or submodule.");
    }
  }
  return { api, owner, repo, branch, baseSha, baseTree, entries, repository };
}

export async function previewGithubExport(opts: ExportOptions) {
  const ctx = await exportContext(opts);
  return {
    owner: ctx.owner, repoName: ctx.repo, branch: ctx.branch, baseSha: ctx.baseSha,
    files: opts.files.map(file => {
      const existing = ctx.entries.find(entry => entry.path === file.path);
       const bytes = projectFileBytes(file);
      const sha = crypto.createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
       return { path: file.path, bytes: bytes.length, ...(file.encoding ? { encoding: file.encoding } : {}),
         change: !existing ? "add" : existing.sha === sha ? "unchanged" : "update" };
    }),
  };
}

export async function exportGithubProject(opts: ExportOptions & { expectedSha: string | null; message: string }) {
  if (opts.expectedSha !== null && (typeof opts.expectedSha !== "string" || !/^[a-f0-9]{40}$/i.test(opts.expectedSha))) throw new GithubProjectError(400, "expectedSha must be the preview baseSha (or null for a new repository).");
  if (typeof opts.message !== "string" || !opts.message.trim() || opts.message.length > 500) throw new GithubProjectError(400, "Commit message must contain 1–500 characters.");
  // Commit messages can contain secrets too.
  assertSafeGithubFiles([{ path: "message.txt", content: opts.message }]);
  const ctx = await exportContext(opts);
  const { api, owner, repo, branch } = ctx;
  if (ctx.baseSha !== opts.expectedSha) throw new GithubProjectError(409, "Remote branch changed. Preview again before exporting.");
  let parent = ctx.baseSha;
  let baseTree = ctx.baseTree;
  const created = !ctx.repository;
  if (created) {
    // GitHub Git Database APIs require an initialized repository.
    const result = await api.repos.createForAuthenticatedUser({ name: repo, private: opts.visibility === "private", auto_init: true });
    const initialBranch = result.data.default_branch;
    parent = (await api.git.getRef({ owner, repo, ref: `heads/${initialBranch}` })).data.object.sha;
    baseTree = (await api.git.getCommit({ owner, repo, commit_sha: parent })).data.tree.sha;
    if (branch !== initialBranch) await api.git.createRef({ owner, repo, ref: `refs/heads/${branch}`, sha: parent });
  }
  const tree: any[] = [];
  for (const file of opts.files) {
     const blob = await api.git.createBlob({ owner, repo, content: projectFileBytes(file).toString("base64"), encoding: "base64" });
    const existing = ctx.entries.find(entry => entry.path === file.path);
    tree.push({ path: file.path, mode: existing?.mode === "100755" ? "100755" : "100644", type: "blob", sha: blob.data.sha });
  }
  const resultTree = await api.git.createTree({ owner, repo, base_tree: baseTree, tree });
  const commit = await api.git.createCommit({ owner, repo, message: opts.message, tree: resultTree.data.sha, parents: [parent] });
  // Recheck immediately before update, then rely on non-force fast-forward semantics for races.
  const current = await api.git.getRef({ owner, repo, ref: `heads/${branch}` });
  if (current.data.object.sha !== parent) throw new GithubProjectError(409, "Remote branch changed during export. Preview again.");
  await api.git.updateRef({ owner, repo, ref: `heads/${branch}`, sha: commit.data.sha, force: false });
  return { owner, repoName: repo, branch, sha: commit.data.sha, created, repoUrl: `https://github.com/${owner}/${repo}` };
}
