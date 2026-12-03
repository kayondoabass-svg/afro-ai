export const PRODUCT_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
export function chatbotPlan(value: unknown): string {
  return String(value ?? "").replace(/^chatbot-/, "");
}
export function isExpired(value: unknown, now = Date.now()): boolean {
  return value != null && (!Number.isFinite(new Date(value as string).getTime()) ||
    new Date(value as string).getTime() <= now);
}
export const USSD_LIMITS: Record<string, { apps: number; sessions: number }> = {
  starter: { apps: 1, sessions: 500 },
  growth: { apps: 5, sessions: 5000 },
  enterprise: { apps: -1, sessions: 50000 },
};
export class ProductAccessError extends Error {
  constructor(public status: number, public code: string, message: string, public paymentId?: number) { super(message); }
}
/** The provider order was definitively not accepted, unlike a transport timeout. */
export class PaymentNotSubmittedError extends Error {}
