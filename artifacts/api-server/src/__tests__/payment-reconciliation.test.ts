import { describe, expect, it, vi } from "vitest";
import { reconcilePendingPayment } from "../payment-reconciliation";
import { isPaymentFailed } from "../pesapal";

const payment = {
  id: 12,
  merchantReference: "merchant-order-12",
  amount: "25.00",
  currency: "USD",
  plan: "pro",
};

function status(status_code: number) {
  return {
    status_code,
    merchant_reference: payment.merchantReference,
    amount: 25,
    currency: "USD",
    payment_method: "Card",
    confirmation_code: "confirmation",
    payment_status_description: status_code === 3 ? "Reversed" : "Failed",
    error: null,
  } as Parameters<typeof reconcilePendingPayment>[2];
}

function actions() {
  return {
    processCompletedPayment: vi.fn().mockResolvedValue(undefined),
    reviewPaymentReversal: vi.fn().mockResolvedValue(undefined),
    markFailed: vi.fn().mockResolvedValue(undefined),
  };
}

describe("bulk payment reconciliation", () => {
  it("routes Pesapal reversals to review instead of ordinary failure", async () => {
    const handlers = actions();
    const reversal = status(3);

    const result = await reconcilePendingPayment(payment, "tracking-12", reversal, handlers);

    expect(isPaymentFailed(reversal)).toBe(false);
    expect(result).toEqual({ result: "reversal_review" });
    expect(handlers.reviewPaymentReversal).toHaveBeenCalledWith(
      payment.merchantReference,
      "tracking-12",
      expect.objectContaining({ status_code: 3 }),
    );
    expect(handlers.markFailed).not.toHaveBeenCalled();
    expect(handlers.processCompletedPayment).not.toHaveBeenCalled();
  });

  it("does not open reversal review when provider identity does not match", async () => {
    const handlers = actions();
    const mismatchedStatus = { ...status(3), merchant_reference: "another-order" } as Parameters<typeof reconcilePendingPayment>[2];

    await expect(reconcilePendingPayment(payment, "tracking-12", mismatchedStatus, handlers))
      .rejects.toThrow("Payment verification did not match the saved order");

    expect(handlers.reviewPaymentReversal).not.toHaveBeenCalled();
    expect(handlers.markFailed).not.toHaveBeenCalled();
  });

  it("keeps ordinary failed checkouts on the failed path", async () => {
    const handlers = actions();

    const result = await reconcilePendingPayment(payment, "tracking-12", status(2), handlers);

    expect(result).toEqual({ result: "failed" });
    expect(handlers.markFailed).toHaveBeenCalledWith(payment.id);
    expect(handlers.reviewPaymentReversal).not.toHaveBeenCalled();
  });
});
