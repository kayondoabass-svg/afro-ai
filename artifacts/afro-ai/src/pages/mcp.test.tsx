import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const m = vi.hoisted(() => ({
  auth: { user: { id: "u1" } as any, isLoading: false },
  search: "",
  params: { id: "op1" },
  fetch: vi.fn(),
  checkout: vi.fn(),
  assign: vi.fn(),
}));

vi.mock("@/hooks/use-auth", () => ({ useAuth: () => m.auth }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/payment-checkout", () => ({ openPaymentCheckout: m.checkout }));
vi.mock("wouter", () => ({
  Link: ({ children, href, ...p }: any) => <a href={href} {...p}>{children}</a>,
  useSearch: () => m.search,
  useParams: () => m.params,
}));

import McpConnectPage from "./mcp-connect";
import McpActionPage from "./mcp-action";
import McpPage from "./mcp";
import McpReturnPage, { safeChatReturnPath } from "./mcp-return";
import { safeCallbackUrl } from "@/lib/mcp";

const UUID = "11111111-2222-4333-8444-555555555555";
const future = new Date(Date.now() + 3_600_000).toISOString();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function mount(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { qc, ...render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>) };
}

beforeEach(() => {
  vi.stubGlobal("fetch", m.fetch);
  m.auth.user = { id: "u1" };
  Object.defineProperty(window, "location", { configurable: true, value: { ...window.location, assign: m.assign, origin: "http://localhost" } });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });

describe("first-party consent return", () => {
  it("sends a same-origin result to the opening chat and closes the approval window", async () => {
    const postMessage = vi.fn();
    Object.defineProperty(window, "opener", { configurable: true, value: { closed: false, postMessage } });
    const close = vi.spyOn(window, "close").mockImplementation(() => {});
    m.search = "result=connected&returnTo=%2Fchat%3FconversationId%3D47";
    mount(<McpReturnPage />);
    await waitFor(() => expect(postMessage).toHaveBeenCalledWith(
      { type: "afro-ai:mcp-connection", status: "connected" },
      window.location.origin,
    ));
    expect(close).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Return to chat" })).toHaveAttribute("href", "/chat?conversationId=47");
  });

  it("only returns to a local chat route", () => {
    expect(safeChatReturnPath("/chat?conversationId=47", "https://afro.ai")).toBe("/chat?conversationId=47");
    expect(safeChatReturnPath("https://evil.example/chat", "https://afro.ai")).toBe("/chat");
    expect(safeChatReturnPath("/settings", "https://afro.ai")).toBe("/chat");
  });
});

describe("consent defaults", () => {
  const consent = {
    id: UUID, clientName: "Claude Code", redirectUri: "https://agent.example.com/cb", scopes: ["auth.read", "auth.write"],
    resources: { auth: [{ id: "a1", name: "Shop login" }], chatbots: [], ussd: [], create: ["auth"] }, expiresAt: future,
  };

  it("starts with nothing selected and shows the callback hostname", async () => {
    m.search = `request=${UUID}`;
    m.auth.user = { id: "u1", email: "owner@example.com" };
    m.fetch.mockResolvedValueOnce(json(consent));
    mount(<McpConnectPage />);
    expect(await screen.findByTestId("text-callback-host")).toHaveTextContent("agent.example.com");
    expect(screen.getByTestId("text-consent-owner")).toHaveTextContent("owner@example.com");
    expect(screen.getByTestId("consent-owner-account")).toHaveTextContent("Only projects owned by this account can be selected");
    for (const id of ["check-scope-auth.read", "check-scope-auth.write", "check-auth-a1", "check-create-auth"]) {
      expect(screen.getByTestId(id)).toHaveAttribute("data-state", "unchecked");
    }
    expect(screen.getByTestId("button-approve-consent")).toBeDisabled();
  });

  it("explains that first-party consent returns to the same chat", async () => {
    m.search = `request=${UUID}`;
    m.fetch.mockResolvedValueOnce(json({ ...consent, clientName: "Afro AI Chat" }));
    mount(<McpConnectPage />);
    expect(await screen.findByRole("heading", { name: "Choose what this chat can access" })).toBeInTheDocument();
    expect(screen.getByText(/this window closes and returns you to the same Afro AI chat/i)).toBeInTheDocument();
    expect(screen.getByTestId("button-approve-consent")).toHaveTextContent("Allow selected access and return");
  });

  it("sends only explicit selections and follows a safe server redirect", async () => {
    m.search = `request=${UUID}`;
    m.fetch.mockResolvedValueOnce(json(consent)).mockResolvedValueOnce(json({ redirectUrl: "https://agent.example.com/cb?code=x" }));
    mount(<McpConnectPage />);
    fireEvent.click(await screen.findByTestId("check-scope-auth.read"));
    fireEvent.click(screen.getByTestId("check-auth-a1"));
    fireEvent.click(screen.getByTestId("button-approve-consent"));
    await waitFor(() => expect(m.assign).toHaveBeenCalledWith("https://agent.example.com/cb?code=x"));
    const body = JSON.parse(m.fetch.mock.calls[1][1].body);
    expect(body).toEqual({ approve: true, scopes: ["auth.read"], resources: { auth: ["a1"], chatbots: [], ussd: [], create: [] } });
  });

  it("refuses unsafe callback URLs", () => {
    expect(safeCallbackUrl("javascript:alert(1)")).toBeNull();
    expect(safeCallbackUrl("data:text/html,x")).toBeNull();
    expect(safeCallbackUrl("http://evil.example.com/cb")).toBeNull();
    expect(safeCallbackUrl("http://127.0.0.1:3000/cb")).toBe("http://127.0.0.1:3000/cb");
  });

  it("explains expired requests", async () => {
    m.search = `request=${UUID}`;
    m.fetch.mockResolvedValueOnce(json({ message: "gone" }, 410));
    mount(<McpConnectPage />);
    expect(await screen.findByText("This request has expired.")).toBeInTheDocument();
  });
});

describe("owner safety", () => {
  it("identifies MCP and explains sign-in and explicit permission choices", async () => {
    m.fetch.mockResolvedValueOnce(json({
      endpoint: "https://afro.example/api/mcp", connections: [], operations: [],
      resources: { auth: [], chatbots: [], ussd: [], create: [] },
    }));
    mount(<McpPage />);
    expect(screen.getByText("MCP & integrations")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Connect your AI assistant" })).toBeInTheDocument();
    expect(screen.getByText(/verify your email before granting access/)).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Connect AI assistant" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing is preselected. Approve to return/)).toBeInTheDocument();
  });

  it("drops the previous owner's cached data on account switch", async () => {
    const mgmt = (name: string) => ({ endpoint: "https://afro.example/mcp", connections: [{ id: "c1", name, scopes: [], resources: { auth: [], chatbots: [], ussd: [], create: [] }, expiresAt: future, revoked: false }], resources: { auth: [], chatbots: [], ussd: [], create: [] }, operations: [] });
    m.fetch.mockResolvedValueOnce(json(mgmt("Owner one bot")));
    const { rerender, qc } = mount(<McpPage />);
    expect(await screen.findByText("Owner one bot")).toBeInTheDocument();
    m.auth.user = { id: "u2" };
    m.fetch.mockReturnValueOnce(new Promise(() => {}));
    rerender(<QueryClientProvider client={qc}><McpPage /></QueryClientProvider>);
    await waitFor(() => expect(screen.queryByText("Owner one bot")).toBeNull());
  });
});

describe("action outcomes", () => {
  const op = { id: "op1", tool: "auth.update_project", argsJson: '{"name":"<b>x</b>"}', impact: "Renames Shop login", status: "pending", expiresAt: future };

  it("shows exact args as text, never HTML", async () => {
    m.fetch.mockResolvedValueOnce(json(op));
    mount(<McpActionPage />);
    const args = await screen.findByTestId("text-args");
    expect(args.textContent).toContain('"<b>x</b>"');
    expect(args.querySelector("b")).toBeNull();
  });

  it("opens checkout only after an approve click returns waiting_payment", async () => {
    const checkout = { paymentId: 42, redirectUrl: "https://pay.example/x", amount: "15.00", currency: "USD", plan: "pro", userId: "u1" };
    m.fetch.mockResolvedValueOnce(json({ ...op, status: "waiting_payment", resultJson: JSON.stringify({ checkout }) }));
    mount(<McpActionPage />);
    await screen.findByTestId("payment-panel");
    expect(m.checkout).not.toHaveBeenCalled();
    cleanup();
    m.fetch.mockResolvedValueOnce(json(op)).mockResolvedValueOnce(json({ ...op, status: "waiting_payment", resultJson: JSON.stringify({ checkout }) }));
    mount(<McpActionPage />);
    fireEvent.click(await screen.findByTestId("button-approve-action"));
    await waitFor(() => expect(m.checkout).toHaveBeenCalledTimes(1));
    expect(m.checkout.mock.calls[0][0].paymentId).toBe(42);
    expect(screen.queryByText(/^(payment )?(paid|activated|completed)$/i)).toBeNull();
    expect(screen.getByTestId("status-waiting_payment")).toBeInTheDocument();
  });

  it("shows denied outcome", async () => {
    m.fetch.mockResolvedValueOnce(json(op)).mockResolvedValueOnce(json({ ...op, status: "denied" }));
    mount(<McpActionPage />);
    fireEvent.click(await screen.findByTestId("button-deny-action"));
    expect(await screen.findByTestId("status-denied")).toBeInTheDocument();
    expect(JSON.parse(m.fetch.mock.calls[1][1].body)).toEqual({ approve: false });
  });
});

describe("scope, outage and billing adjustments", () => {
  const op = { id: "op1", tool: "chatbots.upgrade", impact: "Upgrade chatbot plan", expiresAt: future };

  it("describes exact scopes and warns that write checkouts need owner approval", async () => {
    const { SCOPE_INFO } = await import("@/lib/mcp");
    expect(Object.keys(SCOPE_INFO).sort()).toEqual(["auth:read", "auth:write", "chatbots:read", "chatbots:test", "chatbots:write", "founder:draft", "founder:read", "founder:reply", "ussd:read", "ussd:test", "ussd:write"]);
    expect(SCOPE_INFO["chatbots:write"].detail).toMatch(/Nothing is charged automatically/);
    expect(SCOPE_INFO["ussd:test"].detail).toMatch(/approval/);
  });

  it("shows product outage errors instead of treating them as no projects", async () => {
    m.search = `request=${UUID}`;
    m.fetch.mockResolvedValueOnce(json({ id: UUID, clientName: "Bot", redirectUri: "https://a.example/cb", scopes: ["ussd:read"], resources: { auth: [], chatbots: [], ussd: [], create: ["ussd"], errors: ["USSD apps are temporarily unavailable"] }, expiresAt: future }));
    mount(<McpConnectPage />);
    expect(await screen.findByTestId("resource-errors")).toHaveTextContent("USSD apps are temporarily unavailable");
    expect(screen.getAllByText(/may be unavailable right now/).length).toBeGreaterThan(0);
    expect(screen.queryByText("You have none yet.")).toBeNull();
    expect(screen.getByTestId("check-create-ussd")).toHaveAttribute("data-state", "unchecked");
    expect(screen.getByText(/never shared automatically/)).toBeInTheDocument();
  });

  it("shows the quote plainly before approval", async () => {
    m.fetch.mockResolvedValueOnce(json({ ...op, status: "pending", argsJson: JSON.stringify({ quote: { amount: "15.00", currency: "USD", period: "month", plan: "Chatbot Pro" } }) }));
    mount(<McpActionPage />);
    expect(await screen.findByTestId("text-quote")).toHaveTextContent("USD 15.00 per month");
    expect(m.checkout).not.toHaveBeenCalled();
  });

  it.each(["unknown", "payment_review"])("warns on %s with no repeat or re-pay actions", async status => {
    m.fetch.mockResolvedValueOnce(json({ ...op, status, argsJson: "{}", resultJson: JSON.stringify({ checkout: { paymentId: 9, redirectUrl: "https://p.example" } }) }));
    mount(<McpActionPage />);
    expect(await screen.findByTestId("review-warning")).toBeInTheDocument();
    expect(screen.queryByTestId("button-approve-action")).toBeNull();
    expect(screen.queryByTestId("button-check-payment")).toBeNull();
    expect(screen.queryByTestId("input-link-payment")).toBeNull();
    expect(m.checkout).not.toHaveBeenCalled();
  });
});
