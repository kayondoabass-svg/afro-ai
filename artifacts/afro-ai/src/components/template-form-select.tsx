import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AlertTriangle, ClipboardList, RotateCw } from "lucide-react";

type OwnedForm = { id: number; name: string; isActive: boolean };

async function fetchForms(): Promise<OwnedForm[]> {
  const r = await fetch("/api/forms", { credentials: "include" });
  if (!r.ok) throw new Error(`Could not load your forms (${r.status}).`);
  const data: unknown = await r.json();
  if (!Array.isArray(data) || data.some(f => !f || typeof f !== "object" ||
    !Number.isSafeInteger(f.id) || f.id <= 0 || typeof f.name !== "string" || typeof f.isActive !== "boolean")) {
    throw new Error("The form list could not be read. Please retry.");
  }
  return data as OwnedForm[];
}

/**
 * Picks one of the signed-in user's active forms by name. The server still validates ownership on save.
 * An existing selection is never cleared silently, even if it is missing or inactive in the list.
 */
export function TemplateFormSelect({ userKey, value, onChange }: { userKey: string; value?: number; onChange: (id: number | undefined) => void }) {
  const q = useQuery({ queryKey: ["/api/forms", { owner: userKey || "anon" }], queryFn: fetchForms, enabled: !!userKey, staleTime: 30_000, retry: false });
  const id = "template-form-select";

  if (!userKey) {
    return (
      <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground" data-testid="text-forms-signin">
        Use “Sign in to save” above to connect a form and keep working on this website.
        {value ? <span className="block mt-1">This site is linked to a form that will be checked when you save.</span> : null}
      </div>
    );
  }
  if (q.isLoading) return <Skeleton className="h-9 w-full" data-testid="skeleton-forms" />;
  if (q.isError) {
    return (
      <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-xs flex items-center gap-2" data-testid="error-forms">
        <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
        <span className="flex-1">We could not load your forms.{value ? " Your current connection is kept." : ""}</span>
        <Button size="sm" variant="outline" onClick={() => q.refetch()} data-testid="button-retry-forms"><RotateCw className="w-3.5 h-3.5" /> Retry</Button>
      </div>
    );
  }
  const forms = q.data ?? [];
  const active = forms.filter(f => f.isActive);
  const current = value ? forms.find(f => f.id === value) : undefined;
  const unavailable = !!value && (!current || !current.isActive);

  if (!active.length && !value) {
    return (
      <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground flex items-start gap-2" data-testid="empty-forms">
        <ClipboardList className="w-4 h-4 text-primary shrink-0 mt-px" />
        <span>You have no active forms yet. <Link href="/forms" className="underline font-medium text-foreground" data-testid="link-create-form">Create one in Forms</Link>, then come back to connect it.</span>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="sr-only">Contact form</label>
      <select id={id} value={value ?? ""} onChange={e => onChange(e.target.value ? Number(e.target.value) : undefined)} data-testid="select-form"
        className="w-full h-9 rounded-md border border-input bg-background px-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <option value="">No form (visitors use the contact email)</option>
        {active.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        {unavailable && <option value={value}>{current ? `${current.name} (paused)` : "Previously connected form (unavailable)"}</option>}
      </select>
      {unavailable && (
        <p className="text-xs text-muted-foreground flex gap-1.5" data-testid="text-form-unavailable">
          <AlertTriangle className="w-3.5 h-3.5 text-primary shrink-0 mt-px" />
          {current ? "This form is paused. Turn it on in Forms or choose another." : "This form is not in your list. Choose another, or keep it and the server will check it on save."}
        </p>
      )}
    </div>
  );
}
