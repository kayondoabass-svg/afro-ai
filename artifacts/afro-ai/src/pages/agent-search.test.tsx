import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
vi.mock("@/components/project-visual-audit-chat", async importOriginal => ({ ...await importOriginal<typeof import("@/components/project-visual-audit-chat")>(), ProjectVisualAuditChat: ({ messageItems, liveToolActivity = [] }: { messageItems: { id: string; node: React.ReactNode }[]; liveToolActivity?: { tool: string; status: string }[] }) => <div data-testid="chat-visual-evidence">
  {messageItems.map(item => <div key={item.id}>{item.node}</div>)}
  {liveToolActivity.length > 0 && <ul aria-label="Live project operations">{liveToolActivity.map((item, index) => <li key={index}>{item.tool}: {item.status}</li>)}</ul>}
  In-chat visual evidence and saved activity
</div> }));

vi.mock("@/components/product-chat", () => ({ ProductActionCards: () => null, ProductServicesPanel: () => null, productActionsKey: (owner: string, id: number) => [`/api/conversations/${id}/product-actions`, { owner }] }));
vi.mock("@/pages/ai-chat", () => ({
  PublishDialog: ({ open, code, onOpenChange }: { open: boolean; code: string; onOpenChange: (open: boolean) => void }) => open
    ? <div data-testid="publish-dialog">{code}<button onClick={() => onOpenChange(false)}>Close publish</button></div> : null,
}));
const showToast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: showToast }) }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({
  t: (key: string) => key,
}) }));
vi.mock("wouter", () => ({ useLocation: () => ["/chat", vi.fn()], useSearch: () => window.location.search.slice(1) }));
vi.mock("@/components/file-tree-sidebar", () => ({ FileTreeSidebar: () => <div>Project file tree</div> }));
vi.mock("@/components/fullstack-infrastructure", () => ({ FullstackInfrastructure: () => null }));
vi.mock("@/components/project-evidence-panel", () => ({ ProjectEvidencePanel: () => <div data-testid="project-evidence">Private visual evidence</div> }));
const mockProjectFiles = vi.hoisted(() => ({ current: [] as Array<{ path: string; content: string }> }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data: queryKey[0] === "/api/auth/user"
      ? { firstName: "Test" }
      : queryKey[0] === "/api/d1/project-files"
        ? mockProjectFiles.current
        : queryKey[2] === "project-proposal" ? null : [],
    refetch: vi.fn(),
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));

import AgentPage from "./agent";

beforeEach(() => {
  mockProjectFiles.current = [];
  showToast.mockClear();
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
});

afterEach(() => vi.unstubAllGlobals());

const activity = {
  type: "web-search", status: "success", query: "Uganda event",
  sources: [{ title: "Official event", url: "https://example.org/event", snippet: "Event info", retrievedAt: "2026-05-01" }],
};

describe("active /chat Agent search", () => {
  it("keeps advanced desktop actions accessible without a permanent toolbar", async () => {
    vi.stubGlobal("fetch", vi.fn());
    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Keep my draft" } });
    expect(screen.queryByTestId("banner-agent-template-builder")).not.toBeInTheDocument();
    expect(screen.queryByTestId("status-working-header")).not.toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId("button-menu"), { button: 0, ctrlKey: false });
    const files = await screen.findByTestId("menu-project-files");
    for (const action of ["menu-history", "menu-versions", "menu-project-agent", "menu-shell", "menu-dashboard"]) {
      expect(screen.getByTestId(action)).toBeInTheDocument();
    }
    fireEvent.click(files);
    expect(await screen.findByText("Project file tree")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByTestId("input-prompt")).toHaveValue("Keep my draft");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows real request icons in ordinary chat without pretending project tools ran", async () => {
    let resolveResponse!: (response: Response) => void;
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/conversations") return Response.json({ id: 73 });
      if (url === "/api/conversations/73/messages") return new Promise<Response>(resolve => { resolveResponse = resolve; });
      if (url === "/api/conversations/73") return Response.json({ messages: [{ id: 1, role: "assistant", content: "Hello." }] });
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByTestId("button-send"));
    expect(await screen.findByRole("status", { name: "Chat request activity: Sending request" })).toBeVisible();
    expect(screen.queryByRole("list", { name: "Live project operations" })).not.toBeInTheDocument();
    act(() => resolveResponse(new Response(new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } }))));
    expect(await screen.findByRole("status", { name: "Chat request activity: Waiting for response" })).toBeVisible();
    act(() => stream.enqueue(new TextEncoder().encode('data: {"type":"intent","intent":"GENERAL_CHAT","label":"General Chat","confidence":"high","source":"rule"}\n\ndata: {"type":"text","content":"Hello."}\n\n')));
    expect(await screen.findByRole("status", { name: "Chat request activity: Receiving response" })).toBeVisible();
    act(() => stream.close());
    await waitFor(() => expect(screen.queryByRole("status", { name: "Chat request activity: Receiving response" })).not.toBeInTheDocument());
    expect(screen.queryByText("Reply received")).not.toBeInTheDocument();
    expect(screen.queryByTestId("intent-pill-GENERAL_CHAT")).not.toBeInTheDocument();
    expect(screen.queryByText("Switch to App Builder")).not.toBeInTheDocument();
    expect(screen.queryByTestId("request-activity-spinner")).not.toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Live project operations" })).not.toBeInTheDocument();
  });

  it("shows failed ordinary chat requests without a success icon or automatic retry", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/conversations") return Response.json({ id: 74 });
      if (url === "/api/conversations/74/messages") return Response.json({ error: "Service unavailable" }, { status: 503 });
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByTestId("button-send"));
    expect(await screen.findByRole("status", { name: "Chat request activity: Request failed" })).toBeVisible();
    expect(screen.queryByText("Reply received")).not.toBeInTheDocument();
    expect(screen.queryByTestId("request-activity-spinner")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/conversations/74/messages")).toHaveLength(1);
  });

  it("treats a free daily cap as purchase guidance, not an agent failure", async () => {
    const blocked = vi.fn();
    window.addEventListener("afroai:quota-blocked", blocked);
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (url === "/api/conversations") return Response.json({ id: 74 });
      if (url === "/api/conversations/74/messages") return Response.json({
        code: "DAILY_QUOTA_REACHED", kind: "chat", plan: "starter", used: 100, limit: 100,
        error: "You've used up your free daily cap. Purchase credits to continue using Afro AI.",
      }, { status: 429 });
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      render(<AgentPage />);
      fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Continue my project" } });
      fireEvent.click(screen.getByTestId("button-send"));
      expect(await screen.findByRole("status", { name: "Chat request activity: Daily cap reached" })).toBeVisible();
      expect(screen.queryByText("Request failed")).not.toBeInTheDocument();
      expect(blocked).toHaveBeenCalledTimes(1);
      expect(showToast.mock.calls.some(([notice]) => notice.title === "chat.toastAgentError")).toBe(false);
    } finally { window.removeEventListener("afroai:quota-blocked", blocked); }
  });

  it("starts empty without creating history and resets the same-route draft only after confirmation", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    expect(screen.getByTestId("new-chat-entry")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Unsent idea" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event("afro:new-chat", { cancelable: true })); });
    expect(screen.getByTestId("input-prompt")).toHaveValue("Unsent idea");
    confirm.mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event("afro:new-chat", { cancelable: true })); });
    expect(screen.getByTestId("input-prompt")).toHaveValue("");
    expect(fetchMock).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
  it("keeps builder modes exclusive and exposes review and navigation through the mobile menu", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/conversations") return Response.json({ id: 47 });
      throw new Error(`Unexpected request ${url}`);
    }));
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    expect(screen.getByTestId("agent-shell")).toHaveClass("agent-shell");
    expect(screen.getByTestId("agent-messages")).toHaveClass("agent-scroll");
    expect(screen.queryByRole("button", { name: "Search the web" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-project-agent")).not.toBeInTheDocument();
    expect(screen.queryByTestId("automatic-planning")).not.toBeInTheDocument();
    expect(screen.queryByTestId("banner-agent-template-builder")).not.toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Builder navigation" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("checkbox-plan-mode")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-mobile-menu"));
    expect(await screen.findByRole("button", { name: "Project files & review" })).toBeInTheDocument();
    expect(screen.getByTestId("button-mobile-project-agent")).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByTestId("button-mobile-project-agent"));
    expect(screen.getByTestId("button-mobile-project-agent")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByTestId("button-mobile-project-agent"));
    expect(screen.getByTestId("button-mobile-project-agent")).toHaveAttribute("aria-pressed", "false");
  });
  it("opts into review-only project tools and displays actual activity", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/conversations" && init?.method === "POST") return Response.json({ id: 45 });
      if (url === "/api/conversations/45/messages") return new Response(
        `data: ${JSON.stringify({ type: "project-tool", tool: "list_files", callId: "1", status: "completed" })}\n\n` +
        `data: ${JSON.stringify({ type: "text", content: "No edits needed." })}\n\n` +
        `data: ${JSON.stringify({ done: true })}\n\n`,
        { headers: { "Content-Type": "text/event-stream" } },
      );
      if (url === "/api/conversations/45") return Response.json({ messages: [
        { id: 1, role: "assistant", content: "No edits needed." },
      ] });
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    fireEvent.click(screen.getByTestId("button-mobile-menu"));
    fireEvent.click(screen.getByTestId("button-mobile-project-agent"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Review my project" } });
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/conversations/45/messages", expect.objectContaining({
        body: JSON.stringify({ content: "Review my project", projectAgent: true, maxJobTokens: 50000 }),
      }),
    ));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Live project operations" })).getByText("list_files: completed")).toBeInTheDocument());
  });
  it("sends no search preference, displays server activity, and restores persisted citations from history", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/conversations" && init?.method === "POST") return Response.json({ id: 42 });
      if (url === "/api/conversations/42/messages") return new Response(
        `data: ${JSON.stringify({ ...activity, status: "searching", sources: [] })}\n\n` +
        `data: ${JSON.stringify(activity)}\n\n` +
        `data: ${JSON.stringify({ content: "Here is the event [1]." })}\n\n` +
        `data: ${JSON.stringify({ done: true })}\n\n`,
        { headers: { "Content-Type": "text/event-stream" } },
      );
      if (url === "/api/conversations/42") return Response.json({ messages: [
        { id: 1, role: "user", content: "Uganda event" },
        { id: 2, role: "web-search", content: JSON.stringify(activity) },
        { id: 3, role: "assistant", content: "Here is the event [1]." },
      ] });
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Uganda event" } });
    await waitFor(() => expect(screen.getByTestId("button-send")).toBeEnabled());
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/conversations/42/messages", expect.objectContaining({
        body: JSON.stringify({ content: "Uganda event" }),
      }),
    ));
    const citation = await screen.findByRole("link", { name: "1. Official event" });
    expect(citation).toHaveAttribute("href", "https://example.org/event");
    expect(screen.getByText("Here is the event [1].")).toBeVisible();
    expect(screen.getAllByTestId("chat-search-activity")).toHaveLength(1);
  });

  it("collapses generated HTML in an assistant reply and previews it safely", async () => {
    const html = '<!DOCTYPE html><html><body><h1>Event guide</h1></body></html>';
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/conversations") return Response.json({ id: 49 });
      if (url === "/api/conversations/49/messages") return new Response(`data: ${JSON.stringify({ content: `Here is the page.\n\n\`\`\`html\n${html}\n\`\`\`` })}\n\n`);
      if (url === "/api/conversations/49") return Response.json({ messages: [
        { id: 1, role: "assistant", content: `Here is the page.\n\n\`\`\`html\n${html}\n\`\`\`` },
      ] });
      if (url === "/api/d1/project-files?conversationId=49") return Response.json([]);
      throw new Error(`Unexpected request ${url}`);
    }));
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Build an event page" } });
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(screen.queryByTestId("button-stop")).not.toBeInTheDocument());
    const reply = await screen.findByTestId("message-assistant-db-1");
    const control = within(reply).getByRole("button", { name: "View Code" });
    expect(control).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Here is the page.")).toBeVisible();
    expect(screen.queryByTitle("Generated website preview")).not.toBeInTheDocument();
    expect(within(reply).queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-publish-message-db-1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-publish"));
    expect(await screen.findByTestId("publish-dialog")).toHaveTextContent(html);
    expect(screen.queryByTitle("Generated website preview")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close publish" }));
    fireEvent.click(within(reply).getByRole("button", { name: "Preview" }));
    expect(screen.getByTitle("Generated website preview")).toHaveAttribute("srcdoc", html);
    expect(screen.getByTitle("Generated website preview")).toHaveAttribute("sandbox", "allow-scripts");
  });
  it("drains queued prompts in order using their captured modes without search flags", async () => {
    let finishFirst!: () => void;
    const bodies: unknown[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/conversations") return Response.json({ id: 48 });
      if (url === "/api/conversations/48/messages") {
        bodies.push(JSON.parse(init!.body as string));
        if (bodies.length === 1) {
          return new Response(new ReadableStream({
            start(controller) {
              finishFirst = () => {
                controller.enqueue(new TextEncoder().encode('data: {"content":"Ready."}\n\n'));
                controller.close();
              };
            },
          }));
        }
        return new Response('data: {"content":"Ready."}\n\n');
      }
      if (url === "/api/conversations/48") return Response.json({ messages: [
        { id: 1, role: "assistant", content: "Ready." },
      ] });
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    const input = screen.getByTestId("input-prompt");
    fireEvent.change(input, { target: { value: "First prompt" } });
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(bodies).toHaveLength(1));
    fireEvent.change(input, { target: { value: "Plan prompt" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "Chat prompt" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(screen.getByTestId("button-mobile-menu"));
    fireEvent.click(screen.getByTestId("button-mobile-project-agent"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => finishFirst());
    await waitFor(() => expect(bodies).toEqual([
      { content: "First prompt" },
      { content: "Plan prompt" },
      { content: "Chat prompt" },
    ]));
    await waitFor(() => expect(screen.queryByTestId("button-toggle-queue")).not.toBeInTheDocument());
  });
  it("aborts in-flight search and does not append a fake answer", async () => {
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/conversations" && init?.method === "POST") return Response.json({ id: 43 });
      if (url === "/api/conversations/43/messages") {
        signal = init?.signal as AbortSignal;
        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      }
      throw new Error(`Unexpected request ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Uganda event" } });
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(screen.getByTestId("button-stop")).toBeInTheDocument());
    await waitFor(() => expect(signal).toBeDefined());
    fireEvent.click(screen.getByTestId("button-stop"));
    expect(signal?.aborted).toBe(true);
    await waitFor(() => expect(screen.queryByTestId("button-stop")).not.toBeInTheDocument());
    expect(screen.queryByText("chat.noResponse")).not.toBeInTheDocument();
    expect(screen.queryByTestId("progress-steps")).not.toBeInTheDocument();
  });

  it("opens the GitHub export dialog from the workspace card for a non-fullstack imported conversation", async () => {
    mockProjectFiles.current = [
      { path: "package.json", content: JSON.stringify({ dependencies: { react: "^18.0.0", vite: "^5.0.0" } }) },
      { path: "src/App.tsx", content: "export default function App() { return null; }" },
    ];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/conversations") return Response.json({ id: 52 });
      if (url === "/api/conversations/52/messages") return new Response(`data: ${JSON.stringify({ content: "Ready to review your repo." })}\n\n`);
      if (url === "/api/conversations/52") return Response.json({ messages: [{ id: 1, role: "assistant", content: "Ready to review your repo." }] });
      if (url === "/api/github/status") return Response.json({ connected: true });
      throw new Error(`Unexpected request ${url}`);
    }));
    Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Check my imported repo" } });
    fireEvent.click(screen.getByTestId("button-send"));
    await waitFor(() => expect(screen.queryByTestId("button-stop")).not.toBeInTheDocument());
    fireEvent.click(screen.getByTestId("button-toggle-preview"));
    const exportBtn = await screen.findByRole("button", { name: "Export to GitHub" });
    fireEvent.click(exportBtn);
    expect(await screen.findByText("Review GitHub export")).toBeInTheDocument();
  });
});