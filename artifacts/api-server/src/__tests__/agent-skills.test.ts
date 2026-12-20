import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  loadAgentSkillsFromDisk,
  parseSkillMarkdown,
  selectSkillsForTurn,
  type AgentSkillWithPolicy,
} from "../agent-skills";
import { summarizeMonthlyChatAnalytics } from "../chat-analytics";

function makeCatalog(): AgentSkillWithPolicy[] {
  const skills = loadAgentSkillsFromDisk(path.resolve(process.cwd(), ".agents/skills"));
  return skills.map((s) => ({
    ...s,
    policy: s.defaultPolicy,
    isOverridden: false,
    updatedAt: null,
  }));
}

describe("Afro AI Agent Skills catalog & progressive matcher", () => {
  it("loads all 9 skills from .agents/skills/ with valid frontmatter", () => {
    const skills = loadAgentSkillsFromDisk(path.resolve(process.cwd(), ".agents/skills"));
    expect(skills.length).toBe(9);
    const names = skills.map((s) => s.name).sort();
    expect(names).toEqual([
      "afro-auth",
      "afro-ux-polish",
      "document-generator",
      "email-quota-api",
      "hosting-publishing",
      "ussd-flows",
      "video-generation",
      "web-app-templates",
      "web-games",
    ]);
    for (const s of skills) {
      expect(s.description.length).toBeGreaterThan(20);
      expect(s.body.length).toBeGreaterThan(100);
    }
  });

  it("parses YAML frontmatter cleanly", () => {
    const parsed = parseSkillMarkdown(
      "---\nname: sample-skill\ndescription: Use for testing.\n---\n# Title\nBody text",
      "fallback",
    );
    expect(parsed).toEqual({
      name: "sample-skill",
      description: "Use for testing.",
      body: "# Title\nBody text",
    });
  });

  it("strictly gates out skills on GENERAL_CHAT, WORKSPACE_QA, and IMAGE_GEN", () => {
    const catalog = makeCatalog();
    for (const intent of ["GENERAL_CHAT", "WORKSPACE_QA", "IMAGE_GEN"] as const) {
      const res = selectSkillsForTurn({
        intent,
        prompt: "Build me a USSD game website with login and PDF invoices",
        catalog,
        plan: "pro",
      });
      expect(res.names).toEqual([]);
      expect(res.promptBlock).toBe("");
    }
  });

  it("loads only document-generator on DOCUMENT_GEN and video-generation on VIDEO_GEN", () => {
    const catalog = makeCatalog();
    const doc = selectSkillsForTurn({
      intent: "DOCUMENT_GEN",
      prompt: "Generate an A4 PDF invoice for Kampala Solar Ltd",
      catalog,
      plan: "pro",
    });
    expect(doc.names).toEqual(["document-generator"]);

    const vid = selectSkillsForTurn({
      intent: "VIDEO_GEN",
      prompt: "Create a 5-second promo video clip",
      catalog,
      plan: "business",
    });
    expect(vid.names).toEqual(["video-generation"]);
  });

  it("avoids collisions: USSD and Canvas games do not load web-app-templates", () => {
    const catalog = makeCatalog();
    const ussd = selectSkillsForTurn({
      intent: "APP_OR_WEBSITE",
      prompt: "Build a USSD *384# mobile money menu with Africa's Talking webhook",
      catalog,
      plan: "pro",
    });
    expect(ussd.names).toContain("ussd-flows");
    expect(ussd.names).toContain("afro-ux-polish");
    expect(ussd.names).not.toContain("web-app-templates");

    const game = selectSkillsForTurn({
      intent: "APP_OR_WEBSITE",
      prompt: "Build an HTML5 Canvas snake arcade game with keyboard and touch controls",
      catalog,
      plan: "pro",
    });
    expect(game.names).toContain("web-games");
    expect(game.names).not.toContain("web-app-templates");
  });

  it("matches specialized skills cleanly (email-quota-api, hosting-publishing, web-app-templates)", () => {
    const catalog = makeCatalog();

    const email = selectSkillsForTurn({
      intent: "APP_OR_WEBSITE",
      prompt: "Add transactional email sending with DKIM, SPF, and bounce suppression",
      catalog,
      plan: "pro",
    });
    expect(email.names).toContain("email-quota-api");

    const host = selectSkillsForTurn({
      intent: "APP_OR_WEBSITE",
      prompt: "Set up custom domain CNAME records, SSL verification, and deploy rollback",
      catalog,
      plan: "pro",
    });
    expect(host.names).toContain("hosting-publishing");

    const site = selectSkillsForTurn({
      intent: "APP_OR_WEBSITE",
      prompt: "Build a modern clinic landing page website with appointment booking",
      catalog,
      plan: "pro",
    });
    expect(site.names).toContain("web-app-templates");
    expect(site.names).toContain("afro-ux-polish");
  });

  it("respects disabled policy overrides and Starter character cap", () => {
    const catalog = makeCatalog().map((s) =>
      s.name === "afro-auth" ? { ...s, policy: "disabled" as const } : s,
    );
    const res = selectSkillsForTurn({
      intent: "APP_OR_WEBSITE",
      prompt: "Build a SaaS dashboard website with login",
      catalog,
      plan: "starter",
      maxChars: 2200,
    });
    expect(res.names).not.toContain("afro-auth");
    expect(res.promptBlock.length).toBeLessThanOrEqual(2600);
  });

  it("aggregates per-skill activations and feedback in monthly chat analytics", () => {
    const ts = new Date("2026-12-10T10:00:00Z");
    const summary = summarizeMonthlyChatAnalytics(
      [
        {
          userId: "u1",
          conversationId: 77,
          kind: "completed",
          model: "gemini-2.5-flash",
          detail: null,
          promptExcerpt: "Build a snake game",
          metadata: { versionSaved: true, activeSkills: ["afro-ux-polish", "web-games"] },
          createdAt: ts,
        },
        {
          userId: "u1",
          conversationId: 77,
          kind: "user_feedback_up",
          model: null,
          detail: null,
          promptExcerpt: null,
          metadata: null,
          createdAt: ts,
        },
      ],
      "2026-12",
    );
    expect(summary.skills["web-games"]).toEqual({ activations: 1, up: 1, down: 0 });
    expect(summary.skills["afro-ux-polish"]).toEqual({ activations: 1, up: 1, down: 0 });
  });
});
