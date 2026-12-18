import { validateProjectFiles, type ProjectFile } from "./project-file-policy";
import { redactPrivateCredentials } from "./chat-credential-safety";

export const AUTO_README_MARKER = "<!-- project-readme:auto -->";
export const AUTO_SECURITY_MARKER = "<!-- project-security:auto -->";

export interface ProjectDocsOptions {
  projectName?: string | null;
  description?: string | null;
  projectType?: "website" | "fullstack";
  prompt?: string | null;
  html?: string | null;
  files?: string[];
}

function cleanSingleLine(input: string | null | undefined, maxLen = 140): string {
  if (!input) return "";
  return redactPrivateCredentials(input)
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function extractHtmlMeta(html: string | null | undefined): {
  title: string;
  description: string;
  headings: string[];
} {
  if (!html) return { title: "", description: "", headings: [] };
  const title = cleanSingleLine(
    html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]*>/g, ""),
    90,
  );
  const description = cleanSingleLine(
    html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)?.[1] ??
      html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i)?.[1],
    220,
  );
  const headings: string[] = [];
  const headingMatches = html.matchAll(/<h[12][^>]*>([\s\S]*?)<\/h[12]>/gi);
  for (const match of headingMatches) {
    const cleaned = cleanSingleLine(match[1].replace(/<[^>]*>/g, ""), 80);
    if (cleaned && !headings.includes(cleaned)) {
      headings.push(cleaned);
      if (headings.length >= 5) break;
    }
  }
  return { title, description, headings };
}

function resolveProjectName(opts: ProjectDocsOptions, htmlTitle: string): string {
  const candidates = [opts.projectName, htmlTitle];
  for (const candidate of candidates) {
    const cleaned = cleanSingleLine(candidate, 80);
    if (cleaned && !/^afro\s*ai$/i.test(cleaned) && !/^keyo(?:\s+technologies)?$/i.test(cleaned)) {
      return cleaned;
    }
  }
  return opts.projectType === "fullstack" ? "Full-Stack Web App" : "Web Project";
}

export function buildProjectReadme(opts: ProjectDocsOptions = {}): ProjectFile {
  const projectType = opts.projectType ?? "website";
  const htmlMeta = extractHtmlMeta(opts.html);
  const name = resolveProjectName(opts, htmlMeta.title);
  const summary =
    cleanSingleLine(opts.description, 320) ||
    htmlMeta.description ||
    cleanSingleLine(opts.prompt, 320) ||
    (projectType === "fullstack"
      ? "Full-stack React, TypeScript, Hono, and Cloudflare D1 application."
      : "Interactive web application built and maintained in this workspace.");

  const fileList = (opts.files && opts.files.length > 0
    ? opts.files
    : projectType === "fullstack"
      ? ["client/src/App.tsx", "server/index.ts", "server/routes.ts", "migrations/0001_initial.sql", "README.md", "SECURITY.md"]
      : ["index.html", "README.md", "SECURITY.md"]
  ).slice(0, 20);

  const lines: string[] = [
    `# ${name}`,
    "",
    summary,
    "",
    "## Project Overview",
    `- **Type:** ${projectType === "fullstack" ? "Full-stack web application (React + TypeScript + Hono + D1)" : "Web application / static site"}`,
    `- **Entry point:** ${projectType === "fullstack" ? "`client/index.html` and `server/index.ts`" : "`index.html`"}`,
  ];

  if (htmlMeta.headings.length > 0) {
    lines.push("", "## Key Sections");
    for (const h of htmlMeta.headings) {
      lines.push(`- ${h}`);
    }
  }

  lines.push("", "## Workspace Files");
  for (const filePath of fileList) {
    lines.push(`- \`${filePath}\``);
  }

  lines.push(
    "",
    "## Preview & Publishing",
    projectType === "fullstack"
      ? "Configure your database binding in `wrangler.toml`, apply migrations, and deploy when ready. Review `SECURITY.md` before exposing write APIs or user accounts."
      : "Preview changes directly inside the workspace and select **Publish** when ready to make the site live. Review `SECURITY.md` before connecting API keys or external services.",
    "",
    "## Security",
    "See `SECURITY.md` for this project's security rules, secret-handling standards, and vulnerability reporting process.",
    "",
    AUTO_README_MARKER,
    "",
  );

  return {
    name: "README.md",
    path: "README.md",
    language: "markdown",
    content: lines.join("\n"),
  };
}

export function buildProjectSecurityDoc(opts: {
  projectName?: string | null;
  projectType?: "website" | "fullstack";
} = {}): ProjectFile {
  const projectType = opts.projectType ?? "website";
  const name = resolveProjectName({ projectName: opts.projectName, projectType }, "");

  const lines: string[] = [
    `# Security Policy — ${name}`,
    "",
    "## Secret & Credential Hygiene",
    "- Never hardcode API keys, tokens, passwords, or private keys in HTML, JavaScript, TypeScript, JSON, or CSS files.",
    "- Never commit `.env` files or private key files (`*.pem`, `*.key`) to the workspace or version control.",
    "- Store backend credentials in environment variables or a Secrets Manager; never expose private secrets in client-side code.",
    "",
    "## Frontend & Input Safety",
    "- Avoid `eval()`, `new Function()`, `document.write()`, raw `innerHTML`, and `dangerouslySetInnerHTML` with untrusted input.",
    "- Do not use `javascript:` URLs in links, forms, or scripts.",
    "- Validate and sanitize all user-supplied data before rendering or forwarding it.",
    "",
  ];

  if (projectType === "fullstack") {
    lines.push(
      "## Backend, API & Data Protection",
      "- Use parameterized database queries; never interpolate user input into raw SQL strings.",
      "- Validate and explicitly allowlist request body fields before database writes (avoid passing raw `req.body` directly to creates/updates).",
      "- Require authentication and per-owner authorization checks on every private or write endpoint.",
      "- Validate any user-supplied URLs against private/loopback/metadata IP ranges before server-side `fetch()` calls (SSRF protection).",
      "- Set `httpOnly: true` and `Secure` on session cookies, and use an explicit CORS origin allowlist on authenticated APIs.",
      "",
    );
  } else {
    lines.push(
      "## Client-Side & Third-Party Integrations",
      "- Keep all form submissions, payment links, and API endpoints on `https://`.",
      "- Only include public client identifiers in frontend code; route any secret-bearing API call through a backend service.",
      "",
    );
  }

  lines.push(
    "## Reporting a Vulnerability",
    "- Do not disclose active security vulnerabilities in public issues or public forums.",
    "- Replace this placeholder with your security contact email before public launch: `security@your-domain.example`.",
    "",
    AUTO_SECURITY_MARKER,
    "",
  );

  return {
    name: "SECURITY.md",
    path: "SECURITY.md",
    language: "markdown",
    content: lines.join("\n"),
  };
}

export function buildProjectBaselineDocs(opts: ProjectDocsOptions = {}): ProjectFile[] {
  return validateProjectFiles([
    buildProjectReadme(opts),
    buildProjectSecurityDoc({ projectName: opts.projectName, projectType: opts.projectType }),
  ]);
}
