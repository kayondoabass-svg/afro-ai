import { describe, expect, it } from "vitest";
import {
  extractGithubRepoRootUrl,
  detectGithubImportIntent,
  buildGithubImportAssistantReply,
  GITHUB_CHAT_CAPABILITY_NOTE,
} from "./github-import-intent";
import { productSelfKnowledge } from "../../product-self-knowledge";

describe("GitHub chat import intent & capability guidance", () => {
  it("extracts repository root and /tree URLs while rejecting /blob and query links", () => {
    expect(extractGithubRepoRootUrl("pull https://github.com/octocat/hello-world.")).toBe(
      "https://github.com/octocat/hello-world",
    );
    expect(extractGithubRepoRootUrl("https://github.com/octocat/hello-world/")).toBe(
      "https://github.com/octocat/hello-world",
    );
    expect(extractGithubRepoRootUrl("https://github.com/octocat/hello-world/tree/main")).toBe(
      "https://github.com/octocat/hello-world/tree/main",
    );
    expect(extractGithubRepoRootUrl("https://github.com/octocat/hello-world/blob/main/README.md")).toBeNull();
    expect(extractGithubRepoRootUrl("https://github.com/octocat/hello-world?tab=readme")).toBeNull();
  });

  it("detects both URL-based and plain-English GitHub pull/import requests", () => {
    expect(detectGithubImportIntent("Please import https://github.com/octocat/hello-world")).toEqual({
      kind: "import",
      repoUrl: "https://github.com/octocat/hello-world",
    });
    expect(detectGithubImportIntent("https://github.com/octocat/hello-world")).toEqual({
      kind: "import",
      repoUrl: "https://github.com/octocat/hello-world",
    });
    expect(detectGithubImportIntent("Can you pull my project from GitHub?")).toEqual({
      kind: "import",
      repoUrl: null,
    });
    expect(detectGithubImportIntent("import a repo from github")).toEqual({
      kind: "import",
      repoUrl: null,
    });
    expect(detectGithubImportIntent("clone my github repository")).toEqual({
      kind: "import",
      repoUrl: null,
    });
  });

  it("does not misfire on push/export or ordinary website prompts", () => {
    expect(detectGithubImportIntent("push my app to GitHub")).toBeNull();
    expect(detectGithubImportIntent("export this project to GitHub")).toBeNull();
    expect(detectGithubImportIntent("build a coffee shop landing page")).toBeNull();
  });

  it("builds accurate assistant guidance and updates product self-knowledge", () => {
    const withUrl = buildGithubImportAssistantReply("https://github.com/octocat/hello-world");
    expect(withUrl).toContain("https://github.com/octocat/hello-world");
    expect(withUrl).toContain("Import GitHub project");
    expect(withUrl).not.toMatch(/cannot pull|can't pull/i);

    const withoutUrl = buildGithubImportAssistantReply(null);
    expect(withoutUrl).toContain("Yes — Afro AI can pull and import");
    expect(withoutUrl).toContain("https://github.com/owner/repo");

    const knowledge = productSelfKnowledge({ channel: "main" });
    expect(knowledge).toContain("Afro AI CAN pull/import");
    expect(GITHUB_CHAT_CAPABILITY_NOTE).toContain("Never tell a user Afro AI cannot pull");
  });
});
