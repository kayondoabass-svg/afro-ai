import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  mountCount: 0,
  unmountCount: 0,
  conversations: [
    { id: 101, title: "First chat", projectId: null, createdAt: "2026-12-01T10:00:00.000Z" },
    { id: 202, title: "Second chat", projectId: null, createdAt: "2026-12-02T10:00:00.000Z" },
  ],
}));

vi.mock("@/components/product-chat", () => ({
  ProductActionCards: () => null,
  ProductServicesPanel: () => null,
  productActionsKey: (owner: string, id: number) => [`/api/conversations/${id}/product-actions`, { owner }],
}));
vi.mock("@/pages/ai-chat", () => ({ PublishDialog: () => null }));
vi.mock("@/components/github-project-dialog", () => ({ GithubProjectDialog: () => null }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }));
vi.mock("wouter", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useLocation: () => ["/chat", vi.fn()],
  useSearch: () => "",
}));
vi.mock("@/components/file-tree-sidebar", () => ({ FileTreeSidebar: () => <div>Files</div> }));
vi.mock("@/components/fullstack-infrastructure", () => ({ FullstackInfrastructure: () => null }));
vi.mock("@/components/project-workbench", () => ({ ProjectWorkbench: () => null }));
vi.mock("@/components/project-evidence-panel", () => ({
  ProjectEvidencePanel: () => <div data-testid="project-evidence-panel">Evidence panel</div>,
}));
vi.mock("@/components/project-visual-audit-chat", async () => {
  const React = await import("react");
  return {
    ProjectVisualAuditChat: ({
      conversationId,
      messageItems = [],
    }: {
      conversationId: number | null;
      messageItems?: { id: string; node: React.ReactNode }[];
    }) => {
      React.useEffect(() => {
        mocks.mountCount += 1;
        return () => {
          mocks.unmountCount += 1;
        };
      }, []);
      return (
        <div data-testid="persistent-chat-feed" data-conversation-id={conversationId ?? "null"}>
          {messageItems.map((item) => (
            <div key={item.id}>{item.node}</div>
          ))}
        </div>
      );
    },
  };
});
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data:
      queryKey[0] === "/api/auth/user"
        ? { firstName: "Kayondo" }
        : queryKey[0] === "/api/conversations" && queryKey.length === 1
        ? mocks.conversations
        : queryKey[0] === "/api/projects" || queryKey[0] === "/api/app-library" || queryKey[2] === "versions"
        ? []
        : null,
    isSuccess: true,
    isError: false,
    refetch: vi.fn(),
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));

import AgentPage from "./agent";

beforeEach(() => {
  mocks.mountCount = 0;
  mocks.unmountCount = 0;
  window.history.replaceState({}, "", "/chat");
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  vi.stubGlobal("confirm", vi.fn(() => true));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Agent chat UI layout stability & guardrails (Task #197)", () => {
  it("keeps composer bottom-anchored from frame 1 and hides workspace-only chrome on empty chat", () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([])));
    render(<AgentPage />);

    // Empty chat hides mobile workspace bar and desktop Publish / Preview toggle
    expect(screen.queryByTestId("mobile-workspace-bar")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-publish")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-toggle-preview")).not.toBeInTheDocument();

    // Welcome entry is visible while composer is already present at the bottom
    expect(screen.getByTestId("new-chat-entry")).toBeInTheDocument();
    expect(screen.getByTestId("input-prompt")).toBeInTheDocument();

    // CSS guard: new-chat-entry.css must not teleport composer or flip scroll flex
    const entryCss = readFileSync("artifacts/afro-ai/src/components/new-chat-entry.css", "utf8");
    expect(entryCss).not.toContain("margin: 0 auto auto");
    expect(entryCss).not.toContain("flex: 0 1 auto");

    // Semantic Obsidian & Gold tokens exist in index.css for both light and dark modes
    const indexCss = readFileSync("artifacts/afro-ai/src/index.css", "utf8");
    expect(indexCss).toContain("--chat-bg: #10100e;");
    expect(indexCss).toContain("--chat-gold: #c3a663;");
    expect(indexCss).toContain("--chat-fg: #f0e9da;");
    expect(indexCss).toContain("--chat-bg: #f7f4ec;");

    // Zero violet classes remain in agent.tsx
    const agentSrc = readFileSync("artifacts/afro-ai/src/pages/agent.tsx", "utf8");
    expect(agentSrc).not.toMatch(/violet-\d{3}/);
  });

  it("preserves the exact same feed DOM node across null -> newId on Turn 1 (zero remount/jump)", async () => {
    let resolveCreate!: (res: Response) => void;
    const createPromise = new Promise<Response>((resolve) => {
      resolveCreate = resolve;
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/conversations" && init?.method === "POST") {
          return createPromise;
        }
        if (url === "/api/conversations/501/messages") {
          return new Response('data: {"type":"text","content":"Hello from Afro AI!"}\n\ndata: {"done":true}\n\n');
        }
        return Response.json([]);
      }),
    );

    render(<AgentPage />);
    const input = screen.getByTestId("input-prompt");
    fireEvent.change(input, { target: { value: "Hello Afro AI" } });
    fireEvent.click(screen.getByTestId("button-send"));

    // Immediately after Send (conversationId is still null), feed mounts once with user bubble
    const feedBefore = await screen.findByTestId("persistent-chat-feed");
    expect(feedBefore).toHaveAttribute("data-conversation-id", "null");
    expect(screen.getByText("Hello Afro AI")).toBeInTheDocument();
    expect(mocks.mountCount).toBe(1);
    expect(mocks.unmountCount).toBe(0);

    // Server returns conversationId 501
    resolveCreate(Response.json({ id: 501 }));

    await waitFor(() => {
      expect(screen.getByTestId("persistent-chat-feed")).toHaveAttribute("data-conversation-id", "501");
    });
    await waitFor(() => {
      expect(screen.getByText("Hello from Afro AI!")).toBeInTheDocument();
    });

    // The EXACT same feed DOM node stayed mounted — zero unmount, zero remount!
    expect(screen.getByTestId("persistent-chat-feed")).toBe(feedBefore);
    expect(mocks.mountCount).toBe(1);
    expect(mocks.unmountCount).toBe(0);
  });

  it("resets drafts, error state, and messages cleanly on New Chat (oldId -> null)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === "/api/conversations" && init?.method === "POST") {
          return Response.json({ id: 601 });
        }
        if (url === "/api/conversations/601/messages") {
          return new Response(JSON.stringify({ message: "Temporary error" }), { status: 500 });
        }
        return Response.json([]);
      }),
    );

    render(<AgentPage />);
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Trigger error" } });
    fireEvent.click(screen.getByTestId("button-send"));

    await waitFor(() => {
      expect(screen.getByTestId("agent-failed-turn-retry")).toBeInTheDocument();
    });

    // Type an unsent draft, then trigger New Chat event
    fireEvent.change(screen.getByTestId("input-prompt"), { target: { value: "Stale draft" } });
    fireEvent(window, new CustomEvent("afro:new-chat"));

    await waitFor(() => {
      expect(screen.getByTestId("new-chat-entry")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("agent-failed-turn-retry")).not.toBeInTheDocument();
    expect(screen.getByTestId("input-prompt")).toHaveValue("");
  });

  it("keeps inline backtick code spans in one prose segment and rethemes Build plan without violet classes", async () => {
    const { splitAgentText, AgentStructuredText } = await import("../components/agent-structured-text");

    const sample = "Visit `www.brightboardapp.com` or open `/images` to see `assets/images/holiday.webp` today.";
    const segments = splitAgentText(sample);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({ type: "text", content: sample });

    const withPlan = "Intro `inline.ts` text\n[BUILD PLAN]Step 1[/BUILD PLAN]\n```ts\nconst x = 1;\n```";
    const planSegments = splitAgentText(withPlan);
    expect(planSegments.map((s) => s.type)).toEqual(["text", "plan", "text"]);
    expect(planSegments[0].content).toContain("`inline.ts`");
    expect(planSegments[2].content).toContain("```ts");

    const { container } = render(
      <AgentStructuredText text="[BUILD PLAN]Build cleanly[/BUILD PLAN]" renderText={(v) => <span>{v}</span>} />,
    );
    expect(container.innerHTML).not.toContain("violet");

    const agentCss = readFileSync(resolve(__dirname, "agent.css"), "utf8");
    expect(agentCss).toContain("@media (hover: hover) and (pointer: fine)");
    expect(agentCss).toContain(".agent-scroll pre > code");
  });
});
