// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const openPaymentCheckout = vi.fn();
let pending: { onSuccess?: (op: unknown) => void; onSettled?: () => void } = {};
vi.mock("@/components/payment-checkout", () => ({ openPaymentCheckout: (...a: unknown[]) => openPaymentCheckout(...a) }));
vi.mock("@workspace/api-client-react", async importOriginal => ({
  ...await importOriginal<typeof import("@workspace/api-client-react")>(),
  useGetProductChatActions: () => ({
    isLoading: false, isError: false,
    data: { turns: [], operations: [{ id: "op1", tool: "ussd_checkout_plan", argsJson: "{}", impact: "Buy a plan", status: "pending", expiresAt: new Date(Date.now() + 3_600_000).toISOString() }] },
  }),
  useDecideMcpOperation: () => ({ mutate: (_v: unknown, cb: typeof pending) => { pending = cb; } }),
}));

import { ActionCard, ProductActionCards } from "./product-chat";

afterEach(cleanup);

describe("ProductActionCards owner safety", () => {
  it("resumes the saved validated checkout after reload, never creates a replacement order", () => {
    openPaymentCheckout.mockClear();
    const checkout={paymentId:7,userId:"alice",redirectUrl:"https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=isolated"};
    render(<ActionCard op={{id:"resumed",tool:"billing_request_checkout",argsJson:"{}",impact:"Review existing payment",
      status:"waiting_payment",expiresAt:new Date().toISOString(),resultJson:JSON.stringify({checkout})}}
      busy={false} locked={false} onDecide={vi.fn()} />);
    expect(openPaymentCheckout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-check-payment-resumed"));
    expect(openPaymentCheckout).toHaveBeenCalledWith(expect.objectContaining(checkout));
    openPaymentCheckout.mockClear();
  });
  it("ignores a late approval result after the account changed", () => {
    const qc = new QueryClient();
    const view = (owner: string) => <QueryClientProvider client={qc}><ProductActionCards owner={owner} conversationId={5} /></QueryClientProvider>;
    const { rerender } = render(view("alice"));
    fireEvent.click(screen.getByTestId("button-approve-op1"));
    rerender(view("bob"));
    act(() => {
      pending.onSuccess?.({ id: "op1", tool: "x", argsJson: "{}", impact: "", status: "waiting_payment", expiresAt: "", resultJson: JSON.stringify({ checkout: { paymentId: 7 } }) });
      pending.onSettled?.();
    });
    expect(openPaymentCheckout).not.toHaveBeenCalled();
  });

  it("opens checkout only after the same owner's click", () => {
    const qc = new QueryClient();
    render(<QueryClientProvider client={qc}><ProductActionCards owner="alice" conversationId={5} /></QueryClientProvider>);
    expect(openPaymentCheckout).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-approve-op1"));
    act(() => { pending.onSuccess?.({ id: "op1", tool: "x", argsJson: "{}", impact: "", status: "waiting_payment", expiresAt: "", resultJson: JSON.stringify({ checkout: { paymentId: 7 } }) }); });
    expect(openPaymentCheckout).toHaveBeenCalledTimes(1);
  });
});
