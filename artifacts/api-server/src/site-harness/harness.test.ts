import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createSite, palettes, siteManifestSchema, templates, stockIllustrations, illustrationData } from "@shared/site-harness/catalog";
import { renderSite, checkSite } from "@shared/site-harness/render";
import { applySiteCommand } from "@shared/site-harness/commands";

const state = vi.hoisted(() => ({ files: [] as any[], assets: [] as any[], owner: "owner", type: "template-site", form: null as any }));
vi.mock("../storage", () => ({ storage: {
  getProject: vi.fn(async () => ({ id: 11, userId: state.owner, type: state.type, status: "draft" })),
  getForm: vi.fn(async () => state.form),
} }));
vi.mock("../replit_integrations/chat/storage", () => ({ chatStorage: { getConversation: vi.fn(async () => ({ id: 7, projectId: 11, userId: state.owner })) } }));
vi.mock("../app-management", () => ({ lockProject: vi.fn(async () => vi.fn(async () => {})), getAppLibrary: vi.fn(async () => ({ apps: [] })) }));
vi.mock("../project-files", async () => {
  const { ProjectFileError, validateProjectFiles } = await import("../project-file-policy");
  return { ProjectFileError,
    assertProjectFileOwnership: vi.fn(async (owner: string) => {
      if (owner !== state.owner) throw new ProjectFileError(404, "Not found");
      return "7";
    }),
    listProjectFiles: vi.fn(async () => state.files),
    replaceProjectFilesIfUnchanged: vi.fn(async (_owner, _id, before, input) => {
      if (JSON.stringify(before) !== JSON.stringify(state.files)) throw new ProjectFileError(409, "workspace changed");
      // Retain the real storage contract even when persistence is isolated.
      // A permissive double hid a generated README name/path mismatch.
      state.files = validateProjectFiles(input);
      return state.files;
    }),
  };
});
vi.mock("../website-assets/service", () => ({
  listWebsiteImages: vi.fn(async () => state.assets),
  readWebsiteImage: vi.fn(async () => Buffer.from("owned-image")),
}));
import { loadTemplateSite, saveTemplateSite, templateCatalog } from "./service";

describe("API-independent renderer", () => {
  it.each(templates)("renders $id without any model or external font request", template => {
    const manifest = createSite(template.id, "Customer Studio");
    const html = renderSite(manifest);
    expect(html).toContain("Customer Studio");
    expect(html).toContain('<main id="main">');
    expect(html).toContain("<footer");
    expect(html).not.toMatch(/fonts\.google|<script|https?:\/\//);
    expect(checkSite(manifest).aiRequests).toBe(0);
  });
  it.each(Object.keys(palettes))("renders palette %s", palette => {
    expect(renderSite({ ...createSite("business", "Client"), palette })).toContain(palettes[palette as keyof typeof palettes].background);
  });
  it("escapes malicious markup and refuses model-invented endpoints", () => {
    const manifest = createSite("business", '<script>alert("x")</script>');
    manifest.headline = '<img src=x onerror="alert(1)">';
    const html = renderSite(manifest, { formAction: "javascript:alert(1)" });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain('action="javascript:');
    expect(html).toContain("&lt;script&gt;");
    expect(siteManifestSchema.safeParse({ ...manifest, arbitraryUrl: "javascript:evil" }).success).toBe(false);
  });
  it("renders blog index and article links with matching destinations", () => {
    const manifest = createSite("portfolio", "Client");
    manifest.sections.push("blog");
    manifest.posts = [{ id: "first", title: "First article", summary: "Overview", body: "Line one\nLine two" }];
    const html = renderSite(manifest);
    expect(html).toContain('href="#article-first"');
    expect(html).toContain('id="article-first"');
    expect(html).toContain("Line one\nLine two");
    expect(siteManifestSchema.safeParse({ ...manifest, posts: [...manifest.posts, ...manifest.posts] }).success).toBe(false);
  });
  it("only renders approved image resources", () => {
    const manifest = createSite("business", "Client");
    manifest.sections.push("gallery");
    manifest.images = [{ id: "one", alt: "Customer photo" }];
    expect(renderSite(manifest, { images: { one: "https://unapproved.test/image.jpg" } })).not.toContain("unapproved.test");
    expect(checkSite(manifest).warnings).toContain("Image unavailable: Customer photo");
  });
  it.each(stockIllustrations)("ships original illustration $id without remote requests", image => {
    const data = illustrationData(image.id)!;
    expect(data).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(Buffer.from(data.split(",")[1], "base64").toString()).toContain("<svg");
  });
  it("does not advertise a form until a verified action is available", () => {
    const manifest = createSite("services", "Client");
    manifest.formId = 9;
    expect(renderSite(manifest)).not.toContain("<form ");
    const html = renderSite(manifest, { formAction: "https://afroaigroup.com/api/forms/9/submit" });
    expect(html).toContain('name="email"');
    expect(html).toContain('method="post"');
    expect(html).not.toContain("delivered successfully");
  });
  it("never calls a provider even when every network request is disabled", () => {
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("All AI credit exhausted"));
    try {
      for (const template of templates) {
        const manifest = createSite(template.id, "Client");
        manifest.headline = "Updated without Gemini";
        expect(renderSite(manifest)).toContain("Updated without Gemini");
      }
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });
  it.each(["palette ocean", "font serif", "header centered", "footer columns", "headline New message", "add blog", "move features up"])("runs local command %s without a model", command => {
    expect(applySiteCommand(createSite("business", "Client"), command).message).toContain("no model request");
  });
  it("does not silently dispatch unknown commands to a model", () => {
    expect(() => applySiteCommand(createSite("business", "Client"), "invent an entirely custom AI app")).toThrow("Not a supported local command");
  });
  it("rejects credential-shaped text without echoing its value", () => {
    const manifest = createSite("business", "Client");
    manifest.subtitle = "AKIA" + "X".repeat(16);
    const parsed = siteManifestSchema.safeParse(manifest);
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0].message).toContain("Possible private credentials");
  });
  it("ships a real self-hosted font and its licence", async () => {
    const catalog = await templateCatalog();
    expect(catalog.fontDataUrl).toMatch(/^data:font\/woff2;base64,d09GMg/);
    expect(catalog.fontLicense).toContain("SIL OPEN FONT LICENSE");
    const manifest = { ...createSite("business", "Client"), font: "inter" as const };
    expect(renderSite(manifest, catalog)).toContain("@font-face");
  });
});
describe("owner-bound template saves with no AI dispatch", () => {
  beforeEach(() => { state.files = []; state.assets = []; state.owner = "owner"; state.type = "template-site"; state.form = null; });
  it("saves, reopens, edits and retains recoverable revisions", async () => {
    const first = await saveTemplateSite("owner", 7, JSON.stringify(createSite("business", "Client")), "");
    const manifest = JSON.parse(first.manifestJson);
    manifest.headline = "Edited deterministically";
    const second = await saveTemplateSite("owner", 7, JSON.stringify(manifest), first.revision);
    const reopened = await loadTemplateSite("owner", 7);
    expect(reopened.revision).toBe(second.revision);
    expect(reopened.html).toContain("Edited deterministically");
    expect(reopened.revisions[0].manifestJson).toBe(first.manifestJson);
    expect(reopened.aiRequests).toBe(0);
    expect(state.files.find(f => f.path === "index.html").content).toContain("Edited deterministically");
  });
  it("rejects stale saves without overwriting the saved site", async () => {
    const first = await saveTemplateSite("owner", 7, JSON.stringify(createSite("business", "Client")), "");
    await expect(saveTemplateSite("owner", 7, first.manifestJson, "stale")).rejects.toMatchObject({ status: 409 });
    expect((await loadTemplateSite("owner", 7)).revision).toBe(first.revision);
  });
  it("rejects other owners and preserves custom-code projects", async () => {
    await expect(saveTemplateSite("intruder", 7, JSON.stringify(createSite("business", "Client")), "")).rejects.toMatchObject({ status: 404 });
    state.type = "website";
    await expect(saveTemplateSite("owner", 7, JSON.stringify(createSite("business", "Client")), "")).rejects.toMatchObject({ status: 409 });
    expect(state.files).toEqual([]);
  });
  it("does not overwrite unrelated index.html during initial setup", async () => {
    state.files = [{ path: "index.html", content: "Existing custom work" }];
    await expect(saveTemplateSite("owner", 7, JSON.stringify(createSite("business", "Client")), "")).rejects.toMatchObject({ status: 409 });
    expect(state.files[0].content).toBe("Existing custom work");
  });
  it("rejects unowned images and forms", async () => {
    const manifest = createSite("business", "Client");
    manifest.images = [{ id: "foreign", alt: "Private" }];
    await expect(saveTemplateSite("owner", 7, JSON.stringify(manifest), "")).rejects.toMatchObject({ status: 400 });
    manifest.images = []; manifest.formId = 8;
    state.form = { userId: "someone-else", isActive: true };
    await expect(saveTemplateSite("owner", 7, JSON.stringify(manifest), "")).rejects.toMatchObject({ status: 400 });
    expect(state.files).toEqual([]);
  });
  it("uses relative owned photos in source and embedded photos in preview", async () => {
    const manifest = createSite("business", "Client");
    manifest.sections.push("gallery");
    manifest.images = [{ id: "aabb", alt: "Owned photo" }];
    state.assets = [{ id: "aabb", runtimePath: "assets/images/aabb.webp" }];
    const doc = await saveTemplateSite("owner", 7, JSON.stringify(manifest), "");
    expect(doc.html).toContain("data:image/webp;base64,");
    expect(state.files.find(f => f.path === "index.html").content).toContain('src="assets/images/aabb.webp"');
  });
});
