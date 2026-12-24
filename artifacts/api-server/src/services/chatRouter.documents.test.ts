import { describe, expect, it } from "vitest";
import { classifyIntent, quickRuleClassify, UNRECOGNISED_REQUEST_POLICY, unclearRequestFallback } from "./chatRouter";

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
    "make me a tenancy agreement",
    "I need a certificate for my students",
    "price list for a salon",
    "make me a menu for a restaurant",
    "draft a marketing plan for a school",
    "I want a payslip",
    "create a scheme of work for Primary 4",
    "a report on water safety",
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
    "make the menu bigger",
    "create a privacy policy page",
    "I want a report feature",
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

  it("lets the one builder reply be a document for wording or languages the rules do not know", async () => {
    const prompt = "Nisaidie kuandaa ratiba ya masomo";
    const route = await classifyIntent({ prompt, defaultFallback: unclearRequestFallback(prompt) });
    expect(route).toMatchObject({ intent: "APP_OR_WEBSITE", source: "fallback" });
    expect(UNRECOGNISED_REQUEST_POLICY).toContain('starting with a specific "# Title"');
  });
});
