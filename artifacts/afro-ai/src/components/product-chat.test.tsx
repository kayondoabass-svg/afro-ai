// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
afterEach(cleanup);
import { ActionCard, actionLabel, needsPoll, parseSnapshot, sameOriginUrl } from "./product-chat";

const future = new Date(Date.now() + 3_600_000).toISOString();
const past = new Date(Date.now() - 1000).toISOString();
const op = (over: Record<string, unknown> = {}) => ({ id: "op1", tool: "chatbots_update_bot", argsJson: "{}", impact: "Rename the support bot", status: "pending", expiresAt: future, ...over });

describe("product chat helpers", () => {
  it("parses the account snapshot into plain labels", () => {
    const a = parseSnapshot(JSON.stringify({ chatbots: { plan: "Pro", status: "active", expired: false, creditWalletCents: 1234, aiReplyCostCents: 2 } }));
    expect(a[0]).toMatchObject({ label: "Chatbots", plan: "Pro", walletCents: 1234 });
    expect(parseSnapshot("not json")).toEqual([]);
  });
  it("hides tool names behind human labels", () => {
    expect(actionLabel("chatbots_update_bot")).toBe("Chatbot change");
    expect(actionLabel("ussd_checkout_plan")).toBe("USSD app purchase");
  });
  it("only allows same-origin consent redirects", () => {
    expect(sameOriginUrl("/mcp/connect?id=1", "https://afro.ai")).toBe("https://afro.ai/mcp/connect?id=1");
    expect(sameOriginUrl("https://evil.example/x", "https://afro.ai")).toBeNull();
  });
  it("stops polling paid inactive purchases but still follows activation progress",()=>{
    for(const activation of ["expired","not_active","activation_pending"]){
      expect(needsPoll({operations:[op({status:"waiting_payment",resultJson:JSON.stringify({paymentStatus:"completed",activation})})],
        turns:[]} as never)).toBe(activation==="activation_pending");
    }
  });
});

describe("ActionCard", () => {
  it("requires an explicit click and blocks duplicates", () => {
    const onDecide = vi.fn();
    const { rerender } = render(<ActionCard op={op()} busy={false} locked={false} onDecide={onDecide} />);
    expect(screen.queryByText(/chatbots_update_bot/)).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-approve-op1"));
    expect(onDecide).toHaveBeenCalledWith(true);
    rerender(<ActionCard op={op()} busy locked onDecide={onDecide} />);
    expect(screen.getByTestId("button-approve-op1")).toBeDisabled();
    expect(screen.getByTestId("button-deny-op1")).toBeDisabled();
  });
  it("cannot approve an expired request", () => {
    render(<ActionCard op={op({ expiresAt: past })} busy={false} locked={false} onDecide={() => {}} />);
    expect(screen.queryByTestId("button-approve-op1")).toBeNull();
    expect(screen.getByText("Expired")).toBeInTheDocument();
  });
  it("warns on unknown outcomes and saved checkouts", () => {
    const { unmount } = render(<ActionCard op={op({ status: "unknown" })} busy={false} locked={false} onDecide={() => {}} />);
    expect(screen.getByTestId("warning-unknown-op1")).toHaveTextContent("not be retried automatically");
    unmount();
    render(<ActionCard op={op({ status: "waiting_payment", resultJson: JSON.stringify({ checkout: { paymentId: 9, amount: "5", currency: "USD" } }) })} busy={false} locked={false} onDecide={() => {}} />);
    expect(screen.getByTestId("payment-pending-op1")).toHaveTextContent("payment not yet verified");
    expect(screen.getByTestId("payment-pending-op1")).toHaveTextContent("If you already paid, do not pay again");
  });
  it.each(["activation_pending", "expired", "not_active"])("does not call a verified payment unpaid while access is %s", activation => {
    render(<ActionCard op={op({status:"waiting_payment",resultJson:JSON.stringify({paymentStatus:"completed",activation,
      checkout:{paymentId:9,redirectUrl:"https://pay.example/checkout",amount:"5",currency:"USD"}})})} busy={false} locked={false} onDecide={()=>{}}/>);
    expect(screen.getByTestId("payment-pending-op1")).toHaveTextContent("Payment verified");
    expect(screen.getByTestId("payment-pending-op1")).toHaveTextContent(/Do not pay/);
    expect(screen.getByTestId("payment-pending-op1")).not.toHaveTextContent(/not yet verified|not paid yet/);
    expect(screen.getByTestId("button-check-payment-op1")).toHaveTextContent("Check service access");
    expect(screen.queryByText("Done")).not.toBeInTheDocument();
  });
});

describe("result and turn safety", () => {
  it("allows only allowlisted same-site service paths", async () => {
    const { safeServicePath, parseActionResult } = await import("./product-chat");
    const o = "https://afro.ai";
    expect(safeServicePath("/dashboard/auth/abc123", o)).toBe("/dashboard/auth/abc123");
    expect(safeServicePath("/chatbots", o)).toBe("/chatbots");
    expect(safeServicePath("https://afro.ai/ussd/apps", o)).toBe("/ussd/apps");
    for (const bad of ["https://evil.example/chatbots", "//evil.example/chatbots", "/settings", "javascript:alert(1)", "/chatbots/../billing", "/ussd/<x>"]) expect(safeServicePath(bad, o)).toBeNull();
    const r = parseActionResult(JSON.stringify({ setupUrl: "https://evil.example/x", path: "/settings", id: "secret-id", apiKey: "sk_live", simulation: { reply: "<b>Hello</b> caller" } }));
    expect(r.openPath).toBeNull();
    expect(r.lines).toEqual(["Hello caller"]);
    expect(parseActionResult("not json")).toEqual({ openPath: null, lines: [] });
  });
  it("renders Open service only for validated paths", () => {
    render(<ActionCard op={op({ status: "completed", resultJson: JSON.stringify({ setupUrl: "/chatbots/bot-1", token: "abc" }) })} busy={false} locked={false} onDecide={() => {}} />);
    expect(screen.getByTestId("link-open-service-op1")).toHaveAttribute("href", "/chatbots/bot-1");
    expect(screen.queryByText(/abc/)).toBeNull();
  });
  it("describes unknown turns as uncertain without reassurance", async () => {
    const { turnMessage, cents } = await import("./product-chat");
    const text = turnMessage("unknown");
    expect(text).toMatch(/uncertain/);
    expect(text).toMatch(/Review the saved actions/);
    expect(text).not.toMatch(/nothing/i);
    expect(cents(1234)).toBe("USD 12.34");
  });
});
