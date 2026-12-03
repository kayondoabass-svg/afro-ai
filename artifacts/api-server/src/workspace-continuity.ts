import { storage } from "./storage";
import { chatStorage } from "./replit_integrations/chat/storage";
import { lockProject, getAppLibrary } from "./app-management";
import { ProjectFileError, listProjectFiles } from "./project-files";
import { siteManifestSchema } from "@shared/site-harness/catalog";

/** One server decision for every entry point. No HTML-to-template conversion. */
export async function projectWorkspace(owner: string, projectId: number, createConversation = false) {
  let project = await storage.getProject(projectId);
  if (!project || project.userId !== owner) throw new ProjectFileError(404, "Project not found.");
  if (project.status === "deletion-pending") throw new ProjectFileError(409, "This project has pending cleanup. Open My Apps.");
  if (project.type === "fullstack") {
    const { guardFullstackProject } = await import("./fullstack-access");
    await guardFullstackProject(owner, projectId);
  }
  let conv = (await chatStorage.getConversationsByProject(projectId))
    .filter(c => c.userId === owner).sort((a, b) => a.id - b.id)[0];
  if (!conv && createConversation) {
    const unlock = await lockProject(projectId);
    try {
      project = await storage.getProject(projectId);
      if (!project || project.userId !== owner) throw new ProjectFileError(404, "Project not found.");
      if (project.type === "fullstack") throw new ProjectFileError(409, "Complete project setup from My Apps first.");
      conv = (await chatStorage.getConversationsByProject(projectId)).filter(c => c.userId === owner).sort((a, b) => a.id - b.id)[0]
        || await chatStorage.createConversation(project.name, project.id, owner);
    } finally { await unlock(); }
  }
  if (!conv) throw new ProjectFileError(409, "Complete project setup from My Apps first.");
  let editor: "structured" | "legacy" | "fullstack" | "mobile" =
    project.type === "fullstack" ? "fullstack" : project.type === "mobile_app" ? "mobile" : "legacy";
  let revision: string | undefined;
  if (project.type === "template-site") {
    const file = (await listProjectFiles(owner, conv.id)).find(f => f.path === "template-site.json");
    if (file) {
      let doc;
      try {
        doc = JSON.parse(file.content);
        siteManifestSchema.parse(doc.manifest);
        if (typeof doc.revision !== "string") throw new Error();
      } catch { throw new ProjectFileError(409, "This project's structured source needs recovery. Its files have not been changed."); }
      revision = doc.revision;
    }
    // Empty partial creations remain recoverable in the existing editor.
    editor = "structured";
  }
  const params = new URLSearchParams({ projectId: String(project.id), conversation: String(conv.id) });
  if (editor === "fullstack") params.set("projectMode", "fullstack");
  if (editor === "mobile") params.set("type", "mobile_app");
  const entry = (await getAppLibrary(owner)).apps.find(a => a.project?.id === projectId);
  const live = entry?.publishedApps.find(a => a.appStatus === "active" && !a.suspendedAt);
  return {
    projectId, conversationId: conv.id, name: project.name, editor, revision,
    href: editor === "structured" ? `/template-builder?projectId=${projectId}&site=${conv.id}` : `/chat?${params}`,
    ...(live ? { publishedUrl: `https://${live.customDomain || `${live.subdomain}.afroaigroup.com`}` } : {}),
  };
}
export async function conversationWorkspace(owner: string, id: number) {
  const conv = await chatStorage.getConversation(id);
  if (!conv || conv.userId !== owner) throw new ProjectFileError(404, "Conversation not found.");
  if (!conv.projectId) return { projectId: 0, conversationId: id, editor: "legacy" as const, name: conv.title, href: `/chat?conversation=${id}` };
  return projectWorkspace(owner, conv.projectId);
}
