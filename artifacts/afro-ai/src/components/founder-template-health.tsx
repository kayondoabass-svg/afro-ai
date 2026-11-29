import { useGetTemplateHarnessDiagnostics } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";

export function FounderTemplateHealth({ isFounder }: { isFounder: boolean }) {
  const query = useGetTemplateHarnessDiagnostics({ query: { enabled: isFounder, retry: false, refetchInterval: 30_000 } });
  if (!isFounder) return null;
  const data = query.data;
  return <section className="rounded-xl border bg-card p-4 space-y-3" aria-labelledby="template-health-title">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="template-health-title" className="font-semibold">No-model builder and custom generation</h2>
      <Button size="sm" variant="outline" onClick={() => query.refetch()} disabled={query.isFetching}>Refresh status</Button>
    </div>
    {query.isPending ? <p className="text-sm">Loading diagnostics…</p> : query.isError || !data ? <p className="text-sm text-destructive">Diagnostics unavailable. No successful status is assumed.</p> : <>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-sm">
        {Object.entries(data.templates.counts).map(([name, value]) => <div className="rounded-lg border p-3" key={name}><span className="capitalize text-muted-foreground">{name}</span><strong className="block text-lg">{value}</strong></div>)}
        <div className="rounded-lg border p-3"><span className="text-muted-foreground">Template model requests</span><strong className="block text-lg">{data.templates.modelRequests}</strong></div>
      </div>
      <p className="text-xs text-muted-foreground">{data.templates.scope} Started {new Date(data.templates.startedAt).toLocaleString()}.</p>
      <div className="flex flex-wrap gap-2 text-xs">{data.providers.map(provider => <div key={provider.provider} className="rounded border px-3 py-2"><strong className="capitalize">{provider.provider}</strong>: {provider.state}{provider.reason ? ` (${provider.reason})` : ""}{provider.retryAfterSeconds > 0 ? ` · retry after ${provider.retryAfterSeconds}s` : ""}</div>)}</div>
      <p className="text-xs text-muted-foreground">Backoff applies to budget-bounded generation only. “Not blocked” is not proof of available credit or a live connectivity check. Other chat paths retain their existing policy.</p>
    </>}
  </section>;
}
