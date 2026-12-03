// @vitest-environment node
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { randomUUID } from "node:crypto";
import { createStarter } from "@shared/site-harness/catalog";
const state = vi.hoisted(() => ({ database: null as any, files: new Map<string, any[]>(), fail: false }));
vi.mock("../db", () => ({ pool: { connect: () => state.database.connect(), query: (...args: any[]) => state.database.query(...args) } }));
vi.mock("../storage", () => ({ storage: {
  getProject: async (id: number) => {
    const row = (await state.database.query("SELECT * FROM projects WHERE id=$1", [id])).rows[0];
    return row && { ...row, userId: row.user_id };
  },
} }));
vi.mock("../replit_integrations/chat/storage", () => ({ chatStorage: {
  getConversation: async (id: number) => {
    const row = (await state.database.query("SELECT * FROM conversations WHERE id=$1", [id])).rows[0];
    return row && { ...row, projectId: row.project_id, userId: row.user_id };
  },
} }));
vi.mock("../app-management", () => ({ lockProject: async () => async () => {}, getAppLibrary: async () => ({ apps: [] }) }));
vi.mock("../project-files", async () => {
  const { ProjectFileError } = await import("../project-file-policy");
  return {
    ProjectFileError, assertProjectFileOwnership: async (owner: string, id: number) => {
      const row = (await state.database.query("SELECT user_id FROM conversations WHERE id=$1", [id])).rows[0];
      if (row?.user_id !== owner) throw new ProjectFileError(404, "not found");
      return String(id);
    },
    listProjectFiles: async (owner: string, id: number) => state.files.get(`${owner}:${id}`) || [],
    replaceProjectFilesIfUnchanged: async (owner: string, id: string, before: any[], after: any[]) => {
      if (state.fail) throw new ProjectFileError(503, "isolated storage outage");
      const key = `${owner}:${id}`;
      if (JSON.stringify(before) !== JSON.stringify(state.files.get(key) || [])) throw new ProjectFileError(409, "stale");
      state.files.set(key, after); return after;
    },
  };
});
vi.mock("../website-assets/service", () => ({ listWebsiteImages: async () => [] }));
import { createTemplateSite, loadTemplateSite } from "./service";
const suite = process.env.DATABASE_URL && !process.env.CI && !process.env.DATABASE_URL.includes("test:test@localhost") ? describe : describe.skip;
suite("retry-safe draft import on isolated PostgreSQL", () => {
  let admin: Pool, database: Pool;
  const schema = `template_test_${randomUUID().replaceAll("-", "")}`;
  beforeAll(async () => {
    admin = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    await admin.query(`CREATE SCHEMA ${schema}`);
    database = new Pool({ connectionString: process.env.DATABASE_URL, max: 8, options: `-c search_path=${schema}` });
    state.database = database;
    await database.query(`CREATE TABLE projects(id SERIAL PRIMARY KEY,user_id TEXT,name TEXT,type TEXT,status TEXT,description TEXT);
      CREATE TABLE conversations(id SERIAL PRIMARY KEY,user_id TEXT,project_id INTEGER,title TEXT);
      CREATE TABLE messages(id SERIAL PRIMARY KEY,conversation_id INTEGER,role TEXT,content TEXT);`);
  });
  afterAll(async () => {
    await database?.end();
    if (admin) { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.end(); }
  });
  beforeEach(async () => {
    await database.query("TRUNCATE messages,conversations,projects RESTART IDENTITY");
    state.files.clear(); state.fail = false;
  });
  const manifest = createStarter("restaurant", "Harbor Kitchen");
  const input = (key: string) => ({ importKey: key, starterId: "restaurant", manifestJson: JSON.stringify(manifest) });
  it("saves the full edited draft once and reuses IDs after a lost response", async () => {
    const key = randomUUID(), args = { ...input(key), manifestJson: JSON.stringify({ ...manifest, headline: "My exact custom headline" }) };
    const first = await createTemplateSite("owner", manifest.name, manifest.template, args);
    const retry = await createTemplateSite("owner", manifest.name, manifest.template, args);
    expect(retry.projectId).toBe(first.projectId);
    expect(retry.conversationId).toBe(first.conversationId);
    expect(JSON.parse(retry.manifestJson).headline).toBe("My exact custom headline");
    expect((await database.query("SELECT * FROM projects")).rows).toHaveLength(1);
  });
  it("recovers the same partially created project after file storage fails", async () => {
    const args = input(randomUUID()); state.fail = true;
    await expect(createTemplateSite("owner", manifest.name, manifest.template, args)).rejects.toMatchObject({ status: 503 });
    const id = (await database.query("SELECT id FROM conversations")).rows[0].id;
    const partial = await loadTemplateSite("owner", id);
    expect(JSON.parse(partial.manifestJson)).toEqual(manifest);
    expect(partial.revision).toBe("");
    state.fail = false;
    const recovered = await createTemplateSite("owner", manifest.name, manifest.template, args);
    expect(recovered.revision).toBeTruthy();
    expect((await database.query("SELECT * FROM conversations")).rows).toHaveLength(1);
  });
  it("serializes simultaneous imports without duplicate projects", async () => {
    const args = input(randomUUID());
    await Promise.allSettled(Array.from({ length: 5 }, () => createTemplateSite("owner", manifest.name, manifest.template, args)));
    const recovered = await createTemplateSite("owner", manifest.name, manifest.template, args);
    expect(recovered.revision).toBeTruthy();
    expect((await database.query("SELECT * FROM projects")).rows).toHaveLength(1);
  });
  it("rejects changed payload reuse and scopes import keys to the session owner", async () => {
    const args = input(randomUUID());
    const first = await createTemplateSite("owner", manifest.name, manifest.template, args);
    await expect(createTemplateSite("owner", manifest.name, manifest.template, { ...args, manifestJson: JSON.stringify({ ...manifest, headline: "Different" }) })).rejects.toMatchObject({ status: 409 });
    const second = await createTemplateSite("other", manifest.name, manifest.template, args);
    expect(second.projectId).not.toBe(first.projectId);
    expect((await database.query("SELECT * FROM projects")).rows).toHaveLength(2);
  });
});
