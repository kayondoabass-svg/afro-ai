import { describe, it, expect, vi } from "vitest";
import {
  classifyIntent,
  quickRuleClassify,
  formatIntentBadgeLabel,
  buildCapabilitySystemPrompt,
} from "./chatRouter";

describe("chatRouter — deterministic intent routing", () => {
  it("routes CV / resume creation to DOCUMENT_GEN (never APP_OR_WEBSITE)", () => {
    expect(quickRuleClassify("Generate a CV for Kayondo Abass, an English teacher")).toBe("DOCUMENT_GEN");
    expect(quickRuleClassify("Write my resume for a software engineer role")).toBe("DOCUMENT_GEN");
    expect(quickRuleClassify("Create a curriculum vitae for a nurse in Kampala")).toBe("DOCUMENT_GEN");
    expect(formatIntentBadgeLabel("DOCUMENT_GEN", "Generate a CV for an English teacher")).toBe("Document · CV");
  });

  it("routes slides, spreadsheets, and letters to DOCUMENT_GEN", () => {
    expect(quickRuleClassify("Make a PowerPoint slide deck about solar energy")).toBe("DOCUMENT_GEN");
    expect(quickRuleClassify("Create an Excel spreadsheet for monthly shop expenses")).toBe("DOCUMENT_GEN");
    expect(quickRuleClassify("Draft a cover letter for a banking job")).toBe("DOCUMENT_GEN");
  });

  it("Edge Case #1: routes explicit 'turn this CV into a portfolio website' to APP_OR_WEBSITE", () => {
    expect(quickRuleClassify("Now turn this CV into a personal portfolio website", { lastIntent: "DOCUMENT_GEN" })).toBe(
      "APP_OR_WEBSITE",
    );
    expect(quickRuleClassify("Build a CV generator web app")).toBe("APP_OR_WEBSITE");
    expect(quickRuleClassify("Create a portfolio website for my teaching career")).toBe("APP_OR_WEBSITE");
  });

  it("Edge Case #1b: keeps iterative CV edits in DOCUMENT_GEN when lastIntent is DOCUMENT_GEN", () => {
    expect(
      quickRuleClassify("Make the summary shorter and add my 5 years of teaching experience", {
        lastIntent: "DOCUMENT_GEN",
        hasGeneratedCode: false,
      }),
    ).toBe("DOCUMENT_GEN");
  });

  it("keeps active website edits in APP_OR_WEBSITE", () => {
    expect(
      quickRuleClassify("Fix the header and add a contact form", {
        activeProjectId: 91,
        hasGeneratedCode: true,
      }),
    ).toBe("APP_OR_WEBSITE");
  });

  it("routes image and video generation requests to IMAGE_GEN / VIDEO_GEN", () => {
    expect(quickRuleClassify("Generate a logo for my coffee brand")).toBe("IMAGE_GEN");
    expect(quickRuleClassify("Create a short promo video for my salon")).toBe("VIDEO_GEN");
  });

  it("routes greetings and general Q&A to GENERAL_CHAT on a fresh chat", () => {
    expect(quickRuleClassify("Hello! How are you?")).toBe("GENERAL_CHAT");
    expect(quickRuleClassify("Explain how DNS works")).toBe("GENERAL_CHAT");
  });

  it("honors forcedIntent override from the UI switch button", async () => {
    const res = await classifyIntent({
      prompt: "Generate a CV for Kayondo Abass",
      forcedIntent: "APP_OR_WEBSITE",
    });
    expect(res.intent).toBe("APP_OR_WEBSITE");
    expect(res.source).toBe("forced");
  });

  it("uses LLM fallback for genuinely ambiguous prompts", async () => {
    const mockLLM = vi.fn().mockResolvedValue("GENERAL_CHAT");
    const res = await classifyIntent({
      prompt: "Help me prepare for tomorrow's interview",
      callClassifierLLM: mockLLM,
    });
    expect(mockLLM).toHaveBeenCalledTimes(1);
    expect(res.intent).toBe("GENERAL_CHAT");
    expect(res.source).toBe("llm");
  });

  it("builds strict non-HTML system prompt for DOCUMENT_GEN", () => {
    const prompt = buildCapabilitySystemPrompt("DOCUMENT_GEN");
    expect(prompt).toContain("NEVER build a website");
    expect(prompt).toContain("NEVER output <!DOCTYPE html>");
  });
});
