import { useState } from "react";
import { useParams, Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useGetMcpOperation, useDecideMcpOperation, useLinkMcpPayment, getGetMcpOperationQueryKey } from "@workspace/api-client-react";
import type { McpOperation } from "@workspace/api-client-react";
import { AlertTriangle, ArrowLeft, Receipt } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { openPaymentCheckout } from "@/components/payment-checkout";
import { StatusPill } from "@/pages/mcp";
import {
  apiErrorMessage, apiErrorStatus, isExpired, managementKey, ownerKey, parseCheckout, parseQuote, prettyJson, useMcpOwnerReset,
} from "@/lib/mcp";

const POLL = new Set(["running", "waiting_payment", "approved"]);

export default function McpActionPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "";
  const { user } = useAuth();
  const owner = ownerKey(user);
  useMcpOwnerReset(owner);
  const qc = useQueryClient();
  const key = [...getGetMcpOperationQueryKey(id), { owner }] as const;
  const { data, isLoading, error, refetch } = useGetMcpOperation(id, {
    query: {
      queryKey: key, enabled: !!id && !!owner, retry: false,
      refetchInterval: q => (q.state.data && POLL.has((q.state.data as McpOperation).status) ? 6_000 : false),
    },
  });
  const decide = useDecideMcpOperation();
  const link = useLinkMcpPayment();
  const [err, setErr] = useState("");
  const [linkId, setLinkId] = useState("");

  const onDecided = (op: McpOperation, approve: boolean) => {
    qc.setQueryData(key, op);
    void qc.invalidateQueries({ queryKey: managementKey(owner) });
    // Checkout opens only in response to the owner's click and the server's fresh reply.
    if (approve && op.status === "waiting_payment") {
      const c = parseCheckout(op.resultJson);
      if (c) openPaymentCheckout({ ...c, purchaseDetails: c.purchaseDetails as never });
      else setErr("Approved, but the server did not return checkout details. No payment was started.");
    }
  };

  const act = (approve: boolean) => {
    setErr("");
    decide.mutate({ id, data: { approve } }, {
      onSuccess: op => onDecided(op, approve),
      onError: e => setErr(apiErrorMessage(e, "Your decision was not saved.")),
    });
  };

  const back = <Link href="/mcp" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Assistant access</Link>;

  if (isLoading) return <Wrap>{back}<div className="mt-6 space-y-3" data-testid="action-loading"><Skeleton className="h-9 w-1/2" /><Skeleton className="h-56 w-full rounded-2xl" /></div></Wrap>;
  if (error || !data) {
    const st = apiErrorStatus(error);
    return <Wrap>{back}<div className="mt-6 rounded-2xl border border-destructive/30 bg-destructive/5 p-8" role="alert">
      <h1 className="font-serif text-2xl font-semibold">{st === 404 || st === 403 ? "Action not available" : "Could not load this action"}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{apiErrorMessage(error, "Please try again.")}</p>
      {(!st || st >= 500) && <Button className="mt-4" size="sm" onClick={() => refetch()}>Try again</Button>}
    </div></Wrap>;
  }

  const expired = data.status === "pending" && isExpired(data.expiresAt);
  const status = expired ? "expired" : data.status;
  const checkout = parseCheckout(data.resultJson);
  const result = prettyJson(data.resultJson);
  const quote = parseQuote(data.argsJson);
  const review = data.status === "unknown" || data.status === "payment_review";

  return (
    <Wrap>
      {back}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">Action request</p>
        <StatusPill status={status} />
      </div>
      <h1 className="mt-2 break-all font-mono text-2xl font-bold sm:text-3xl" data-testid="text-tool">{data.tool}</h1>
      <p className="mt-3 text-lg" data-testid="text-impact">{data.impact}</p>

      {quote && (
        <section className="mt-6 rounded-2xl border border-primary/40 bg-primary/5 p-5" data-testid="quote-panel">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary">{data.status === "pending" ? "You would be asked to pay" : "Approved price"}</p>
          <p className="mt-1 font-mono text-2xl font-semibold" data-testid="text-quote">{[quote.currency, quote.amount].filter(Boolean).join(" ")}{quote.period ? ` per ${quote.period}` : ""}</p>
          {quote.plan && <p className="text-sm text-muted-foreground">{quote.plan}</p>}
          <p className="mt-2 text-xs text-muted-foreground">Approving opens a checkout for this amount. Nothing is charged until you complete it, and Afro AI only counts it as paid once the payment is verified.</p>
        </section>
      )}

      {review && (
        <div className="mt-6 rounded-2xl border border-destructive/40 bg-destructive/5 p-5 text-sm" role="alert" data-testid="review-warning">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-destructive" />{data.status === "unknown" ? "We could not confirm whether this action ran" : "This payment needs manual review"}</p>
          <p className="mt-1 text-muted-foreground">{data.status === "unknown"
            ? "Do not ask your assistant to repeat it yet. Check the affected project first, or contact support with this action ID."
            : "Do not pay again. Contact support with this action ID and your payment number."} <span className="font-mono">{data.id}</span></p>
          <Link href="/contact" className="mt-3 inline-block text-primary underline">Contact support</Link>
        </div>
      )}

      <section className="mt-8">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Exact request from your assistant</h2>
        <pre className="mt-2 max-h-[50dvh] overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-border bg-muted/40 p-4 font-mono text-xs leading-relaxed" data-testid="text-args">{prettyJson(data.argsJson)}</pre>
      </section>

      <p className="mt-4 font-mono text-xs text-muted-foreground">{expired ? "Expired" : "Expires"} {new Date(data.expiresAt).toLocaleString()}</p>

      {err && <div className="mt-4 flex gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert"><AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />{err}</div>}

      {data.status === "pending" && !expired && (
        <div className="mt-8 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" onClick={() => act(false)} disabled={decide.isPending} data-testid="button-deny-action">Deny</Button>
          <Button onClick={() => act(true)} disabled={decide.isPending} data-testid="button-approve-action">{decide.isPending ? "Sending" : "Approve this exact action"}</Button>
        </div>
      )}
      {expired && <p className="mt-8 rounded-xl border border-border p-4 text-sm text-muted-foreground">This request expired before a decision. Nothing was changed or charged. Ask your assistant to try again if you still want it.</p>}

      {data.status === "waiting_payment" && (
        <section className="mt-8 rounded-2xl border border-primary/30 bg-primary/5 p-5" data-testid="payment-panel">
          <div className="flex items-start gap-3"><Receipt className="mt-0.5 h-5 w-5 text-primary" />
            <div className="flex-1">
              <p className="font-semibold">Waiting for verified payment</p>
              <p className="mt-1 text-sm text-muted-foreground">The action runs only after Afro AI verifies the payment. A charge cannot be verified by returning from the payment page.</p>
              {checkout && <p className="mt-2 font-mono text-sm">{checkout.currency} {checkout.amount} {checkout.plan ? `· ${checkout.plan}` : ""} · payment #{checkout.paymentId}</p>}
              <div className="mt-4 flex flex-wrap gap-2">
                {checkout && <Button size="sm" onClick={() => openPaymentCheckout({ paymentId: checkout.paymentId, redirectUrl: null, userId: checkout.userId })} data-testid="button-check-payment">Check this payment</Button>}
              </div>
              {!checkout && !data.paymentId && (
                <form className="mt-4 flex flex-col gap-2 sm:flex-row" onSubmit={e => {
                  e.preventDefault();
                  const n = Number(linkId);
                  if (!Number.isSafeInteger(n) || n < 1) { setErr("Enter the payment number from your receipt."); return; }
                  link.mutate({ id, data: { paymentId: n } }, {
                    onSuccess: op => { qc.setQueryData(key, op); setLinkId(""); },
                    onError: e2 => setErr(apiErrorMessage(e2, "That payment could not be linked to this action.")),
                  });
                }}>
                  <input inputMode="numeric" value={linkId} onChange={e => setLinkId(e.target.value)} placeholder="Existing payment number" aria-label="Existing payment number" className="h-9 rounded-md border border-border bg-background px-3 text-sm" data-testid="input-link-payment" />
                  <Button size="sm" type="submit" variant="outline" disabled={link.isPending}>Link saved payment</Button>
                </form>
              )}
            </div>
          </div>
        </section>
      )}

      {result && data.status !== "waiting_payment" && !review && (
        <section className="mt-8">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Outcome</h2>
          <pre className="mt-2 max-h-[40dvh] overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-border bg-card p-4 font-mono text-xs" data-testid="text-result">{result}</pre>
        </section>
      )}
    </Wrap>
  );
}

function Wrap({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8 sm:py-12">{children}</div>;
}
