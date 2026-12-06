import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useGetMcpManagement, useRevokeMcpConnection } from "@workspace/api-client-react";
import type { McpConnection, McpManagement, McpOperation } from "@workspace/api-client-react";
import { Cable, Copy, Check, ShieldCheck, ChevronRight, RotateCw, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import {
  MCP_PRODUCTS, PRODUCT_LABEL, apiErrorMessage, isExpired, managementKey, ownerKey,
  statusInfo, useMcpOwnerReset,
} from "@/lib/mcp";

export function StatusPill({ status }: { status: string }) {
  const info = statusInfo(status);
  const cls = info.tone === "ok" ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400 bg-emerald-500/10"
    : info.tone === "bad" ? "border-destructive/40 text-destructive bg-destructive/10"
    : info.tone === "wait" ? "border-primary/50 text-primary bg-primary/10"
    : "border-border text-muted-foreground bg-muted/40";
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${cls}`} data-testid={`status-${status}`}>{info.label}</span>;
}

function connectionState(c: McpConnection) {
  if (c.revoked) return { label: "Revoked", cls: "text-destructive" };
  if (isExpired(c.expiresAt)) return { label: "Expired", cls: "text-muted-foreground" };
  return { label: "Active", cls: "text-emerald-600 dark:text-emerald-400" };
}

export default function McpPage() {
  const { user } = useAuth();
  const owner = ownerKey(user);
  useMcpOwnerReset(owner);
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = managementKey(owner);
  const { data, isLoading, error, refetch, isFetching } = useGetMcpManagement({
    query: { queryKey: key, enabled: !!owner, refetchInterval: 20_000 },
  });
  const revoke = useRevokeMcpConnection();
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState("");
  const [target, setTarget] = useState<McpConnection | null>(null);

  const copy = async () => {
    if (!data?.endpoint) return;
    setCopyError("");
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(data.endpoint);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError("Your browser blocked copying. Select the address above and copy it manually.");
    }
  };

  const doRevoke = () => {
    if (!target) return;
    const id = target.id;
    revoke.mutate({ id }, {
      onSuccess: () => {
        qc.setQueryData<McpManagement>(key, old => old ? { ...old, connections: old.connections.map(c => c.id === id ? { ...c, revoked: true } : c) } : old);
        void qc.invalidateQueries({ queryKey: key });
        toast({ title: "Access revoked", description: `${target.name} can no longer act on your account.` });
        setTarget(null);
      },
      onError: e => toast({ title: "Could not revoke", description: apiErrorMessage(e, "The connection is still active."), variant: "destructive" }),
    });
  };

  const pending = (data?.operations ?? []).filter(o => o.status === "pending" && !isExpired(o.expiresAt));
  const history = (data?.operations ?? []).filter(o => !pending.includes(o));
  const visible = data && owner ? data : undefined;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8 sm:py-12">
      <header className="mb-10 grid gap-6 md:grid-cols-[1fr_auto] md:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">MCP &amp; integrations</p>
          <h1 className="mt-2 font-serif text-4xl font-bold tracking-tight sm:text-5xl">Connect your AI assistant</h1>
          <p className="mt-3 max-w-xl text-muted-foreground">
            Let your own AI assistant work on the Afro Auth projects, chatbots and USSD apps you pick. It sees only what you select, and every change or charge waits here for your yes.
          </p>
          <p className="mt-3 max-w-xl text-sm text-muted-foreground">
            Sign in to Afro AI and verify your email before granting access. Choose permissions and projects explicitly; disconnect at any time. Never share your password with an assistant.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching || !owner} data-testid="button-mcp-refresh">
          <RotateCw className={`mr-2 h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} /> Refresh
        </Button>
      </header>

      {isLoading && (
        <div className="space-y-4" data-testid="mcp-loading">
          <Skeleton className="h-28 w-full rounded-2xl" /><Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      )}

      {error && !visible && (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-6" role="alert">
          <p className="font-semibold">Could not load MCP connections.</p>
          <p className="mt-1 text-sm text-muted-foreground">{apiErrorMessage(error, "Please try again.")}</p>
          <Button className="mt-4" size="sm" onClick={() => refetch()}>Try again</Button>
        </div>
      )}

      {visible && (
        <div className="space-y-12">
          {(visible.resources.errors ?? []).length > 0 && (
            <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-4 text-sm" role="alert" data-testid="resource-errors">
              <p className="font-semibold">Some products could not be loaded. Project names below may be incomplete.</p>
              <ul className="mt-1 list-disc pl-5 text-muted-foreground">{visible.resources.errors!.map(e => <li key={e}>{e}</li>)}</ul>
            </div>
          )}
          <section aria-labelledby="pending-h">
            <div className="mb-4 flex items-baseline justify-between">
              <h2 id="pending-h" className="font-serif text-2xl font-semibold">Waiting for your decision</h2>
              <span className="font-mono text-sm text-muted-foreground">{pending.length}</span>
            </div>
            {pending.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                <ShieldCheck className="mx-auto h-8 w-8 text-primary/70" />
                <p className="mt-3 font-medium">Nothing waiting.</p>
                <p className="text-sm text-muted-foreground">When your assistant asks to change or buy something, it lands here first.</p>
              </div>
            ) : (
              <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-primary/30 bg-primary/[0.03]">
                {pending.map(o => <OperationRow key={o.id} op={o} />)}
              </ul>
            )}
          </section>

          <section aria-labelledby="conn-h">
            <h2 id="conn-h" className="mb-4 font-serif text-2xl font-semibold">Connected assistants</h2>
            {visible.connections.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border p-8 text-center">
                <Cable className="mx-auto h-8 w-8 text-muted-foreground" />
                <p className="mt-3 font-medium">No assistants connected.</p>
                <p className="text-sm text-muted-foreground">Use the setup below. You will choose exactly what it may touch before anything connects.</p>
              </div>
            ) : (
              <ul className="grid gap-4 md:grid-cols-2">
                {visible.connections.map(c => {
                  const st = connectionState(c);
                  const active = st.label === "Active";
                  return (
                    <li key={c.id} className={`rounded-2xl border bg-card p-5 ${active ? "border-border" : "border-border/60 opacity-75"}`} data-testid={`connection-${c.id}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{c.name}</p>
                          <p className={`text-xs font-semibold uppercase tracking-wider ${st.cls}`}>{st.label}</p>
                        </div>
                        {active && (
                          <Button variant="outline" size="sm" onClick={() => setTarget(c)} data-testid={`button-revoke-${c.id}`}>
                            <Unplug className="mr-1.5 h-3.5 w-3.5" /> Revoke
                          </Button>
                        )}
                      </div>
                      <dl className="mt-4 space-y-2 text-sm">
                        <div><dt className="text-xs text-muted-foreground">Permissions</dt>
                          <dd className="mt-1 flex flex-wrap gap-1">{c.scopes.length ? c.scopes.map(s => <code key={s} className="rounded bg-muted px-1.5 py-0.5 text-xs">{s}</code>) : <span className="text-muted-foreground">None</span>}</dd></div>
                        {MCP_PRODUCTS.map(p => (
                          <div key={p} className="flex justify-between gap-3"><dt className="text-muted-foreground">{PRODUCT_LABEL[p]}</dt>
                            <dd className="text-right">{c.resources[p].length ? c.resources[p].map(id => visible.resources[p].find(r => r.id === id)?.name ?? id).join(", ") : "None"}</dd></div>
                        ))}
                        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">May create new</dt>
                          <dd>{c.resources.create.length ? c.resources.create.map(p => PRODUCT_LABEL[p as keyof typeof PRODUCT_LABEL] ?? p).join(", ") : "Nothing"}</dd></div>
                        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{c.revoked ? "Was due to expire" : "Expires"}</dt>
                          <dd className="font-mono text-xs">{new Date(c.expiresAt).toLocaleString()}</dd></div>
                      </dl>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section aria-labelledby="setup-h" className="rounded-2xl border border-border bg-card p-6 sm:p-8">
            <h2 id="setup-h" className="font-serif text-2xl font-semibold">Connect AI assistant</h2>
            <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
              Afro AI runs a remote MCP server over Streamable HTTP and signs assistants in with OAuth. Add the address below to an assistant that supports remote MCP servers with OAuth. Compatibility with any given assistant is not verified until you test it.
            </p>
            <div className="mt-5">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground" htmlFor="mcp-endpoint">Server address</label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <input id="mcp-endpoint" readOnly value={visible.endpoint} onFocus={e => e.currentTarget.select()} className="min-w-0 flex-1 rounded-lg border border-border bg-muted/40 px-3 py-2 font-mono text-sm" data-testid="input-mcp-endpoint" />
                <Button onClick={copy} data-testid="button-copy-endpoint">{copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}{copied ? "Copied" : "Copy"}</Button>
              </div>
              {copyError && <p className="mt-2 text-sm text-destructive" role="alert">{copyError}</p>}
            </div>
            <ol className="mt-6 space-y-3 text-sm">
              <li><span className="mr-2 font-mono text-primary">01</span>Add the server to your assistant. For Claude Code:</li>
              <li><pre className="overflow-x-auto rounded-lg bg-muted/60 p-3 font-mono text-xs" data-testid="claude-example">{`claude mcp add --transport http afro-ai ${visible.endpoint}`}</pre></li>
              <li><span className="mr-2 font-mono text-primary">02</span>Sign in to Afro AI when prompted. On the consent page, pick each project and permission you allow. Nothing is preselected. Approve to return to your assistant, or deny to leave it disconnected.</li>
              <li><span className="mr-2 font-mono text-primary">03</span>Changes and purchases appear above for approval. Revoke at any time.</li>
            </ol>
          </section>

          {history.length > 0 && (
            <section aria-labelledby="hist-h">
              <h2 id="hist-h" className="mb-4 font-serif text-2xl font-semibold">Recent actions</h2>
              <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
                {history.map(o => <OperationRow key={o.id} op={o} />)}
              </ul>
            </section>
          )}
        </div>
      )}

      <AlertDialog open={!!target} onOpenChange={o => { if (!o) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {target?.name}?</AlertDialogTitle>
            <AlertDialogDescription>The assistant loses access immediately. Actions already approved are not undone. You can reconnect later with fresh consent.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep access</AlertDialogCancel>
            <AlertDialogAction onClick={e => { e.preventDefault(); doRevoke(); }} disabled={revoke.isPending} data-testid="button-confirm-revoke">
              {revoke.isPending ? "Revoking" : "Revoke access"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function OperationRow({ op }: { op: McpOperation }) {
  const expired = op.status === "pending" && isExpired(op.expiresAt);
  return (
    <li>
      <Link href={`/mcp/action/${encodeURIComponent(op.id)}`} className="flex items-center gap-4 px-5 py-4 transition-colors hover:bg-muted/40" data-testid={`link-operation-${op.id}`}>
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-sm font-semibold">{op.tool}</p>
          <p className="truncate text-sm text-muted-foreground">{op.impact}</p>
        </div>
        <StatusPill status={expired ? "expired" : op.status} />
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </Link>
    </li>
  );
}
