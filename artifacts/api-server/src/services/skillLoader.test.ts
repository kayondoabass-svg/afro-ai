import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getAvailableSkills,
  buildSkillMenuPrompt,
  loadSkillInstructions,
  loadSkillReference,
  clearSkillCache,
} from "./skillLoader";
import { scanProjectSecurity } from "./project-security-scanner";
import { runProjectTools } from "../project-tools";
import * as provider from "../ai-chat-provider";

describe("skillLoader (3-Stage Progressive Disclosure)", () => {
  beforeEach(() => {
    clearSkillCache();
  });

  it("discovers all 8 modular skills with frontmatter and references", async () => {
    const skills = await getAvailableSkills();
    const names = skills.map((s) => s.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "add-auth",
        "build-chatbot",
        "github-release",
        "project-kickoff",
        "secure-codegen",
        "security-audit",
        "seo-optimizer",
        "workspace-editor",
      ]),
    );
    const sec = skills.find((s) => s.name === "security-audit");
    expect(sec?.references).toContain("owasp-checklist.md");

    const menu = await buildSkillMenuPrompt();
    expect(menu).toContain("load_skill");
    expect(menu).toContain("**security-audit**");
    expect(menu).toContain("owasp-checklist.md");
  });

  it("loads full SKILL.md and reference markdown on demand", async () => {
    const skill = await loadSkillInstructions("security-audit");
    expect(skill.name).toBe("security-audit");
    expect(skill.content).toContain("scan_project_security");

    const ref = await loadSkillReference("security-audit", "owasp-checklist.md");
    expect(ref.skill).toBe("security-audit");
    expect(ref.reference).toBe("owasp-checklist.md");
    expect(ref.content).toContain("SSRF");
  });

  it("blocks path traversal and invalid names on both loadSkillInstructions and loadSkillReference", async () => {
    for (const bad of ["../../.env", "../routes.ts", "security-audit/..", "SecurityAudit", "", "a/b"]) {
      await expect(loadSkillInstructions(bad)).rejects.toThrow(/Invalid skill name/);
    }
    for (const badRef of ["../../.env", "../SKILL.md", "owasp-checklist.txt", "sub/file.md", "OWASP.md", ".env"]) {
      await expect(loadSkillReference("security-audit", badRef)).rejects.toThrow(/Invalid reference name/);
    }
    await expect(loadSkillInstructions("nonexistent-skill-xyz")).rejects.toThrow(/Unknown skill/);
    await expect(loadSkillReference("security-audit", "missing-ref.md")).rejects.toThrow(/not found/);
  });
});

describe("scanProjectSecurity (deterministic static scanner)", () => {
  it("flags high-severity security issues and redacts leaked secrets", () => {
    const res = scanProjectSecurity([
      {
        path: "src/app.ts",
        name: "app.ts",
        language: "typescript",
        content: [
          'const key = "sk_live_1234567890abcdef123456";',
          "el.innerHTML = userInput;",
          "eval(code);",
          "const r = await fetch(req.body.url);",
          "await storage.updateWebhook(id, req.body);",
        ].join("\n"),
      },
    ]);
    expect(res.scannedFiles).toBe(1);
    expect(res.summary.high).toBeGreaterThanOrEqual(5);
    const rules = res.findings.map((f) => f.rule);
    expect(rules).toContain("hardcoded-secret");
    expect(rules).toContain("dom-xss-innerhtml");
    expect(rules).toContain("dynamic-eval");
    expect(rules).toContain("potential-ssrf-fetch");
    expect(rules).toContain("mass-assignment-req-body");
    // Ensure the raw key is redacted from the returned snippet
    const secretFinding = res.findings.find((f) => f.rule === "hardcoded-secret");
    expect(secretFinding?.snippet).not.toContain("sk_live_1234567890abcdef123456");
  });

  it("returns zero findings for clean code", () => {
    const res = scanProjectSecurity([
      {
        path: "src/clean.ts",
        name: "clean.ts",
        language: "typescript",
        content: "export function greet(name: string) { return `Hello, ${name}`; }\n",
      },
    ]);
    expect(res.summary.total).toBe(0);
  });
});

describe("agent loop duplicate skill-load prevention", () => {
  it("loads a skill once and returns alreadyLoaded on duplicate calls in the same turn", async () => {
    const spy = vi.spyOn(provider, "aiChatComplete");
    spy
      .mockResolvedValueOnce({
        text: "",
        model: "gemini-2.5-flash",
        provider: "gemini",
        toolCalls: [
          { id: "c1", type: "function", function: { name: "load_skill", arguments: JSON.stringify({ skill_name: "security-audit" }) } },
        ],
      })
      .mockResolvedValueOnce({
        text: "",
        model: "gemini-2.5-flash",
        provider: "gemini",
        toolCalls: [
          { id: "c2", type: "function", function: { name: "load_skill", arguments: JSON.stringify({ skill_name: "security-audit" }) } },
        ],
      })
      .mockResolvedValueOnce({
        text: "Audit complete.",
        model: "gemini-2.5-flash",
        provider: "gemini",
      });

    try {
      const res = await runProjectTools({
        files: [{ path: "index.html", name: "index.html", language: "html", content: "<h1>Hi</h1>" }],
        request: "Run a security audit",
        signal: new AbortController().signal,
        onActivity: () => {},
      });
      expect(res.text).toContain("Audit complete.");
      const thirdCallMessages = spy.mock.calls[2][0].messages as any[];
      const toolOutputs = thirdCallMessages.filter((m) => m.role === "tool").map((m) => JSON.parse(m.content));
      expect(toolOutputs[0].name).toBe("security-audit");
      expect(toolOutputs[0].content).toContain("scan_project_security");
      expect(toolOutputs[1].alreadyLoaded).toBe(true);
      expect(toolOutputs[1].content).toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });
});
