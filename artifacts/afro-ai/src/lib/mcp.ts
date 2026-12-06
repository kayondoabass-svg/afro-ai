import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMcpManagementQueryKey } from "@workspace/api-client-react";
import type { McpSelection, McpSelectionCreateItem } from "@workspace/api-client-react";

export const MCP_PRODUCTS = ["auth", "chatbots", "ussd"] as const;
export type McpProduct = (typeof MCP_PRODUCTS)[number];
export const PRODUCT_LABEL: Record<McpProduct, string> = {
  auth: "Afro Auth projects",
  chatbots: "Chatbots",
  ussd: "USSD apps",
};

type ScopeRisk = "read" | "write" | "test" | "billing";
const WRITE_DETAIL = "Can propose changes to the selected items. Every change waits for your approval. This includes checkout requests: the assistant can ask to buy something, but you approve it here and pay yourself. Nothing is charged automatically.";
const TEST_DETAIL = "Can ask to run live tests on the selected items. Tests that use paid AI inference wait for your approval first.";
export const SCOPE_INFO: Record<string, { label: string; detail: string; risk: ScopeRisk }> = {
  "auth:read": { label: "Read Afro Auth projects", detail: "Can view settings of the selected Afro Auth projects. Cannot change anything.", risk: "read" },
  "auth:write": { label: "Change Afro Auth projects", detail: WRITE_DETAIL, risk: "write" },
  "chatbots:read": { label: "Read chatbots", detail: "Can view the selected chatbots. Cannot change anything.", risk: "read" },
  "chatbots:write": { label: "Change chatbots", detail: WRITE_DETAIL, risk: "write" },
  "chatbots:test": { label: "Test chatbots", detail: TEST_DETAIL, risk: "test" },
  "ussd:read": { label: "Read USSD apps", detail: "Can view the selected USSD apps. Cannot change anything.", risk: "read" },
  "ussd:write": { label: "Change USSD apps", detail: WRITE_DETAIL, risk: "write" },
  "ussd:test": { label: "Test USSD apps", detail: TEST_DETAIL, risk: "test" },
  "founder:read": { label: "Read selected programme applications", detail: "Applicant name, email and status, plus email history for the application you select. Contains personal data. Never your whole Gmail.", risk: "read" },
  "founder:draft": { label: "Draft programme replies", detail: "Can propose draft changes. Each change waits for your approval.", risk: "write" },
  "founder:reply": { label: "Send reviewed programme replies", detail: "Can request sending an exact saved reply you review. Cannot approve or reject applications.", risk: "write" },
};
/** Founder scopes are only offered by the server to a verified founder and are never pre-selected. */
export function isFounderScope(scope: string) { return scope.startsWith("founder:"); }
export function describeScope(scope: string) {
  const known = SCOPE_INFO[scope];
  if (known) return known;
  const s = scope.toLowerCase();
  const risk = s.includes("bill") || s.includes("pay") ? "billing" : s.includes("test") ? "test" : s.includes("read") ? "read" : "write";
  const detail = risk === "read" ? "Can look at the selected resources. Cannot change anything."
    : risk === "test" ? "Can run tests against selected resources. Each run still asks you first if it costs anything."
    : risk === "billing" ? "Can prepare a purchase. Nothing is charged until you approve it here and complete checkout."
    : "Can propose changes to selected resources. Every change waits for your approval.";
  return { label: scope, detail, risk } as const;
}

export function emptySelection(): McpSelection {
  return { auth: [], chatbots: [], ussd: [], create: [] as McpSelectionCreateItem[] };
}

export function ownerKey(user: unknown): string {
  const id = (user as { id?: string | number } | null)?.id;
  return id === undefined || id === null ? "" : String(id);
}

/** Only https URLs or http loopback callbacks may be followed after consent. */
export function safeCallbackUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  let u: URL;
  try { u = new URL(value); } catch { return null; }
  if (u.protocol === "https:") return u.toString();
  if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return u.toString();
  return null;
}

export function callbackHost(value: string): string {
  try { return new URL(value).host; } catch { return value; }
}

export function prettyJson(raw: string | undefined | null): string {
  if (!raw) return "";
  try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
}

export type McpCheckout = {
  paymentId: number;
  redirectUrl: unknown;
  amount?: string;
  currency?: string;
  plan?: string;
  userId?: string | number;
  purchaseDetails?: Record<string, unknown> | null;
};

export function parseCheckout(resultJson: string | undefined): McpCheckout | null {
  if (!resultJson) return null;
  try {
    const parsed = JSON.parse(resultJson) as { checkout?: McpCheckout };
    const c = parsed?.checkout;
    if (!c || !Number.isSafeInteger(Number(c.paymentId)) || Number(c.paymentId) <= 0) return null;
    return { ...c, paymentId: Number(c.paymentId) };
  } catch { return null; }
}

export function apiErrorStatus(error: unknown): number | undefined {
  const s = (error as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : undefined;
}

export function apiErrorMessage(error: unknown, fallback: string): string {
  const status = apiErrorStatus(error);
  if (status === 401) return "Your session ended. Sign in again to continue.";
  if (status === 403) return "This item belongs to a different account.";
  if (status === 404) return "Not found for this account. It may have been removed or never existed.";
  if (status === 409) return "This was already decided. Refresh to see the current state.";
  if (status === 410) return "This request has expired. Start again from your AI assistant.";
  if (error instanceof Error && error.message) return `${fallback} (${error.message})`;
  return fallback;
}

export function isExpired(iso: string, now = Date.now()) {
  const t = Date.parse(iso);
  return Number.isFinite(t) && t <= now;
}

export const OPERATION_STATUS: Record<string, { label: string; tone: "wait" | "ok" | "bad" | "info" }> = {
  pending: { label: "Waiting for you", tone: "wait" },
  approved: { label: "Approved", tone: "info" },
  running: { label: "Running", tone: "info" },
  waiting_payment: { label: "Waiting for payment confirmation", tone: "wait" },
  completed: { label: "Completed", tone: "ok" },
  succeeded: { label: "Completed", tone: "ok" },
  denied: { label: "Denied", tone: "bad" },
  failed: { label: "Failed", tone: "bad" },
  expired: { label: "Expired", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "bad" },
  unknown: { label: "Outcome unknown", tone: "bad" },
  payment_review: { label: "Payment under review", tone: "bad" },
};
export function statusInfo(status: string) {
  return OPERATION_STATUS[status] ?? { label: status.replace(/_/g, " "), tone: "info" as const };
}

/** Drops every MCP query cached for any previous owner whenever the signed-in account changes. */
export function useMcpOwnerReset(owner: string) {
  const qc = useQueryClient();
  const prev = useRef(owner);
  useEffect(() => {
    if (prev.current !== owner) {
      qc.removeQueries({ predicate: q => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith("/api/mcp/") });
      prev.current = owner;
    }
  }, [owner, qc]);
}

export function managementKey(owner: string) {
  return [...getGetMcpManagementQueryKey(), { owner }] as const;
}

export type McpQuote = { amount?: string; currency?: string; period?: string; plan?: string };

/** Reads the server-supplied billing quote from the operation args, if present. */
export function parseQuote(argsJson: string | undefined): McpQuote | null {
  if (!argsJson) return null;
  try {
    const q = (JSON.parse(argsJson) as { quote?: Record<string, unknown> })?.quote;
    if (!q || typeof q !== "object") return null;
    const str = (...keys: string[]) => {
      for (const k of keys) { const v = q[k]; if (typeof v === "string" || typeof v === "number") return String(v); }
      return undefined;
    };
    const out = { amount: str("amount", "price"), currency: str("currency"), period: str("period", "billingPeriod", "interval"), plan: str("plan", "packageName", "name") };
    return out.amount || out.plan ? out : null;
  } catch { return null; }
}
