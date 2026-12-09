import { useEffect, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { KeyRound, Plus, Trash2, Lock, Folder, Globe, Terminal, ShieldCheck } from "lucide-react";
import { ProjectSecretBox } from "@/components/project-secret-box";
import type { Project } from "@shared/schema";

export default function AppSecretsPage() {
  const { toast } = useToast();
  const search = useSearch();
  const [, navigate] = useLocation();

  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const { data: apps = [] } = useQuery<any[]>({ queryKey: ["/api/published-apps"] });

  // Scope values: "project:<id>", "app:<id>", or "global"
  const [scope, setScope] = useState<string>("");
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(search);
    const pid = params.get("projectId");
    const aid = params.get("appId");
    if (pid && /^\d+$/.test(pid)) {
      setScope(`project:${pid}`);
      return;
    }
    if (aid && /^\d+$/.test(aid)) {
      setScope(`app:${aid}`);
      return;
    }
    if (!scope) {
      if (projects.length > 0) setScope(`project:${projects[0].id}`);
      else if (apps.length > 0) setScope(`app:${apps[0].id}`);
      else setScope("global");
    }
  }, [search, projects, apps, scope]);

  const isProjectScope = scope.startsWith("project:");
  const activeProjectId = isProjectScope ? parseInt(scope.slice("project:".length), 10) : null;
  const activeProject = activeProjectId ? projects.find((p) => p.id === activeProjectId) : undefined;

  const isAppScope = scope.startsWith("app:");
  const appIdParam = isAppScope ? scope.slice("app:".length) : "global";

  const { data: secrets = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/secrets", appIdParam],
    queryFn: () => fetch(`/api/secrets?appId=${appIdParam}`, { credentials: "include" }).then((r) => r.json()),
    enabled: !isProjectScope && Boolean(scope),
  });

  const createMutation = useMutation({
    mutationFn: (data: { key: string; value: string; appId?: number | null }) =>
      apiRequest("POST", "/api/secrets", data).then((r) => r.json()),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["/api/secrets"] });
      setNewKey("");
      setNewValue("");
      toast({ title: "Secret encrypted & saved", description: `${vars.key} is encrypted at rest.` });
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiRequest("DELETE", `/api/secrets/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/secrets"] });
      toast({ title: "Secret deleted" });
    },
  });

  const handleAdd = () => {
    if (!newKey.trim() || !newValue.trim()) {
      toast({ title: "Both key and value are required", variant: "destructive" });
      return;
    }
    const appId = isAppScope ? parseInt(appIdParam, 10) : null;
    createMutation.mutate({ key: newKey.trim().toUpperCase().replace(/\s+/g, "_"), value: newValue.trim(), appId });
  };

  return (
    <div className="p-6 space-y-6 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <KeyRound className="w-6 h-6 text-primary" /> Project & App Secret Box
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Isolated AES-256-GCM vaults per project or published app. Values are encrypted at rest and never returned in plaintext.
          </p>
        </div>
        {activeProjectId && (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => navigate(`/shell?projectId=${activeProjectId}`)}
            data-testid="button-open-project-shell-from-secrets"
          >
            <Terminal className="w-4 h-4" /> Open Project Shell
          </Button>
        )}
      </div>

      {/* Scope Selector */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium flex items-center gap-2">
            <Folder className="w-4 h-4" /> Project / App Vault
          </CardTitle>
          <CardDescription>
            Choose a specific project (recommended — uses a unique per-project DEK) or a published app.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger className="w-full sm:w-80" data-testid="select-app-scope">
              <SelectValue placeholder="Select project or app" />
            </SelectTrigger>
            <SelectContent>
              {projects.map((p) => (
                <SelectItem key={`project:${p.id}`} value={`project:${p.id}`}>
                  Project: {p.name}
                </SelectItem>
              ))}
              {apps.map((app: any) => (
                <SelectItem key={`app:${app.id}`} value={`app:${app.id}`}>
                  Published App: {app.title}
                </SelectItem>
              ))}
              <SelectItem value="global">Account Global (legacy fallback)</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {isProjectScope && activeProjectId ? (
        <Card>
          <CardContent className="p-6">
            <ProjectSecretBox projectId={activeProjectId} projectName={activeProject?.name} />
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Plus className="w-4 h-4 text-primary" /> Add Secret
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex gap-3 flex-wrap">
                <div className="flex-1 min-w-40">
                  <Label className="text-xs mb-1 block">Key</Label>
                  <Input
                    placeholder="e.g. API_KEY"
                    value={newKey}
                    onChange={(e) => setNewKey(e.target.value.toUpperCase().replace(/\s+/g, "_"))}
                    className="font-mono text-sm"
                    data-testid="input-secret-key"
                  />
                </div>
                <div className="flex-1 min-w-40">
                  <Label className="text-xs mb-1 block">Value</Label>
                  <Input
                    placeholder="Enter secret value"
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    type="password"
                    className="font-mono text-sm"
                    data-testid="input-secret-value"
                  />
                </div>
                <div className="flex items-end">
                  <Button onClick={handleAdd} disabled={createMutation.isPending} data-testid="button-add-secret">
                    <Plus className="w-4 h-4 mr-1" />
                    {createMutation.isPending ? "Saving..." : "Save"}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Lock className="w-4 h-4" /> Stored Secrets
                <Badge variant="secondary">{Array.isArray(secrets) ? secrets.length : 0}</Badge>
                <Badge variant="outline" className="text-[11px] font-mono gap-1 ml-auto">
                  <ShieldCheck className="w-3 h-3 text-emerald-500" /> AES-256-GCM Masked
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <div className="space-y-2">
                  {Array.from({ length: 3 }).map((_, i) => (
                    <Skeleton key={i} className="h-12 w-full" />
                  ))}
                </div>
              ) : !Array.isArray(secrets) || secrets.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">
                  <KeyRound className="w-10 h-10 mx-auto mb-2 opacity-20" />
                  <p className="text-sm">No secrets stored in this scope yet.</p>
                  <p className="text-xs">Select a project above for an isolated per-project vault.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {secrets.map((secret: any) => (
                    <div
                      key={secret.id}
                      className="flex items-center gap-3 p-3 rounded-lg bg-muted/30 border font-mono text-sm"
                      data-testid={`row-secret-${secret.id}`}
                    >
                      <KeyRound className="w-4 h-4 text-amber-500 flex-shrink-0" />
                      <span className="font-semibold text-primary w-48 truncate">{secret.key}</span>
                      <span className="flex-1 text-muted-foreground truncate">
                        {secret.maskedValue || "••••••••••••"}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="w-7 h-7 text-red-500 hover:text-red-600 flex-shrink-0"
                        onClick={() => deleteMutation.mutate(secret.id)}
                        data-testid={`button-delete-secret-${secret.id}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
