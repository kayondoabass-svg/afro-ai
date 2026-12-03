import type { Express, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import AdmZip from "adm-zip";
import { isAuthenticated } from "../replit_integrations/auth/replitAuth";
import { storage } from "../storage";
import { chatStorage } from "../replit_integrations/chat/storage";
import { listProjectFiles, ProjectFileError } from "../project-files";
import { templateCatalog, createTemplateSite, loadTemplateSite, saveTemplateSite } from "./service";
import { recordTemplateOperation } from "./diagnostics";
import { projectWorkspace, conversationWorkspace } from "../workspace-continuity";
import { aiQuotaGuard } from "../replit_integrations/quota";
import { proposeTemplateSuggestion } from "./proposal";

const createInput = z.object({
  name: z.string().trim().min(1).max(80),
  template: z.enum(["business", "portfolio", "restaurant", "services", "community"]),
  starterId: z.string().regex(/^[a-z][a-z0-9-]{0,60}$/).optional(),
  manifestJson: z.string().max(120000).optional(),
  importKey: z.string().uuid().optional(),
}).strict();
const saveInput = z.object({
  manifestJson: z.string().max(120000),
  expectedRevision: z.string().max(100),
}).strict();
const positive = z.coerce.number().int().positive().safe();
function endpoint(run: (req: Request, res: Response, owner: string) => Promise<unknown>) {
  return (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Vary", "Cookie, Authorization");
    const owner = (req as any).user?.claims?.sub;
    if (!owner) { res.status(401).json({ error: "Please sign in." }); return; }
    void run(req, res, owner).catch(error => {
      recordTemplateOperation("failed");
      if (res.headersSent) return;
      if (error instanceof ProjectFileError) { res.status(error.status).json({ error: error.message }); return; }
      if (error instanceof z.ZodError || error instanceof SyntaxError) { res.status(400).json({ error: "Invalid template settings. Check the fields and try again." }); return; }
      res.status(503).json({ error: "Template storage is temporarily unavailable. Keep your draft and retry; no AI request was made." });
    });
  };
}
export function registerTemplateSiteRoutes(app: Express) {
  const writeLimit = rateLimit({ windowMs: 60_000, max: 30, standardHeaders: true, legacyHeaders: false });
  app.post("/api/projects/:projectId/workspace", isAuthenticated, endpoint(async (req, res, owner) => {
    res.json(await projectWorkspace(owner, positive.parse(req.params.projectId), true));
  }));
  app.get("/api/conversations/:conversationId/workspace", isAuthenticated, endpoint(async (req, res, owner) => {
    res.json(await conversationWorkspace(owner, positive.parse(req.params.conversationId)));
  }));
  app.post("/api/conversations/:conversationId/template-site/proposal", isAuthenticated, writeLimit, aiQuotaGuard("chat"), endpoint(async (req, res, owner) => {
    const body = z.object({ instruction: z.string().trim().min(3).max(2000), expectedRevision: z.string().min(1).max(100) }).strict().parse(req.body);
    res.json(await proposeTemplateSuggestion(owner, positive.parse(req.params.conversationId), body.instruction,
      body.expectedRevision, (req as any).aiContext.plan, (req as any).user?.claims?.email));
  }));
  app.get("/api/template-sites/catalog", async (_req, res) => {
    try { res.setHeader("Cache-Control", "public, max-age=3600"); res.json(await templateCatalog()); }
    catch { res.status(503).json({ error: "The local font catalog is unavailable. System fonts remain available." }); }
  });
  app.get("/api/template-sites", isAuthenticated, endpoint(async (_req, res, owner) => {
    const projects = (await storage.getProjectsByUser(owner)).filter(p => p.type === "template-site");
    const result = [];
    for (const project of projects) {
      const convs = (await chatStorage.getConversationsByProject(project.id)).filter(c => c.userId === owner).sort((a, b) => a.id - b.id);
      if (convs[0]) result.push({ projectId: project.id, conversationId: convs[0].id, name: project.name });
    }
    res.json(result);
  }));
  app.post("/api/template-sites", isAuthenticated, writeLimit, endpoint(async (req, res, owner) => {
    const body = createInput.parse(req.body);
    const doc = await createTemplateSite(owner, body.name, body.template, body);
    recordTemplateOperation("created");
    (req as any).log?.info({ operation: "template.create", providerRequests: 0 }, "Template operation");
    res.status(201).json(doc);
  }));
  const base = "/api/conversations/:conversationId/template-site";
  app.get(base, isAuthenticated, endpoint(async (req, res, owner) => {
    res.json(await loadTemplateSite(owner, positive.parse(req.params.conversationId)));
  }));
  app.put(base, isAuthenticated, writeLimit, endpoint(async (req, res, owner) => {
    const body = saveInput.parse(req.body);
    const doc = await saveTemplateSite(owner, positive.parse(req.params.conversationId), body.manifestJson, body.expectedRevision);
    recordTemplateOperation("saved");
    (req as any).log?.info({ operation: "template.save", providerRequests: 0 }, "Template operation");
    res.json(doc);
  }));
  app.get(`${base}/export`, isAuthenticated, endpoint(async (req, res, owner) => {
    const id = positive.parse(req.params.conversationId);
    // Loading verifies dedicated workspace ownership before reading any files.
    await loadTemplateSite(owner, id);
    const zip = new AdmZip();
    for (const file of await listProjectFiles(owner, id)) zip.addFile(file.path, Buffer.from(file.content, file.encoding === "base64" ? "base64" : "utf8"));
    recordTemplateOperation("exported");
    res.setHeader("Content-Disposition", 'attachment; filename="website-source.zip"');
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type("application/zip").send(zip.toBuffer());
  }));
}
