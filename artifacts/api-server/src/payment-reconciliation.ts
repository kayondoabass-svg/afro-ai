import { isPaymentComplete, isPaymentFailed } from "./payment-provider";
import { verifyPaymentIdentity, type VerifiedPayment } from "./payment-settlement";

type ProviderStatus = Parameters<typeof isPaymentFailed>[0];

export interface ReconciliationPayment {
  id: number;
  merchantReference: string;
  amount: string | number;
  currency: string;
  plan: string;
}

export interface PaymentReconciliationActions {
  processCompletedPayment(merchantReference: string, status: ProviderStatus, trackingId: string): Promise<unknown>;
  reviewPaymentReversal(merchantReference: string, trackingId: string, status: VerifiedPayment): Promise<void>;
  markFailed(paymentId: number): Promise<void>;
}

export async function reconcilePendingPayment(
  payment: ReconciliationPayment,
  trackingId: string,
  status: ProviderStatus,
  actions: PaymentReconciliationActions,
): Promise<{ result: "activated" | "reversal_review" | "failed" | "still_pending"; plan?: string; pesapalStatus?: string }> {
  if (isPaymentComplete(status)) {
    await actions.processCompletedPayment(payment.merchantReference, status, trackingId);
    return { result: "activated", plan: payment.plan };
  }

  // Pesapal status 3 is a reversal, not an ordinary failed checkout. Keep it
  // on the same review path used by IPNs and callbacks.
  if (status.status_code === 3) {
    verifyPaymentIdentity(payment, trackingId, status);
    await actions.reviewPaymentReversal(payment.merchantReference, trackingId, status);
    return { result: "reversal_review" };
  }

  if (isPaymentFailed(status)) {
    verifyPaymentIdentity(payment, trackingId, status);
    await actions.markFailed(payment.id);
    return { result: "failed" };
  }

  return { result: "still_pending", pesapalStatus: status.payment_status_description };
}
