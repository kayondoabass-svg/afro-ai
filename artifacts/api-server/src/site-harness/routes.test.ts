// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "node:http";
import AdmZip from "adm-zip";
import { ProjectFileError } from "../project-file-policy";
vi.mock("../workspace-continuity", () => ({ projectWorkspace: vi.fn(), conversationWorkspace: vi.fn() }));
vi.mock("./proposal", () => ({ proposeTemplateSuggestion: vi.fn() }));
vi.mock("../replit_integrations/quota", () => ({ aiQuotaGuard: () => (_req: any, _res: any, next: any) => next() }));

vi.mock("../replit_integrations/auth/replitAuth", () => ({
  isAuthenticated: (req: any, res: any, next: any) => {
    const owner = req.headers["x-test-owner"];
    if (!owner) return res.status(401).json({ error: "Not authenticated" });
    req.user = { claims: { sub: owner } }; next();
  },
}));
vi.mock("../storage", () => ({ storage: { getProjectsByUser: vi.fn(async () => [{ id: 11, name: "Owned", type: "template-site" }, { id: 12, name: "Custom", type: "website" }]) } }));
vi.mock("../replit_integrations/chat/storage", () => ({ chatStorage: { getConversationsByProject: vi.fn(async () => [{ id: 7, userId: "owner" }]) } }));
vi.mock("../project-files", async () => {
  const { ProjectFileError } = await import("../project-file-policy");
  return { ProjectFileError, listProjectFiles: vi.fn(async () => [
    { path: "index.html", content: "<!DOCTYPE html><h1>Owned</h1>" },
    { path: "assets/images/aabb.webp", content: Buffer.from("binary-owned-photo").toString("base64"), encoding: "base64" },
    { path: "licenses/INTER-LICENSE.txt", content: "SIL OPEN FONT LICENSE" },
  ]) };
});
vi.mock("./service", async () => {
  const { ProjectFileError } = await import("../project-file-policy");
  return {
    templateCatalog: vi.fn(async () => ({ fontDataUrl: "data:font/woff2;base64,d09GMg==", fontLicense: "SIL OPEN FONT LICENSE", aiRequests: 0 })),
    createTemplateSite: vi.fn(async () => ({ projectId: 11, conversationId: 7, revision: "current", aiRequests: 0 })),
    loadTemplateSite: vi.fn(async (owner: string) => {
      if (owner !== "owner") throw new ProjectFileError(404, "Workspace not found");
      return { projectId: 11, conversationId: 7, revision: "current", aiRequests: 0 };
    }),
    saveTemplateSite: vi.fn(async (_owner, _id, _json, revision) => {
      if (revision !== "current") throw new ProjectFileError(409, "The saved site changed. Your draft has not been overwritten.");
      return { projectId: 11, conversationId: 7, revision: "new", aiRequests: 0 };
    }),
  };
});
import { registerTemplateSiteRoutes } from "./routes";
let server: Server, origin: string;
beforeAll(async () => {
  const app = express(); app.use(express.json()); registerTemplateSiteRoutes(app);
  server = await new Promise<Server>(resolve => { const instance = app.listen(0, "127.0.0.1", () => resolve(instance)); });
  const addr = server.address() as { port: number }; origin = `http://127.0.0.1:${addr.port}`;
});
afterAll(async () => { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); });
const headers = { "x-test-owner": "owner", "Content-Type": "application/json" };
describe("template route contract and export", () => {
  it("serves the public font catalog without model calls", async () => {
    const res = await fetch(`${origin}/api/template-sites/catalog`);
    expect(res.status).toBe(200); expect((await res.json()).aiRequests).toBe(0);
  });
  it.each(["/api/template-sites", "/api/conversations/7/template-site", "/api/conversations/7/template-site/export"])("protects %s without a session", async path => {
    expect((await fetch(origin + path)).status).toBe(401);
  });
  it("lists only dedicated workspaces owned by the caller", async () => {
    const res = await fetch(`${origin}/api/template-sites`, { headers });
    expect(await res.json()).toEqual([{ projectId: 11, conversationId: 7, name: "Owned" }]);
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
  it("rejects caller-injected owner IDs in create input", async () => {
    const res = await fetch(`${origin}/api/template-sites`, { method: "POST", headers, body: JSON.stringify({ name: "Client", template: "business", userId: "other" }) });
    expect(res.status).toBe(400);
  });
  it("returns a conflict rather than an optimistic false success", async () => {
    const res = await fetch(`${origin}/api/conversations/7/template-site`, { method: "PUT", headers, body: JSON.stringify({ manifestJson: "{}", expectedRevision: "stale" }) });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain("not been overwritten");
  });
  it("rejects another owner before export", async () => {
    const res = await fetch(`${origin}/api/conversations/7/template-site/export`, { headers: { "x-test-owner": "intruder" } });
    expect(res.status).toBe(404);
  });
  it("exports binary asset bytes and licence notices in a real ZIP", async () => {
    const res = await fetch(`${origin}/api/conversations/7/template-site/export`, { headers });
    expect(res.status).toBe(200); expect(res.headers.get("content-type")).toContain("zip");
    const zip = new AdmZip(Buffer.from(await res.arrayBuffer()));
    expect(zip.readAsText("index.html")).toContain("Owned");
    expect(zip.readFile("assets/images/aabb.webp")).toEqual(Buffer.from("binary-owned-photo"));
    expect(zip.readAsText("licenses/INTER-LICENSE.txt")).toContain("SIL OPEN FONT LICENSE");
  });
  it("rejects nonpositive conversation IDs", async () => {
    expect((await fetch(`${origin}/api/conversations/0/template-site`, { headers })).status).toBe(400);
  });
});
