import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetProductChatConnection, useConnectProductChat, useDisconnectProductChat, useGetProductChatActions, useDecideMcpOperation,
  getGetProductChatConnectionQueryKey, getGetProductChatActionsQueryKey,
} from "@workspace/api-client-react";
import type { McpOperation, ProductChatActions, ProductChatTurn } from "@workspace/api-client-react";
import { AlertTriangle, Briefcase, CheckCircle2, Clock, ExternalLink, Receipt, RefreshCw, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { openPaymentCheckout } from "@/components/payment-checkout";
import {
  PRODUCT_LABEL, apiErrorMessage, isExpired, managementKey, parseCheckout, parseQuote, statusInfo, type McpProduct,
} from "@/lib/mcp";
import { retryServiceAccountCheck, serviceAccountMessage } from "@/lib/service-availability";

// ---------- Keys ----------

export function productConnectionKey(owner: string) {
  return [...getGetProductChatConnectionQueryKey(), { owner }] as const;
}
export function productActionsKey(owner: string, conversationId: number) {
  return [...getGetProductChatActionsQueryKey(conversationId), { owner }] as const;
}

const LIVE = new Set(["pending", "approved", "running", "waiting_payment"]);
const LIVE_TURN = new Set(["pending", "queued", "running", "started"]);

// ---------- Pure helpers (tested) ----------

export type ProductAccount = { product: string; label: string; plan?: string; status?: string; expired: boolean; expiresAt?: string; walletCents?: number; replyCostCents?: number };

export function parseSnapshot(raw: string | undefined | null): ProductAccount[] {
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return []; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return [];
  return Object.entries(parsed as Record<string, unknown>).flatMap(([product, v]) => {
    if (!v || typeof v !== "object") return [];
    const r = v as Record<string, unknown>;
    const str = (x: unknown) => (typeof x === "string" && x ? x : undefined);
    const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
    return [{
      product,
      label: PRODUCT_LABEL[product as McpProduct] ?? product.replace(/[_-]/g, " "),
      plan: str(r.plan), status: str(r.status), expired: r.expired === true,
      expiresAt: str(r.expiresAt), walletCents: num(r.creditWalletCents), replyCostCents: num(r.aiReplyCostCents),
    }];
  });
}

export function cents(value: number) {
  return `USD ${(value / 100).toFixed(2)}`;
}

function paymentOutcome(raw: string | undefined): { paid: boolean; activation?: string } {
  try {
    const value: unknown = JSON.parse(raw || "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      return { paid: record.paymentStatus === "completed", activation: typeof record.activation === "string" ? record.activation : undefined };
    }
  } catch { /* An unreadable result is not evidence of payment. */ }
  return { paid: false };
}

/** Turns an internal tool identifier into a plain description without exposing it. */
export function actionLabel(tool: string): string {
  const t = tool.toLowerCase();
  const product = t.includes("auth") ? "Afro Auth" : t.includes("chatbot") || t.includes("bot") ? "Chatbot" : t.includes("ussd") ? "USSD app" : "Service";
  const verb = /checkout|buy|purchase|subscribe|plan|bill|pay|topup|top_up|credit/.test(t) ? "purchase"
    : /delete|remove/.test(t) ? "removal"
    : /create|new|add/.test(t) ? "setup"
    : /test|run|simulate/.test(t) ? "live test"
    : /list|get|read|view|status/.test(t) ? "lookup"
    : "change";
  return `${product} ${verb}`;
}

export function sameOriginUrl(value: unknown, origin = window.location.origin): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const u = new URL(value, origin);
    return u.origin === origin ? u.toString() : null;
  } catch { return null; }
}

const SERVICE_PATH = /^\/(dashboard\/auth(\/[A-Za-z0-9_-]+)*|chatbots(\/[A-Za-z0-9_-]+)*|ussd(\/[A-Za-z0-9_-]+)*)\/?$/;

/** Accepts only same-site paths into the owner's Auth, Chatbot or USSD dashboards. */
export function safeServicePath(value: unknown, origin = typeof window !== "undefined" ? window.location.origin : "https://localhost"): string | null {
  if (typeof value !== "string" || !value || value.length > 300 || /[\\\s<>"']/.test(value) || value.startsWith("//")) return null;
  let u: URL;
  try { u = new URL(value, origin); } catch { return null; }
  if (u.origin !== origin || u.username || u.password) return null;
  if (!SERVICE_PATH.test(u.pathname)) return null;
  const search = u.search && /^\?[A-Za-z0-9_=&%-]*$/.test(u.search) ? u.search : "";
  return u.pathname + search;
}

const TEXT_KEYS = ["reply", "testReply", "simulatedReply", "output", "message", "summary"] as const;
function plainText(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/<[^>]*>/g, "").trim();
  return t ? (t.length > 600 ? t.slice(0, 600) + "..." : t) : null;
}

/** Reads only allowlisted, human-facing fields from a saved result. Never returns ids, secrets or raw JSON. */
export function parseActionResult(resultJson: string | undefined): { openPath: string | null; lines: string[] } {
  const empty = { openPath: null, lines: [] as string[] };
  if (!resultJson) return empty;
  let r: unknown;
  try { r = JSON.parse(resultJson); } catch { return empty; }
  if (!r || typeof r !== "object" || Array.isArray(r)) return empty;
  const obj = r as Record<string, unknown>;
  const nested = [obj, obj.simulation, obj.test, obj.result].filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
  let openPath: string | null = null;
  for (const o of nested) {
    for (const k of ["setupUrl", "dashboardPath", "path"]) { openPath ??= safeServicePath(o[k]); }
  }
  const lines: string[] = [];
  for (const o of nested) for (const k of TEXT_KEYS) { const t = plainText(o[k]); if (t && !lines.includes(t)) lines.push(t); }
  return { openPath, lines: lines.slice(0, 3) };
}

export function turnMessage(status: string): string {
  if (LIVE_TURN.has(status)) return "Preparing your service request";
  if (status === "unknown") return "The outcome of this request is uncertain. It may or may not have run, and charges may apply. Review the saved actions below before sending a new request. It will not be retried automatically.";
  if (status === "failed") return "This service request did not finish. Review the saved actions below before sending a new request.";
  return statusInfo(status).label;
}

export function needsPoll(data: ProductChatActions | undefined) {
  if (!data) return false;
  return data.operations.some(o => {
    if (!LIVE.has(o.status) || (o.status === "pending" && isExpired(o.expiresAt))) return false;
    const payment = paymentOutcome(o.resultJson);
    return !(o.status === "waiting_payment" && payment.paid && ["expired", "not_active"].includes(payment.activation || ""));
  })
    || data.turns.some(t => LIVE_TURN.has(t.status));
}

// ---------- Hooks ----------

export function useProductConnection(owner: string) {
  return useGetProductChatConnection({
    query: {
      queryKey: productConnectionKey(owner), enabled: !!owner,
      retry: retryServiceAccountCheck,
      retryDelay: attempt => Math.min(2_000 * 2 ** attempt, 8_000),
      refetchOnWindowFocus: true, staleTime: 10_000,
    },
  });
}

export function useProductActions(owner: string, conversationId: number | null) {
  const id = conversationId ?? 0;
  return useGetProductChatActions(id, {
    query: {
      queryKey: productActionsKey(owner, id),
      enabled: !!owner && id > 0,
      retry: false,
      refetchOnWindowFocus: true,
      refetchInterval: q => (needsPoll(q.state.data as ProductChatActions | undefined) ? 15_000 : false),
    },
  });
}

// ---------- Composer panel ----------

export function ProductServicesPanel({ owner, conversationId, active, disabled, disabledReason, onActiveChange, onClose }: {
  owner: string;
  conversationId: number | null;
  active: boolean;
  disabled: boolean;
  disabledReason?: string;
  onActiveChange: (value: boolean) => void;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const conn = useProductConnection(owner);
  const connect = useConnectProductChat();
  const disconnect = useDisconnectProductChat();
  const [err, setErr] = useState("");
  const [connectionMessage, setConnectionMessage] = useState("");
  const [popupWaiting, setPopupWaiting] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const ownerRef = useRef(owner);
  const popupRef = useRef<Window | null>(null);
  const popupWatchRef = useRef<number | null>(null);
  ownerRef.current = owner;
  useEffect(() => {
    setErr("");
    setConnectionMessage("");
    setConfirmRevoke(false);
    setPopupWaiting(false);
    popupRef.current?.close();
    popupRef.current = null;
  }, [owner]);
  useEffect(() => {
    const stopWatching = () => {
      if (popupWatchRef.current !== null) {
        window.clearInterval(popupWatchRef.current);
        popupWatchRef.current = null;
      }
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== popupRef.current) return;
      const message = event.data;
      if (message?.type !== "afro-ai:mcp-connection" || !["connected", "cancelled"].includes(message.status)) return;
      stopWatching();
      popupRef.current?.close();
      popupRef.current = null;
      setPopupWaiting(false);
      if (ownerRef.current !== owner) return;
      if (message.status === "connected") {
        setConnectionMessage("Connected. Your selected services are ready in this chat.");
        void qc.invalidateQueries({ queryKey: productConnectionKey(ownerRef.current) });
      } else {
        setConnectionMessage("You cancelled. No service access was added.");
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      stopWatching();
      window.removeEventListener("message", onMessage);
      popupRef.current?.close();
      popupRef.current = null;
    };
  }, [qc, owner]);
  const accounts = parseSnapshot(conn.data?.snapshotJson);
  const connected = !!conn.data?.connected;

  const isStandalonePwa = () =>
    typeof window !== "undefined" && (
      window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
      (navigator as { standalone?: boolean }).standalone === true
    );

  const start = () => {
    setErr("");
    setConnectionMessage("");
    // In installed iOS/mobile PWAs, window.open launches an isolated in-app
    // browser with a separate cookie jar (losing the PWA session). Stay in the
    // same window so the consent flow keeps the active session cookie.
    if (isStandalonePwa()) {
      setPopupWaiting(true);
      const asOwner = owner;
      connect.mutate({ data: conversationId && conversationId > 0 ? { conversationId } : {} }, {
        onSuccess: res => {
          if (ownerRef.current !== asOwner) return;
          const url = sameOriginUrl(res.redirectUrl);
          if (!url) {
            setPopupWaiting(false);
            setErr("The approval link did not point to Afro AI, so it was not opened.");
            return;
          }
          window.location.assign(url);
        },
        onError: e => {
          if (ownerRef.current === asOwner) {
            setPopupWaiting(false);
            setErr(apiErrorMessage(e, "Could not start the connection."));
          }
        },
      });
      return;
    }
    const popup = window.open(
      "about:blank",
      "AfroAiServiceConsent",
      "popup=yes,width=560,height=760,resizable=yes,scrollbars=yes",
    );
    if (!popup) {
      setErr("Your browser blocked the approval window. Allow pop-ups for Afro AI, then try again.");
      return;
    }
    popupRef.current = popup;
    setPopupWaiting(true);
    try {
      popup.document.title = "Afro AI service permissions";
      popup.document.body.textContent = "Preparing your secure service connection…";
    } catch { /* The consent page will still load if the browser limits the blank window. */ }
    if (popupWatchRef.current !== null) window.clearInterval(popupWatchRef.current);
    popupWatchRef.current = window.setInterval(() => {
      if (popupRef.current && popupRef.current.closed) {
        popupRef.current = null;
        popupWatchRef.current = null;
        setPopupWaiting(false);
        setConnectionMessage("The approval window closed before access was confirmed. No connection is assumed.");
      }
    }, 500);
    const asOwner = owner;
    connect.mutate({ data: conversationId && conversationId > 0 ? { conversationId } : {} }, {
      onSuccess: res => {
        if (ownerRef.current !== asOwner) {
          popup.close();
          return;
        }
        const url = sameOriginUrl(res.redirectUrl);
        if (!url) {
          popup.close();
          popupRef.current = null;
          if (popupWatchRef.current !== null) window.clearInterval(popupWatchRef.current);
          popupWatchRef.current = null;
          setPopupWaiting(false);
          setErr("The approval link did not point to Afro AI, so it was not opened.");
          return;
        }
        try { popup.location.replace(url); }
        catch {
          popup.close();
          popupRef.current = null;
          if (popupWatchRef.current !== null) window.clearInterval(popupWatchRef.current);
          popupWatchRef.current = null;
          setPopupWaiting(false);
          setErr("The approval window could not be opened. Please try again.");
        }
      },
      onError: e => {
        popup.close();
        if (popupRef.current === popup) popupRef.current = null;
        if (popupWatchRef.current !== null) window.clearInterval(popupWatchRef.current);
        popupWatchRef.current = null;
        if (ownerRef.current === asOwner) {
          setPopupWaiting(false);
          setErr(apiErrorMessage(e, "Could not start the connection."));
        }
      },
    });
  };
  const revoke = () => {
    setErr("");
    const asOwner = owner;
    disconnect.mutate(undefined, {
      onSuccess: () => {
        qc.removeQueries({ predicate: q => {
          const k = q.queryKey;
          return typeof k[0] === "string" && k[0].startsWith("/api/conversations/") && k[0].endsWith("/product-actions")
            && (k[1] as { owner?: string } | undefined)?.owner === asOwner;
        } });
        void qc.invalidateQueries({ queryKey: managementKey(asOwner) });
        void qc.invalidateQueries({ queryKey: productConnectionKey(asOwner) });
        if (ownerRef.current !== asOwner) return;
        setConfirmRevoke(false);
        onActiveChange(false);
      },
      onError: e => { if (ownerRef.current === asOwner) setErr(apiErrorMessage(e, "Access was not revoked.")); },
    });
  };

  return (
    <section aria-label="Services" className="mb-2 rounded-lg border border-teal-400/25 bg-teal-400/[0.04] p-3 text-xs text-zinc-300" data-testid="panel-services">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-medium text-teal-200"><Briefcase className="h-3.5 w-3.5" />Connect services (MCP)</p>
          <p className="mt-0.5 text-zinc-400">Manage your Afro Auth projects, chatbots and USSD apps here. Every change waits for your approval.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close services panel" className="rounded p-1 text-zinc-500 hover:text-zinc-200" data-testid="button-close-services"><X className="h-3.5 w-3.5" /></button>
      </div>

      {conn.isLoading ? (
        <div className="mt-3 space-y-2" data-testid="services-loading" aria-busy="true"><Skeleton className="h-4 w-40 bg-zinc-800" /><Skeleton className="h-10 w-full bg-zinc-800" /></div>
      ) : conn.isError ? (
        <div role="status" className="mt-3 space-y-3 rounded-md border border-amber-400/20 bg-amber-400/5 p-3 text-zinc-300" data-testid="services-unavailable">
          <p className="flex items-start gap-2 leading-relaxed"><AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />{serviceAccountMessage(conn.error)}</p>
          <p className="text-zinc-400">This account check hasn't submitted any service changes. Existing actions are not retried.</p>
          <Button size="sm" variant="outline" className="h-10 text-xs" disabled={conn.isFetching} onClick={() => conn.refetch()} data-testid="button-retry-services">
            <RefreshCw aria-hidden="true" className={`mr-2 h-3.5 w-3.5 ${conn.isFetching ? "motion-safe:animate-spin" : ""}`} />{conn.isFetching ? "Checking services…" : "Check again"}
          </Button>
        </div>
      ) : !connected ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-zinc-400" data-testid="text-services-disconnected">Choose what this chat can access in a small approval window. It returns here when you finish.</p>
          <Button size="sm" className="h-8 bg-teal-500 text-zinc-950 hover:bg-teal-400" onClick={start} disabled={connect.isPending || popupWaiting} data-testid="button-connect-services">
            {connect.isPending ? "Opening approval…" : popupWaiting ? "Waiting for approval…" : "Connect AI assistant"}
          </Button>
        </div>
      ) : (
        <>
          <ul className="mt-3 grid gap-1.5 sm:grid-cols-2" data-testid="list-service-accounts">
            {accounts.length === 0 && <li className="text-zinc-500">Connected. No service details reported yet.</li>}
            {accounts.map(a => (
              <li key={a.product} className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2.5 py-2" data-testid={`account-${a.product}`}>
                <p className="font-medium text-zinc-200">{a.label}</p>
                <p className="text-zinc-400">
                  {[a.plan && `Plan ${a.plan}`, a.expired ? "Expired" : a.status, a.walletCents != null && `Wallet credit ${cents(a.walletCents)} (USD equivalent)`, a.replyCostCents != null && `${cents(a.replyCostCents)} per AI reply (USD equivalent)`].filter(Boolean).join(" · ") || "No details"}
                </p>
                {a.expiresAt && <p className="text-zinc-500">{a.expired ? "Ended" : "Renews or ends"} {new Date(a.expiresAt).toLocaleDateString()}</p>}
              </li>
            ))}
          </ul>
          {conn.data?.expiresAt && <p className="mt-2 text-zinc-500">Access lasts until {new Date(conn.data.expiresAt).toLocaleString()}</p>}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {active ? (
              <Button size="sm" variant="outline" className="h-8 border-teal-400/40 bg-transparent text-teal-200 hover:bg-teal-400/10" onClick={() => onActiveChange(false)} data-testid="button-exit-services-mode">Exit Services mode</Button>
            ) : (
              <Button size="sm" className="h-8 bg-teal-500 text-zinc-950 hover:bg-teal-400" onClick={() => onActiveChange(true)} disabled={disabled} title={disabled ? disabledReason : undefined} data-testid="button-enter-services-mode">Use Services mode</Button>
            )}
            <Button size="sm" variant="ghost" className="h-8 text-xs text-zinc-300" onClick={() => conn.refetch()} disabled={conn.isFetching} data-testid="button-check-account">
              <RefreshCw className={`mr-1 h-3 w-3 ${conn.isFetching ? "motion-safe:animate-spin" : ""}`} />Check account
            </Button>
            {confirmRevoke ? (
              <span className="flex items-center gap-1">
                <Button size="sm" variant="destructive" className="h-8 text-xs" onClick={revoke} disabled={disconnect.isPending} data-testid="button-confirm-revoke">{disconnect.isPending ? "Revoking" : "Revoke access"}</Button>
                <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setConfirmRevoke(false)} disabled={disconnect.isPending} data-testid="button-cancel-revoke">Keep</Button>
              </span>
            ) : (
              <Button size="sm" variant="ghost" className="h-8 text-xs text-zinc-400 hover:text-red-300" onClick={() => setConfirmRevoke(true)} data-testid="button-revoke-services">Disconnect</Button>
            )}
          </div>
          {disabled && !active && disabledReason && <p className="mt-2 text-amber-200/80" data-testid="text-services-disabled">{disabledReason}</p>}
        </>
      )}
      {connectionMessage && <p role="status" className="mt-2 text-teal-200" data-testid="text-services-connection-result">{connectionMessage}</p>}
      {err && <p role="alert" className="mt-2 text-red-300" data-testid="text-services-error">{err}</p>}
    </section>
  );
}

// ---------- Native action cards ----------

export function ProductActionCards({ owner, conversationId }: { owner: string; conversationId: number | null }) {
  const qc = useQueryClient();
  const actions = useProductActions(owner, conversationId);
  const decide = useDecideMcpOperation();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  useEffect(() => { setBusyId(null); setErrors({}); }, [owner, conversationId]);
  const id = conversationId ?? 0;
  if (!owner || id <= 0) return null;

  if (actions.isLoading) return <div className="space-y-2" aria-busy="true" data-testid="product-actions-loading"><Skeleton className="h-24 w-full rounded-xl bg-zinc-900" /></div>;
  if (actions.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl border border-red-900/50 bg-red-950/20 p-3 text-xs text-red-200" data-testid="product-actions-error">
        <AlertTriangle className="h-3.5 w-3.5" />{apiErrorMessage(actions.error, "Service actions could not be loaded.")}
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => actions.refetch()} data-testid="button-retry-product-actions">Try again</Button>
      </div>
    );
  }
  const data = actions.data;
  if (!data || (data.operations.length === 0 && !data.turns.some(t => t.status !== "completed"))) return null;

  const act = (op: McpOperation, approve: boolean) => {
    if (busyId) return;
    setBusyId(op.id);
    setErrors(e => ({ ...e, [op.id]: "" }));
    const asOwner = owner;
    const asId = id;
    decide.mutate({ id: op.id, data: { approve } }, {
      onSuccess: next => {
        void qc.invalidateQueries({ queryKey: managementKey(asOwner) });
        if (ownerRef.current !== asOwner) return;
        qc.setQueryData<ProductChatActions>(productActionsKey(asOwner, asId), old => old ? { ...old, operations: old.operations.map(o => (o.id === next.id ? next : o)) } : old);
        if (approve && next.status === "waiting_payment") {
          const c = parseCheckout(next.resultJson);
          if (c) openPaymentCheckout({ ...c, purchaseDetails: c.purchaseDetails as never });
          else setErrors(e => ({ ...e, [op.id]: "Approved, but no checkout details came back. No payment was started." }));
        }
      },
      onError: err => {
        if (ownerRef.current !== asOwner) return;
        setErrors(e => ({ ...e, [op.id]: apiErrorMessage(err, "Your decision was not saved.") }));
        void qc.invalidateQueries({ queryKey: productActionsKey(asOwner, asId) });
      },
      onSettled: () => { if (ownerRef.current === asOwner) setBusyId(null); },
    });
  };

  return (
    <section aria-label="Service actions" className="space-y-3" data-testid="product-actions">
      {data.turns.filter(t => t.status !== "completed").map(t => <TurnNotice key={t.id} turn={t} />)}
      {data.operations.map(op => <ActionCard key={op.id} op={op} busy={busyId === op.id} locked={!!busyId} error={errors[op.id]} onDecide={approve => act(op, approve)} />)}
    </section>
  );
}

function TurnNotice({ turn }: { turn: ProductChatTurn }) {
  const failed = turn.status === "failed" || turn.status === "unknown";
  return (
    <div role="status" className={`rounded-lg border px-3 py-2 text-xs ${failed ? "border-red-900/50 bg-red-950/20 text-red-200" : "border-zinc-800 bg-zinc-900/50 text-zinc-300"}`} data-testid={`turn-${turn.id}`}>
      <span data-testid={`text-turn-${turn.id}`}>{turnMessage(turn.status)}</span>
      {turn.reply && <p className="mt-1 whitespace-pre-wrap text-zinc-400">{turn.reply}</p>}
    </div>
  );
}

const TONE: Record<string, string> = {
  wait: "border-amber-400/40 bg-amber-400/10 text-amber-200",
  ok: "border-teal-400/40 bg-teal-400/10 text-teal-200",
  bad: "border-red-500/40 bg-red-500/10 text-red-200",
  info: "border-zinc-600 bg-zinc-800 text-zinc-200",
};

export function ActionCard({ op, busy, locked, error, onDecide }: { op: McpOperation; busy: boolean; locked: boolean; error?: string; onDecide: (approve: boolean) => void }) {
  const expired = op.status === "pending" && isExpired(op.expiresAt);
  const status = expired ? "expired" : op.status;
  const payment = paymentOutcome(op.resultJson);
  const paidWaiting = status === "waiting_payment" && payment.paid;
  const inactivePaid = paidWaiting && (payment.activation === "expired" || payment.activation === "not_active");
  const info = paidWaiting
    ? { ...statusInfo(status), label: payment.activation === "expired" ? "Plan expired" : inactivePaid ? "Check service access" : "Payment verified" }
    : statusInfo(status);
  const quote = parseQuote(op.argsJson);
  const checkout = parseCheckout(op.resultJson);
  const canDecide = op.status === "pending" && !expired;
  const done = op.status === "completed" || op.status === "succeeded";
  const result = done ? parseActionResult(op.resultJson) : { openPath: null, lines: [] as string[] };
  return (
    <article className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5 text-sm" aria-label={actionLabel(op.tool)} data-testid={`card-product-action-${op.id}`}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 font-medium text-zinc-100"><ShieldCheck className="h-4 w-4 text-teal-300" />{actionLabel(op.tool)}</p>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${TONE[info.tone]}`} data-testid={`status-product-action-${op.id}`}>{info.label}</span>
      </header>
      <p className="mt-2 whitespace-pre-wrap text-zinc-300" data-testid={`text-impact-${op.id}`}>{op.impact}</p>

      {quote && (
        <div className="mt-3 rounded-lg border border-teal-400/30 bg-teal-400/5 p-2.5" data-testid={`quote-${op.id}`}>
          <p className="text-[11px] uppercase tracking-wider text-teal-300">{canDecide ? "You would be asked to pay" : "Approved price"}</p>
          <p className="font-mono text-base text-zinc-100">{[quote.currency, quote.amount].filter(Boolean).join(" ")}{quote.period ? ` per ${quote.period}` : ""}</p>
          {quote.plan && <p className="text-xs text-zinc-400">{quote.plan}</p>}
          <p className="mt-1 text-xs text-zinc-500">Approving opens a checkout. Nothing is charged until you complete it.</p>
        </div>
      )}

      {(op.status === "unknown" || op.status === "payment_review") && (
        <div role="alert" className="mt-3 rounded-lg border border-red-500/40 bg-red-500/5 p-2.5 text-xs text-red-200" data-testid={`warning-unknown-${op.id}`}>
          <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-3.5 w-3.5" />{op.status === "unknown" ? "We could not confirm whether this ran" : "This payment needs manual review"}</p>
          <p className="mt-1 text-red-200/80">{op.status === "unknown" ? "It will not be retried automatically. Check the service before asking again." : "Do not pay again. Contact support with this request."}</p>
        </div>
      )}

      {op.status === "waiting_payment" && (
        <div className="mt-3 rounded-lg border border-amber-400/30 bg-amber-400/5 p-2.5 text-xs text-amber-100" data-testid={`payment-pending-${op.id}`}>
          <p className="flex items-center gap-1.5 font-medium"><Receipt className="h-3.5 w-3.5" />{paidWaiting ? inactivePaid ? "Payment verified; check your service access" : "Payment verified; activation is pending" : "Checkout saved; payment not yet verified"}</p>
          <p className="mt-1 text-amber-100/70">{paidWaiting
            ? inactivePaid ? "Do not pay this purchase again. This paid plan has expired or is not currently active. Check the service details before making another purchase."
              : "Do not pay again. Your payment is verified, but service activation is not complete. Check this saved payment or contact support if it does not activate."
            : "Returning from the payment page does not confirm payment. If you already paid, do not pay again while confirmation or activation is pending. Check this saved payment instead."}</p>
          {checkout && <Button size="sm" variant="outline" className="mt-2 h-7 border-amber-400/40 bg-transparent text-xs text-amber-100" onClick={() => openPaymentCheckout({ ...checkout, purchaseDetails: checkout.purchaseDetails as never })} data-testid={`button-check-payment-${op.id}`}>{paidWaiting ? "Check service access" : checkout.redirectUrl ? "Continue payment" : "Check this payment"}</Button>}
        </div>
      )}

      {expired && <p className="mt-3 flex items-center gap-1.5 text-xs text-zinc-500"><Clock className="h-3.5 w-3.5" />Expired before a decision. Nothing was changed or charged.</p>}
      {(op.status === "completed" || op.status === "succeeded") && <p className="mt-3 flex items-center gap-1.5 text-xs text-teal-300"><CheckCircle2 className="h-3.5 w-3.5" />Done</p>}
      {result.lines.map((line, i) => <p key={i} className="mt-2 whitespace-pre-wrap break-words rounded-md bg-zinc-950/60 p-2 text-xs text-zinc-300" data-testid={`text-result-${op.id}-${i}`}>{line}</p>)}
      {result.openPath && <Link href={result.openPath} className="mt-2 inline-flex h-8 items-center rounded-md bg-teal-500 px-3 text-xs font-medium text-zinc-950 hover:bg-teal-400" data-testid={`link-open-service-${op.id}`}>Open service</Link>}
      {error && <p role="alert" className="mt-2 text-xs text-red-300" data-testid={`error-product-action-${op.id}`}>{error}</p>}

      <footer className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Link href={`/mcp/action/${encodeURIComponent(op.id)}`} className="inline-flex items-center gap-1 text-xs text-zinc-400 underline-offset-2 hover:text-zinc-200 hover:underline" data-testid={`link-action-detail-${op.id}`}>
          Full details<ExternalLink className="h-3 w-3" />
        </Link>
        {canDecide && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" className="h-9 flex-1 border-zinc-700 bg-transparent text-zinc-200 sm:flex-none" onClick={() => onDecide(false)} disabled={locked} data-testid={`button-deny-${op.id}`}>Deny</Button>
            <Button size="sm" className="h-9 flex-1 bg-teal-500 text-zinc-950 hover:bg-teal-400 sm:flex-none" onClick={() => onDecide(true)} disabled={locked} aria-busy={busy} data-testid={`button-approve-${op.id}`}>{busy ? "Sending" : "Approve"}</Button>
          </div>
        )}
      </footer>
    </article>
  );
}
