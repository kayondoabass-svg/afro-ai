// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const m = vi.hoisted(() => ({
  mutate: vi.fn(),
  popup: null as any,
}));

vi.mock("@workspace/api-client-react", () => ({
  useGetProductChatConnection: () => ({ isLoading: false, isError: false, data: { connected: false } }),
  useConnectProductChat: () => ({ mutate: m.mutate, isPending: false }),
  useDisconnectProductChat: () => ({ mutate: vi.fn(), isPending: false }),
  useGetProductChatActions: () => ({ isLoading: false, isError: false, data: { operations: [], turns: [] } }),
  useDecideMcpOperation: () => ({ mutate: vi.fn(), isPending: false }),
  getGetProductChatConnectionQueryKey: () => ["/api/chat/products/connection"],
  getGetProductChatActionsQueryKey: () => ["/api/conversations", "product-actions"],
}));

import { ProductServicesPanel } from "./product-chat";

function mount() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ProductServicesPanel
        owner="owner-1"
        conversationId={47}
        active={false}
        disabled={false}
        onActiveChange={vi.fn()}
        onClose={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  m.popup = {
    closed: false,
    close: vi.fn(),
    document: { title: "", body: { textContent: "" } },
    location: { replace: vi.fn() },
  };
  vi.spyOn(window, "open").mockReturnValue(m.popup);
  m.mutate.mockImplementation((_input, callbacks) => callbacks.onSuccess({
    redirectUrl: `${window.location.origin}/authorize?request=consent`,
  }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("first-party service consent popup", () => {
  it("opens from the click, sends consent to the popup, and returns to the chat", () => {
    mount();
    fireEvent.click(screen.getByTestId("button-connect-services"));

    expect(window.open).toHaveBeenCalledWith(
      "about:blank",
      "AfroAiServiceConsent",
      "popup=yes,width=560,height=760,resizable=yes,scrollbars=yes",
    );
    expect(m.mutate).toHaveBeenCalledWith(
      { data: { conversationId: 47 } },
      expect.objectContaining({ onSuccess: expect.any(Function), onError: expect.any(Function) }),
    );
    expect(m.popup.location.replace).toHaveBeenCalledWith(`${window.location.origin}/authorize?request=consent`);
    expect(screen.getByRole("button", { name: "Waiting for approval…" })).toBeDisabled();

    fireEvent(
      window,
      new MessageEvent("message", {
        origin: window.location.origin,
        source: m.popup,
        data: { type: "afro-ai:mcp-connection", status: "connected" },
      }),
    );
    expect(m.popup.close).toHaveBeenCalled();
    expect(screen.getByTestId("text-services-connection-result")).toHaveTextContent("Connected.");
  });

  it("does not start a connection when the browser blocks the popup", () => {
    vi.spyOn(window, "open").mockReturnValue(null);
    mount();
    fireEvent.click(screen.getByTestId("button-connect-services"));
    expect(m.mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/blocked the approval window/i);
  });

  it("ignores completion messages from other origins or windows", () => {
    mount();
    fireEvent.click(screen.getByTestId("button-connect-services"));
    fireEvent(
      window,
      new MessageEvent("message", {
        origin: "https://untrusted.example",
        source: m.popup,
        data: { type: "afro-ai:mcp-connection", status: "connected" },
      }),
    );
    expect(screen.queryByTestId("text-services-connection-result")).toBeNull();
    expect(m.popup.close).not.toHaveBeenCalled();
  });

  it("navigates in the same window in standalone PWA mode to preserve the session cookie", () => {
    const assign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, origin: originalLocation.origin, assign },
    });
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
    try {
      mount();
      fireEvent.click(screen.getByTestId("button-connect-services"));
      expect(window.open).not.toHaveBeenCalled();
      expect(assign).toHaveBeenCalledWith(`${originalLocation.origin}/authorize?request=consent`);
    } finally {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: undefined });
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    }
  });
});
