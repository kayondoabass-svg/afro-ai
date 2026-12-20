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
    expect(prompt).not.toContain("Switch to App Builder");
  });

  it("keeps repeated greetings in GENERAL_CHAT in both fresh and active-project chats", async () => {
    for (let i = 0; i < 3; i++) {
      const fresh = await classifyIntent({ prompt: "hello" });
      expect(fresh.intent).toBe("GENERAL_CHAT");
      expect(fresh.source).toBe("rule");
      expect(fresh.confidence).toBe("high");

      const inRepo = await classifyIntent({
        prompt: "hello",
        activeContext: { activeProjectId: 91, hasGeneratedCode: true, hasWorkspaceFiles: true, lastIntent: "APP_OR_WEBSITE" },
      });
      expect(inRepo.intent).toBe("GENERAL_CHAT");
      expect(inRepo.source).toBe("rule");
      expect(inRepo.confidence).toBe("high");
    }
  });

  it("routes 'draft a short apology email' to DOCUMENT_GEN and 'read the README' to WORKSPACE_QA", async () => {
    const email = await classifyIntent({ prompt: "draft a short apology email" });
    expect(email.intent).toBe("DOCUMENT_GEN");
    expect(email.source).toBe("rule");

    const readme = await classifyIntent({
      prompt: "read the README",
      activeContext: { activeProjectId: 91, hasWorkspaceFiles: true },
    });
    expect(readme.intent).toBe("WORKSPACE_QA");
    expect(readme.source).toBe("rule");
    expect(buildCapabilitySystemPrompt("WORKSPACE_QA")).toContain("NEVER output <!DOCTYPE html>");
  });

  it("uses strict JSON classifier for vague prompts and never guesses APP_OR_WEBSITE on low confidence", async () => {
    const highConfChat = vi.fn().mockResolvedValue('{"intent":"GENERAL_CHAT","confidence":"high"}');
    const bakery = await classifyIntent({
      prompt: "I run a bakery and need more customers",
      callClassifierLLM: highConfChat,
    });
    expect(highConfChat).toHaveBeenCalledTimes(1);
    expect(bakery.intent).toBe("GENERAL_CHAT");
    expect(bakery.confidence).toBe("high");
    expect(bakery.source).toBe("llm");

    const lowConfBuilder = vi.fn().mockResolvedValue('{"intent":"APP_OR_WEBSITE","confidence":"low"}');
    const downgraded = await classifyIntent({
      prompt: "I run a bakery and need more customers",
      callClassifierLLM: lowConfBuilder,
    });
    expect(downgraded.intent).toBe("GENERAL_CHAT");
    expect(downgraded.confidence).toBe("low");
    expect(downgraded.source).toBe("fallback");

    const brokenJson = vi.fn().mockResolvedValue("not valid json");
    const safeFallback = await classifyIntent({
      prompt: "I run a bakery and need more customers",
      callClassifierLLM: brokenJson,
    });
    expect(safeFallback.intent).toBe("GENERAL_CHAT");
    expect(safeFallback.source).toBe("fallback");
  });

  it("Task #198: routes natural image, video, PPT, and standalone game requests cleanly", async () => {
    const { shouldIncludePlatformPublicRag } = await import("./chatRouter");

    expect(quickRuleClassify("I need an image for Christmas. Can you generate it for me.")).toBe("IMAGE_GEN");
    expect(quickRuleClassify("Make an image I download it")).toBe("IMAGE_GEN");
    expect(quickRuleClassify("I need a video to market my website. Can you do it for me ? www.brightboardapp.com")).toBe("VIDEO_GEN");
    expect(quickRuleClassify("Can you make for me a ppt to introduce that website to buyers")).toBe("DOCUMENT_GEN");
    expect(
      quickRuleClassify("Can you make for me a game ?", { activeProjectId: 42, hasGeneratedCode: true }),
    ).toBe("GENERAL_CHAT");

    // Stale model names must not appear in assistant capability prompts
    expect(buildCapabilitySystemPrompt("IMAGE_GEN")).not.toMatch(/Imagen 3/i);
    expect(buildCapabilitySystemPrompt("VIDEO_GEN")).not.toMatch(/Veo 2/i);
    expect(buildCapabilitySystemPrompt("DOCUMENT_GEN")).toMatch(/\.pptx/i);

    // Negative & positive platform_public RAG gating cases
    expect(shouldIncludePlatformPublicRag("I need an image for Christmas", "IMAGE_GEN")).toBe(false);
    expect(shouldIncludePlatformPublicRag("I need a video to market my website", "VIDEO_GEN")).toBe(false);
    expect(shouldIncludePlatformPublicRag("Can you make for me a ppt", "DOCUMENT_GEN")).toBe(false);
    expect(shouldIncludePlatformPublicRag("Can you make for me a game ?", "GENERAL_CHAT")).toBe(false);
    expect(shouldIncludePlatformPublicRag("Build a bakery website", "APP_OR_WEBSITE")).toBe(false);
    expect(shouldIncludePlatformPublicRag("How does Afro AI pricing and Pesapal work?", "GENERAL_CHAT")).toBe(true);
    expect(shouldIncludePlatformPublicRag("How do I connect a custom domain?", "GENERAL_CHAT")).toBe(true);
  });
});
