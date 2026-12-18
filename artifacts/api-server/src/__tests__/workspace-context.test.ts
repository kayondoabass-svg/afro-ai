import { describe, expect, it, vi } from "vitest";
import {
  buildConversationWorkspaceContext,
  buildWorkspaceContextSummary,
  formatWorkspaceSystemPrompt,
} from "../workspace-context";

describe("workspace-context", () => {
  it("prefers root README over nested README, caps excerpt at 4000 chars, and summarizes package.json", () => {
    const longReadme = `# Options App\n${"a".repeat(4500)}`;
    const summary = buildWorkspaceContextSummary([
      { path: "client/README.md", content: "# Client nested README" },
      { path: "/README.md", content: longReadme },
      {
        path: "package.json",
        content: JSON.stringify({
          name: "theoptionsapp",
          description: "Options trading tracker",
          scripts: { dev: "vite", build: "vite build", test: "vitest" },
          dependencies: { react: "^18.0.0", express: "^4.18.0" },
        }),
      },
      { path: "client/src/App.tsx", content: "export default function App() { return null; }" },
      { path: "server/index.ts", content: "console.log('hi')" },
      { path: "assets/logo.png", content: "iVBORw0KGgo=", encoding: "base64" },
    ]);

    expect(summary.fileCount).toBe(6);
    expect(summary.topFolders).toEqual(["assets", "client", "server"]);
    expect(summary.readmePath).toBe("README.md");
    expect(summary.readmeExcerpt?.length).toBeLessThanOrEqual(4000);
    expect(summary.readmeExcerpt).toContain("# Options App");
    expect(summary.packageSummary).toContain('"name":"theoptionsapp"');
    expect(summary.packageSummary).toContain('"scripts":["dev","build","test"]');

    const prompt = formatWorkspaceSystemPrompt(summary, "The Options App");
    expect(prompt).toContain('6 imported or saved files available inside their active Afro AI workspace ("The Options App")');
    expect(prompt).toContain("Never claim you cannot access project files");
    expect(prompt).toContain("README (README.md excerpt):");
    expect(prompt).toContain("assets/logo.png");
  });

  it("falls back to non-JS manifests like pyproject.toml and redacts private credentials", () => {
    const summary = buildWorkspaceContextSummary([
      { path: "pyproject.toml", content: '[project]\nname = "demo-api"\n# sk-proj-1234567890abcdefghijklmnop' },
      { path: "app/main.py", content: "print('ok')" },
    ]);

    expect(summary.readmePath).toBeNull();
    expect(summary.readmeExcerpt).toBeNull();
    expect(summary.packageSummary).toContain("pyproject.toml:");
    expect(summary.packageSummary).not.toContain("sk-proj-1234567890abcdefghijklmnop");

    const prompt = formatWorkspaceSystemPrompt(summary);
    expect(prompt).toContain("No README file was found among the imported workspace files.");
  });

  it("caps fileSample at 80 sorted paths and returns null prompt for empty workspaces", () => {
    expect(formatWorkspaceSystemPrompt(buildWorkspaceContextSummary([]))).toBeNull();

    const many = Array.from({ length: 120 }, (_, i) => ({
      path: `src/file-${String(i).padStart(3, "0")}.ts`,
      content: "export const x = 1;",
    }));
    const summary = buildWorkspaceContextSummary(many);
    expect(summary.fileCount).toBe(120);
    expect(summary.fileSample).toHaveLength(80);
    expect(summary.fileSample[0]).toBe("src/file-000.ts");
  });

  it("fails soft when listFiles throws so chat never breaks", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await buildConversationWorkspaceContext({
      userId: "user-1",
      conversationId: 99,
      listFiles: async () => {
        throw new Error("D1 timeout");
      },
    });
    expect(result).toEqual({ fileCount: 0, readmeFound: false, systemPrompt: null });
    warn.mockRestore();
  });

  it("excludes .env, private keys/certs, node_modules, and .git from workspace context and includes Q&A priority", () => {
    const summary = buildWorkspaceContextSummary([
      { path: ".env", content: "DATABASE_URL=postgres://user:pass@host/db" },
      { path: ".env.production", content: "SECRET=123456" },
      { path: "certs/server.pem", content: "-----BEGIN PRIVATE KEY-----" },
      { path: "keys/id_rsa", content: "private" },
      { path: "node_modules/react/index.js", content: "module.exports = {}" },
      { path: ".git/config", content: "[core]" },
      { path: "README.md", content: "# Safe App\nThis is a safe readme." },
      { path: "src/index.ts", content: "export const ok = true;" },
    ]);

    expect(summary.fileCount).toBe(2);
    expect(summary.fileSample).toEqual(["README.md", "src/index.ts"]);
    const prompt = formatWorkspaceSystemPrompt(summary);
    expect(prompt).not.toContain(".env");
    expect(prompt).not.toContain("server.pem");
    expect(prompt).not.toContain("node_modules");
    expect(prompt).toContain("WORKSPACE CONVERSATION PRIORITY:");
  });

  it("extracts and injects SECURITY.md alongside README.md with credential redaction", () => {
    const summary = buildWorkspaceContextSummary([
      { path: "README.md", content: "# Savannah Coffee\nSpecialty coffee shop online ordering app." },
      { path: "SECURITY.md", content: "# Security Policy — Savannah Coffee\n- Never commit secrets like sk-proj-1234567890abcdefghijklmnop.\n- Avoid innerHTML." },
      { path: "index.html", content: "<!doctype html><html><body><h1>Savannah Coffee</h1></body></html>" },
    ]);

    expect(summary.readmePath).toBe("README.md");
    expect(summary.securityPath).toBe("SECURITY.md");
    expect(summary.securityExcerpt).toContain("# Security Policy — Savannah Coffee");
    expect(summary.securityExcerpt).not.toContain("sk-proj-1234567890abcdefghijklmnop");

    const prompt = formatWorkspaceSystemPrompt(summary, "Savannah Coffee");
    expect(prompt).toContain("README (README.md excerpt):");
    expect(prompt).toContain("SECURITY (SECURITY.md excerpt):");
    expect(prompt).toContain("Follow the project's SECURITY guidelines above");
  });
});
