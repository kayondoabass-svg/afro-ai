import { useState } from "react";
import type { SiteManifest } from "@shared/site-harness/catalog";
import { applySiteCommand } from "@shared/site-harness/commands";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function TemplateCommandBar({ manifest, onChange }: { manifest: SiteManifest; onChange(value: SiteManifest): void }) {
  const [command, setCommand] = useState(""), [status, setStatus] = useState("");
  return <form className="space-y-2 rounded-xl border border-border p-3" onSubmit={event => {
    event.preventDefault();
    try { const result = applySiteCommand(manifest, command); onChange(result.manifest); setStatus(result.message); setCommand(""); }
    catch { setStatus("Use a supported command, for example: palette ocean, font serif, add blog, move blog up, or headline Your headline."); }
  }}>
    <label htmlFor="local-command" className="text-sm font-medium">Local edit command</label>
    <div className="flex gap-2"><Input id="local-command" value={command} maxLength={500} placeholder="palette ocean" onChange={event => setCommand(event.target.value)} /><Button type="submit" variant="outline" disabled={!command.trim()}>Apply</Button></div>
    <p className="text-xs text-muted-foreground">Exact supported commands only. No AI or API credit required.</p>
    {status && <p className="text-xs" role="status">{status}</p>}
  </form>;
}
