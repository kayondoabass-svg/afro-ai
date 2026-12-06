import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  refetch: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
  error: { status: 503, message: "HTTP 503: Service actions are unavailable. Inspect saved actions." },
}));
vi.mock("@workspace/api-client-react", async importOriginal => ({
  ...await importOriginal<typeof import("@workspace/api-client-react")>(),
  useGetProductChatConnection: () => ({
    isLoading: false, isError: true, isFetching: false, error: state.error,
    // A prior successful read is not proof of current service availability.
    data: { connected: true, snapshotJson: '{"chatbots":{"plan":"pro"}}' },
    refetch: state.refetch,
  }),
  useConnectProductChat: () => ({ mutate: state.connect }),
  useDisconnectProductChat: () => ({ mutate: state.disconnect }),
}));
import { ProductServicesPanel } from "./product-chat";

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("Services availability", () => {
  it("contains an outage without exposing backend details or stale connection controls", () => {
    const activate = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}>
      <ProductServicesPanel owner="owner" conversationId={1} active={false} disabled={false}
        onActiveChange={activate} onClose={() => {}} />
    </QueryClientProvider>);
    expect(screen.getByTestId("services-unavailable")).toHaveTextContent("You can still chat, edit and publish");
    expect(screen.queryByText(/HTTP 503|Inspect saved actions/)).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-enter-services-mode")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-connect-services")).not.toBeInTheDocument();
    expect(screen.queryByTestId("list-service-accounts")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-retry-services"));
    expect(state.refetch).toHaveBeenCalledTimes(1);
    expect(state.connect).not.toHaveBeenCalled();
    expect(state.disconnect).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });
});
