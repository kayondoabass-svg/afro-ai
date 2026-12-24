import { describe, expect, it } from "vitest";
import { classifyIntent, quickRuleClassify, unclearRequestFallback } from "./chatRouter";

const inSite = { activeProjectId: 1, hasGeneratedCode: true };

describe("document requests never fall through to the website builder", () => {
  it.each([
    "Can you do a mindmaps",
    "make a mind map about winter",
    "winter mind map poster for kids",
    "make an invoice",
    "I need a lesson plan",
    "create a flowchart for our refund process",
    "make a mind map of my website",
    "quiz on photosynthesis",
  ])("%s", (prompt) => {
    expect(quickRuleClassify(prompt)).toBe("DOCUMENT_GEN");
    expect(quickRuleClassify(prompt, inSite)).toBe("DOCUMENT_GEN");
  });

  it.each([
    "add a quiz to my website",
    "build an invoice app",
    "make a website with a mind map",
    "create a lesson plan generator",
    "add a checklist section",
    "fix the invoice page",
  ])("keeps building for: %s", (prompt) => {
    expect(quickRuleClassify(prompt, inSite)).not.toBe("DOCUMENT_GEN");
  });

  it("keeps a document edit away from the website", () => {
    expect(quickRuleClassify("add more branches", { ...inSite, lastIntent: "DOCUMENT_GEN" })).toBe("DOCUMENT_GEN");
  });

  it("answers unrecognised questions in chat but keeps intake answers in the builder", async () => {
    const route = (prompt: string) => classifyIntent({ prompt, defaultFallback: unclearRequestFallback(prompt) });
    expect((await route("Can you do a family tree?")).intent).toBe("GENERAL_CHAT");
    expect((await route("Kampala Fresh Bakery, we sell bread")).intent).toBe("APP_OR_WEBSITE");
    expect((await route("can you make it blue")).intent).toBe("APP_OR_WEBSITE");
  });
});
