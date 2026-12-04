import { readFile } from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import { createSite, createStarter, siteManifestSchema, stockIllustrations, type SiteManifest, type SiteResources } from "@shared/site-harness/catalog";
import { renderSite, checkSite } from "@shared/site-harness/render";
import { storage } from "../storage";
import { chatStorage } from "../replit_integrations/chat/storage";
import { assertProjectFileOwnership, listProjectFiles, replaceProjectFilesIfUnchanged, ProjectFileError, type ProjectFile } from "../project-files";
import { listWebsiteImages, readWebsiteImage } from "../website-assets/service";
import { lockProject, getAppLibrary } from "../app-management";
import { hasForbiddenCustomerBrand } from "../customer-branding";
import { pool } from "../db";

const documentPath = "template-site.json";
const storedSchema = z.object({ revision: z.string().uuid(), savedAt: z.string().datetime(), manifest: siteManifestSchema }).strict();
let fontPromise: Promise<{ fontDataUrl: string; fontLicense: string; aiRequests: number }> | undefined;
export function templateCatalog() {
  return fontPromise ??= (async () => {
    const root = path.resolve(process.cwd(), "artifacts/afro-ai/public/fonts");
    const [font, fontLicense] = await Promise.all([readFile(path.join(root, "inter-variable.woff2")), readFile(path.join(root, "INTER-LICENSE.txt"), "utf8")]);
    if (font.toString("ascii", 0, 4) !== "wOF2" || font.length > 500_000) throw new Error("Font integrity unavailable.");
    return { fontDataUrl: `data:font/woff2;base64,${font.toString("base64")}`, fontLicense, aiRequests: 0 };
  })().catch(error => { fontPromise = undefined; throw error; });
}
export async function ownedWorkspace(owner: string, conversationId: number) {
  const canonical = await assertProjectFileOwnership(owner, conversationId);
  if (canonical !== String(conversationId)) throw new ProjectFileError(409, "Open this project's original workspace.");
  const conversation = await chatStorage.getConversation(conversationId);
  const project = conversation?.projectId ? await storage.getProject(conversation.projectId) : undefined;
  if (!project || project.userId !== owner) throw new ProjectFileError(404, "Workspace not found.");
  if (project.type !== "template-site") throw new ProjectFileError(409, "Use a separate template workspace. Existing custom projects are preserved.");
  if (project.status === "deletion-pending") throw new ProjectFileError(409, "This workspace has pending cleanup.");
  return project;
}
export async function resolveResources(owner: string, id: number, manifest: SiteManifest) {
  const imageRows = await listWebsiteImages(owner, String(id));
  const images: Record<string, string> = {}, paths: Record<string, string> = {};
  const imageCredits: string[] = [];
  // Small bounded owned catalog, never another project's cache or unverified remote URL.
  for (const row of imageRows) {
    images[row.id] = `data:image/webp;base64,${(await readWebsiteImage(owner, String(id), row.id)).toString("base64")}`;
    paths[row.id] = row.runtimePath;
    if (row.attribution) {
      const a = row.attribution as any;
      imageCredits.push([a.artist, a.title, a.license, a.sourceUrl, a.licenseUrl, a.changes].filter(v => typeof v === "string").join(" · "));
    }
  }
  for (const image of manifest.images) {
    if (!stockIllustrations.some(s => s.id === image.id) && !images[image.id]) throw new ProjectFileError(400, "An image does not belong to this workspace or is unavailable.");
  }
  let formAction: string | undefined;
  if (manifest.formId) {
    const form = await storage.getForm(manifest.formId);
    if (!form || form.userId !== owner || !form.isActive) throw new ProjectFileError(400, "Choose an existing active form that you own.");
    // Customer-controlled request Host headers must not select submission destinations.
    formAction = `https://afroaigroup.com/api/forms/${manifest.formId}/submit`;
  }
  const font = manifest.font === "inter" ? await templateCatalog() : undefined;
  return { resources: { images, imageCredits, formAction, fontDataUrl: font?.fontDataUrl } satisfies SiteResources, paths };
}
const unpack = (files: ProjectFile[]) => {
  const file = files.find(f => f.path === documentPath);
  return file ? storedSchema.parse(JSON.parse(file.content)) : undefined;
};
export async function loadTemplateSite(owner: string, id: number) {
  const project = await ownedWorkspace(owner, id);
  const files = await listProjectFiles(owner, id);
  const saved = unpack(files);
  if (!saved && files.some(f => f.path === "index.html")) throw new ProjectFileError(409, "Existing source cannot be replaced by template setup.");
  let current = saved;
  if (!current) {
    const pending = await pool.query(`SELECT m.content FROM messages m JOIN conversations c ON c.id=m.conversation_id
      WHERE c.id=$1 AND c.user_id=$2 AND m.role='workbench-template-import' ORDER BY m.id LIMIT 1`, [id, owner]);
    try {
      const meta = JSON.parse(pending.rows[0]?.content || "{}");
      const manifest = siteManifestSchema.parse(JSON.parse(meta.manifestJson));
      if (createHash("sha256").update(JSON.stringify(manifest)).digest("hex") !== meta.hash) throw new Error();
      current = { revision: "", savedAt: new Date().toISOString(), manifest };
    } catch { throw new ProjectFileError(409, "Setup is incomplete. Retry your original draft import; no fallback template has replaced your source."); }
  }
  const { resources } = await resolveResources(owner, id, current.manifest);
  const entry = (await getAppLibrary(owner)).apps.find(a => a.project?.id === project.id);
  const live = entry?.publishedApps.find(a => a.appStatus === "active" && !a.suspendedAt);
  return {
    projectId: project.id, conversationId: id, manifestJson: JSON.stringify(current.manifest),
    revision: current.revision, html: renderSite(current.manifest, resources),
    ...checkSite(current.manifest, resources), images: resources.images,
    formAction: resources.formAction,
    ...(live ? { publishedUrl: `https://${live.customDomain || `${live.subdomain}.afroaigroup.com`}` } : {}),
    revisions: files.filter(f => /^template-history\/[a-f0-9-]+\.json$/.test(f.path))
      .map(f => storedSchema.parse(JSON.parse(f.content)))
      .sort((a, b) => b.savedAt.localeCompare(a.savedAt))
      .map(doc => ({ revision: doc.revision, manifestJson: JSON.stringify(doc.manifest) })),
  };
}
export async function saveTemplateSite(owner: string, id: number, rawManifest: string, expectedRevision: string) {
  const manifest = siteManifestSchema.parse(JSON.parse(rawManifest));
  if (hasForbiddenCustomerBrand("", manifest.name)) throw new ProjectFileError(400, "Use your own business or app name, not Afro AI or KEYO.");
  const project = await ownedWorkspace(owner, id);
  const unlock = await lockProject(project.id);
  try {
    await ownedWorkspace(owner, id);
    const previous = await listProjectFiles(owner, id);
    const current = unpack(previous);
    if ((current?.revision || "") !== expectedRevision) throw new ProjectFileError(409, "This site changed in another session. Reload before saving; your local draft has not been deleted.");
    if (!current && previous.some(f => f.path === "index.html")) throw new ProjectFileError(409, "Existing source cannot be overwritten by template setup.");
    const { resources, paths } = await resolveResources(owner, id, manifest);
    const doc = { revision: randomUUID(), savedAt: new Date().toISOString(), manifest };
    const html = renderSite(manifest, { ...resources, images: paths });
    const files: ProjectFile[] = [
      { name: documentPath, path: documentPath, language: "json", content: JSON.stringify(doc) },
      { name: "index.html", path: "index.html", language: "html", content: html },
      { name: "TEMPLATE-README.md", path: "TEMPLATE-README.md", language: "markdown", content: "This site was assembled without an AI API. Open index.html locally or host this folder with all its assets. Blog posts are static content, not a hosted CMS. Contact forms require the configured live form service. Changes in the template editor create saved revisions. Local checks are not a full security audit. Preserve included font and image licences." },
    ];
    if (current) files.push({ name: `${current.revision}.json`, path: `template-history/${current.revision}.json`, language: "json", content: JSON.stringify(current) });
    if (manifest.font === "inter") files.push({ name: "INTER-LICENSE.txt", path: "licenses/INTER-LICENSE.txt", language: "text", content: (await templateCatalog()).fontLicense });
    if (resources.imageCredits.length) files.push({ name: "IMAGE-CREDITS.txt", path: "licenses/IMAGE-CREDITS.txt", language: "text", content: resources.imageCredits.join("\n\n") });
    const merged = new Map(previous.map(file => [file.path, file]));
    for (const file of files) merged.set(file.path, file);
    // The file command's SQLite trigger commits the comparison and every
    // revision/source/asset row atomically, including writes from other tools.
    await replaceProjectFilesIfUnchanged(owner, String(id), previous, Array.from(merged.values()));
    return await loadTemplateSite(owner, id);
  } finally { await unlock(); }
}
export async function createTemplateSite(owner: string, name: string, template: SiteManifest["template"], input?: { starterId?: string; manifestJson?: string; importKey?: string }) {
  const manifest = input?.manifestJson
    ? siteManifestSchema.parse(JSON.parse(input.manifestJson))
    : input?.starterId ? createStarter(input.starterId, name) : createSite(template, name);
  if (Buffer.byteLength(JSON.stringify(manifest)) > 120000) throw new ProjectFileError(400, "Draft is too large.");
  if (manifest.name !== name) throw new ProjectFileError(400, "Draft name does not match the requested project name.");
  if (hasForbiddenCustomerBrand("", manifest.name)) throw new ProjectFileError(400, "Enter your own business or app name, not Afro AI or KEYO.");
  const key = input?.importKey || randomUUID();
  const hash = createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
  const client = await pool.connect();
  let conversationId: number;
  try {
    await client.query("BEGIN");
    // Durable metadata in existing private workbench messages. The local UUID
    // deduplicates requests; it never becomes an owned project identifier.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 72803))", [`${owner}:${key}`]);
    const prior = await client.query(`SELECT m.content, c.id FROM messages m JOIN conversations c ON c.id=m.conversation_id
      JOIN projects p ON p.id=c.project_id WHERE c.user_id=$1 AND p.user_id=$1
      AND m.role='workbench-template-import' AND m.content::jsonb->>'importKey'=$2`, [owner, key]);
    if (prior.rows.length) {
      const meta = JSON.parse(prior.rows[0].content);
      if (meta.hash !== hash) throw new ProjectFileError(409, "This import was already submitted with a different draft. Reopen it before starting another import.");
      conversationId = prior.rows[0].id;
    } else {
      const project = await client.query(`INSERT INTO projects(user_id,name,type,status,description)
        VALUES($1,$2,'template-site','draft','API-independent template website') RETURNING id`, [owner, name]);
      const conv = await client.query("INSERT INTO conversations(user_id,project_id,title) VALUES($1,$2,$3) RETURNING id", [owner, project.rows[0].id, name]);
      conversationId = conv.rows[0].id;
      await client.query("INSERT INTO messages(conversation_id,role,content) VALUES($1,'workbench-template-import',$2)",
        [conversationId, JSON.stringify({ importKey: key, hash, manifestJson: JSON.stringify(manifest) })]);
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
  try {
    const files = await listProjectFiles(owner, conversationId);
    if (unpack(files)) return await loadTemplateSite(owner, conversationId);
    return await saveTemplateSite(owner, conversationId, JSON.stringify(manifest), "");
  }
  catch (error) {
    // Keep partial setup recoverable rather than deleting any customer work.
    throw new ProjectFileError(503, `Workspace ${conversationId} was created but setup could not finish. Retry the same import to recover it. No AI request was made.`);
  }
}
