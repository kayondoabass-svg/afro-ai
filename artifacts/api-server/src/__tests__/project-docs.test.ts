import { describe, expect, it } from "vitest";
import { buildProjectBaselineDocs, buildProjectReadme, buildProjectSecurityDoc } from "../project-docs";

describe("project-docs", () => {
  it("generates customer-branded README.md and SECURITY.md from HTML metadata without platform branding", () => {
    const docs = buildProjectBaselineDocs({
      projectName: "Afro AI",
      projectType: "website",
      prompt: "Build a booking website for Safari Trails Uganda",
      html: `<!doctype html><html><head><title>Safari Trails Uganda</title><meta name="description" content="Guided wildlife tours across Uganda"></head><body><h1>Safari Trails Uganda</h1><h2>Popular Packages</h2></body></html>`,
    });

    expect(docs.map((d) => d.path)).toEqual(["README.md", "SECURITY.md"]);
    const readme = docs.find((d) => d.path === "README.md")!;
    const security = docs.find((d) => d.path === "SECURITY.md")!;

    expect(readme.content).toContain("# Safari Trails Uganda");
    expect(readme.content).toContain("Guided wildlife tours across Uganda");
    expect(readme.content).toContain("- Popular Packages");
    expect(readme.content).not.toContain("# Afro AI");

    expect(security.content).toContain("## Secret & Credential Hygiene");
    expect(security.content).toContain("## Frontend & Input Safety");
    expect(security.content).not.toContain("# Security Policy — Afro AI");
  });

  it("includes backend & data protection rules for full-stack projects and redacts secrets in prompts", () => {
    const readme = buildProjectReadme({
      projectName: "Kigali Pay",
      projectType: "fullstack",
      prompt: "Connect with sk-proj-1234567890abcdefghijklmnop for billing",
    });
    const security = buildProjectSecurityDoc({
      projectName: "Kigali Pay",
      projectType: "fullstack",
    });

    expect(readme.content).toContain("# Kigali Pay");
    expect(readme.content).not.toContain("sk-proj-1234567890abcdefghijklmnop");
    expect(security.content).toContain("# Security Policy — Kigali Pay");
    expect(security.content).toContain("## Backend, API & Data Protection");
    expect(security.content).toContain("SSRF");
  });
});
