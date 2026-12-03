import type { ProjectWorkspace } from "@workspace/api-client-react";

/** Only same-origin, path-absolute hrefs from the server are followed. */
export function isSafeInternalHref(href: unknown): href is string {
  return typeof href === "string" && href.startsWith("/") && !href.startsWith("//") && !/[\s\\]/.test(href);
}

/** The server href is authoritative; a fallback is used only if it is unusable. */
export function workspaceHref(ws: Pick<ProjectWorkspace, "href" | "editor" | "projectId" | "conversationId">): string {
  if (isSafeInternalHref(ws.href)) return ws.href;
  if (ws.editor === "structured") return `/template-builder?site=${ws.conversationId}`;
  return `/chat?projectId=${ws.projectId}&conversation=${ws.conversationId}`;
}

export type ResolveOutcome =
  | { kind: "navigate"; href: string }       // structured: leave chat for the manual editor
  | { kind: "chat"; conversationId: number; projectId: number | null } // verified chat workspace (projectId null = projectless legacy)
  | { kind: "error"; message: string; structuredHref?: string }; // read failure: load nothing, create nothing

export function errorStatus(err: unknown): number | undefined {
  const e = err as { status?: number; response?: { status?: number } } | null;
  return e?.status ?? e?.response?.status;
}
export function errorCode(err: unknown): string | undefined {
  const d = (err as { data?: { code?: unknown; error?: unknown } } | null)?.data;
  const c = d?.code ?? d?.error;
  return typeof c === "string" ? c : undefined;
}
export const isStructuredEditorRequired = (status: number | undefined, body: unknown) =>
  status === 409 && JSON.stringify(body ?? "").includes("STRUCTURED_EDITOR_REQUIRED");

/**
 * Decide how the agent page treats a conversation link. Only a successful
 * resolver response permits loading; any failure (including 404/422) is an
 * error with Retry, never permission to load unverified HTML.
 */
export function decideConversation(result: { ws?: ProjectWorkspace; error?: unknown }): ResolveOutcome {
  if (result.ws) {
    if (result.ws.editor === "structured") return { kind: "navigate", href: workspaceHref(result.ws) };
    return { kind: "chat", conversationId: result.ws.conversationId, projectId: result.ws.projectId > 0 ? result.ws.projectId : null };
  }
  return { kind: "error", message: (result.error as Error)?.message || "This workspace could not be opened." };
}

/** Decide how a project link opens (canonical server workspace, never "newest"). */
export function decideProject(result: { ws?: ProjectWorkspace; error?: unknown }): ResolveOutcome {
  return decideConversation(result);
}
