import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Attempt = { email: string; status: string; reason: string | null; messageId: string | null; createdAt: string };

/** Support view: did a customer's verification email go out, and what happened? */
export function FounderVerificationMail({ isFounder }: { isFounder: boolean }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useQuery<{ attempts: Attempt[] }>({
    queryKey: ["/api/founder/verification-emails", search],
    enabled: isFounder && open,
    queryFn: async () => (await apiRequest("GET", `/api/founder/verification-emails?search=${encodeURIComponent(search)}`)).json(),
  });
  if (!isFounder) return null;
  return (
    <section className="rounded-xl border bg-card p-4 space-y-3" aria-label="Verification emails">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Verification emails</h2>
        <Button size="sm" variant="outline" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide" : "Show"}</Button>
      </div>
      {open && <>
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by email address" aria-label="Search verification emails" />
        {q.isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
        {q.isError && <div className="text-sm text-destructive">Couldn't load email history. <Button size="sm" variant="ghost" onClick={() => q.refetch()}>Retry</Button></div>}
        {q.data && !q.data.attempts.length && <p className="text-sm text-muted-foreground">No attempts recorded. Only emails sent since this tracking was released appear here.</p>}
        <ul className="divide-y text-sm">
          {q.data?.attempts.map((a, i) => (
            <li key={i} className="py-2 flex flex-wrap justify-between gap-x-4">
              <span className="break-all">{a.email}</span>
              <span className="text-muted-foreground">{a.status}{a.reason ? ` (${a.reason})` : ""} · {new Date(a.createdAt).toLocaleString()}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">“delivered” means the mail provider received it, not that it reached the inbox.</p>
      </>}
    </section>
  );
}
