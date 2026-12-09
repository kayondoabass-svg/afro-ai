import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Terminal as TerminalIcon, KeyRound, Folder, ArrowRight } from "lucide-react";
import { ProjectShellPanel } from "@/components/project-shell-panel";
import type { Project } from "@shared/schema";

export default function ShellPage() {
  const search = useSearch();
  const [, navigate] = useLocation();
  const { data: projects = [] } = useQuery<Project[]>({ queryKey: ["/api/projects"] });
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");

  useEffect(() => {
    const params = new URLSearchParams(search);
    const pid = params.get("projectId");
    if (pid && /^\d+$/.test(pid)) {
      setSelectedProjectId(pid);
      return;
    }
    if (!selectedProjectId && projects.length > 0) {
      setSelectedProjectId(String(projects[0].id));
    }
  }, [search, projects, selectedProjectId]);

  const activeProject = projects.find((p) => String(p.id) === selectedProjectId) || projects[0];

  return (
    <div className="p-6 space-y-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <TerminalIcon className="w-6 h-6 text-emerald-500" /> Project Shell
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Isolated per-project container terminal bound strictly to your selected project's workspace and Secret Box.
          </p>
        </div>
        {activeProject && (
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => navigate(`/secrets?projectId=${activeProject.id}`)}
            data-testid="button-open-project-secrets-from-shell"
          >
            <KeyRound className="w-4 h-4" /> Project Secret Box
          </Button>
        )}
      </div>

      {projects.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center space-y-3">
            <Folder className="w-10 h-10 mx-auto text-muted-foreground opacity-40" />
            <p className="text-sm font-medium">No projects found yet</p>
            <p className="text-xs text-muted-foreground">
              Create a project first to open its isolated container shell.
            </p>
            <Button variant="outline" size="sm" onClick={() => navigate("/dashboard")}>
              Go to Projects <ArrowRight className="w-3.5 h-3.5 ml-1" />
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium flex items-center gap-2">
                <Folder className="w-4 h-4" /> Select Project Workspace
              </CardTitle>
              <CardDescription>
                Switching projects automatically disconnects the current session and opens a fresh sandbox for the selected project.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Select value={String(activeProject?.id || "")} onValueChange={setSelectedProjectId}>
                <SelectTrigger className="w-full sm:w-80" data-testid="select-shell-project">
                  <SelectValue placeholder="Choose a project" />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={String(p.id)}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </CardContent>
          </Card>

          {activeProject && (
            <Card>
              <CardContent className="p-6">
                <ProjectShellPanel projectId={activeProject.id} projectName={activeProject.name} />
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
