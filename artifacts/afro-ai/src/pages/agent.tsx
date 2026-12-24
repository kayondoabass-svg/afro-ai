import { useState, useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { useLanguage } from "@/hooks/use-language";
import {
  ArrowLeft, History, MessageSquarePlus, MoreVertical,
  Brain, Terminal, FileEdit, Search, BookOpen, MoreHorizontal,
  Trash2, ArrowUp, Pencil, X, Plus, ChevronDown, Square,
  Monitor, Sparkles, Globe, ListChecks, PanelRightOpen, PanelRightClose,
  Copy, Download, LogOut, Settings, Paperclip, Image as ImageIcon,
   Rocket, Undo2, Redo2, RotateCcw, Eye, Clock, CheckCircle2, Layers, Github, Briefcase,
} from "lucide-react";
import { PublishDialog } from "@/pages/ai-chat";
import type { ChatSearchActivity } from "@shared/chat-search";
import { ChatSearchCard, parseSearchActivity } from "@/components/chat-search";
import { extractWebsiteHtml } from "@shared/html-extraction";
import { FileTreeSidebar, type ProjectFile } from "@/components/file-tree-sidebar";
import { AgentStructuredText } from "@/components/agent-structured-text";
import { AgentCodeBlock, AgentHtmlPreview } from "@/components/agent-code-block";
import { AgentSearchButton, AgentSearchContext } from "@/components/agent-search-button";
import { DocumentExportBar } from "@/components/document-export-bar";
import { DocumentMarkdown, buildMindMapPosterPrompt } from "@/components/document-markdown";
import { InlineImageCard } from "@/components/chat-inline-batch-b";
import { isDocumentFollowUp, isDocumentRequest, wantsMindMapPoster } from "@shared/document-intent";
import { ChatInlineProductCard } from "@/components/chat-inline-products";
import { FullstackInfrastructure } from "@/components/fullstack-infrastructure";
import { ProjectWorkbench } from "@/components/project-workbench";
import { ProjectEvidencePanel } from "@/components/project-evidence-panel";
import { ProjectVisualAuditChat } from "@/components/project-visual-audit-chat";
import { ChatRequestActivity, type ChatRequestStatus } from "@/components/chat-request-activity";
import { ProjectWorkspacePreview, type WorkspacePreviewTarget } from "@/components/project-workspace-preview";
import { renderSafeInlineMarkdown, ReplyFeedbackButtons } from "@/lib/chat-markdown-inline";
import { GithubProjectDialog } from "@/components/github-project-dialog";
import type { Project } from "@shared/schema";
import { FULLSTACK_SOURCE_NOTICE, FULLSTACK_EXPORT_NOTICE, isSetupBlocked } from "@/lib/fullstack-project";
import "./agent.css";
import { NewChatEntry } from "@/components/new-chat-entry";
import { NEW_CHAT_EVENT } from "@/lib/chat-entry";
import { DailyQuotaError, inspectQuota } from "@/lib/quota-response";
import { openProjectWorkspace, resolveConversationWorkspace, type ProjectWorkspace } from "@workspace/api-client-react";
import { ProductActionCards, ProductServicesPanel, productActionsKey } from "@/components/product-chat";
import { ownerKey } from "@/lib/mcp";
import { useWorkspaceChrome } from "@/components/workspace-chrome";
import { decideConversation, decideProject, isStructuredEditorRequired } from "@/lib/workspace-routing";
import {
  ChatSourcePills,
  ScrollToBottomButton,
  WorkspaceQuickChips,
  parseGroundedSourcesEvent,
  type ChatGroundedSource,
} from "@/components/chat-grounding-ui";

// ---------- Types ----------

type ActionKind = "reasoning" | "command" | "edit" | "search" | "docs" | "tool";

interface ActionChip { kind: ActionKind; label?: string; }

interface Attachment {
  originalName: string;
  mimetype: string;
  dataUrl: string;
  size: number;
}

interface AgentMessage {
  id: string;
  role: "user" | "assistant" | "web-search";
  content: string;
  timestamp: number;
  actions?: ActionChip[];
  attachments?: Attachment[];
  searchActivity?: ChatSearchActivity;
  intent?: string;
  intentLabel?: string;
  sourcePrompt?: string;
  groundedSources?: ChatGroundedSource[];
}

interface QueuedPrompt { id: string; text: string; mode: "chat" | "project"; services?: boolean; }

interface ConversationSummary {
  id: number;
  title: string;
  createdAt: string;
  projectId?: number | null;
}

interface AppVersion {
  id: number;
  conversationId: number;
  htmlContent: string;
  label: string | null;
  createdAt: string;
}

interface ProjectProposal {
  token: string;
  id: string;
  expires: number;
  changes: { file: Pick<ProjectFile, "path" | "content" | "language">; before: Pick<ProjectFile, "path" | "content" | "language"> | null }[];
}
interface ProjectToolActivity {
  tool: string; callId: string; status: string;
  persisted?: boolean;
  summary?: string;
  id?: string; jobId?: string; createdAt?: string; paths?: string[];
}
interface ProjectUsageActivity {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  estimatedCost?: number | string;
  estimatedCostUsd?: number | string;
  estimatedUsd?: number | string;
  provider?: string;
  model?: string;
}

const ACTION_ICON: Record<ActionKind, any> = {
  reasoning: Brain, command: Terminal, edit: FileEdit,
  search: Search, docs: BookOpen, tool: MoreHorizontal,
};

function inferActions(content: string): ActionChip[] {
  const actions: ActionChip[] = [];
  if (/\blet me\b|\bi'?ll\b|\bi will\b|\bfirst\b|\bthen\b|\bnext\b|\bplan\b|\bthink\b|\banalyz/i.test(content)) actions.push({ kind: "reasoning" });
  const cmdMatches = content.match(/```(?:bash|sh|shell)|^\s*\$\s/gmi);
  if (cmdMatches) for (let i = 0; i < Math.min(cmdMatches.length, 3); i++) actions.push({ kind: "command" });
  const codeBlocks = content.match(/```[\w-]*\n[\s\S]*?```/g);
  if (codeBlocks) for (let i = 0; i < Math.min(codeBlocks.length, 4); i++) actions.push({ kind: "edit" });
  if (/\bsearch\b|\blook for\b|\bgrep\b|\blocate\b/i.test(content)) actions.push({ kind: "search" });
  if (/\bdocs\b|\bdocumentation\b|\breference\b|\bguide\b/i.test(content)) actions.push({ kind: "docs" });
  if (actions.length === 0) actions.push({ kind: "reasoning" });
  return actions.slice(0, 12);
}

// The document type is not stored with a reply, so rebuild it from the request
// that produced it. Website replies are never treated as documents.
function restoreDocumentTurns(messages: AgentMessage[]): AgentMessage[] {
  let request = "";
  let inDocument = false;
  return messages.map(message => {
    if (message.role === "user") {
      request = message.content;
      return message;
    }
    if (message.role !== "assistant") return message;
    // A reply opening with a "# Title" is also a document: the server can recognise
    // wording and languages these rules do not.
    inDocument = Boolean(request) && !/```html|<!doctype html/i.test(message.content) && (/^\s*# \S/.test(message.content)
      || ((isDocumentRequest(request) || (inDocument && isDocumentFollowUp(request)))
        && /^\s*(?:#|[-*] |\d+\. |\|)/m.test(message.content)));
    return inDocument ? { ...message, intent: "DOCUMENT_GEN", intentLabel: "Document", sourcePrompt: request } : message;
  });
}

function mapAgentMessages(records: any[]): AgentMessage[] {
  return restoreDocumentTurns(records.flatMap((m: any): AgentMessage[] => {
    if (m.role === "web-search") {
      const activity = parseSearchActivity(m.content);
      return activity ? [{
        id: `db-${m.id}`, role: "web-search", content: "",
        timestamp: new Date(m.createdAt || Date.now()).getTime(), searchActivity: activity,
      }] : [];
    }
    if (m.role !== "user" && m.role !== "assistant") return [];
    let content = m.content;
    let attachments: Attachment[] | undefined;
    if (m.role === "user") {
      try {
        const parsed = JSON.parse(m.content);
        if (typeof parsed.text === "string" && Array.isArray(parsed.attachments)) {
          content = parsed.text;
          attachments = parsed.attachments;
        }
      } catch {}
    }
    return [{
      id: `db-${m.id}`, role: m.role, content,
      timestamp: new Date(m.createdAt || Date.now()).getTime(), attachments,
    }];
  }));
}

// ---------- Component ----------

export default function AgentPage() {
  const { toast } = useToast();
  const { t } = useLanguage();
  const [location, setLocation] = useLocation();
  const routeSearch = useSearch();
  const queryParams = new URLSearchParams(routeSearch);
  const getQueryParam = (name: string) => queryParams.get(name);
  const qc = useQueryClient();
  const chrome = useWorkspaceChrome();
  const { data: user } = useQuery<any>({ queryKey: ["/api/auth/user"] });

  const handleLogout = async () => {
    try {
      await fetch("/cf-auth/logout", { method: "POST", credentials: "include" });
    } catch (err) {
      console.error("Logout request failed", err);
    }
    window.location.href = "/";
  };

  const projectIdParam = getQueryParam("projectId");
  const conversationParam = getQueryParam("conversationId") || getQueryParam("conversation");
  const projectName = getQueryParam("project");
  const initialDescription = getQueryParam("description");
  const projectMode = getQueryParam("projectMode");
  const [activeProjectId, setActiveProjectId] = useState<number | null>(projectIdParam ? Number(projectIdParam) : null);
  const projectMetadata = useQuery<Project[]>({
    queryKey: ["/api/projects"],
    enabled: !!user && activeProjectId !== null,
    staleTime: 0,
  });
  const activeProject = projectMetadata.data?.find(project => project.id === activeProjectId);
  const appLibraryQuery = useQuery<{
    apps?: Array<{
      project?: { id: number; status?: string | null } | null;
      conversationId?: number | null;
      publishedApps?: Array<{
        id: number;
        subdomain: string;
        title: string;
        appStatus?: string | null;
        suspendReason?: string | null;
      }>;
    }>;
  }>({
    queryKey: ["/api/app-library"],
    enabled: !!user && (activeProjectId !== null || conversationParam !== null),
  });
  const activePublishedApp = (() => {
    const entries = appLibraryQuery.data?.apps || [];
    const entry = entries.find((item) =>
      (activeProjectId !== null && item.project?.id === activeProjectId) ||
      (conversationParam !== null && item.conversationId === Number(conversationParam))
    );
    const live = entry?.publishedApps?.find(
      (app) => app.appStatus === "active" && !["customer-unpublished", "deletion-pending", "unpublish-pending"].includes(app.suspendReason || "")
    );
    return live ? { id: live.id, subdomain: live.subdomain, title: live.title } : null;
  })();
  const isProjectPublished = activeProject?.status === "published" || Boolean(activePublishedApp);
  const metadataUnverified = activeProjectId !== null && (!projectMetadata.isSuccess || !activeProject);
  const isFullstack = activeProject?.type === "fullstack" || (!activeProject && activeProjectId === Number(projectIdParam) && projectMode === "fullstack");
  const setupBlocked = !!activeProject && isSetupBlocked(activeProject);
  const staticControlsBlocked = isFullstack || metadataUnverified || setupBlocked;
  const projectBlocked = metadataUnverified || setupBlocked;

  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [queue, setQueue] = useState<QueuedPrompt[]>([]);
  const [queueOpen, setQueueOpen] = useState(true);
  const [searchActivity, setSearchActivity] = useState<ChatSearchActivity | null>(null);
  const [working, setWorking] = useState(false);
  const [workingStatus, setWorkingStatus] = useState("");
  const [requestActivity, setRequestActivity] = useState<{ status: ChatRequestStatus; mode: "chat" | "project" } | null>(null);
  const [failedTurn, setFailedTurn] = useState<{ text: string; attachments: Attachment[]; mode: "chat" | "project"; error: string } | null>(null);
  const [sourceSyncError, setSourceSyncError] = useState("");
  const [sourceSyncBusy, setSourceSyncBusy] = useState(false);
  const [conversationId, setConversationId] = useState<number | null>(null);
  useEffect(() => { setSourceSyncError(""); setFailedTurn(null); }, [conversationId]);
  const [streamingContent, setStreamingContent] = useState("");
  const [queueDrainTrigger, setQueueDrainTrigger] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  // Cursor into appVersionsList. 0 = latest. N = N steps back into history.
  // Undo increments, Redo decrements. Reset to 0 whenever a brand-new version lands.
  const [historyCursor, setHistoryCursor] = useState(0);
  const prevVersionsLenRef = useRef(0);
  const [publishOpen, setPublishOpen] = useState(false);
  const [githubExportOpen, setGithubExportOpen] = useState(false);
  const [githubImportOpen, setGithubImportOpen] = useState(false);
  const [githubImportUrl, setGithubImportUrl] = useState("");
  const [githubImportBranch, setGithubImportBranch] = useState("");
  const [githubImportSubpath, setGithubImportSubpath] = useState("");
  const [githubImportSourceCodeOnly, setGithubImportSourceCodeOnly] = useState(false);
  const [githubImportMode, setGithubImportMode] = useState<"merge" | "replace">("merge");
  const oauthImportReturnRef = useRef(false);
  useEffect(() => {
    if (oauthImportReturnRef.current) {
      oauthImportReturnRef.current = false;
      return;
    }
    setGithubExportOpen(false);
    setGithubImportOpen(false);
  }, [conversationId, activeProjectId, isFullstack]);
  const [publishCode, setPublishCode] = useState("");
  const [versionPreviewHtml, setVersionPreviewHtml] = useState<string | null>(null);
  useEffect(() => { setVersionPreviewHtml(null); }, [conversationId, activeProjectId]);
  const [manualProjectAgent, setProjectAgent] = useState(false);
  const projectAgent = isFullstack || manualProjectAgent;
  const [visualAuditConsent, setVisualAuditConsent] = useState(false);
  useEffect(() => { setVisualAuditConsent(false); }, [conversationId]);
  const [projectPanelOpen, setProjectPanelOpen] = useState(false);
  const owner = ownerKey(user);
  const [servicesMode, setServicesMode] = useState(false);
  const [servicesPanelOpen, setServicesPanelOpen] = useState(false);
  const servicesModeRef = useRef(false);
  servicesModeRef.current = servicesMode;
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  const activeProjectRef = useRef(activeProjectId);
  activeProjectRef.current = activeProjectId;
  const servicesResetRef = useRef({ owner, conversationId, projectAgent, activeProjectId, isFullstack });
  useEffect(() => {
    const prev = servicesResetRef.current;
    servicesResetRef.current = { owner, conversationId, projectAgent, activeProjectId, isFullstack };
    // Lazy creation of the first conversation (null -> id) keeps the explicit mode.
    const createdFirst = prev.conversationId === null && conversationId !== null;
    if (prev.owner !== owner || (!createdFirst && prev.conversationId !== conversationId) || prev.projectAgent !== projectAgent
      || prev.activeProjectId !== activeProjectId || prev.isFullstack !== isFullstack) setServicesMode(false);
  }, [owner, conversationId, projectAgent, activeProjectId, isFullstack]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [toolActivity, setToolActivity] = useState<ProjectToolActivity[]>([]);
  const [projectUsage, setProjectUsage] = useState<ProjectUsageActivity | null>(null);
  const [maxJobTokens, setMaxJobTokens] = useState(50000);
  const [openedProjectFile, setOpenedProjectFile] = useState<ProjectFile | null>(null);
  const [workspaceMobileView, setWorkspaceMobileView] = useState<"chat" | "preview">("chat");
  const [workspaceChatWidth, setWorkspaceChatWidth] = useState(52);
  const [previewOpen, setPreviewOpen] = useState<boolean>(() => Boolean(projectIdParam || conversationParam));
  const [lastIntent, setLastIntent] = useState<string | null>(null);
  const [workspacePreviewTarget, setWorkspacePreviewTarget] = useState<WorkspacePreviewTarget>(null);
  useEffect(() => {
    setWorkspacePreviewTarget(activeProjectId || conversationId ? { kind: "website" } : null);
    setWorkspaceMobileView("chat");
    if (activeProjectId !== null) setPreviewOpen(true);
  }, [conversationId, activeProjectId]);
  useEffect(() => {
    if (!working && activeProjectId) void qc.invalidateQueries({ queryKey: ["/api/projects", activeProjectId, "preview"] });
  }, [working, activeProjectId, qc]);
  useEffect(() => { setProjectUsage(null); }, [conversationId]);
  const [workspaceError, setWorkspaceError] = useState<{ message: string; retry?: () => void; editorHref?: string } | null>(null);
  const [workspaceRetry, setWorkspaceRetry] = useState(0);
  const conversationRef = useRef<number | null>(null);
  conversationRef.current = conversationId;
  const loadSequenceRef = useRef(0);
  const { data: projectProposal, error: proposalLoadError } = useQuery<ProjectProposal | null>({
    queryKey: ["/api/conversations", conversationId, "project-proposal"],
    enabled: !!user && !!conversationId,
    queryFn: async () => {
      const response = await fetch(`/api/conversations/${conversationId}/project-proposal`, { credentials: "include" });
      if (!response.ok) throw new Error("Could not load pending project review");
      return response.json();
    },
  });

  const finishReview = async (cancel: boolean) => {
    if (!conversationId || !projectProposal || reviewBusy || working) return;
    const id = conversationId;
    setReviewBusy(true);
    try {
      const response = await fetch(`/api/conversations/${id}/project-proposal`, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: projectProposal.token, cancel }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not complete review");
      qc.setQueryData(["/api/conversations", id, "project-proposal"], null);
      qc.invalidateQueries({ queryKey: ["project-workbench", id] });
      qc.invalidateQueries({ queryKey: ["project-workbench-evidence", id] });
      if (!cancel) {
        qc.invalidateQueries({ queryKey: ["/api/d1/project-files", id] });
        if (conversationRef.current === id) setOpenedProjectFile(null);
      }
      toast({ title: cancel ? "Proposal cancelled" : "Project files saved" });
    } catch (error: any) {
      toast({ title: "Project review failed", description: error.message, variant: "destructive" });
      qc.invalidateQueries({ queryKey: ["/api/conversations", id, "project-proposal"] });
      qc.invalidateQueries({ queryKey: ["/api/d1/project-files", id] });
    } finally { setReviewBusy(false); }
  };

  const abortRef = useRef<AbortController | null>(null);
  const activeRequestRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const turnSourcesRef = useRef<ChatGroundedSource[] | null>(null);
  const sourcesByMsgIdRef = useRef<Record<string, ChatGroundedSource[]>>({});
  const shellRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const initialDescriptionSentRef = useRef(false);

  useEffect(() => {
    if (!isFullstack || projectBlocked) return;
    setProjectAgent(true);
    setProjectPanelOpen(true);
    setPendingAttachments([]);
  }, [isFullstack, activeProjectId, projectBlocked]);

  // Load conversations list (for history drawer)
  const { data: conversations = [] } = useQuery<ConversationSummary[]>({
    queryKey: ["/api/conversations"],
    enabled: !!user,
  });

  // Load version history for the current conversation (each AI generation is a snapshot).
  // Backend enforces per-user ownership; another client cannot read these.
  const { data: appVersionsList = [], refetch: refetchVersions } = useQuery<AppVersion[]>({
    queryKey: ["/api/conversations", conversationId, "versions"],
    enabled: !!user && !!conversationId,
    refetchInterval: versionsOpen ? 3000 : false,
  });

  // Refetch versions whenever the assistant finishes a turn (a new snapshot may have been saved).
  useEffect(() => {
    if (!working && conversationId) refetchVersions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [working, conversationId]);

  // Restore a previous version by pushing it back into the chat as the latest
  // assistant response. The existing publish / preview pipeline reads
  // `latestAssistantHtml()`, so this single push makes the old code "current"
  // without any extra plumbing.
  const restoreVersion = (ver: AppVersion, opts: { silent?: boolean } = {}) => {
    if (staticControlsBlocked) return;
    setMessages(m => [
      ...m,
      {
        id: `restore-${ver.id}-${Date.now()}`,
        role: "assistant",
        content: `${t("chat.restoredContent", { label: ver.label || t("chat.versionNum", { id: ver.id }), date: new Date(ver.createdAt).toLocaleString() })}\n\n\`\`\`html\n${ver.htmlContent}\n\`\`\``,
        timestamp: Date.now(),
        actions: [{ kind: "edit", label: t("chat.actionRestored") }],
      },
    ]);
    if (!opts.silent) {
      toast({
        title: t("chat.toastVersionRestored"),
        description: t("chat.toastVersionRestoredDesc", { label: ver.label || t("chat.versionNum", { id: ver.id }) }),
      });
    }
    setVersionsOpen(false);
  };

  // Undo/Redo walk a cursor through appVersionsList. [0] is the newest snapshot.
  // historyCursor = N means "we're viewing the snapshot N steps back from latest".
  // Undo moves further into the past; Redo walks back toward the latest.
  const canUndo = appVersionsList.length > historyCursor + 1;
  const canRedo = historyCursor > 0;
  const handleUndo = () => {
    if (!canUndo) return;
    const nextCursor = historyCursor + 1;
    setHistoryCursor(nextCursor);
    restoreVersion(appVersionsList[nextCursor]);
  };
  const handleRedo = () => {
    if (!canRedo) return;
    const nextCursor = historyCursor - 1;
    setHistoryCursor(nextCursor);
    restoreVersion(appVersionsList[nextCursor]);
  };

  // Whenever a brand-new snapshot lands (length grew), the user has just
  // generated something fresh — that becomes the new "latest", so reset the
  // cursor to 0 and drop any stale redo stack.
  useEffect(() => {
    const len = appVersionsList.length;
    if (len > prevVersionsLenRef.current) setHistoryCursor(0);
    prevVersionsLenRef.current = len;
  }, [appVersionsList.length]);

  // Lazily create a conversation. Called on mount AND on first send (retry).
  const ensureConversation = async (): Promise<number | null> => {
    if (projectBlocked) return null;
    if (conversationId) return conversationId;
    const sequence = loadSequenceRef.current;
    try {
      const res = await fetch("/api/conversations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: projectName ? t("chat.sessionTitle", { name: projectName }) : t("chat.agentSession"),
          projectId: activeProjectId ?? undefined,
        }),
        credentials: "include",
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        toast({
          title: t("chat.toastCouldntStart"),
          description: errBody?.slice(0, 200) || t("chat.errServerReturned", { status: res.status }),
          variant: "destructive",
        });
        return null;
      }
      const conv = await res.json();
      if (sequence !== loadSequenceRef.current) return null;
      setConversationId(conv.id);
      qc.invalidateQueries({ queryKey: ["/api/conversations"] });
      return conv.id;
    } catch (e: any) {
      toast({
        title: t("chat.toastCouldntStart"),
        description: e?.message || t("chat.errNetwork"),
        variant: "destructive",
      });
      return null;
    }
  };

  // On mount: if this project already has a conversation, RESUME the latest one
  // (don't start over and don't pre-fill the original description). Only create
  // a fresh conversation when nothing exists yet.
  const resumedExistingRef = useRef(false);
  const initialProjectLoadStartedRef = useRef(false);
  const loadedEntryRef = useRef("");
  useEffect(() => {
    if (!projectIdParam && !conversationParam) return;
    if (projectIdParam && projectBlocked) return;
    const entryKey = `${projectIdParam || ""}:${conversationParam || ""}`;
    if (loadedEntryRef.current !== entryKey) {
      loadedEntryRef.current = entryKey;
      initialProjectLoadStartedRef.current = false;
    }
    if (initialProjectLoadStartedRef.current) return;
    initialProjectLoadStartedRef.current = true;
    setWorkspaceError(null);
    const initialSequence = loadSequenceRef.current;
    let cancelled = false;
    (async () => {
      try {
        if (conversationParam && Number(conversationParam) > 0) {
          // loadConversation resolves the canonical workspace first (structured -> manual editor).
          await loadConversation(Number(conversationParam));
          return;
        }
        if (projectIdParam) {
          const pid = parseInt(projectIdParam);
          let result: { ws?: ProjectWorkspace; error?: unknown };
          try { result = { ws: await openProjectWorkspace(pid) }; } catch (error) { result = { error }; }
          if (cancelled || initialSequence !== loadSequenceRef.current) return;
          const outcome = decideProject(result);
          if (outcome.kind === "navigate") { setLocation(outcome.href, { replace: true }); return; }
          if (outcome.kind === "chat") {
            resumedExistingRef.current = true;
            initialDescriptionSentRef.current = true;
            await loadConversation(outcome.conversationId, outcome.projectId ?? pid, true);
            return;
          }
          // Read failure: never create a duplicate conversation for an existing project.
          setWorkspaceError({
            message: `${t("ws.projectOpenFailed")}. ${outcome.message}`,
            retry: () => { initialProjectLoadStartedRef.current = false; setWorkspaceRetry(n => n + 1); },
          });
          return;
        }
        if (cancelled) return;
        await ensureConversation();
      } catch {
        if (!cancelled && !projectIdParam && !conversationParam) await ensureConversation();
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectIdParam, conversationParam, projectBlocked, workspaceRetry]);

  // Pre-fill (don't auto-send) the initial description from URL so the user
  // can review/edit it before pressing Send. Skipped when an existing
  // conversation was resumed — the user is continuing, not starting over.
  useEffect(() => {
    if (isFullstack || metadataUnverified) return;
    if (initialDescriptionSentRef.current) return;
    if (resumedExistingRef.current) return;
    if (initialDescription && initialDescription.trim().length > 0) {
      initialDescriptionSentRef.current = true;
      setInput(initialDescription.trim());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDescription, isFullstack, metadataUnverified]);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 176)}px`;
  }, [input]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom <= 180) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [messages, streamingContent, working]);

  const handleMessagesScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setShowScrollBottom(distanceFromBottom > 140);
  };

  const scrollToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    setShowScrollBottom(false);
  };

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const syncHeight = () => {
      const el = shellRef.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top - viewport.offsetTop;
      el.style.setProperty("--agent-visual-height", `${Math.max(160, viewport.height - Math.max(0, top))}px`);
    };
    syncHeight();
    viewport.addEventListener("resize", syncHeight);
    viewport.addEventListener("scroll", syncHeight);
    return () => {
      viewport.removeEventListener("resize", syncHeight);
      viewport.removeEventListener("scroll", syncHeight);
    };
  }, []);

  useEffect(() => {
    if (queueDrainTrigger === 0 || working || queue.length === 0) return;
    const next = queue[0];
    setQueue(q => q.slice(1));
    sendMessage(next.text, [], next.mode, !!next.services);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueDrainTrigger, working]);

  // ---------- Send message ----------

  const exportBlocked = !isFullstack || projectBlocked || !conversationId || working || reviewBusy;
  const workspaceExportBlocked = projectBlocked || !conversationId || working || reviewBusy;
  const resetGithubImportOptions = () => {
    setGithubImportBranch("");
    setGithubImportSubpath("");
    setGithubImportSourceCodeOnly(false);
  };
  const openGithubExport = () => {
    if (exportBlocked) {
      toast({ title: "Export is not ready", description: projectBlocked ? "Verify project metadata and complete starter setup before exporting." : !conversationId ? "Create or open a saved conversation before exporting." : "Wait for the current operation to finish before exporting.", variant: "destructive" });
      return false;
    }
    setGithubExportOpen(true);
    return true;
  };

  const sendMessage = async (text: string, attachments: Attachment[] = [], mode: "chat" | "project" = projectAgent ? "project" : "chat", servicesIntent: boolean = servicesModeRef.current, forcedIntent?: string) => {
    // Explicit Services intent is captured before any await so later state resets cannot change this request.
    const sendOwner = ownerRef.current;
    const sendProject = activeProjectRef.current;
    if (projectBlocked) {
      toast({ title: "Project is not ready", description: setupBlocked ? "Return to the dashboard and use Retry setup on this project." : "Verify project metadata before sending. Retry the project check.", variant: "destructive" });
      return;
    }
    if (isFullstack && isFullstackPublishIntent(text)) {
      if (openGithubExport()) setInput("");
      return;
    }
    if (isFullstack) mode = "project";
    if ((!text.trim() && attachments.length === 0) || working) return;
    if (mode === "project" && attachments.length) {
      toast({ title: "Project agent accepts text only", variant: "destructive" });
      return;
    }

    // Make sure we have a conversation; if mount-time creation failed, retry now.
    if (servicesIntent && (mode !== "chat" || attachments.length > 0 || isFullstack)) {
      toast({ title: "Services mode is text only", description: "Exit Services mode to use project tools or attachments.", variant: "destructive" });
      return;
    }

    const userMsg: AgentMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: text,
      timestamp: Date.now(),
      attachments: attachments.length > 0 ? attachments : undefined,
    };
    setMessages(m => [...m, userMsg]);
    setInput("");
    setPendingAttachments([]);
    setWorking(true);
    setFailedTurn(null);
    setRequestActivity({ status: "sending", mode });
    setWorkingStatus(t("chat.statusThinking"));
    setSearchActivity(null);
    setStreamingContent("");

    const convoId = await ensureConversation();
    if (!convoId) {
      setWorking(false);
      setWorkingStatus("");
      setRequestActivity({ status: "failed", mode });
      setFailedTurn({ text, attachments, mode, error: t("chat.errFailedLoad") || "Could not start conversation. Please try again." });
      return;
    }
    // Account changed while the conversation was being prepared: never send under the new account.
    if (ownerRef.current !== sendOwner) {
      setWorking(false);
      setWorkingStatus("");
      return;
    }
    // Project switched while awaiting: never send into the newly opened project.
    if (activeProjectRef.current !== sendProject) {
      setWorking(false);
      setWorkingStatus("");
      return;
    }
    setToolActivity([]);

    const ctrl = new AbortController();
    const requestId = ++activeRequestRef.current;
    abortRef.current = ctrl;

    let assistantText = "";
    let serverError: string | null = null;
    let currentSearchActivity: ChatSearchActivity | null = null;
    const turnIntentRef: { current: { intent: string; label: string } | null } = { current: null };

    const handlePayload = (payload: string) => {
      if (requestId !== activeRequestRef.current || ctrl.signal.aborted) return;
      if (!payload || payload === "[DONE]") return;
      let evt: any;
      try { evt = JSON.parse(payload); }
      catch { serverError = "Invalid response from the server"; return; }
      if (evt?.type === "intent" && typeof evt.intent === "string") {
        turnIntentRef.current = { intent: evt.intent, label: typeof evt.label === "string" ? evt.label : evt.intent };
        setLastIntent(evt.intent);
        return;
      }
      if (evt?.type === "project-workbench") {
        qc.invalidateQueries({ queryKey: ["project-workbench", convoId] });
        qc.invalidateQueries({ queryKey: ["project-workbench-evidence", convoId] });
        qc.invalidateQueries({ queryKey: ["/api/d1/project-files", convoId] });
        return;
      }
      if (evt?.type === "product-actions") {
        void qc.invalidateQueries({ queryKey: productActionsKey(owner, convoId) });
        return;
      }
      if (evt?.type === "project-usage") {
        const usage = evt.usage && typeof evt.usage === "object" ? evt.usage : evt;
        setProjectUsage(previous => ({
          inputTokens: usage.inputTokens ?? usage.input_tokens ?? usage.promptTokens ?? previous?.inputTokens,
          outputTokens: usage.outputTokens ?? usage.output_tokens ?? usage.completionTokens ?? previous?.outputTokens,
          totalTokens: usage.totalTokens ?? usage.total_tokens ?? usage.tokens ?? previous?.totalTokens,
          estimatedCost: usage.estimatedCost ?? usage.estimatedCostUsd ?? usage.estimated_cost ?? usage.estimated ?? previous?.estimatedCost,
          estimatedCostUsd: usage.estimatedCostUsd ?? usage.estimated_cost_usd ?? previous?.estimatedCostUsd,
          estimatedUsd: usage.estimatedUsd ?? previous?.estimatedUsd,
          provider: usage.provider ?? previous?.provider,
          model: usage.model ?? previous?.model,
        }));
        return;
      }
      if (evt?.type === "project-tool") {
        setToolActivity(list => [...list, { ...evt, jobId: evt.jobId || `request:${requestId}`, createdAt: evt.createdAt || new Date().toISOString() }]);
        return;
      }
      if (evt?.type === "project-proposal") {
        qc.setQueryData(["/api/conversations", convoId, "project-proposal"], evt.proposal);
        setProjectPanelOpen(true);
        return;
      }
      const activity = parseSearchActivity(evt);
      if (activity) { currentSearchActivity = activity; setSearchActivity(activity); return; }
      if (evt && evt.type === "error") { serverError = evt.message || t("chat.toastAgentError"); return; }
      // Provider fallback details remain in server logs and chat analytics.
      // A compatible response is successful, so do not add an internal warning to the conversation.
      if (evt?.type === "model-fallback") return;
      if (evt && typeof evt.error === "string") { serverError = evt.error; return; }
      if (evt?.type === "status" && typeof evt.message === "string") {
        setWorkingStatus(evt.message);
        return;
      }
      if (evt && evt.type === "version-saved") {
        // Server tells us whether a snapshot was saved. Refetch immediately so
        // Undo lights up without waiting for the 3s panel poll.
        if (evt.saved) {
          refetchVersions();
          setPreviewOpen(true);
        }
        return;
      }
      if (evt?.type === "files-saved") {
        if (evt.saved) {
          setSourceSyncError("");
          qc.invalidateQueries({ queryKey: ["/api/d1/project-files", convoId] });
        } else {
          setSourceSyncError("The website version is saved, but index.html has not reached Files. You can retry the source sync without another AI request.");
          toast({ title: "Files could not be updated", description: "The website version is saved, but index.html could not be saved to Files.", variant: "destructive" });
        }
        return;
      }
      if (evt?.type === "project-saved") {
        if (evt.saved && Number.isSafeInteger(evt.projectId)) {
          setActiveProjectId(evt.projectId);
          setPreviewOpen(true);
          qc.invalidateQueries({ queryKey: ["/api/projects"] });
          qc.invalidateQueries({ queryKey: ["/api/app-library"] });
        } else if (!evt.saved) {
          toast({ title: "Project link could not be saved", description: "Your website version is retained. Publish or return to the dashboard to recover the project.", variant: "destructive" });
        }
        return;
      }
      if (evt?.type === "github-import") {
        resetGithubImportOptions();
        setGithubImportUrl(typeof evt.repoUrl === "string" ? evt.repoUrl : "");
        setGithubImportOpen(true);
        return;
      }
      const parsedSources = parseGroundedSourcesEvent(evt);
      if (parsedSources) {
        turnSourcesRef.current = parsedSources;
        return;
      }
      if (evt?.done) return;
      if (typeof evt === "string") assistantText += evt;
      else if (evt && (evt.type === "text" || evt.type === "chunk" || evt.type === "delta")) assistantText += evt.content || evt.text || evt.delta || "";
      else if (evt && typeof evt.content === "string") assistantText += evt.content;
      else if (evt && typeof evt.text === "string") assistantText += evt.text;
      else if (evt && typeof evt.delta === "string") assistantText += evt.delta;
      setStreamingContent(assistantText);
      if (assistantText.length > 0) {
        setWorkingStatus(t("chat.statusWriting"));
        setRequestActivity({ status: "responding", mode });
      }
    };

    try {
      const body: any = { content: text };
      const hasGeneratedCode = Boolean(latestAssistantHtml());
      if (mode === "chat" && (activeProjectId !== null || hasGeneratedCode || lastIntent !== null)) {
        body.activeContext = {
          currentRoute: location,
          activeProjectId,
          hasGeneratedCode,
          lastIntent,
        };
      }
      if (forcedIntent) body.forcedIntent = forcedIntent;
      if (mode === "project") {
        body.projectAgent = true;
        body.maxJobTokens = maxJobTokens;
        if (visualAuditConsent) { body.visualAuditConsent = true; setVisualAuditConsent(false); }
      }
      if (attachments.length > 0) body.attachments = attachments;
      if (servicesIntent) {
        body.productActions = true;
        body.productTurnId = crypto.randomUUID();
      }

      const res = await fetch(`/api/conversations/${convoId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        credentials: "include",
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const errorText = await res.text().catch(() => "");
        if (isStructuredEditorRequired(res.status, errorText)) {
          setMessages(m => m.filter(x => x.id !== userMsg.id));
          setInput(text);
          setRequestActivity(null);
          setWorkspaceError({ message: t("ws.structuredRequired"), editorHref: `/template-builder?site=${convoId}` });
          return;
        }
        if (inspectQuota(res, errorText)) throw new DailyQuotaError("Your daily allowance is used up.");
        let detail = errorText;
        try { detail = JSON.parse(errorText).message || JSON.parse(errorText).error || errorText; } catch {}
        throw new Error(detail.slice(0, 200) || `Request failed (${res.status})`);
      }
      if (ctrl.signal.aborted || requestId !== activeRequestRef.current) return;
      setRequestActivity({ status: "waiting", mode });

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) { buffer += decoder.decode(); break; }
        if (ctrl.signal.aborted || requestId !== activeRequestRef.current) return;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          handlePayload(line.slice(5).trim());
          if (serverError) break;
        }
        if (serverError) break;
      }
      if (!serverError && buffer.startsWith("data:")) handlePayload(buffer.slice(5).trim());
      if (serverError) throw new Error(serverError);
      if (ctrl.signal.aborted || requestId !== activeRequestRef.current) return;

      // Reload authoritative history: the server persists the web-search role
      // separately and the model's complete answer (which may differ from chunks).
      let reloaded = false;
      let replyReceived = assistantText.trim().length > 0;
      try {
        const historyRes = await fetch(`/api/conversations/${convoId}`, { credentials: "include", signal: ctrl.signal });
        if (historyRes.ok) {
          const history = await historyRes.json();
          if (Array.isArray(history.messages) && requestId === activeRequestRef.current && !ctrl.signal.aborted) {
            const mapped = mapAgentMessages(history.messages).map(item =>
              sourcesByMsgIdRef.current[item.id]
                ? { ...item, groundedSources: sourcesByMsgIdRef.current[item.id] }
                : item,
            );
            const resolvedIntent = turnIntentRef.current;
            const resolvedSources = turnSourcesRef.current;
            turnSourcesRef.current = null;
            if (resolvedIntent || resolvedSources) {
              for (let i = mapped.length - 1; i >= 0; i--) {
                if (mapped[i].role === "assistant") {
                  if (resolvedSources) {
                    sourcesByMsgIdRef.current[mapped[i].id] = resolvedSources;
                  }
                  mapped[i] = {
                    ...mapped[i],
                    // The builder may answer an unrecognised request with a document; keep that view.
                    ...(resolvedIntent && !(resolvedIntent.intent === "APP_OR_WEBSITE" && mapped[i].intent === "DOCUMENT_GEN")
                      ? { intent: resolvedIntent.intent, intentLabel: resolvedIntent.label, sourcePrompt: text } : {}),
                    ...(resolvedSources ? { groundedSources: resolvedSources } : {}),
                  };
                  break;
                }
              }
            }
            setMessages(mapped);
            replyReceived ||= history.messages.filter((item: { role: string; content?: string }) => item.role === "assistant" && item.content?.trim()).length > messages.filter(item => item.role === "assistant").length;
            reloaded = true;
          }
        }
      } catch (historyError) {
        if (ctrl.signal.aborted) return;
      }
      if (!reloaded && !ctrl.signal.aborted && requestId === activeRequestRef.current) {
        const resolvedIntent = turnIntentRef.current;
        const resolvedSources = turnSourcesRef.current;
        turnSourcesRef.current = null;
        setMessages(m => [...m, ...(currentSearchActivity ? [{ id: `s-${Date.now()}`, role: "web-search" as const, content: "", timestamp: Date.now(), searchActivity: currentSearchActivity }] : []), {
          id: `a-${Date.now()}`, role: "assistant", content: assistantText || t("chat.noResponse"), timestamp: Date.now(),
          intent: resolvedIntent?.intent, intentLabel: resolvedIntent?.label, sourcePrompt: text,
          groundedSources: resolvedSources ?? undefined,
        }]);
      }
      if (requestId !== activeRequestRef.current || ctrl.signal.aborted) return;
      setRequestActivity({ status: replyReceived ? "received" : "empty", mode });
      setQueueDrainTrigger(t => t + 1);
    } catch (e: any) {
      if (e.name !== "AbortError" && !ctrl.signal.aborted && requestId === activeRequestRef.current) {
        if (e instanceof DailyQuotaError) {
          setRequestActivity({ status: "daily-cap", mode });
        } else {
          const cleanError = String(e.message || "Something went wrong. Please try again.")
            .replace(/^(?:\s*REDACTED:\s*\[[^\]]+\]:\s*)+/gi, "")
            .trim();
          setRequestActivity({ status: "failed", mode });
          setFailedTurn({ text, attachments, mode, error: cleanError });
        }
      }
    } finally {
      if (owner) void qc.invalidateQueries({ queryKey: productActionsKey(owner, convoId) });
      if (requestId === activeRequestRef.current) {
        setStreamingContent("");
        setSearchActivity(null);
        setWorking(false);
        setWorkingStatus("");
        abortRef.current = null;
      }
    }
  };

  const handleSend = () => {
    if (projectBlocked) return;
    if (!input.trim() && pendingAttachments.length === 0) return;
    const text = input.trim();
    if (isFullstack && isFullstackPublishIntent(text)) {
      if (openGithubExport()) setInput("");
      return;
    }
    if (projectAgent && pendingAttachments.length) {
      toast({ title: "Project agent accepts text only", description: "Remove attachments or turn off Project agent.", variant: "destructive" });
      return;
    }

    // Detect publish/deploy intent → open the publish dialog directly
    // instead of asking the AI for instructions.
    if (!isFullstack && text && pendingAttachments.length === 0 && isPublishIntent(text)) {
      const html = latestAssistantHtml();
      if (html) {
        setPublishCode(html);
        setPublishOpen(true);
        setInput("");
        return;
      }
      if (conversationId) {
        void openPublishFromLatest(true).then(outcome => {
          if (outcome === "opened" || outcome === "blocked") setInput("");
          else void sendMessage(text, []);
        });
        return;
      }
      // No saved conversation or website yet — let the AI handle it normally so it can build one.
    }

    const asksToSeeProject = /^\s*(?:can\s+i\s+see|show\s+me|let\s+me\s+see|open|view)\s+(?:it|my\s+|the\s+|this\s+)?(?:it|project|files?|source|code|repo|repository|website|site|app|preview)\s*[?!.]*\s*$/i.test(text);
    if (!working && conversationId && pendingAttachments.length === 0 && asksToSeeProject) {
      const wantsFiles = /\b(files?|source|code)\b/i.test(text);
      setProjectPanelOpen(wantsFiles);
      setWorkspacePreviewTarget({ kind: "website" });
      setPreviewOpen(true);
      setWorkspaceMobileView(wantsFiles ? "chat" : "preview");
      toast({
        title: wantsFiles ? "Project files opened" : "Project preview opened",
        description: wantsFiles
          ? "Your files are in Project files & review."
          : "If this repository has an HTML page, choose Preview index.html to run it.",
      });
      void sendMessage(text, [], "chat", false);
      return;
    }

    if (working) {
      if (pendingAttachments.length) {
        toast({ title: "Wait to send attachments", description: "Attachments cannot be queued. Stop or wait for the current reply.", variant: "destructive" });
        return;
      }
      setQueue(q => [...q, { id: `q-${Date.now()}`, text, mode: projectAgent ? "project" : "chat", services: !projectAgent && servicesMode }]);
      setInput("");
      toast({ title: t("chat.toastQueued"), description: t("chat.toastQueuedDesc") });
      return;
    }
    sendMessage(text, pendingAttachments);
  };

  const latestAssistantHtml = (): string | null => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      const html = extractHtml(m.content);
      if (html) return html;
    }
    return null;
  };

  const stopAgent = () => {
    ++activeRequestRef.current;
    abortRef.current?.abort();
    abortRef.current = null;
    setWorking(false);
    setRequestActivity(previous => previous ? { ...previous, status: "stopped" } : null);
    setWorkingStatus("");
    setStreamingContent("");
    setSearchActivity(null);
    setToolActivity([]);
  };

  const retrySourceSync = async () => {
    if (!conversationId || sourceSyncBusy || working) return;
    const sourceConversation = conversationId;
    setSourceSyncBusy(true);
    try {
      const result = await fetch(`/api/conversations/${sourceConversation}/sync-source`, { method: "POST", credentials: "include" });
      if (!result.ok) {
        const detail = await result.json().catch(() => ({}));
        throw new Error(detail.message || detail.error || "Source sync failed. The saved website version is retained.");
      }
      qc.invalidateQueries({ queryKey: ["/api/d1/project-files", sourceConversation] });
      if (conversationRef.current === sourceConversation) {
        setSourceSyncError("");
        toast({ title: "Source synchronized", description: "The saved website source is in Files. Other files were preserved." });
      }
    } catch (error) {
      if (conversationRef.current === sourceConversation) setSourceSyncError(error instanceof Error ? error.message : "Source sync failed.");
    } finally { setSourceSyncBusy(false); }
  };

  // ---------- Attachments ----------

  const handleAttachClick = () => fileInputRef.current?.click();

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    const next: Attachment[] = [];
    for (const f of files) {
      if (f.size > 5 * 1024 * 1024) {
        toast({ title: t("chat.toastFileTooLarge"), description: t("chat.toastFileTooLargeDesc", { name: f.name }), variant: "destructive" });
        continue;
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(f);
      });
      next.push({ originalName: f.name, mimetype: f.type, dataUrl, size: f.size });
    }
    setPendingAttachments(p => [...p, ...next]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const removePendingAttachment = (idx: number) => {
    setPendingAttachments(p => p.filter((_, i) => i !== idx));
  };

  // ---------- Queue ----------

  const runQueueItem = (id: string) => {
    const item = queue.find(x => x.id === id);
    if (!item || working) return;
    setQueue(q => q.filter(x => x.id !== id));
    sendMessage(item.text, [], item.mode, !!item.services);
  };
  const moveQueueItem = (id: string, dir: -1 | 1) => {
    setQueue(q => {
      const idx = q.findIndex(x => x.id === id);
      if (idx < 0) return q;
      const newIdx = idx + dir;
      if (newIdx < 0 || newIdx >= q.length) return q;
      const copy = [...q];
      [copy[idx], copy[newIdx]] = [copy[newIdx], copy[idx]];
      return copy;
    });
  };
  const editQueueItem = (id: string) => {
    const item = queue.find(x => x.id === id);
    if (!item) return;
    const updated = window.prompt(t("chat.promptEditPrompt"), item.text);
    if (updated && updated.trim()) {
      setQueue(q => q.map(x => x.id === id ? { ...x, text: updated.trim() } : x));
    }
  };
  const deleteQueueItem = (id: string) => setQueue(q => q.filter(x => x.id !== id));
  const clearQueue = () => {
    if (queue.length === 0) return;
    if (window.confirm(t("chat.confirmClearQueue", { n: queue.length }))) setQueue([]);
  };

  // ---------- History ----------

  const loadConversation = async (id: number, knownProjectId?: number | null, alreadyResolved = false) => {
    const sequence = ++loadSequenceRef.current;
    if (!alreadyResolved) {
      let result: { ws?: ProjectWorkspace; error?: unknown };
      try { result = { ws: await resolveConversationWorkspace(id) }; } catch (error) { result = { error }; }
      if (sequence !== loadSequenceRef.current) return;
      const outcome = decideConversation(result);
      if (outcome.kind === "navigate") { setHistoryOpen(false); setLocation(outcome.href, { replace: !!conversationParam }); return; }
      if (outcome.kind === "error") {
        // Nothing is loaded from an unverified conversation; offer a visible retry.
        setHistoryOpen(false);
        setWorkspaceError({ message: `${t("ws.openFailed")} ${outcome.message}`, retry: () => { setWorkspaceError(null); void loadConversation(id, knownProjectId); } });
        return;
      }
      setWorkspaceError(null);
      if (outcome.conversationId !== id) id = outcome.conversationId;
      knownProjectId = outcome.projectId;
    }
    try {
      const res = await fetch(`/api/conversations/${id}`, { credentials: "include" });
      if (!res.ok) throw new Error(t("chat.errFailedLoad"));
      const data = await res.json();
      if (sequence !== loadSequenceRef.current) return;
      const msgs = mapAgentMessages(data.messages || []);
      setLastIntent([...msgs].reverse().find(item => item.role === "assistant")?.intent ?? null);
      // Abort any in-flight generation from the previous conversation so its
      // streaming chunks don't bleed into the one we're loading.
      ++activeRequestRef.current;
      abortRef.current?.abort();
      abortRef.current = null;
      setWorking(false);
      setRequestActivity(null);
      setFailedTurn(null);
      setProjectUsage(null);
      setSourceSyncError("");
      setWorkspaceError(null);
      setWorkingStatus("");
      setSearchActivity(null);
      setToolActivity([]);
      setOpenedProjectFile(null);
      setShowScrollBottom(false);
      setServicesPanelOpen(false);
      setMobileMenuOpen(false);
      const loadedProjectId = data.projectId ?? data.conversation?.projectId ?? knownProjectId ?? conversations.find(c => c.id === id)?.projectId ?? null;
      setActiveProjectId(loadedProjectId);
      setProjectAgent(projectMetadata.data?.find(p => p.id === loadedProjectId)?.type === "fullstack");
      setMessages(msgs);
      setConversationId(id);
      setVisualAuditConsent(false);
      setHistoryOpen(false);
      setVersionsOpen(false);
      // Reset composer + queue when switching conversations so the previous
      // chat's typed-but-unsent prompt (often the URL-based project
      // description) and queued prompts don't leak into the new context.
      setInput("");
      setStreamingContent("");
      setPendingAttachments([]);
      setQueue([]);
      initialDescriptionSentRef.current = true;
      requestAnimationFrame(() => {
        const el = scrollRef.current;
        if (el) el.scrollTo({ top: el.scrollHeight, behavior: "auto" });
      });
      if (msgs.length === 0) {
        toast({
          title: t("chat.toastEmptyConv"),
          description: t("chat.toastEmptyConvDesc"),
        });
      }
    } catch (e: any) {
      toast({ title: t("chat.toastErrLoadConv"), description: e.message, variant: "destructive" });
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("github");
    if (status !== "connected" && status !== "error") return;

    const callbackConversationId = Number(params.get("conversationId"));
    let saved: {
      conversationId?: number;
      repoUrl?: string;
      branch?: string;
      subpath?: string;
      sourceCodeOnly?: boolean;
      mode?: "import" | "export";
      importMode?: "merge" | "replace";
    } | null = null;
    try {
      const raw = window.sessionStorage.getItem("afro_github_import_return");
      if (raw) saved = JSON.parse(raw);
      window.sessionStorage.removeItem("afro_github_import_return");
    } catch {
      window.sessionStorage.removeItem("afro_github_import_return");
    }
    if (!saved && Number.isSafeInteger(callbackConversationId) && callbackConversationId > 0) {
      saved = { conversationId: callbackConversationId, mode: "import" };
    }

    params.delete("github");
    const reason = params.get("reason");
    params.delete("reason");
    const query = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (query ? `?${query}` : "") + window.location.hash);

    if (status === "error") {
      toast({ title: "Could not connect to GitHub", description: reason || "Unknown error", variant: "destructive" });
      return;
    }

    toast({ title: "GitHub connected", description: "Continue importing the repository you selected." });
    const conversationToRestore = Number(saved?.conversationId);
    const openImport = () => {
      if (saved?.mode === "export") {
        setGithubImportOpen(false);
        setGithubExportOpen(true);
      } else {
        setGithubImportUrl(typeof saved?.repoUrl === "string" ? saved.repoUrl : "");
        setGithubImportBranch(typeof saved?.branch === "string" ? saved.branch : "");
        setGithubImportSubpath(typeof saved?.subpath === "string" ? saved.subpath : "");
        setGithubImportSourceCodeOnly(Boolean(saved?.sourceCodeOnly));
        if (saved?.importMode === "merge" || saved?.importMode === "replace") setGithubImportMode(saved.importMode);
        setGithubImportOpen(true);
      }
    };
    if (Number.isSafeInteger(conversationToRestore) && conversationToRestore > 0 && conversationId !== conversationToRestore) {
      oauthImportReturnRef.current = true;
      void loadConversation(conversationToRestore).then(openImport);
    } else {
      openImport();
    }
    // OAuth callback handling is intentionally mount-only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startNewChat = async () => {
    if (reviewBusy) {
      toast({ title: t("chat.working") });
      return;
    }
    if ((working || input.trim() || pendingAttachments.length || queue.length) && !window.confirm(t("chat.confirmFreshStart"))) return;
    ++loadSequenceRef.current;
        // Abort any in-flight generation from the prior chat first.
        ++activeRequestRef.current;
        abortRef.current?.abort();
        abortRef.current = null;
        setWorking(false);
        setRequestActivity(null);
        setFailedTurn(null);
        setProjectUsage(null);
        setSourceSyncError("");
        setWorkspaceError(null);
        setWorkingStatus("");
        setSearchActivity(null);
        setToolActivity([]);
        setOpenedProjectFile(null);
        setActiveProjectId(null);
        setPreviewOpen(false);
        setWorkspaceMobileView("chat");
        setLastIntent(null);
        setProjectPanelOpen(false);
        setServicesPanelOpen(false);
        setMobileMenuOpen(false);
        setProjectAgent(false);
        setConversationId(null);
        setVisualAuditConsent(false);
        setMessages([]);
        setQueue([]);
        setShowScrollBottom(false);
        // Clear the composer and any in-flight UI so the user gets a truly
        // blank slate. Without this the previous project description
        // (set from the URL ?description= param) sticks in the textarea.
        setInput("");
        setStreamingContent("");
        setPendingAttachments([]);
        initialDescriptionSentRef.current = true;
        initialProjectLoadStartedRef.current = true;
        loadedEntryRef.current = "";
        setHistoryCursor(0);
        setHistoryOpen(false);
        setVersionsOpen(false);
        setPublishOpen(false);
        setGithubExportOpen(false);
        setQueueDrainTrigger(0);
        scrollRef.current?.scrollTo({ top: 0, behavior: "auto" });
        setLocation("/chat", { replace: true });
        toast({ title: t("chat.toastStartedNew") });
  };

  const freshStartRef = useRef(startNewChat);
  freshStartRef.current = startNewChat;
  useEffect(() => {
    const onNewChat = (event: Event) => {
      event.preventDefault();
      void freshStartRef.current();
    };
    window.addEventListener(NEW_CHAT_EVENT, onNewChat);
    return () => window.removeEventListener(NEW_CHAT_EVENT, onNewChat);
  }, [location]);

  // ---------- Top menu actions ----------

  const copyShareLink = () => {
    const query = new URLSearchParams();
    if (conversationId) query.set("conversationId", String(conversationId));
    if (activeProjectId) query.set("projectId", String(activeProjectId));
    if (isFullstack) query.set("projectMode", "fullstack");
    const url = `${window.location.origin}/chat${query.size ? `?${query}` : ""}`;
    if (!navigator.clipboard?.writeText) {
      toast({ title: "Copy unavailable", description: "Your browser does not support copying links here.", variant: "destructive" });
      return;
    }
    navigator.clipboard.writeText(url).then(() => toast({ title: t("chat.toastLinkCopied") })).catch(() => toast({ title: "Could not copy link", variant: "destructive" }));
  };

  const exportChat = () => {
    const blob = new Blob([
      messages.map(m => `[${m.role.toUpperCase()}]\n${m.content}\n`).join("\n---\n"),
    ], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `chat-${conversationId || "export"}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  // ---------- Bottom nav ----------

  const goToProjectPreview = () => {
    if (staticControlsBlocked) return;
    setPreviewOpen(true);
    if (activeProjectId || latestAssistantHtml()) {
      setWorkspacePreviewTarget({ kind: "website" });
      setWorkspaceMobileView("preview");
    }
  };
  const goToShell = () => setLocation("/shell");
  const goToTasks = () => setLocation("/dashboard");
  const goToWeb = async () => {
    if (staticControlsBlocked) return;
    try {
      const res = await fetch("/api/published-apps", { credentials: "include" });
      if (!res.ok) throw new Error("not signed in");
      const apps: any[] = await res.json();
      // Try to match by current project (title or projectId)
      let match: any | undefined;
      if (projectName) match = apps.find(a => (a.title || "").toLowerCase() === projectName.toLowerCase());
      if (!match) {
        toast({ title: t("chat.toastNothingPublished"), description: t("chat.toastNothingPublishedDesc"), });
        return;
      }
      const url = match.customDomain
        ? `https://${match.customDomain}`
        : `https://${match.subdomain}.afroaigroup.com`;
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      toast({ title: t("chat.toastSignInView"), variant: "destructive" });
    }
  };
  const goToCode = () => {
    if (staticControlsBlocked) {
      setProjectPanelOpen(true);
      return;
    }
    setLocation("/chat-classic");
  };
  const toggleProjectAgent = () => {
    if (isFullstack) {
      setProjectPanelOpen(true);
      return;
    }
    setProjectAgent(value => !value);
    setServicesMode(false);
    setPendingAttachments([]);
  };

  // ---------- Publish ----------

  const openPublishFromLatest = async (quietIfNoSource = false): Promise<"opened" | "blocked" | "empty"> => {
    if (staticControlsBlocked) {
      toast({ title: "Static publishing unavailable", description: isFullstack ? FULLSTACK_SOURCE_NOTICE : "Verify project metadata before publishing.", variant: "destructive" });
      return "blocked";
    }
    if (conversationId) {
      try {
        const response = await fetch(`/api/d1/project-files?conversationId=${conversationId}`, { credentials: "include" });
        if (!response.ok) throw new Error("Could not load current project source.");
        const saved = await response.json();
        const source: ProjectFile[] = Array.isArray(saved) ? saved : saved.files || [];
        if (source.length) {
          const entry = source.find(f => f.path === "index.html" && !f.encoding);
          if (!entry || typeof entry.content !== "string") throw new Error("Current source needs a build or a static index.html. Export it for customer-managed hosting.");
          const document = new DOMParser().parseFromString(entry.content, "text/html");
          const localDependencies = Array.from(document.querySelectorAll("[src], link[href]")).some(element => {
            const ref = element.getAttribute("src") || element.getAttribute("href") || "";
            return ref && !/^(?:https?:|data:|blob:|\/\/|#)/i.test(ref);
          });
          if (localDependencies) throw new Error("This project has local asset dependencies. Use the source ZIP or GitHub export with your hosting provider; single-page publishing would omit those files.");
          setPublishCode(entry.content); setPublishOpen(true); return "opened";
        }
      } catch (error: any) {
        toast({ title: "Source publishing blocked", description: error.message, variant: "destructive" });
        return "blocked";
      }
    }
    // Find the most recent assistant message that contains a website
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role !== "assistant") continue;
      const html = extractHtml(m.content);
      if (html) {
        setPublishCode(html);
        setPublishOpen(true);
        return "opened";
      }
    }
    if (quietIfNoSource) return "empty";
    toast({
      title: t("chat.toastBuildFirst"),
      description: t("chat.toastBuildFirstDesc"),
    });
    return "empty";
  };

  const openPublishFor = (content: string) => {
    if (staticControlsBlocked) return;
    const html = extractHtml(content);
    if (!html) {
      toast({
        title: t("chat.toastNoWebsite"),
        description: t("chat.toastNoWebsiteDesc"),
        variant: "destructive",
      });
      return;
    }
    setPublishCode(html);
    setPublishOpen(true);
  };

  // ---------- Render ----------
  const emptyEntry = messages.length === 0 && !working && !activeProjectId && !projectName && !projectPanelOpen;
  const latestHtml = latestAssistantHtml();
  const hasHtmlOutput = Boolean(latestHtml) || Boolean(activePublishedApp);
  const hasFilesOrWorkspace = activeProjectId !== null || isFullstack || projectAgent || Boolean(projectProposal) || Boolean(openedProjectFile);
  const showMobileWorkspaceBar = hasHtmlOutput || hasFilesOrWorkspace || previewOpen;
  const showDesktopPreviewToggle = hasHtmlOutput || hasFilesOrWorkspace || previewOpen || (conversationId !== null && messages.length > 0);
  const showDesktopPublish = !isFullstack && (hasHtmlOutput || activeProjectId !== null);

  return (
    <div ref={shellRef} style={{ "--studio-chat-width": `${workspaceChatWidth}%` } as CSSProperties} className={`agent-shell ${previewOpen ? "workspace-split" : ""} flex h-dvh flex-col bg-[var(--chat-bg)] text-[var(--chat-fg)] md:grid md:grid-rows-[auto_auto_minmax(0,1fr)_auto_auto_auto_auto] ${emptyEntry ? "agent-new-entry" : ""}`} data-testid="agent-shell">
      <input ref={fileInputRef} type="file" accept="image/*,.pdf,.txt,.md,.csv,.json" multiple className="hidden" onChange={handleFileChange} data-testid="input-file" />

      {/* Top bar */}
      <header className="agent-header flex items-center justify-between gap-2 px-2 sm:px-3 py-2 flex-shrink-0 min-w-0 md:col-span-2 md:row-start-1">
        <div className="flex items-center gap-1 shrink-0">
          {chrome?.leading ?? <Button variant="ghost" size="icon" aria-label={t("chat.goBack")} title={t("chat.goBack")} className="agent-tooltip h-9 w-9 text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)]" data-hint="Back to dashboard" onClick={() => setLocation("/dashboard")} data-testid="button-back">
            <ArrowLeft className="w-4 h-4" />
          </Button>}
          <Sheet open={historyOpen} onOpenChange={setHistoryOpen}>
            <SheetContent side="left" className="bg-[var(--chat-surface)] border-[var(--chat-border)] text-[var(--chat-fg)] w-80">
              <SheetHeader>
                <SheetTitle className="text-[var(--chat-fg)]">{t("chat.conversationHistory")}</SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-1 overflow-y-auto max-h-[calc(100vh-100px)]">
                {conversations.length === 0 && (
                  <p className="text-sm text-[var(--chat-fg-muted)] px-2 py-3">{t("chat.agentNoConversations")}</p>
                )}
                {conversations.map(c => (
                  <button
                    key={c.id}
                    onClick={() => loadConversation(c.id, c.projectId)}
                    className={`w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--chat-surface-elevated)] transition-colors ${conversationId === c.id ? "bg-[var(--chat-surface-elevated)] border border-[var(--chat-border-strong)]" : ""}`}
                    data-testid={`button-history-conv-${c.id}`}
                  >
                    <p className="text-sm text-[var(--chat-fg)] truncate">{c.title || t("chat.untitled")}</p>
                    <p className="text-[10px] text-[var(--chat-fg-muted)] mt-0.5">{new Date(c.createdAt).toLocaleString()}</p>
                  </button>
                ))}
              </div>
            </SheetContent>
          </Sheet>


          {/* Versions panel trigger */}
          <Sheet open={versionsOpen} onOpenChange={setVersionsOpen}>
            <SheetContent side="right" className="bg-[var(--chat-surface)] border-[var(--chat-border)] text-[var(--chat-fg)] w-full sm:w-96 p-0 flex flex-col">
              <SheetHeader className="px-4 py-3 border-b border-[var(--chat-border)]">
                <SheetTitle className="text-[var(--chat-fg)] flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[var(--chat-gold)]" />
                  {t("chat.versionHistory")}
                  {appVersionsList.length > 0 && (
                    <span className="text-xs text-[var(--chat-fg-muted)] bg-[var(--chat-surface-elevated)] px-1.5 py-0.5 rounded-full font-normal">
                      {appVersionsList.length}
                    </span>
                  )}
                </SheetTitle>
              </SheetHeader>
              <div className="px-4 py-2 bg-[var(--chat-user-bubble-bg)] border-b border-[var(--chat-border)] text-xs text-[var(--chat-fg-muted)]">
                {t("chat.versionsNote")}
              </div>
              <div className="flex-1 overflow-y-auto p-3 space-y-2">
                {appVersionsList.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full gap-3 text-center py-12">
                    <Clock className="w-10 h-10 text-[var(--chat-fg-muted)] opacity-50" />
                    <div>
                      <div className="font-medium text-[var(--chat-fg)] text-sm">{t("chat.noVersions")}</div>
                      <div className="text-xs text-[var(--chat-fg-muted)] mt-1">{t("chat.noVersionsDesc")}</div>
                    </div>
                  </div>
                ) : (
                  appVersionsList.map((ver, idx) => {
                    const date = new Date(ver.createdAt);
                    const timeStr = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                    const dateStr = date.toLocaleDateString([], { month: "short", day: "numeric" });
                    const isLatest = idx === 0;
                    return (
                      <div
                        key={ver.id}
                        className={`rounded-xl border p-3 space-y-2 transition-all ${isLatest ? "border-[var(--chat-border-strong)] bg-[var(--chat-user-bubble-bg)]" : "border-[var(--chat-border)] bg-[var(--chat-surface-elevated)] hover:border-[var(--chat-border-strong)]"}`}
                        data-testid={`card-version-${ver.id}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`w-2 h-2 rounded-full shrink-0 ${isLatest ? "bg-[var(--chat-gold)]" : "bg-[var(--chat-fg-muted)]/40"}`} />
                            <span className="font-medium text-sm text-[var(--chat-fg)] truncate">
                              {ver.label || t("chat.version", { n: appVersionsList.length - idx })}
                            </span>
                            {isLatest && (
                              <span className="text-[10px] bg-[var(--chat-user-bubble-bg)] text-[var(--chat-gold)] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap">
                                {t("chat.latest")}
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-[var(--chat-fg-muted)] shrink-0">{timeStr}</span>
                        </div>
                        <div className="text-xs text-[var(--chat-fg-muted)]">{dateStr} · {(ver.htmlContent.length / 1024).toFixed(1)} KB</div>
                        <div className="flex gap-2">
                          <button
                            disabled={staticControlsBlocked}
                            onClick={() => {
                              if (staticControlsBlocked) return;
                              setVersionPreviewHtml(extractWebsiteHtml(ver.htmlContent) ?? ver.htmlContent);
                            }}
                            className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--chat-border)] hover:border-[var(--chat-border-strong)] hover:text-[var(--chat-gold)] text-xs font-medium text-[var(--chat-fg)] transition-all"
                            data-testid={`button-preview-version-${ver.id}`}
                          >
                            <Eye className="w-3 h-3" />
                            {t("chat.versionPreview")}
                          </button>
                          {isLatest ? (
                            <div className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--chat-user-bubble-bg)] text-[var(--chat-gold)] text-xs font-medium">
                              <CheckCircle2 className="w-3 h-3" />
                              {t("chat.current")}
                            </div>
                          ) : (
                            <button
                              disabled={staticControlsBlocked}
                              onClick={() => restoreVersion(ver)}
                              className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)] text-xs font-medium transition-all"
                              data-testid={`button-restore-version-${ver.id}`}
                            >
                              <RotateCcw className="w-3 h-3" />
                              {t("chat.restore")}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>

        <div className="flex items-center gap-2 min-w-0 flex-1">
          <Sheet open={projectPanelOpen} onOpenChange={setProjectPanelOpen}>
            <SheetContent side="right" className="bg-[var(--chat-surface)] text-[var(--chat-fg)] border-[var(--chat-border)] w-full sm:w-[560px] flex flex-col overflow-hidden">
              <SheetHeader><SheetTitle className="text-[var(--chat-fg)]">Project files &amp; review</SheetTitle></SheetHeader>
              {isFullstack && !projectBlocked && <p className="rounded-md border border-amber-400/25 bg-amber-400/5 p-3 text-xs text-amber-200">{FULLSTACK_SOURCE_NOTICE}</p>}
              <p className="text-xs text-[var(--chat-fg-muted)]">Project agent only reads and proposes text changes. It never runs commands or saves automatically.</p>
              {proposalLoadError && <p role="alert" className="text-xs text-red-400">{proposalLoadError.message}</p>}
              <div className="min-h-0 flex-1 overflow-y-auto space-y-4">
                {conversationId && <ProjectWorkbench conversationId={conversationId} onRepair={request => { setProjectAgent(true); setInput(request); }} />}
                {conversationId && <details className="min-w-0 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)]/40" data-testid="panel-screenshot-run-history">
                  <summary className="cursor-pointer px-3 py-2.5 text-xs font-medium text-[var(--chat-fg)]">Screenshot uploads &amp; run history</summary>
                  <div className="min-w-0 px-2 pb-2"><ProjectEvidencePanel
                    conversationId={conversationId}
                    onRepair={request => { setProjectAgent(true); setInput(request); }}
                    maxJobTokens={maxJobTokens}
                    onMaxJobTokensChange={setMaxJobTokens}
                  /></div>
                </details>}
                {conversationId && !isFullstack && <Button variant="outline" disabled={sourceSyncBusy || working} onClick={() => void retrySourceSync()}>
                  {sourceSyncBusy ? "Syncing source…" : "Sync saved website to Files"}
                </Button>}
                {isFullstack && activeProject && <FullstackInfrastructure key={activeProject.id} project={activeProject} />}
                <div className="h-64 border border-[var(--chat-border)] rounded-md overflow-hidden">
                  <FileTreeSidebar conversationId={conversationId} openedFileId={openedProjectFile?.id ?? null}
                    onFileOpen={file => {
                      setOpenedProjectFile(file);
                      setWorkspacePreviewTarget({ kind: "file", path: file.path, content: file.content, encoding: file.encoding });
                      setPreviewOpen(true);
                      setWorkspaceMobileView("preview");
                      setProjectPanelOpen(false);
                    }} onClose={() => setProjectPanelOpen(false)} />
                </div>
                {openedProjectFile && <div className="text-xs">
                  <strong>{openedProjectFile.path}</strong>
                  {/\.html?$/i.test(openedProjectFile.path) && openedProjectFile.encoding !== "base64" && typeof openedProjectFile.content === "string" && <Button size="sm" variant="outline" className="ml-2" onClick={() => {
                    setWorkspacePreviewTarget({ kind: "imported-html", path: openedProjectFile.path, content: openedProjectFile.content! });
                    setPreviewOpen(true);
                    setWorkspaceMobileView("preview");
                    setProjectPanelOpen(false);
                  }}>Preview HTML</Button>}
                  <pre className="whitespace-pre-wrap break-all max-h-40 overflow-auto border border-[var(--chat-border)] p-2">{openedProjectFile.encoding === "base64" ? "Binary asset (not readable by project agent)" : openedProjectFile.content}</pre>
                </div>}
                {toolActivity.length > 0 && <section aria-label="Project tool activity" className="text-xs space-y-1">
                  <strong>Tool activity</strong>
                  {toolActivity.map((item, index) => <div key={`${item.callId}:${index}:${item.status}`}>{item.tool}: {item.status}</div>)}
                </section>}
                {projectProposal && <section aria-label="Pending project proposal" className="space-y-3">
                  <strong>Review changes before saving</strong>
                  <p className="text-xs text-[var(--chat-fg-muted)]">Expires {new Date(projectProposal.expires).toLocaleString()}. A changed file will block the entire apply.</p>
                  {projectProposal.changes.map(change => <div key={change.file.path} className="border border-[var(--chat-border)] rounded p-2 text-xs">
                    <strong>{change.file.path} ({change.before ? "update" : "new"})</strong>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2 min-w-0">
                      <div><span>Before</span><pre className="whitespace-pre-wrap break-all overflow-auto max-h-64 bg-[var(--chat-surface-elevated)] p-2">{change.before?.content ?? "(new file)"}</pre></div>
                      <div><span>After</span><pre className="whitespace-pre-wrap break-all overflow-auto max-h-64 bg-[var(--chat-surface-elevated)] p-2">{change.file.content}</pre></div>
                    </div>
                  </div>)}
                  <div className="flex gap-2">
                    <Button disabled={reviewBusy || working} onClick={() => finishReview(false)} data-testid="button-apply-proposal">Apply changes</Button>
                    <Button variant="outline" disabled={reviewBusy || working} onClick={() => finishReview(true)} data-testid="button-cancel-proposal">Cancel proposal</Button>
                  </div>
                </section>}
              </div>
            </SheetContent>
          </Sheet>
          <div className="hidden sm:flex w-5 h-5 rounded bg-[var(--chat-user-bubble-bg)] items-center justify-center shrink-0">
            <Sparkles className="w-3 h-3 text-[var(--chat-gold)]" />
          </div>
          <span className="font-semibold text-sm truncate" data-testid="text-project-name">{projectName || t("chat.agent")}</span>
          {projectProposal && <button type="button" onClick={() => setProjectPanelOpen(true)} className="shrink-0 text-[10px] rounded bg-[var(--chat-user-bubble-bg)] px-1.5 py-1 text-[var(--chat-gold)] hover:bg-[var(--chat-chip-hover-bg)]" data-testid="status-review-pending">Review pending</button>}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {chrome && <div className="agent-header-prefs hidden sm:flex items-center">{chrome.trailing}</div>}
          {showDesktopPreviewToggle && <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={previewOpen ? "Hide project preview" : "Show project preview"}
            aria-pressed={previewOpen}
            data-hint={previewOpen ? "Hide project preview" : "Show project preview"}
            className="agent-tooltip hidden md:inline-flex h-9 w-9 text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] border border-[var(--chat-border)]"
            onClick={() => setPreviewOpen(prev => !prev)}
            data-testid="button-toggle-preview"
          >
            {previewOpen ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
          </Button>}
          <AgentSearchButton
            code={latestHtml || ""}
            activities={[...messages.flatMap(m => m.searchActivity ? [m.searchActivity] : []), ...(working && searchActivity ? [searchActivity] : [])]}
          />
          {isFullstack ? <Button
            size="sm"
            className="h-9 px-3 bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)] font-semibold gap-1.5"
            onClick={openGithubExport}
            disabled={exportBlocked}
            title={FULLSTACK_EXPORT_NOTICE}
            data-testid="button-github-export"
          ><Github className="w-4 h-4" />Export to GitHub</Button> :
          showDesktopPublish ? <Button
            size="sm"
            aria-label={isProjectPublished ? "Republish" : t("chat.publish")}
            className="h-9 px-3 bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)] font-semibold gap-1.5"
            onClick={() => void openPublishFromLatest()}
            disabled={staticControlsBlocked}
            data-testid="button-publish"
          >
            <Rocket className="w-4 h-4" />
            <span className="hidden sm:inline">{isProjectPublished ? "Republish" : t("chat.publish")}</span>
          </Button> : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t("chat.moreOptions")} data-hint="More options" className="agent-tooltip hidden md:inline-flex h-9 w-9 text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)]" data-testid="button-menu">
                <MoreVertical className="w-4 h-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 max-h-[min(80vh,560px)] overflow-y-auto bg-[var(--chat-surface)] border-[var(--chat-border)] text-[var(--chat-fg)]">
              <DropdownMenuLabel className="text-[10px] font-semibold uppercase tracking-wider text-[var(--chat-fg-muted)]">Conversation</DropdownMenuLabel>
              <DropdownMenuItem disabled={false} onSelect={() => { startNewChat(); }} data-testid="menu-new-chat">
                <MessageSquarePlus className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.agentNewChat")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={false} onSelect={() => { setHistoryOpen(true); }} data-testid="menu-history">
                <History className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.conversationHistory")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={copyShareLink} data-testid="menu-copy-link">
                <Copy className="w-4 h-4 mr-2" /> {t("chat.copyLink")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={exportChat} data-testid="menu-export">
                <Download className="w-4 h-4 mr-2" /> {t("chat.exportChat")}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-[var(--chat-border)]" />
              <DropdownMenuLabel className="text-[10px] font-semibold uppercase tracking-wider text-[var(--chat-fg-muted)]">Workspace</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => { setProjectPanelOpen(true); }} data-testid="menu-project-files">
                <PanelRightOpen className="w-4 h-4 mr-2" aria-hidden="true" /> Project files &amp; review{projectProposal && <span className="ml-auto text-xs text-[var(--chat-gold)]">Review</span>}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!conversationId} onSelect={() => { setProjectPanelOpen(true); }} data-testid="menu-screenshot-history">
                <ImageIcon className="w-4 h-4 mr-2" aria-hidden="true" /> Screenshot uploads &amp; run history
              </DropdownMenuItem>
              <DropdownMenuItem disabled={false} onSelect={() => { setVersionsOpen(true); }} data-testid="menu-versions">
                <Layers className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.versionHistory")}{appVersionsList.length > 0 && <span className="ml-auto text-xs text-[var(--chat-fg-muted)]">{appVersionsList.length}</span>}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canUndo || staticControlsBlocked} onSelect={() => { handleUndo(); }} data-testid="menu-undo">
                <Undo2 className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.undoLabel")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!canRedo || staticControlsBlocked} onSelect={() => { handleRedo(); }} data-testid="menu-redo">
                <Redo2 className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.redoLabel")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={working} onSelect={() => { resetGithubImportOptions(); setGithubImportUrl(""); setGithubImportOpen(true); }} data-testid="menu-github-import">
                <Github className="w-4 h-4 mr-2" aria-hidden="true" /> Import from GitHub
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => { toggleProjectAgent(); }} aria-checked={projectAgent} role="menuitemcheckbox" data-testid="menu-project-agent">
                <FileEdit className="w-4 h-4 mr-2" aria-hidden="true" />
                <span className="flex flex-col"><span>Project tools: {projectAgent ? "on" : "off"}{isFullstack ? " (always on)" : ""}</span><span className="text-[11px] text-[var(--chat-fg-muted)]">Text only, review before saving</span></span>
              </DropdownMenuItem>
              <DropdownMenuItem disabled={staticControlsBlocked} onSelect={() => { setPreviewOpen(prev => !prev); if (!previewOpen && (activeProjectId || latestHtml)) setWorkspacePreviewTarget({ kind: "website" }); }} data-testid="menu-preview">
                <Monitor className="w-4 h-4 mr-2" aria-hidden="true" /> {previewOpen ? "Hide preview" : "Show preview"}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-[var(--chat-border)]" />
              <DropdownMenuLabel className="text-[10px] font-semibold uppercase tracking-wider text-[var(--chat-fg-muted)]">Developer &amp; Account</DropdownMenuLabel>
              <DropdownMenuItem disabled={false} onSelect={() => { goToCode(); }} data-testid="menu-classic">
                <Square className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.nav.classic")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={staticControlsBlocked} onSelect={() => { void goToWeb(); }} data-testid="menu-open-site">
                <Globe className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.nav.openSite")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={false} onSelect={() => { goToShell(); }} data-testid="menu-shell">
                <Terminal className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.nav.shell")}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={false} onSelect={() => { goToTasks(); }} data-testid="menu-dashboard">
                <ListChecks className="w-4 h-4 mr-2" aria-hidden="true" /> {t("chat.nav.dashboard")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setLocation("/settings")} data-testid="menu-settings">
                <Settings className="w-4 h-4 mr-2" /> {t("chat.settings")}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleLogout} data-testid="menu-logout">
                <LogOut className="w-4 h-4 mr-2" /> {t("chat.signOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="sm" aria-label="Open chat menu" className="md:hidden h-10 w-10 px-0 text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)]" data-testid="button-mobile-menu">
                <MoreVertical className="h-4 w-4" aria-hidden="true" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[min(88vw,340px)] bg-[var(--chat-surface)] border-[var(--chat-border)] text-[var(--chat-fg)] overflow-y-auto">
              <SheetHeader><SheetTitle className="text-[var(--chat-fg)]">Chat menu</SheetTitle></SheetHeader>
              {chrome && <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[var(--chat-border)] px-3 py-2 text-sm text-[var(--chat-fg-muted)]" data-testid="mobile-menu-preferences"><span>Language and theme</span>{chrome.trailing}</div>}
              <div className="mt-6 grid gap-2">
                <Button variant={projectAgent ? "secondary" : "ghost"} aria-pressed={projectAgent} onClick={toggleProjectAgent} className="h-11 w-full justify-start" data-testid="button-mobile-project-agent">
                  Project tools: {projectAgent ? "on" : "off"}{isFullstack ? " (always on)" : ""} · review before saving
                </Button>
                {([
                  ["New chat", () => startNewChat()],
                  ["Conversation history", () => setHistoryOpen(true)],
                  ["Version history", () => setVersionsOpen(true)],
                  ["Undo previous version", handleUndo],
                  ["Redo version", handleRedo],
                  ["Project files & review", () => setProjectPanelOpen(true)],
                  ["Screenshot uploads & run history", () => setProjectPanelOpen(true)],
                  ["Import from GitHub", () => { resetGithubImportOptions(); setGithubImportUrl(""); setGithubImportOpen(true); }],
                  ["Classic builder", goToCode],
                  ["Open published site", goToWeb],
                  ["Shell", goToShell],
                  ["Dashboard", goToTasks],
                  ["Copy project link", copyShareLink],
                  ["Export chat", exportChat],
                  ["Settings", () => setLocation("/settings")],
                  ["Sign out", handleLogout],
                ] as [string, () => void][]).map(([label, action]) => (
                  <Button key={label} variant="ghost" className="h-11 w-full justify-start text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)]" disabled={(label === "Export to GitHub" && exportBlocked) || (label === "Undo previous version" && !canUndo) || (label === "Redo version" && !canRedo) || (label === "Screenshot uploads & run history" && !conversationId) || (staticControlsBlocked && ["Undo previous version", "Redo version", "Publish site", "Open published site"].includes(label))} data-testid={`menu-mobile-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`} onClick={() => { setMobileMenuOpen(false); action(); }}>{label}</Button>
                ))}
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </header>

      {isFullstack && !projectBlocked && <div className="shrink-0 border-b border-amber-400/25 bg-amber-400/5 px-4 py-3 text-xs text-amber-200 md:col-span-2 md:row-start-2" role="note" data-testid="fullstack-source-notice">
        <strong className="block mb-1">Full-stack project · source export, customer-managed hosting</strong>
        {FULLSTACK_SOURCE_NOTICE}
        <Button size="sm" variant="outline" className="ml-2 mt-2" onClick={() => setProjectPanelOpen(true)}>Database infrastructure</Button>
      </div>}
      {projectBlocked && <div className="shrink-0 border-b border-[var(--chat-border-strong)] bg-[var(--chat-user-bubble-bg)] px-4 py-3 text-xs text-[var(--chat-fg)] md:col-span-2 md:row-start-2" role="status">
        {setupBlocked ? activeProject?.status === "initializing" ? "Starter setup is still initializing. Return to the dashboard to check progress." : "Starter setup failed. Return to the dashboard and use Retry setup on this project." : projectMetadata.isError ? "Could not verify project metadata. Sending, Preview and Publish are blocked until verified." : projectMetadata.isSuccess ? "Project not found. Return to the dashboard or retry the project check." : "Checking project metadata…"}
        {(projectMetadata.isError || projectMetadata.isSuccess) && !setupBlocked && <Button size="sm" variant="ghost" className="ml-2" onClick={() => projectMetadata.refetch()}>Retry project check</Button>}
        {setupBlocked && <Button size="sm" variant="ghost" className="ml-2" onClick={() => setLocation("/dashboard")}>Back to dashboard</Button>}
      </div>}

      {workspaceError && <div className="shrink-0 border-b border-red-500/30 bg-red-500/5 px-4 py-3 text-xs text-[var(--chat-fg)] md:col-span-2 md:row-start-2 flex flex-wrap items-center gap-2" role="alert" data-testid="alert-workspace-error">
        <span className="flex-1 min-w-[12rem]">{workspaceError.message}</span>
        {workspaceError.editorHref && <Button size="sm" variant="outline" asChild><Link href={workspaceError.editorHref} data-testid="link-back-to-editor">{t("ws.backToEditor")}</Link></Button>}
        {workspaceError.retry && <Button size="sm" variant="outline" onClick={workspaceError.retry} data-testid="button-retry-workspace">{t("ws.retry")}</Button>}
      </div>}
      {showMobileWorkspaceBar && <div className="flex shrink-0 border-b border-[var(--chat-border)] bg-[var(--chat-surface)] px-2 py-1.5 gap-1 md:hidden" role="group" aria-label="Workspace view" data-testid="mobile-workspace-bar">
        <button type="button" aria-pressed={workspaceMobileView === "chat"} onClick={() => setWorkspaceMobileView("chat")} className={`flex-1 rounded-md px-3 py-2 text-xs font-semibold ${workspaceMobileView === "chat" ? "bg-[var(--chat-gold-strong)] text-[var(--chat-gold-fg)]" : "text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)]"}`}>Chat</button>
        {(hasHtmlOutput || previewOpen || activeProjectId !== null) && <button type="button" aria-pressed={workspaceMobileView === "preview"} onClick={() => setWorkspaceMobileView("preview")} className={`flex-1 rounded-md px-3 py-2 text-xs font-semibold ${workspaceMobileView === "preview" ? "bg-[var(--chat-gold-strong)] text-[var(--chat-gold-fg)]" : "text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)]"}`}>Preview</button>}
        <button type="button" onClick={() => setProjectPanelOpen(true)} className="flex-1 rounded-md px-3 py-2 text-xs font-semibold text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)]" data-testid="button-mobile-files">{projectProposal ? "Review" : "Files"}</button>
      </div>}

      {/* Messages */}
      <div id="agent-messages" role="region" aria-label="Conversation" ref={scrollRef} onScroll={handleMessagesScroll} className={`agent-scroll relative min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-24 space-y-5 md:col-start-1 md:row-start-3 ${workspaceMobileView === "preview" ? "hidden md:block" : ""}`} data-testid="agent-messages">
        {messages.length === 0 && !working && (
          <div className="min-h-full flex items-center justify-center py-6">
            <NewChatEntry name={user?.firstName} onSuggestion={value => {
              setInput(value);
              composerRef.current?.focus();
            }} />
          </div>
        )}

        {(messages.length > 0 || working || conversationId !== null) && <ProjectVisualAuditChat
          compactTools
          showProjectTools={hasFilesOrWorkspace}
          conversationId={conversationId}
          onRepair={request => { setProjectAgent(true); setInput(request); }}
          visualAuditConsent={visualAuditConsent}
          onVisualAuditConsentChange={setVisualAuditConsent}
          onOpenPreview={target => { setWorkspacePreviewTarget(target); setPreviewOpen(true); setWorkspaceMobileView("preview"); }}
          liveToolActivity={toolActivity}
          messageItems={[
            ...messages.map(msg => ({
              id: msg.id, timestamp: msg.timestamp,
              node: <AgentSearchContext.Provider value={msg.searchActivity ? [msg.searchActivity] : []}>
                {msg.role === "web-search" ? msg.searchActivity ? <ChatSearchCard activity={msg.searchActivity} /> : null : <MessageBlock msg={msg} conversationId={conversationId} previewBlocked={staticControlsBlocked} onPublish={staticControlsBlocked ? undefined : openPublishFor} onSwitchMode={working ? undefined : (promptText, targetIntent) => { void sendMessage(promptText, [], "chat", false, targetIntent); }} />}
              </AgentSearchContext.Provider>,
            })),
            ...(working && searchActivity ? [{ id: "live-search", timestamp: Date.now(), node: <ChatSearchCard activity={searchActivity} /> }] : []),
            ...(working && streamingContent ? [{ id: "live-response", timestamp: Date.now() + 1, node: <div data-testid="text-streaming"><AgentStructuredText text={streamingContent} renderText={(value) => <MarkdownText text={value} previewBlocked={staticControlsBlocked} />} /></div> }] : []),
            ...(working && !streamingContent && !requestActivity ? [{
              id: "live-thinking",
              timestamp: Date.now() + 1,
              node: (
                <div className="flex items-center gap-2 text-sm text-[var(--chat-gold)]" role="status" data-testid="text-working-status">
                  <span className="inline-flex h-2 w-2 rounded-full bg-[var(--chat-gold)] animate-pulse" aria-hidden="true" />
                  <span>{workingStatus || t("chat.working")}</span>
                </div>
              ),
            }] : []),
            ...(requestActivity && requestActivity.status !== "received" ? [{
              id: `request-status-${requestActivity.status}`,
              timestamp: Date.now() + 2,
              node: (
                <div className="space-y-2">
                  <ChatRequestActivity status={requestActivity.status} mode={requestActivity.mode} />
                  {requestActivity.status === "failed" && failedTurn && !working && (
                    <div
                      role="alert"
                      data-testid="agent-failed-turn-retry"
                      className="flex items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
                    >
                      <span className="min-w-0 flex-1 break-words">{failedTurn.error}</span>
                      <button
                        type="button"
                        onClick={() => void sendMessage(failedTurn.text, failedTurn.attachments, failedTurn.mode)}
                        className="shrink-0 rounded-md bg-red-500/20 px-2.5 py-1 font-medium text-red-100 hover:bg-red-500/30 transition-colors"
                        data-testid="button-retry-failed-turn"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>
              ),
            }] : []),
          ]}
        />}
        {conversationId && <ProductActionCards owner={owner} conversationId={conversationId} />}
        {projectUsage && (
          <section aria-label="Project usage" className="rounded-lg border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs">
            <p className="text-[var(--chat-fg-muted)]">
              Usage {projectUsage.totalTokens ?? [projectUsage.inputTokens, projectUsage.outputTokens].filter(value => value != null).reduce<number>((sum, value) => sum + (value || 0), 0)} tokens
              {projectUsage.estimatedCost != null || projectUsage.estimatedCostUsd != null || projectUsage.estimatedUsd != null ? ` · estimated ${projectUsage.estimatedCost ?? projectUsage.estimatedCostUsd ?? projectUsage.estimatedUsd}` : ""}
            </p>
          </section>
        )}
        {sourceSyncError && conversationId && <div role="alert" className="rounded-lg border border-amber-800/60 p-3 text-xs text-amber-200">
          <p>{sourceSyncError}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" disabled={sourceSyncBusy || working} onClick={() => void retrySourceSync()}>{sourceSyncBusy ? "Syncing source…" : "Retry file sync"}</Button>
        </div>}
      </div>
      <div id="workspace-preview-container" role="region" aria-label="Preview" className={`${workspaceMobileView === "preview" ? "flex" : "hidden"} min-h-0 flex-1 ${previewOpen ? "md:flex md:col-start-2 md:row-start-3 md:row-span-4" : "md:hidden"}`}>
        <ProjectWorkspacePreview
          conversationId={conversationId}
          projectId={activeProjectId}
          projectType={isFullstack ? "fullstack" : activeProject?.type}
          blocked={projectBlocked}
          conversationHtml={latestAssistantHtml()}
          target={workspacePreviewTarget}
          onTargetChange={setWorkspacePreviewTarget}
          onOpenFiles={() => setProjectPanelOpen(true)}
          onAskAi={(prompt) => {
            setInput(prompt);
            setWorkspaceMobileView("chat");
            document.querySelector<HTMLTextAreaElement>("[data-testid='input-prompt']")?.focus();
          }}
          onPublish={!isFullstack && !staticControlsBlocked ? () => void openPublishFromLatest() : undefined}
          onExportGithub={!workspaceExportBlocked ? () => setGithubExportOpen(true) : undefined}
        />
      </div>
      {previewOpen && <div role="separator" aria-label="Resize chat and preview panes" aria-orientation="vertical"
        aria-valuemin={30} aria-valuemax={70} aria-valuenow={workspaceChatWidth} tabIndex={0}
        className="workspace-divider hidden md:block" onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={(event: ReactPointerEvent<HTMLDivElement>) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const rect = shellRef.current?.getBoundingClientRect();
          if (rect?.width) setWorkspaceChatWidth(Math.min(70, Math.max(30, Math.round(100 * (event.clientX - rect.left) / rect.width))));
        }} onKeyDown={event => {
          if (event.key === "ArrowLeft") { event.preventDefault(); setWorkspaceChatWidth(width => Math.max(30, width - 5)); }
          if (event.key === "ArrowRight") { event.preventDefault(); setWorkspaceChatWidth(width => Math.min(70, width + 5)); }
        }} />}

      {/* Queue panel */}
      {queue.length > 0 && (
        <div className={`border-t border-zinc-800/80 bg-zinc-950 flex-shrink-0 md:col-start-1 md:row-start-4 ${workspaceMobileView === "preview" ? "hidden md:block" : ""}`}>
          <div
            className="w-full flex items-center justify-between px-4 py-2.5 text-sm font-medium text-zinc-300"
          >
            <button type="button" onClick={() => setQueueOpen(!queueOpen)} aria-expanded={queueOpen} className="flex items-center gap-2 hover:text-amber-200" data-testid="button-toggle-queue">
              <span>{t("chat.queue")}</span>
              {queue.length > 0 && <span className="text-xs text-zinc-500">({queue.length})</span>}
              <ChevronDown className={`w-4 h-4 text-zinc-500 transition-transform ${queueOpen ? "" : "-rotate-90"}`} />
            </button>
            <div className="flex items-center gap-1">
              {queue.length > 0 && (
                <Button variant="ghost" size="icon" aria-label={t("chat.clearQueue")} title={t("chat.clearQueue")} data-hint="Clear queued messages" className="agent-tooltip h-7 w-7 text-zinc-500 hover:text-red-400 hover:bg-zinc-800" onClick={clearQueue} data-testid="button-clear-queue">
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
          </div>

          {queueOpen && queue.length > 0 && (
            <div className="px-3 pb-3 space-y-2 max-h-48 overflow-y-auto">
              {queue.map((item, idx) => (
                <Card key={item.id} className="bg-zinc-900/60 border-zinc-800 rounded-xl" data-testid={`card-queue-${item.id}`}>
                  <CardContent className="p-3 flex items-start gap-2">
                    <p className="flex-1 text-sm text-zinc-300 leading-snug line-clamp-3 min-w-0">{item.text}</p>
                    <div className="flex items-center gap-0.5 flex-shrink-0">
                      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800" onClick={() => runQueueItem(item.id)} disabled={working} data-testid={`button-queue-next-${item.id}`}>{t("chat.next")}</Button>
                      <Button variant="ghost" size="icon" aria-label={t("chat.moveUp")} title={t("chat.moveUp")} data-hint="Move up" className="agent-tooltip h-7 w-7 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800" onClick={() => moveQueueItem(item.id, -1)} disabled={idx === 0} data-testid={`button-queue-up-${item.id}`}>
                        <ArrowUp className="w-3.5 h-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={t("chat.editPrompt")} title={t("chat.editPrompt")} data-hint="Edit queued message" className="agent-tooltip h-7 w-7 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800" onClick={() => editQueueItem(item.id)} data-testid={`button-queue-edit-${item.id}`}>
                        <Pencil className="w-3.5 h-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={t("chat.removeFromQueue")} title={t("chat.removeFromQueue")} data-hint="Remove from queue" className="agent-tooltip h-7 w-7 text-zinc-400 hover:text-red-400 hover:bg-zinc-800" onClick={() => deleteQueueItem(item.id)} data-testid={`button-queue-delete-${item.id}`}>
                        <X className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Pending attachments */}
      {pendingAttachments.length > 0 && (
        <div className={`border-t border-zinc-800/80 bg-zinc-950 px-3 py-2 flex-shrink-0 flex flex-wrap gap-2 md:col-start-1 md:row-start-5 ${workspaceMobileView === "preview" ? "hidden md:flex" : ""}`}>
          {pendingAttachments.map((att, idx) => (
            <div key={idx} className="flex items-center gap-1.5 bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1 text-xs text-zinc-300" data-testid={`attachment-pending-${idx}`}>
              {att.mimetype.startsWith("image/") ? <ImageIcon className="w-3 h-3" /> : <Paperclip className="w-3 h-3" />}
              <span className="max-w-[140px] truncate">{att.originalName}</span>
              <button onClick={() => removePendingAttachment(idx)} aria-label={t("chat.removeAttachment")} title={t("chat.removeAttachment")} data-hint="Remove attachment" className="agent-tooltip text-zinc-500 hover:text-red-400">
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Input area */}
      <div className={`agent-composer relative px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex-shrink-0 min-w-0 md:col-start-1 md:row-start-6 ${workspaceMobileView === "preview" ? "hidden md:block" : ""}`}>
        {showScrollBottom && (
          <div className="mb-2 flex justify-center">
            <ScrollToBottomButton visible={showScrollBottom} onClick={scrollToLatest} />
          </div>
        )}
        <Sheet open={servicesPanelOpen} onOpenChange={setServicesPanelOpen}>
          <SheetContent side="right" aria-describedby={undefined} className="agent-services-sheet w-full sm:w-[440px] bg-[var(--chat-surface)] border-[var(--chat-border)] text-[var(--chat-fg)] overflow-y-auto p-4 pt-12">
            <SheetHeader className="sr-only"><SheetTitle>Connect services (MCP)</SheetTitle></SheetHeader>
            {servicesPanelOpen && <ProductServicesPanel
          owner={owner}
          conversationId={conversationId}
          active={servicesMode}
          disabled={working || projectAgent || isFullstack || pendingAttachments.length > 0}
          disabledReason={working ? "Wait for the current reply to finish." : projectAgent || isFullstack ? "Turn off the project agent to use Services mode." : pendingAttachments.length ? "Remove attachments to use Services mode." : undefined}
          onActiveChange={value => { if (value && (working || projectAgent || isFullstack)) return; setServicesMode(value); if (value) setPendingAttachments([]); }}
          onClose={() => setServicesPanelOpen(false)}
        />}
            <p className="mt-3 text-xs text-[var(--chat-fg-muted)]">Regular chat keeps working even if services are unavailable. Services mode only turns on when you choose it.</p>
          </SheetContent>
        </Sheet>
        <div className="mx-auto w-full max-w-3xl">
          {servicesMode && <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-teal-400/25 bg-teal-400/5 px-2.5 py-1.5 text-xs text-teal-200" role="status" data-testid="banner-services-mode">
            <span>Services mode · text only · you approve every action</span>
            <button type="button" onClick={() => setServicesMode(false)} disabled={working} className="shrink-0 underline underline-offset-2 disabled:opacity-50" data-testid="button-exit-services-banner">Exit</button>
          </div>}
          {projectAgent && <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-[var(--chat-border-strong)] bg-[var(--chat-user-bubble-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-gold)]">
            <span>Project agent · text only · review before saving</span>
            <button type="button" onClick={toggleProjectAgent} className="shrink-0 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--chat-gold)]">{isFullstack ? "Open files" : "Turn off"}</button>
          </div>}
          {(activeProjectId !== null || Boolean(latestHtml)) && messages.length > 0 && !working && (
            <WorkspaceQuickChips
              hasWorkspaceFiles={activeProjectId !== null}
              disabled={projectBlocked}
              onSelect={(promptText) => {
                void sendMessage(promptText, [], "chat");
              }}
            />
          )}
          <div className="agent-composer-shell flex flex-col rounded-2xl border transition-colors">
            <Textarea
              ref={composerRef}
              disabled={projectBlocked}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.metaKey) { e.preventDefault(); handleSend(); } }}
              placeholder={t("chat.inputPlaceholder")}
              aria-label="Message to Afro AI"
              className="block w-full resize-none border-0 bg-transparent px-4 pt-3 pb-2 text-sm text-[var(--chat-fg)] placeholder:text-[var(--chat-fg-muted)] shadow-none outline-none focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 min-h-[44px] max-h-44 overflow-y-auto"
              rows={1}
              data-testid="input-prompt"
            />

            <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <Button variant="ghost" size="sm" aria-label={t("chat.attachFile")} title={t("chat.attachFile")} onClick={handleAttachClick} disabled={projectAgent || servicesMode} className="agent-tooltip h-8 shrink-0 rounded-lg px-2.5 text-xs text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)] hover:bg-[var(--chat-surface)]" data-hint="Attach file" data-testid="button-attach">
                  <Plus className="w-4 h-4" />
                  <span className="hidden sm:inline ml-1">Attach</span>
                </Button>
                <Button variant="ghost" size="sm" aria-pressed={servicesMode} aria-expanded={servicesPanelOpen} aria-label="Connect services (MCP)" onClick={() => setServicesPanelOpen(v => !v)} className={`h-8 shrink-0 rounded-lg px-2.5 text-xs hover:bg-[var(--chat-surface)] ${servicesMode ? "text-teal-400" : "text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)]"}`} data-testid="button-services">
                  <Briefcase className="w-4 h-4" />
                  <span className="hidden sm:inline ml-1">MCP</span>
                </Button>
              </div>

              {working ? (
                <Button size="icon" aria-label={t("chat.stopGeneration")} title={t("chat.stopGeneration")} className="agent-tooltip h-9 w-9 shrink-0 rounded-xl bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]" data-hint="Stop generation" onClick={stopAgent} data-testid="button-stop">
                  <Square className="w-3.5 h-3.5 fill-current" />
                </Button>
              ) : (
                <Button size="icon" aria-label={t("chat.sendMessage")} title={t("chat.sendMessage")} className="agent-tooltip h-9 w-9 shrink-0 rounded-xl bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)] disabled:bg-[var(--chat-surface)] disabled:text-[var(--chat-fg-muted)]" data-hint="Send message" onClick={handleSend} disabled={projectBlocked || (!input.trim() && pendingAttachments.length === 0)} data-testid="button-send">
                  <ArrowUp className="w-4 h-4" />
                  <span className="sr-only">{t("chat.sendMessage")}</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>


      <PublishDialog
        projectId={activeProjectId ?? undefined}
        conversationId={conversationId ?? undefined}
        existingPublishedApp={activePublishedApp}
        code={publishCode}
        open={publishOpen && !staticControlsBlocked}
        onOpenChange={(nextOpen) => {
          setPublishOpen(nextOpen);
          if (!nextOpen) {
            qc.invalidateQueries({ queryKey: ["/api/app-library"] });
            qc.invalidateQueries({ queryKey: ["/api/projects"] });
          }
        }}
      />
      <AgentHtmlPreview html={staticControlsBlocked ? null : versionPreviewHtml} onClose={() => setVersionPreviewHtml(null)} />
      <GithubProjectDialog
        key={`import-${activeProjectId}-${conversationId}`}
        open={githubImportOpen}
        mode="import"
        url={githubImportUrl}
        initialBranch={githubImportBranch}
        initialSubpath={githubImportSubpath}
        initialSourceCodeOnly={githubImportSourceCodeOnly}
        selectedImportMode={githubImportMode}
        onImportModeChange={setGithubImportMode}
        conversationId={conversationId}
        onClose={() => { setGithubImportOpen(false); resetGithubImportOptions(); }}
        onImported={(data) => {
          if (conversationId) {
            qc.invalidateQueries({ queryKey: ["/api/d1/project-files", conversationId] });
          }
          setWorkspacePreviewTarget({ kind: "website" });
          setPreviewOpen(true);
          setWorkspaceMobileView("preview");
          setProjectPanelOpen(false);
          setSourceSyncError("");
          const count = data?.summary?.importedCount ?? data?.files?.length;
          const kindLabel = data?.summary?.projectKindLabel;
          const skipped = data?.summary?.excludedCount ?? data?.excluded?.length ?? 0;
          const title = typeof count === "number"
            ? `Imported ${count} file${count === 1 ? "" : "s"}${kindLabel ? ` (${kindLabel})` : ""}`
            : "GitHub repository imported";
          const description = skipped > 0
            ? `${skipped} file${skipped === 1 ? "" : "s"} skipped automatically. Choose Preview, Browse files, Ask AI, or Export to GitHub in the workspace card.`
            : "Choose Preview, Browse files, Ask AI, or Export to GitHub in the workspace card.";
          toast({ title, description });
        }}
        prepareExport={async () => {}}
        prepareImport={async () => {
          if (working) throw new Error("Wait for the current AI response to finish before importing.");
        }}
      />
      {(isFullstack || githubExportOpen) && !workspaceExportBlocked && <GithubProjectDialog
        key={`${activeProjectId}-${conversationId}`}
        open={githubExportOpen}
        mode="export"
        conversationId={conversationId}
        onClose={() => setGithubExportOpen(false)}
        onImported={() => {}}
        prepareExport={async () => {
          if (workspaceExportBlocked) throw new Error("Verify project metadata, complete setup and open a saved conversation before exporting.");
        }}
      />}
    </div>
  );
}

// ---------- Helpers ----------

function extractHtml(content: string): string | null {
  return extractWebsiteHtml(content);
}

function messageHasWebsite(content: string): boolean {
  return extractHtml(content) !== null;
}

const PUBLISH_INTENT_RE = /^\s*(please\s+)?(publish|deploy|go\s*live|make\s+(it|this)\s+live|put\s+(it|this)\s+(online|live|on\s+the\s+web)|launch\s+(it|this|the\s+(site|website|app))|ship\s+(it|this))\s*[!.?]*\s*$/i;
function isPublishIntent(text: string): boolean {
  return PUBLISH_INTENT_RE.test(text);
}

function isFullstackPublishIntent(text: string): boolean {
  return isPublishIntent(text) || /^\s*(?:(?:please|can you|could you)\s+)?(?:(?:publish|deploy|launch|ship)\s+(?:(?:my|the|this|our)\s+)?(?:app|application|project|site|website)(?:\s+(?:now|please|to\s+(?:production|github)))?|(?:make|put)\s+(?:(?:my|the|this|our)\s+)?(?:app|application|project|site|website)\s+(?:live|online)|go\s+live(?:\s+(?:now|please))?)\s*[!.?]*\s*$/i.test(text);
}

// ---------- Sub-components ----------

function renderInline(text: string): React.ReactNode {
  return renderSafeInlineMarkdown(text, {
    strongClassName: "text-[var(--chat-fg)] font-semibold",
    codeClassName: "inline px-1 py-0.5 bg-[var(--chat-code-bg)] border border-[var(--chat-border)] rounded text-[0.8em] font-mono text-[var(--chat-code-fg)]",
    emClassName: "italic text-[var(--chat-fg-muted)]",
    linkClassName: "underline underline-offset-2 font-medium text-[var(--chat-gold)] break-all hover:opacity-80",
  });
}

function MarkdownText({ text, className, previewBlocked = false, onPublish }: { text: string; className?: string; previewBlocked?: boolean; onPublish?: (html: string) => void }) {
  const rawHtml = !text.includes("```") ? extractWebsiteHtml(text) : null;
  if (rawHtml && /<!doctype|<(?:html|body|main|style|script|section|canvas)\b/i.test(rawHtml)) {
    const at = text.indexOf(rawHtml);
    return <div className="min-w-0 space-y-2">
      {at > 0 && <MarkdownText text={text.slice(0, at)} className={className} previewBlocked={previewBlocked} onPublish={onPublish} />}
      <AgentCodeBlock code={rawHtml} language="html" previewBlocked={previewBlocked} onPublish={onPublish} />
      {at >= 0 && text.slice(at + rawHtml.length).trim() && <MarkdownText text={text.slice(at + rawHtml.length)} className={className} previewBlocked={previewBlocked} onPublish={onPublish} />}
    </div>;
  }
  const parts = text.split(/(```[\s\S]*?```|```[\s\S]*$)/g);
  return (
    <div className={className ?? "text-sm text-[var(--chat-fg)] leading-relaxed space-y-2"}>
      {parts.map((part, i) => {
        if (part.startsWith("```")) {
          const complete = part.endsWith("```") && part.length >= 6;
          const inner = complete ? part.slice(3, -3) : part.slice(3);
          const firstNl = inner.indexOf("\n");
          const code = firstNl >= 0 ? inner.slice(firstNl + 1) : inner;
          const language = firstNl >= 0 ? inner.slice(0, firstNl).trim() : "";
          return <AgentCodeBlock key={i} code={code} language={language} complete={complete} previewBlocked={previewBlocked} testId={`code-block-${i}`} onPublish={onPublish} />;
        }
        if (!part) return null;
        const blocks: string[] = [];
        for (const para of part.split(/\n{2,}/)) {
          const paraLines = para.split("\n");
          let buf: string[] = [];
          let inQuote = false;
          for (const line of paraLines) {
            const isQuoteLine = /^\s*>\s?/.test(line);
            if (buf.length > 0 && isQuoteLine !== inQuote) {
              blocks.push(buf.join("\n"));
              buf = [];
            }
            inQuote = isQuoteLine;
            buf.push(line);
          }
          if (buf.length > 0) blocks.push(buf.join("\n"));
        }
        return blocks.map((block, j) => {
          const lines = block.split("\n");
          if (lines.every((l) => /^\s*>\s?/.test(l) || !l.trim())) {
            const quoteText = lines.map((l) => l.replace(/^\s*>\s?/, "")).join("\n").trim();
            return (
              <blockquote
                key={`${i}-${j}`}
                className="border-l-2 border-[var(--chat-gold)] bg-[var(--chat-surface)] pl-3 pr-3 py-2 rounded-r-lg text-[var(--chat-fg)] whitespace-pre-wrap"
              >
                {renderInline(quoteText)}
              </blockquote>
            );
          }
          const headingMatch = lines[0]?.match(/^\s*#{1,4}\s+(.+)$/);
          if (headingMatch) {
            const rest = lines.slice(1).join("\n").trim();
            return (
              <div key={`${i}-${j}`} className="space-y-1.5">
                <h4 className="font-semibold text-[var(--chat-fg)] text-sm tracking-tight">
                  {renderInline(headingMatch[1].trim())}
                </h4>
                {rest && <p className="whitespace-pre-wrap">{renderInline(rest)}</p>}
              </div>
            );
          }
          return (
            <p key={`${i}-${j}`} className="whitespace-pre-wrap">{renderInline(block)}</p>
          );
        });
      })}
    </div>
  );
}

function MessageBlock({ msg, conversationId = null, onPublish, onSwitchMode, previewBlocked = false }: { msg: AgentMessage; conversationId?: number | null; onPublish?: (content: string) => void; onSwitchMode?: (promptText: string, targetIntent: string) => void; previewBlocked?: boolean }) {
  const { t } = useLanguage();
  if (msg.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1" data-testid={`message-user-${msg.id}`}>
        <div className="max-w-[85%] px-3.5 py-2.5 rounded-2xl border border-[var(--chat-user-bubble-border)] bg-[var(--chat-user-bubble-bg)] text-[var(--chat-fg)] text-sm">
          {msg.content}
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {msg.attachments.map((a, i) => a.mimetype.startsWith("image/") ? (
                <img key={i} src={a.dataUrl} alt={a.originalName} className="rounded-md max-w-[140px] max-h-[140px] object-cover" />
              ) : (
                <div key={i} className="flex items-center gap-1 text-xs bg-zinc-900/50 px-2 py-1 rounded">
                  <Paperclip className="w-3 h-3" /> {a.originalName}
                </div>
              ))}
            </div>
          )}
        </div>
        <span className="text-[10px] text-zinc-500 px-1">{timeAgo(msg.timestamp, t)}</span>
      </div>
    );
  }

  // Publishing lives in the workspace header as the single primary action.
  const showDebugIntent =
    typeof window !== "undefined" &&
    (new URLSearchParams(window.location.search).get("debug") === "1" ||
      window.localStorage?.getItem("afroai:debug") === "1");
  const alternateIntent = msg.intent === "APP_OR_WEBSITE" ? "DOCUMENT_GEN" : "APP_OR_WEBSITE";
  const alternateLabel = msg.intent === "APP_OR_WEBSITE" ? "Switch to Document" : "Switch to App Builder";
  return (
    <div className="space-y-2" data-testid={`message-assistant-${msg.id}`}>
      {showDebugIntent && msg.intent && (
        <div className="flex flex-wrap items-center gap-2 text-[11px]" data-testid={`intent-pill-${msg.intent}`}>
          <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700/80 bg-zinc-900/90 px-2.5 py-0.5 font-medium text-amber-200">
            {msg.intentLabel || msg.intent}
          </span>
          {msg.sourcePrompt && onSwitchMode && (
            <button
              type="button"
              onClick={() => onSwitchMode(msg.sourcePrompt!, alternateIntent)}
              className="rounded-full border border-zinc-800 bg-zinc-950/80 px-2 py-0.5 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100 transition-colors"
              data-testid={`button-switch-mode-${alternateIntent}`}
            >
              {alternateLabel}
            </button>
          )}
        </div>
      )}
      {msg.actions && msg.actions.length > 0 && <ActionChipsRow actions={msg.actions} />}
      {msg.intent === "DOCUMENT_GEN"
        ? <article aria-label="Document" data-testid="document-sheet" className="min-w-0 rounded-xl border border-[var(--chat-border)] border-t-4 border-t-[var(--chat-gold)] bg-[var(--chat-surface)] p-4 shadow-lg"><DocumentMarkdown text={msg.content} /></article>
        : <AgentStructuredText text={msg.content} renderText={(value) => <MarkdownText text={value} previewBlocked={previewBlocked} onPublish={onPublish} />} />}
      <ChatSourcePills sources={msg.groundedSources} />
      {msg.intent === "DOCUMENT_GEN" && msg.content.trim().length > 0 && (
        <DocumentExportBar content={msg.content} label={msg.intentLabel} />
      )}
      {msg.intent === "DOCUMENT_GEN" && wantsMindMapPoster(msg.sourcePrompt || "") && buildMindMapPosterPrompt(msg.content) && (
        <div className="space-y-1">
          <p className="text-xs text-[var(--chat-fg-muted)]">Optional illustrated poster. Check its spelling; the outline above is the accurate copy.</p>
          <InlineImageCard
            conversationId={conversationId}
            sourcePrompt={buildMindMapPosterPrompt(msg.content)!}
            storageKey={`afro-mindmap-poster:${conversationId}:${msg.id}`}
          />
        </div>
      )}
      {msg.intent !== "DOCUMENT_GEN" && msg.content.trim().length > 0 && (
        <ChatInlineProductCard
          conversationId={conversationId}
          messageId={msg.id}
          sourcePrompt={msg.sourcePrompt}
          assistantContent={msg.content}
          intent={msg.intent}
        />
      )}
      {conversationId && msg.content.trim().length > 0 && (
        <ReplyFeedbackButtons
          conversationId={conversationId}
          messageId={/^db-(\d+)$/.test(msg.id) ? Number(msg.id.slice(3)) : undefined}
        />
      )}
    </div>
  );
}

function ActionChipsRow({ actions }: { actions: ActionChip[] }) {
  const { t } = useLanguage();
  const display = actions.slice(0, 6);
  const overflow = actions.length > 6;
  return (
    <div className="flex items-center gap-1.5 text-xs text-zinc-400">
      {display.map((a, i) => <ActionIcon key={i} kind={a.kind} />)}
      {overflow && (
        <div className="w-6 h-6 rounded-md border border-zinc-700 bg-zinc-900 flex items-center justify-center">
          <MoreHorizontal className="w-3 h-3 text-zinc-500" />
        </div>
      )}
      <span className="ml-1">{t("chat.actionsCount", { count: actions.length })}</span>
    </div>
  );
}

function ProgressSteps({ step, status, hasStreamed }: { step: number; status: string; hasStreamed: boolean }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const steps = [
    { icon: Brain, label: t("chat.stepThinking"), desc: t("chat.stepThinkingDesc") },
    { icon: Search, label: t("chat.stepReading"), desc: t("chat.stepReadingDesc") },
    { icon: FileEdit, label: t("chat.stepDrafting"), desc: t("chat.stepDraftingDesc") },
    { icon: BookOpen, label: t("chat.stepPolishing"), desc: t("chat.stepPolishingDesc") },
    { icon: Sparkles, label: t("chat.stepWriting"), desc: t("chat.stepWritingDesc") },
  ];
  return (
    <div className="space-y-2" data-testid="progress-steps">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center gap-2 p-2 -m-2 rounded-lg hover:bg-zinc-900/60 transition-colors text-left"
        aria-expanded={open}
        data-testid="button-progress-toggle"
      >
        <div className="flex items-center gap-1.5">
          {steps.map((s, i) => {
            const Icon = s.icon;
            const isActive = i === step;
            const isDone = i < step;
            return (
              <div key={i} className="flex items-center gap-1.5">
                <div
                  className={`w-7 h-7 rounded-md flex items-center justify-center transition-all duration-300 ${
                    isActive
                      ? "border border-[var(--chat-border-strong)] bg-[var(--chat-user-bubble-bg)] scale-110"
                      : isDone
                      ? "border border-emerald-500/40 bg-emerald-500/10"
                      : "border border-[var(--chat-border)] bg-[var(--chat-surface)]"
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 ${
                      isActive
                        ? "text-[var(--chat-gold)] animate-pulse"
                        : isDone
                        ? "text-emerald-400"
                        : "text-[var(--chat-fg-muted)]"
                    }`}
                  />
                </div>
                {i < steps.length - 1 && (
                  <div
                    className={`h-0.5 w-3 rounded-full transition-colors duration-300 ${
                      isDone ? "bg-emerald-500/50" : "bg-[var(--chat-border)]"
                    }`}
                  />
                )}
              </div>
            );
          })}
        </div>
        <span className="text-sm text-[var(--chat-gold)] font-medium ml-1 flex-1 truncate" data-testid="text-working-status">
          {status || t("chat.working")}
        </span>
        {!hasStreamed && (
          <span className="flex gap-0.5">
            <span className="w-1 h-1 rounded-full bg-[var(--chat-gold)] animate-bounce" style={{ animationDelay: "0ms" }} />
            <span className="w-1 h-1 rounded-full bg-[var(--chat-gold)] animate-bounce" style={{ animationDelay: "150ms" }} />
            <span className="w-1 h-1 rounded-full bg-[var(--chat-gold)] animate-bounce" style={{ animationDelay: "300ms" }} />
          </span>
        )}
        <ChevronDown className={`w-4 h-4 text-[var(--chat-fg-muted)] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="ml-1 pl-4 border-l border-[var(--chat-border)] space-y-2.5 py-2" data-testid="progress-dropdown">
          {steps.map((s, i) => {
            const Icon = s.icon;
            const isActive = i === step;
            const isDone = i < step;
            const stateLabel = isDone ? t("chat.stateDone") : isActive ? t("chat.stateInProgress") : t("chat.stateWaiting");
            const stateColor = isDone ? "text-emerald-400" : isActive ? "text-[var(--chat-gold)]" : "text-[var(--chat-fg-muted)]";
            return (
              <div key={i} className="flex items-start gap-2.5" data-testid={`progress-item-${i}`}>
                <div
                  className={`w-6 h-6 rounded-md flex items-center justify-center flex-shrink-0 mt-0.5 ${
                    isActive
                      ? "bg-[var(--chat-user-bubble-bg)] border border-[var(--chat-border-strong)]"
                      : isDone
                      ? "bg-emerald-500/15 border border-emerald-500/40"
                      : "bg-[var(--chat-surface)] border border-[var(--chat-border)]"
                  }`}
                >
                  <Icon
                    className={`w-3 h-3 ${
                      isActive ? "text-[var(--chat-gold)]" : isDone ? "text-emerald-400" : "text-[var(--chat-fg-muted)]"
                    }`}
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className={`text-sm font-medium ${isActive ? "text-[var(--chat-fg)]" : isDone ? "text-[var(--chat-fg)]/80" : "text-[var(--chat-fg-muted)]"}`}>
                      {s.label}
                    </span>
                    <span className={`text-[11px] ${stateColor}`}>{stateLabel}</span>
                  </div>
                  <p className="text-xs text-[var(--chat-fg-muted)] leading-snug">{s.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!hasStreamed && !open && (
        <div className="space-y-1.5 mt-1.5">
          <div className="h-2 w-full rounded bg-[var(--chat-surface)] overflow-hidden">
            <div className="h-full w-1/3 bg-gradient-to-r from-[var(--chat-gold)]/40 to-transparent animate-pulse" />
          </div>
          <div className="h-2 w-4/5 rounded bg-[var(--chat-surface)] overflow-hidden">
            <div className="h-full w-1/4 bg-gradient-to-r from-[var(--chat-gold)]/30 to-transparent animate-pulse" style={{ animationDelay: "200ms" }} />
          </div>
        </div>
      )}
    </div>
  );
}

function ActionIcon({ kind, pulse = false }: { kind: ActionKind; pulse?: boolean }) {
  const Icon = ACTION_ICON[kind];
  return (
    <div className={`w-6 h-6 rounded-md border border-zinc-700 bg-zinc-900 flex items-center justify-center ${pulse ? "animate-pulse" : ""}`}>
      <Icon className="w-3 h-3 text-zinc-400" />
    </div>
  );
}

function timeAgo(ts: number, t: (key: string, params?: Record<string, string | number>) => string): string {
  const seconds = Math.floor((Date.now() - ts) / 1000);
  if (seconds < 60) return t("chat.justNow");
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return t("chat.minAgo", { n: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t("chat.hourAgo", { n: hrs });
  return new Date(ts).toLocaleDateString();
}
