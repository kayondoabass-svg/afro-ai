import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const state = vi.hoisted(() => ({
  status: "draft", type: "fullstack", history: null as null | { id: number; role: string; content: string }[], verified: true, failed: false, saved: true, resume: false,
  visualProps: vi.fn(),
}));
vi.mock("@/components/product-chat", () => ({ ProductActionCards: () => null, ProductServicesPanel: () => null, productActionsKey: (owner: string, id: number) => [`/api/conversations/${id}/product-actions`, { owner }] }));
vi.mock("@/pages/ai-chat", () => ({ PublishDialog: ({ open }: { open: boolean }) => open ? <div data-testid="static-publish-dialog">Static publish</div> : null }));
vi.mock("@/components/github-project-dialog", () => ({
  GithubProjectDialog: ({ open, mode, conversationId }: { open: boolean; mode: string; conversationId: number }) =>
    open ? <div data-testid="github-export-dialog">{mode} saved conversation {conversationId} · Review changed files and confirm commit</div> : null,
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/chat", vi.fn()], useSearch: () => window.location.search.slice(1) }));
vi.mock("@/components/file-tree-sidebar", () => ({ FileTreeSidebar: () => <div>Saved starter files</div> }));
vi.mock("@/components/fullstack-infrastructure", () => ({ FullstackInfrastructure: () => <div data-testid="fullstack-infrastructure">Infrastructure controls</div> }));
vi.mock("@/components/project-workbench", () => ({ ProjectWorkbench: () => <div data-testid="project-workbench">Project workbench</div> }));
vi.mock("@/components/project-evidence-panel", () => ({ ProjectEvidencePanel: () => <div data-testid="project-evidence">Private visual evidence</div> }));
vi.mock("@/components/project-visual-audit-chat", async importOriginal => ({ ...await importOriginal<typeof import("@/components/project-visual-audit-chat")>(), ProjectVisualAuditChat: (props: { messageItems: { id: string; node: React.ReactNode }[] }) => {
  state.visualProps(props);
  return <div data-testid="chat-visual-evidence">
  {props.messageItems.map(item => <div key={item.id}>{item.node}</div>)}
  In-chat visual evidence and saved activity
</div>; } }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data: queryKey[0] === "/api/auth/user" ? { firstName: "Amina" }
      : queryKey[0] === "/api/projects" ? state.verified ? [{ id: 81, name: "Kampala Studio", type: state.type, status: state.status }] : undefined
      : queryKey[2] === "project-proposal" ? null : [],
    isSuccess: queryKey[0] !== "/api/projects" || state.verified,
    isError: state.failed, refetch: vi.fn(),
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));

import AgentPage from "./agent";

beforeEach(() => {
  state.status = "draft";
  state.history = null;
  state.visualProps.mockClear();
  state.type = "fullstack";
  state.verified = true;
  state.failed = false;
  state.saved = true;
  state.resume = false;
  window.history.replaceState({}, "", "/chat?projectId=81&project=Kampala%20Studio");
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  let savedReply = false;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    // Authoritative workspace resolvers (generated client). Only a successful reply permits loading.
    const workspace = { projectId: 81, conversationId: 91, editor: "legacy", href: "/chat?projectId=81&conversation=91", name: "Kampala Studio" };
    if (url === "/api/projects/81/workspace" && init?.method === "POST") return Response.json(workspace);
    if (url === "/api/conversations/91/workspace" && (!init?.method || init.method === "GET")) return Response.json(workspace);
    if (url === "/api/conversations/project/81") return Response.json(state.resume ? [{ id: 91 }] : []);
    if (url === "/api/conversations") return state.saved ? Response.json({ id: 91 }) : new Promise<Response>(() => {});
    if (url === "/api/conversations/91/messages") {
      savedReply = true;
      return new Response('data: {"type":"model-fallback","from":"gemini-2.5-pro","to":"gemini-2.5-flash"}\n\ndata: {"type":"text","content":"Review ready."}\n\ndata: {"done":true}\n\n');
    }
    if (url === "/api/conversations/91") return Response.json({
      projectId: 81,
      messages: state.history ? state.history : state.resume
        ? [{ id: 1, role: "assistant", content: "```html\n<!DOCTYPE html><html><body>Studio portfolio</body></html>\n```" }]
        : savedReply ? [{ id: 2, role: "assistant", content: "Review ready." }] : [],
    });
    throw new Error(`Unexpected request ${url}`);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("full-stack agent workspace", () => {
  it("forwards real live operations into the full-stack conversation feed", async () => {
    const original = vi.mocked(fetch).getMockImplementation()!;
    let controller: ReadableStreamDefaultController<Uint8Array>;
    vi.mocked(fetch).mockImplementation(async (...args) => {
      if (args[0] === "/api/conversations/91/messages") {
        return new Response(new ReadableStream<Uint8Array>({ start(value) { controller = value; } }));
      }
      return original(...args);
    });
    render(<AgentPage />);
    // Let the authoritative project workspace resolve and load before sending.
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([u]) => u === "/api/projects/81/workspace")).toBe(true));
    await waitFor(() => expect(screen.getByTestId("button-github-export")).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Message to Afro AI" }), { target: { value: "Read the project files" } });
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(controller!).toBeDefined());
    controller!.enqueue(new TextEncoder().encode('data: {"type":"project-tool","tool":"read_file","callId":"read-1","status":"started"}\n\n'));
    await waitFor(() => expect(state.visualProps).toHaveBeenLastCalledWith(expect.objectContaining({
      liveToolActivity: expect.arrayContaining([expect.objectContaining({ tool: "read_file", status: "started" })]),
    })));
    expect(screen.getByTestId("chat-visual-evidence")).toBeInTheDocument();
    controller!.enqueue(new TextEncoder().encode('data: {"type":"project-tool","tool":"read_file","callId":"read-1","status":"completed"}\n\ndata: {"done":true}\n\n'));
    controller!.close();
    await waitFor(() => expect(state.visualProps).toHaveBeenLastCalledWith(expect.objectContaining({
      liveToolActivity: expect.arrayContaining([expect.objectContaining({ tool: "read_file", callId: "read-1", status: "completed" })]),
    })));
    expect(state.visualProps.mock.calls.at(-1)![0].liveToolActivity).toHaveLength(2);
  });

  it("keeps successful provider fallback internal and preserves workspace protections", async () => {
    render(<AgentPage />);
    expect(screen.getByTestId("fullstack-source-notice")).toHaveTextContent("a ready database does not mean the app is running");
    expect(screen.getByTestId("fullstack-infrastructure")).toBeInTheDocument();
    expect(screen.getByText("Saved starter files")).toBeInTheDocument();
    expect(screen.queryByTestId("button-project-agent")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-publish")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("button-github-export")).toBeEnabled());
    expect(screen.queryByRole("navigation", { name: "Builder navigation" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("checkbox-plan-mode")).not.toBeInTheDocument();
    expect(screen.queryByTestId("automatic-planning")).not.toBeInTheDocument();
    // Close the file drawer to interact with the underlying composer.
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Message to Afro AI" }), { target: { value: "Add a health endpoint" } });
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith("/api/conversations/91/messages", expect.objectContaining({
      body: JSON.stringify({ content: "Add a health endpoint", projectAgent: true, maxJobTokens: 50000 }),
    })));
    expect(await screen.findByText("Review ready.")).toBeInTheDocument();
    expect(screen.queryByText(/configured service was unavailable/i)).not.toBeInTheDocument();
  });

  it("restores the document view and export buttons after a reload", async () => {
    state.type = "static";
    state.resume = true;
    state.history = [
      { id: 1, role: "user", content: "Can you do a mindmaps" },
      { id: 2, role: "assistant", content: "# Winter mind map\n\n## Weather\n- Snow\n\n## Clothes\n- Coat" },
    ];
    render(<AgentPage />);
    expect(await screen.findByTestId("document-export-bar")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Winter mind map diagram" })).toBeInTheDocument();
  });

  it("shows a titled reply as a document even when the rules did not know the wording", async () => {
    state.type = "static";
    state.resume = true;
    state.history = [
      { id: 1, role: "user", content: "Nisaidie kuandaa ratiba ya masomo" },
      { id: 2, role: "assistant", content: "# Ratiba ya Masomo\n\nSomo la kwanza ni Hisabati." },
    ];
    render(<AgentPage />);
    expect(await screen.findByTestId("document-sheet")).toBeInTheDocument();
    expect(screen.getByTestId("document-export-bar")).toBeInTheDocument();
  });

  it.each(["setup_failed", "initializing"])("blocks sending and conversation creation while %s", (status) => {
    state.status = status;
    render(<AgentPage />);
    expect(screen.getByTestId("button-send")).toBeDisabled();
    expect(screen.getByTestId("button-github-export")).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Back to dashboard" })).toBeInTheDocument();
  });

  it("fails closed when project metadata cannot be verified", () => {
    state.verified = false;
    state.failed = true;
    window.history.replaceState({}, "", "/chat?projectId=81&projectMode=fullstack");
    render(<AgentPage />);
    expect(screen.getByTestId("button-github-export")).toBeDisabled();
    expect(screen.getByTestId("button-send")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Retry project check" })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves website controls", () => {
    state.type = "website";
    render(<AgentPage />);
    expect(screen.queryByTestId("fullstack-source-notice")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-publish")).not.toBeDisabled();
    expect(screen.getByRole("region", { name: "Preview" })).toBeInTheDocument();
    expect(screen.queryByTestId("button-project-agent")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-github-export")).not.toBeInTheDocument();
  });

  it("selects the website preview automatically when opening a website project", () => {
    state.type = "website";
    render(<AgentPage />);
    expect(screen.getByRole("heading", { name: "Website preview" })).toBeInTheDocument();
    expect(screen.queryByText("Select an item from the conversation")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Preview viewport" })).toBeInTheDocument();
  });

  it("opens GitHub review with the current saved conversation, without pushing", async () => {
    render(<AgentPage />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.getByTestId("button-github-export")).toBeEnabled());
    fireEvent.click(screen.getByTestId("button-github-export"));
    expect(screen.getByTestId("github-export-dialog")).toHaveTextContent("export saved conversation 91");
    expect(fetch).not.toHaveBeenCalledWith("/api/github/export", expect.anything());
    expect(screen.getByTestId("fullstack-source-notice")).toHaveTextContent("does not host Workers or provision D1");
  });

  it.each(["publish", "Please deploy my app", "make this project live", "go live"])("intercepts full-stack publish intent: %s", async text => {
    render(<AgentPage />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.getByTestId("button-github-export")).toBeEnabled());
    fireEvent.change(screen.getByRole("textbox", { name: "Message to Afro AI" }), { target: { value: text } });
    fireEvent.click(screen.getByTestId("button-send"));
    expect(screen.getByTestId("github-export-dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("static-publish-dialog")).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith("/api/conversations/91/messages", expect.anything());
  });

  it("disables export until there is a saved conversation and never sends publish to AI", async () => {
    state.saved = false;
    render(<AgentPage />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByTestId("button-github-export")).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "Message to Afro AI" }), { target: { value: "deploy" } });
    fireEvent.click(screen.getByTestId("button-send"));
    expect(screen.queryByTestId("github-export-dialog")).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith("/api/conversations/91/messages", expect.anything());
  });

  it("keeps natural-language static publishing for ordinary websites", async () => {
    state.type = "website";
    state.resume = true;
    render(<AgentPage />);
    await screen.findByText(/Studio portfolio/);
    fireEvent.change(screen.getByRole("textbox", { name: "Message to Afro AI" }), { target: { value: "publish" } });
    fireEvent.click(screen.getByTestId("button-send"));
    expect(screen.getByTestId("static-publish-dialog")).toBeInTheDocument();
    expect(screen.queryByTestId("github-export-dialog")).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalledWith("/api/conversations/91/messages", expect.anything());
  });
  it("keeps the desktop composer below chat and preserves its draft when switching preview", async () => {
    state.type = "website";
    render(<AgentPage />);
    const composer = screen.getByRole("textbox", { name: "Message to Afro AI" });
    expect(composer.closest(".agent-composer")).toHaveClass("md:row-start-6");
    expect(screen.getByRole("region", { name: "Preview" })).toHaveClass("md:row-span-4");
    fireEvent.change(composer, { target: { value: "Keep this draft" } });
    const tabs = screen.getByRole("group", { name: "Workspace view" });
    fireEvent.click(within(tabs).getByRole("button", { name: "Preview" }));
    expect(composer).toHaveValue("Keep this draft");
    fireEvent.click(within(tabs).getByRole("button", { name: "Chat" }));
    expect(composer).toHaveValue("Keep this draft");
    const divider = screen.getByRole("separator", { name: "Resize chat and preview panes" });
    expect(divider).toHaveAttribute("aria-valuenow", "52");
    fireEvent.keyDown(divider, { key: "ArrowRight" });
    expect(divider).toHaveAttribute("aria-valuenow", "57");
  });

  it("loads nothing and offers Retry when the project workspace resolver fails", async () => {
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (...args) => {
      if (args[0] === "/api/projects/81/workspace") return Response.json({ error: "unavailable" }, { status: 500 });
      return original(...args);
    });
    render(<AgentPage />);
    expect(await screen.findByTestId("alert-workspace-error")).toBeInTheDocument();
    expect(screen.getByTestId("button-retry-workspace")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map(([u]) => u);
    expect(urls).not.toContain("/api/conversations/91");
    expect(urls).not.toContain("/api/conversations");
  });
});
