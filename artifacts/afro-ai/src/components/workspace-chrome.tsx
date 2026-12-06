import { createContext, useContext, type ReactNode } from "react";

/**
 * Global chrome (sidebar toggle, language, theme) that the authenticated layout
 * hands to full-screen workspaces so they can render ONE header instead of two.
 * Defaults to null so standalone renders (tests, no SidebarProvider) stay safe.
 */
export const WorkspaceChromeContext = createContext<{ leading: ReactNode; trailing: ReactNode } | null>(null);

export function useWorkspaceChrome() {
  return useContext(WorkspaceChromeContext);
}

export const WORKSPACE_ROUTES = new Set(["/chat", "/agent"]);
