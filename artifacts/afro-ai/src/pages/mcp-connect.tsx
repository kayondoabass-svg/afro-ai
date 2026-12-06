import { useState } from "react";
import { useSearch, Link } from "wouter";
import { useGetMcpConsent, useDecideMcpConsent, getGetMcpConsentQueryKey } from "@workspace/api-client-react";
import type { McpSelectionCreateItem } from "@workspace/api-client-react";
import { AlertTriangle, Globe2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import {
  MCP_PRODUCTS, PRODUCT_LABEL, apiErrorMessage, apiErrorStatus, callbackHost, describeScope,
  emptySelection, isExpired, isFounderScope, ownerKey, safeCallbackUrl, useMcpOwnerReset, type McpProduct,
} from "@/lib/mcp";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function navigateExternal(url: string) { window.location.assign(url); }

export default function McpConnectPage() {
  const search = useSearch();
  const raw = new URLSearchParams(search).get("request") ?? "";
  const id = UUID.test(raw) ? raw : "";
  const { user } = useAuth();
  const owner = ownerKey(user);
  useMcpOwnerReset(owner);
  const { data, isLoading, error, refetch } = useGetMcpConsent(id, {
    query: { queryKey: [...getGetMcpConsentQueryKey(id), { owner }], enabled: !!id && !!owner, retry: false },
  });
  const decide = useDecideMcpConsent();
  const [scopes, setScopes] = useState<string[]>([]);
  const [sel, setSel] = useState(emptySelection);
  const [err, setErr] = useState("");

  const toggle = <T,>(list: T[], v: T) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

  const submit = (approve: boolean) => {
    if (!data) return;
    setErr("");
    decide.mutate({ id: data.id, data: approve ? { approve, scopes, resources: sel } : { approve: false, scopes: [], resources: emptySelection() } }, {
      onSuccess: res => {
        const url = safeCallbackUrl(res?.redirectUrl);
        if (!url) { setErr("The server returned an unsafe callback address, so Afro AI did not follow it. Nothing else happened in your browser."); return; }
        navigateExternal(url);
      },
      onError: e => setErr(apiErrorMessage(e, "Your decision was not saved.")),
    });
  };

  const shell = (children: React.ReactNode) => (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:py-14">{children}</div>
  );

  if (!id) return shell(<Problem title="This consent link is incomplete." body="Start the connection again from your AI assistant." />);
  if (isLoading) return shell(<div className="space-y-4" data-testid="consent-loading"><Skeleton className="h-10 w-2/3" /><Skeleton className="h-48 w-full rounded-2xl" /></div>);
  if (error || !data) {
    const st = apiErrorStatus(error);
    return shell(<Problem title={st === 410 ? "This request has expired." : st === 404 ? "Request not found." : "Could not load this request."}
      body={apiErrorMessage(error, "Please try again.")} onRetry={st && st < 500 ? undefined : () => refetch()} />);
  }
  if (isExpired(data.expiresAt)) return shell(<Problem title="This request has expired." body="For your safety consent links are short-lived. Ask your assistant to connect again." />);

  const outages = (data.resources.errors ?? []).filter(Boolean);
  const isProductChat = data.clientName === "Afro AI Chat";
  const ownerLabel = user?.email || [user?.firstName, user?.lastName].filter(Boolean).join(" ") || "Signed-in Afro AI account";
  const host = callbackHost(data.redirectUri);
  const anyResource = MCP_PRODUCTS.some(p => sel[p].length) || sel.create.length > 0 || scopes.some(isFounderScope);

  return shell(
    <>
      <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">Connection request</p>
      <h1 className="mt-2 font-serif text-3xl font-bold tracking-tight sm:text-4xl">
        {isProductChat ? "Choose what this chat can access" : <><span data-testid="text-client-name">{data.clientName}</span> wants to work on your account.</>}
      </h1>
      <p className="mt-3 text-muted-foreground">
        {isProductChat
          ? "Nothing is selected. Choose only the permissions and projects you need. Every change and charge will still ask you first."
          : "Nothing is selected. Tick only what this assistant needs. Every change and charge will still ask you first."}
      </p>

      <div className="mt-5 rounded-xl border border-border bg-muted/30 p-4 text-sm" data-testid="consent-owner-account">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Afro AI account granting access</p>
        <p className="mt-1 break-words font-medium" data-testid="text-consent-owner">{ownerLabel}</p>
        <p className="mt-1 text-muted-foreground">Only projects owned by this account can be selected. If this isn’t your owner account, deny and sign in to the correct Afro AI account before connecting again.</p>
      </div>

      <div className="mt-6 flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm">
        <Globe2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <p>{isProductChat
          ? "After you allow your selections, this window closes and returns you to the same Afro AI chat."
          : <>After you decide, your browser returns to <strong className="font-mono" data-testid="text-callback-host">{host}</strong>. Continue only if you started this from an assistant you trust at that address.</>}</p>
      </div>

      {outages.length > 0 && (
        <div className="mt-4 rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm" role="alert" data-testid="resource-errors">
          <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-destructive" />Some products could not be loaded</p>
          <p className="mt-1 text-muted-foreground">An empty list below may be incomplete, not proof you have nothing. You can deny and retry later.</p>
          <ul className="mt-2 list-disc pl-5">{outages.map(e => <li key={e}>{e}</li>)}</ul>
        </div>
      )}

      <section className="mt-8">
        <h2 className="font-serif text-xl font-semibold">Permissions</h2>
        <ul className="mt-3 space-y-2">
          {data.scopes.map(s => {
            const d = describeScope(s);
            return (
              <li key={s}>
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 hover:bg-muted/30">
                  <Checkbox checked={scopes.includes(s)} onCheckedChange={() => setScopes(v => toggle(v, s))} aria-label={`Allow ${s}`} data-testid={`check-scope-${s}`} />
                  <span><span className="text-sm font-semibold">{d.label}</span><code className="ml-2 text-xs text-muted-foreground">{s}</code><span className="ml-2 text-[10px] uppercase tracking-wider text-muted-foreground">{d.risk}</span>
                    <span className="block text-sm text-muted-foreground">{d.detail}</span></span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>

      {MCP_PRODUCTS.map((p: McpProduct) => (
        <section key={p} className="mt-8">
          <h2 className="font-serif text-xl font-semibold">{PRODUCT_LABEL[p]}</h2>
          {data.resources[p].length === 0 ? <p className="mt-2 text-sm text-muted-foreground">{outages.length ? "None listed. This product may be unavailable right now." : "You have none yet."}</p> : (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2">
              {data.resources[p].map(r => (
                <li key={r.id}><label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 hover:bg-muted/30">
                  <Checkbox checked={sel[p].includes(r.id)} onCheckedChange={() => setSel(s => ({ ...s, [p]: toggle(s[p], r.id) }))} aria-label={`Allow ${r.name}`} data-testid={`check-${p}-${r.id}`} />
                  <span className="truncate text-sm">{r.name}</span></label></li>
              ))}
            </ul>
          )}
        </section>
      ))}

      {data.resources.create.length > 0 && (
        <section className="mt-8">
          <h2 className="font-serif text-xl font-semibold">Create new</h2>
          <p className="mt-1 text-sm text-muted-foreground">This lets the assistant ask to create new items of the ticked types. Each creation is a separate action you approve. Only the exact items created through those approved actions become available to it. Projects you create yourself, now or later, are never shared automatically.</p>
          <ul className="mt-3 space-y-2">
            {data.resources.create.map(c => (
              <li key={c}><label className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-3 hover:bg-muted/30">
                <Checkbox checked={sel.create.includes(c as McpSelectionCreateItem)} onCheckedChange={() => setSel(s => ({ ...s, create: toggle(s.create, c as McpSelectionCreateItem) }))} aria-label={`Allow creating ${c}`} data-testid={`check-create-${c}`} />
                <span className="text-sm">May request new {PRODUCT_LABEL[c as McpProduct] ?? c}, each approved by you</span></label></li>
            ))}
          </ul>
        </section>
      )}

      <p className="mt-8 font-mono text-xs text-muted-foreground">Request expires {new Date(data.expiresAt).toLocaleString()}</p>
      {err && <div className="mt-4 flex gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3 text-sm" role="alert"><AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />{err}</div>}

      <div className="sticky bottom-0 mt-6 flex flex-col-reverse gap-2 border-t border-border bg-background/95 py-4 backdrop-blur sm:flex-row sm:justify-end">
        <Button variant="outline" onClick={() => submit(false)} disabled={decide.isPending} data-testid="button-deny-consent">Deny</Button>
        <Button onClick={() => submit(true)} disabled={decide.isPending || scopes.length === 0 || !anyResource} data-testid="button-approve-consent">
          <ShieldCheck className="mr-2 h-4 w-4" />{decide.isPending ? "Saving" : isProductChat ? "Allow selected access and return" : "Allow selected access"}
        </Button>
      </div>
      {(scopes.length === 0 || !anyResource) && <p className="text-right text-xs text-muted-foreground">Select at least one permission and one resource to allow.</p>}
    </>,
  );
}

function Problem({ title, body, onRetry }: { title: string; body: string; onRetry?: () => void }) {
  return (
    <div className="rounded-2xl border border-destructive/30 bg-destructive/5 p-8" role="alert">
      <h1 className="font-serif text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{body}</p>
      <div className="mt-5 flex gap-2">
        {onRetry && <Button size="sm" onClick={onRetry}>Try again</Button>}
        <Link href="/mcp" className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm">Assistant access</Link>
      </div>
    </div>
  );
}
