import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { KeyRound, Plus, Trash2, ShieldCheck, Lock, Eye, EyeOff } from "lucide-react";

interface ProjectSecretItem {
  id: number;
  key: string;
  maskedValue: string;
  encrypted: boolean;
  updatedAt: string;
}

interface ProjectSecretsResponse {
  projectId: number;
  projectName?: string;
  vaultInitialized: boolean;
  secrets: ProjectSecretItem[];
}

export function ProjectSecretBox({ projectId, projectName }: { projectId: number; projectName?: string }) {
  const { toast } = useToast();
  const [keyName, setKeyName] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [showSecretValue, setShowSecretValue] = useState(false);

  const { data, isLoading, error } = useQuery<ProjectSecretsResponse>({
    queryKey: ["/api/projects", projectId, "secrets"],
    queryFn: async () => {
      const res = await fetch(`/api/projects/${projectId}/secrets`, { credentials: "include" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || "Failed to load project secrets");
      }
      return res.json();
    },
    enabled: Number.isInteger(projectId) && projectId > 0,
  });

  const saveMutation = useMutation({
    mutationFn: async (payload: { key: string; value: string }) => {
      const res = await apiRequest("POST", `/api/projects/${projectId}/secrets`, payload);
      return res.json();
    },
    onSuccess: (_data, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "secrets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/secrets"] });
      setKeyName("");
      setSecretValue("");
      setShowSecretValue(false);
      toast({
        title: "Secret encrypted & saved",
        description: `${vars.key} is encrypted with this project's isolated AES-256-GCM key.`,
      });
    },
    onError: (e: any) => toast({ title: "Could not save secret", description: e.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (secretId: number) => apiRequest("DELETE", `/api/projects/${projectId}/secrets/${secretId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/projects", projectId, "secrets"] });
      queryClient.invalidateQueries({ queryKey: ["/api/secrets"] });
      toast({ title: "Secret removed" });
    },
    onError: (e: any) => toast({ title: "Could not delete secret", description: e.message, variant: "destructive" }),
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanKey = keyName.trim().toUpperCase().replace(/\s+/g, "_");
    if (!cleanKey || !secretValue.trim()) {
      toast({ title: "Key and value are required", variant: "destructive" });
      return;
    }
    saveMutation.mutate({ key: cleanKey, value: secretValue.trim() });
  };

  const secrets = data?.secrets ?? [];

  return (
    <div className="space-y-4" data-testid={`project-secret-box-${projectId}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-500" />
          <span className="text-sm font-medium">
            {projectName || data?.projectName || `Project #${projectId}`} Vault
          </span>
        </div>
        <Badge variant="outline" className="text-[11px] font-mono gap-1">
          <Lock className="w-3 h-3" /> AES-256-GCM • Isolated DEK
        </Badge>
      </div>

      <p className="text-xs text-muted-foreground">
        Secrets saved here are encrypted with a unique key dedicated to this project only and are never returned in plaintext to the browser. Saving an existing key updates its value.
      </p>

      <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
        <div>
          <Label className="text-xs mb-1 block">Key name</Label>
          <Input
            placeholder="e.g. STRIPE_SECRET_KEY"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value.toUpperCase().replace(/\s+/g, "_"))}
            className="font-mono text-xs"
            data-testid="input-project-secret-key"
          />
        </div>
        <div>
          <Label className="text-xs mb-1 block">Secret value</Label>
          <div className="relative">
            <Input
              type={showSecretValue ? "text" : "password"}
              placeholder="Paste secret value"
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              className="font-mono text-xs pr-9"
              data-testid="input-project-secret-value"
            />
            <button
              type="button"
              onClick={() => setShowSecretValue((prev) => !prev)}
              aria-label={showSecretValue ? "Hide secret value" : "Show secret value"}
              aria-pressed={showSecretValue}
              data-testid="button-toggle-secret-visibility"
              className="absolute inset-y-0 right-0 flex items-center justify-center w-9 text-muted-foreground hover:text-foreground transition-colors rounded-r-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {showSecretValue ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>
        <Button type="submit" size="sm" disabled={saveMutation.isPending} data-testid="button-save-project-secret">
          <Plus className="w-3.5 h-3.5 mr-1" />
          {saveMutation.isPending ? "Saving..." : "Save"}
        </Button>
      </form>

      {error ? (
        <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-md p-2.5">
          {(error as Error).message}
        </div>
      ) : isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      ) : secrets.length === 0 ? (
        <div className="text-center py-6 border rounded-md bg-muted/20 text-muted-foreground">
          <KeyRound className="w-7 h-7 mx-auto mb-1.5 opacity-30" />
          <p className="text-xs">No secrets stored in this project vault yet.</p>
        </div>
      ) : (
        <div className="space-y-1.5">
          {secrets.map((sec) => (
            <div
              key={sec.id}
              className="flex items-center justify-between gap-3 px-3 py-2 rounded-md border bg-muted/30 font-mono text-xs"
              data-testid={`project-secret-row-${sec.key}`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <KeyRound className="w-3.5 h-3.5 text-amber-500 flex-shrink-0" />
                <span className="font-semibold text-primary truncate">{sec.key}</span>
                <span className="text-muted-foreground">{sec.maskedValue}</span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="w-7 h-7 text-muted-foreground hover:text-destructive flex-shrink-0"
                onClick={() => deleteMutation.mutate(sec.id)}
                disabled={deleteMutation.isPending}
                data-testid={`button-delete-project-secret-${sec.key}`}
                title="Delete secret"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
