// @vitest-environment node
import { beforeEach, describe, it, expect, vi } from "vitest";
import { createSite } from "@shared/site-harness/catalog";
const state = vi.hoisted(() => ({ project: null as any, conversations: [] as any[], files: [] as any[], creates: 0 }));
vi.mock("./storage", () => ({ storage: { getProject: async () => state.project } }));
vi.mock("./replit_integrations/chat/storage", () => ({ chatStorage: {
  getConversation: async (id: number) => state.conversations.find(c => c.id === id),
  getConversationsByProject: async () => state.conversations,
  createConversation: async (_name: string, projectId: number, userId: string) => {
    state.creates++; const c = { id: 31, projectId, userId }; state.conversations.push(c); return c;
  },
} }));
vi.mock("./project-files", async () => ({ ...await import("./project-file-policy"), listProjectFiles: async () => state.files }));
vi.mock("./app-management", () => ({ lockProject: async () => async () => {}, getAppLibrary: async () => ({ apps: [] }) }));
vi.mock("./fullstack-access", () => ({ guardFullstackProject: async () => true }));
import { projectWorkspace, conversationWorkspace } from "./workspace-continuity";
describe("canonical editor routing", () => {
  beforeEach(() => {
    state.project = { id: 7, userId: "owner", name: "Harbor", type: "website", status: "draft" };
    state.conversations = [{ id: 99, userId: "owner", projectId: 7 }, { id: 31, userId: "owner", projectId: 7 }];
    state.files = []; state.creates = 0;
  });
  it("always reopens the oldest owned conversation, even from a newer saved chat link", async () => {
    const result = await conversationWorkspace("owner", 99);
    expect(result.conversationId).toBe(31);
    expect(result.href).toContain("projectId=7&conversation=31");
  });
  it.each(["website", "fullstack", "mobile_app", "template-site"])("preserves %s editor and source", async type => {
    state.project.type = type;
    if (type === "template-site") state.files = [{ path: "template-site.json", content: JSON.stringify({ revision: "r1", manifest: createSite("business", "Harbor") }) }];
    const before = JSON.stringify(state.files);
    const result = await projectWorkspace("owner", 7, true);
    expect(result.editor).toBe({ website: "legacy", fullstack: "fullstack", mobile_app: "mobile", "template-site": "structured" }[type]);
    expect(JSON.stringify(state.files)).toBe(before); expect(state.creates).toBe(0);
  });
  it("rejects a foreign owner and a malformed structured source without modifying anything", async () => {
    await expect(projectWorkspace("other", 7, true)).rejects.toMatchObject({ status: 404 });
    state.project.type = "template-site"; state.files = [{ path: "template-site.json", content: "{}" }];
    await expect(projectWorkspace("owner", 7)).rejects.toMatchObject({ status: 409 });
    expect(state.files[0].content).toBe("{}"); expect(state.creates).toBe(0);
  });
  it("creates only a missing canonical conversation on explicit open, never on lookup failure", async () => {
    state.conversations = [];
    await expect(projectWorkspace("owner", 7)).rejects.toMatchObject({ status: 409 });
    await projectWorkspace("owner", 7, true); await projectWorkspace("owner", 7, true);
    expect(state.creates).toBe(1);
  });
  it("rejects pending deletion and keeps a projectless legacy conversation", async () => {
    state.project.status = "deletion-pending";
    await expect(projectWorkspace("owner", 7, true)).rejects.toMatchObject({ status: 409 });
    state.conversations = [{ id: 4, userId: "owner", title: "Chat", projectId: null }];
    expect(await conversationWorkspace("owner", 4)).toMatchObject({ projectId: 0, editor: "legacy", conversationId: 4 });
  });
});
