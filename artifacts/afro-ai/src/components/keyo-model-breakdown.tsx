import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { KEYO_COUNT_DISCLAIMER, KEYO_COUNTRY_THRESHOLD, type KeyoModelBreakdown } from "@shared/keyo-model-downloads";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Copy, Download, RefreshCw } from "lucide-react";

export const MODELS_KEY = ["/api/keyo-studio/admin/models"];

/** Values are allow-listed or numeric on the server; quoting keeps the sentences intact. */
export function breakdownCsv(data: KeyoModelBreakdown, generated = new Date()) {
  const line = (...cells: (string | number)[]) => cells.map(c => `"${String(c).replace(/"/g, '""')}"`).join(",");
  return [
    line("KEYO Studio Model Downloads Report"), line("Generated", generated.toISOString()), line("Counting since", data.trackingSince), line("Note", KEYO_COUNT_DISCLAIMER), "",
    line("model_id", "format", "channel", "os", "downloads_last_30d", "downloads_total"),
    ...data.rows.map(r => line(r.modelId, r.format, r.channel, r.os, r.last30, r.total)), "",
    line("country", "opted_in_downloads"), line("Note", `Only countries with at least ${KEYO_COUNTRY_THRESHOLD} are listed.`),
    ...data.countries.map(c => line(c.country, c.count)),
  ].join("\r\n") + "\r\n";
}

function totals(data: KeyoModelBreakdown, key: "modelId" | "format" | "channel" | "os") {
  const sums = new Map<string, number>();
  for (const row of data.rows) sums.set(row[key], (sums.get(row[key]) ?? 0) + row.total);
  return [...sums].sort((a, b) => b[1] - a[1]);
}

function summaryText(data: KeyoModelBreakdown) {
  const part = (title: string, key: Parameters<typeof totals>[1]) => `${title}: ${totals(data, key).map(([name, n]) => `${name} ${n}`).join(", ") || "none yet"}`;
  return ["KEYO Studio Model Downloads", `Counting since ${data.trackingSince.slice(0, 10)}. Opted-in downloads: ${data.total}.`,
    part("Models", "modelId"), part("Formats", "format"), part("Channels", "channel"), part("Systems", "os"), KEYO_COUNT_DISCLAIMER].join("\n");
}

export function ModelBreakdown({ enabled }: { enabled: boolean }) {
  const query = useQuery<KeyoModelBreakdown>({
    queryKey: MODELS_KEY, enabled, retry: false, staleTime: 60_000,
    queryFn: async () => (await apiRequest("GET", "/api/keyo-studio/admin/models")).json(),
  });
  const [notice, setNotice] = useState("");
  const data = query.data?.rows ? query.data : null;
  const exportCsv = () => {
    const url = URL.createObjectURL(new Blob([breakdownCsv(data!)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url; link.download = `keyo-model-downloads-${new Date().toISOString().slice(0, 10)}.csv`; link.click();
    URL.revokeObjectURL(url);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(summaryText(data!)); setNotice("Summary copied."); }
    catch { setNotice("Copy was blocked. Use Export CSV instead."); }
  };
  return <Card className="mb-6 border-border/70">
    <CardHeader className="pb-3"><CardTitle className="text-base">Model download breakdown</CardTitle><CardDescription>{KEYO_COUNT_DISCLAIMER}</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      {query.isPending ? <div className="h-24 animate-pulse rounded-lg bg-muted" aria-label="Loading model downloads" />
        : !data ? <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground"><span>Model counts could not be loaded. This is not a zero result.</span><Button variant="outline" size="sm" className="min-h-11" onClick={() => query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button></div>
        : <>
          <div className="rounded-lg bg-muted/45 p-4">
            <p className="font-mono text-3xl font-semibold tabular-nums">{data.total.toLocaleString()}</p>
            <p className="text-xs text-muted-foreground">opted-in model downloads since {new Date(data.trackingSince).toLocaleDateString()}. Imported local models are never counted.</p>
          </div>
          {data.rows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground"><tr>{["Model", "Format", "Channel", "OS", "30d", "Total"].map(h => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}</tr></thead>
            <tbody>{data.rows.map(r => <tr key={`${r.modelId}-${r.channel}-${r.os}`} className="border-t border-border/60">{[r.modelId, r.format, r.channel, r.os, r.last30, r.total].map((value, i) => <td key={i} className="py-2 pr-3">{value}</td>)}</tr>)}</tbody>
          </table></div> : <p className="text-sm text-muted-foreground">No one has shared a download count yet.</p>}
          <p className="text-xs text-muted-foreground">Pinned catalogue models are all Safetensors (unquantized) today. No GGUF model is pinned, so GGUF files people add themselves are not counted.</p>
          <div className="border-t border-border/60 pt-3 text-sm">
            <p className="font-medium">Country (separate opt-in)</p>
            {data.countries.length ? <p className="mt-1">{data.countries.map(c => `${c.country}: ${c.count}`).join(" · ")}</p> : <p className="mt-1 text-muted-foreground">Nothing to show.</p>}
            <p className="mt-1 text-xs text-muted-foreground">A country appears only after {KEYO_COUNTRY_THRESHOLD} shared downloads. This is not regional market share.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button className="min-h-11" onClick={exportCsv}><Download className="mr-2 h-4 w-4" />Export CSV</Button>
            <Button variant="outline" className="min-h-11" onClick={copy}><Copy className="mr-2 h-4 w-4" />Copy summary</Button>
            <span role="status" className="text-xs text-muted-foreground">{notice}</span>
          </div>
        </>}
    </CardContent>
  </Card>;
}
