import { useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { KeyoOps, KeyoReleaseAsset, KeyoReleaseRow } from "@shared/keyo-ops";
import type { KeyoDownloadAnalytics } from "@shared/keyo-downloads";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ArrowDownToLine, Check, Copy, Loader2, MailPlus, RefreshCw, Send, Server, ShieldCheck, Users, X } from "lucide-react";

export type InviteRow = {
  email: string; createdAt: string;
  emailStatus?: string | null; emailSentAt?: string | null; lastSeenAt?: string | null; active?: boolean;
};

const day = (value: string) => new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const isDesktop = (asset: KeyoReleaseAsset) => /(setup\.exe|\.dmg|\.AppImage|-(win32|linux|darwin)-[a-z0-9]+\.(zip|tar\.gz))$/.test(asset.name);
const isInstaller = (asset: KeyoReleaseAsset) => /(setup\.exe|\.dmg|\.AppImage)$/.test(asset.name);

function CopyHash({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setState("copied"); }
    catch { setState("failed"); }
  };
  return <div className="flex flex-col items-end gap-1">
    <Button type="button" variant="outline" size="sm" className="min-h-11 shrink-0 gap-1.5" onClick={copy} aria-label={`Copy SHA-256 for ${label}`}>
      {state === "copied" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{state === "copied" ? "Copied" : "SHA-256"}
    </Button>
    {state === "failed" && <span role="alert" className="break-all font-mono text-[10px]">Copy blocked. {value}</span>}
  </div>;
}

function Retry({ query, what }: { query: UseQueryResult<KeyoOps>; what: string }) {
  return <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
    <span>{what} could not be loaded.</span>
    <Button variant="outline" size="sm" className="min-h-11" disabled={query.isFetching} onClick={() => query.refetch()}><RefreshCw className="mr-2 h-4 w-4" />Retry</Button>
  </div>;
}

export function ReleaseCard({ query, sourceHref, sourceBytes, sourceSha, sourceVersion }: { query: UseQueryResult<KeyoOps>; sourceHref: string | null; sourceBytes: string; sourceSha?: string; sourceVersion?: string }) {
  const releases = query.data?.releases;
  const current = releases?.status === "available" ? releases.current : null;
  return <Card className="overflow-hidden border-primary/20">
    <div className="h-1 bg-primary" />
    <CardContent className="space-y-4 p-5 md:p-6">
      <div>
        <Badge className="rounded-md font-mono text-[11px] uppercase">Developer alpha</Badge>
        <h2 className="mt-3 text-xl font-semibold tracking-tight">Desktop installers {query.data && <span className="font-mono text-primary">v{query.data.currentVersion}</span>}</h2>
        <p className="mt-1 text-sm text-muted-foreground">Unsigned builds. Check the SHA-256 before running a download.</p>
      </div>
      {query.isPending ? <div className="h-28 animate-pulse rounded-lg bg-muted" aria-label="Loading release files" />
        : !current ? <Retry query={query} what="Installer files and checksums" />
        : <ul className="divide-y divide-border/60">{current.assets.filter(isInstaller).map(asset => <li key={asset.name} className="flex items-center justify-between gap-3 py-2">
          <a href={asset.url} className="flex min-h-11 min-w-0 items-center gap-2 text-sm hover:underline"><ArrowDownToLine className="h-4 w-4 shrink-0 text-primary" /><span className="min-w-0 break-all">{asset.name.replace(`KEYO-Studio-${current.version}-`, "")}<span className="ml-2 text-xs text-muted-foreground">{size(asset.bytes)}</span></span></a>
          {asset.sha256 ? <CopyHash label={asset.name} value={asset.sha256} /> : <span className="text-xs text-muted-foreground">No checksum reported</span>}
        </li>)}</ul>}
      <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-3">
        {sourceHref ? <a href={sourceHref} download className="flex min-h-11 items-center gap-1.5 text-sm hover:underline">Source archive <span className="font-mono">v{sourceVersion || "—"}</span> ({sourceBytes})</a> : <span className="text-sm text-muted-foreground">Source archive <span className="font-mono">v{sourceVersion || "—"}</span> not listed</span>}
        {sourceSha && <CopyHash label="source archive" value={sourceSha} />}
      </div>
    </CardContent>
  </Card>;
}

const TREND_LABELS = { platform: "Downloads from Afro AI", "github-link": "Clicks to GitHub files", "hugging-face-link": "Clicks to Hugging Face files", "page-view": "Views of the KEYO page" } as const;

export function DownloadTrends({ analytics }: { analytics: KeyoDownloadAnalytics }) {
  const number = (value: number | null) => value === null ? "—" : value.toLocaleString();
  return <Card className="mb-6 border-border/70">
    <CardHeader className="pb-3"><CardTitle className="text-base">7 and 30 day trend</CardTitle><CardDescription>Each row is a separate measure. Do not add them together. Days are counted in UTC and include today.</CardDescription></CardHeader>
    <CardContent>
      {!analytics.trends ? <p className="text-sm text-muted-foreground">Trend data is unavailable. This is not a zero result.</p> : <>
        <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-sm">
          <thead className="text-left text-xs uppercase tracking-wider text-muted-foreground"><tr>{["Measure", "Last 7d", "Previous 7d", "Last 30d", "Previous 30d"].map(h => <th key={h} scope="col" className="py-2 pr-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody>{analytics.trends.map(row => <tr key={row.source} className="border-t border-border/60">
            <th scope="row" className="py-2 pr-3 text-left font-medium">{TREND_LABELS[row.source]}<span className="block text-xs font-normal text-muted-foreground">{row.trackingSince ? `Counted since ${day(row.trackingSince)}` : "Nothing recorded yet"}</span></th>
            {[row.last7, row.previous7, row.last30, row.previous30].map((value, i) => <td key={i} className="py-2 pr-3 font-mono tabular-nums">{number(value)}</td>)}
          </tr>)}</tbody>
        </table></div>
        <p className="mt-3 text-xs leading-5 text-muted-foreground">— means counting had not covered that whole period. Views include bots and repeat loads. GitHub and Hugging Face report lifetime totals only, so their downloads have no trend here.</p>
      </>}
    </CardContent>
  </Card>;
}

function Flag({ label, value, tone = "warn" }: { label: string; value: string; tone?: "good" | "warn" | "unknown" }) {
  const color = tone === "good" ? "text-emerald-700 dark:text-emerald-400" : tone === "warn" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground";
  return <div className="flex items-start justify-between gap-3 py-1.5 text-sm"><span>{label}</span><span className={`text-right font-medium ${color}`}>{value}</span></div>;
}

function files(release: KeyoReleaseRow) {
  const installers = release.assets.filter(isInstaller).length;
  const portable = release.assets.filter(a => isDesktop(a) && !isInstaller(a)).length;
  return `${installers} installers, ${portable} portable archives`;
}

export function OpsSections({ query }: { query: UseQueryResult<KeyoOps> }) {
  if (query.isPending) return <div className="mb-6 h-56 animate-pulse rounded-xl bg-muted/40" aria-label="Loading release readiness" />;
  const ops = query.data;
  if (query.isError || !ops?.server) return <div className="mb-6 rounded-xl border border-border/70 p-5"><Retry query={query} what="Release and readiness checks" /></div>;
  const { releases, ci, mainVersion, mcp, dns, server } = ops;
  const passed = ci.status === "available" && ci.conclusion === "success";
  const unknown = <Flag label="Status" value="Could not check" tone="unknown" />;
  return <>
    <section className="mb-6 grid gap-4 lg:grid-cols-3" aria-label="Release and artifact matrix">
      <h2 className="text-lg font-semibold tracking-tight lg:col-span-3">Release &amp; artifact matrix</h2>
      {(["fallback", "current"] as const).map(slot => {
        const release = releases.status === "available" ? releases[slot] : null;
        return <Card key={slot} className="border-border/70">
          <CardHeader className="pb-2"><CardTitle className="text-base">{release ? `v${release.version}` : slot === "current" ? "Current release" : "Fallback release"}</CardTitle><CardDescription>{slot === "current" ? "Current" : "Fallback"}</CardDescription></CardHeader>
          <CardContent>{release ? <>
            <Flag label="Published" value={day(release.publishedAt)} tone="good" />
            <Flag label="Files" value={files(release)} tone="unknown" />
            <Flag label="Signed" value="No" />
            {slot === "current" && <Flag label="Installer smoke test on GitHub runners" value="Passed at release" tone="good" />}
            <Flag label="Tested on physical computers" value="Not verified" />
            <a href={release.url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center text-sm text-primary hover:underline">Open release</a>
          </> : unknown}</CardContent>
        </Card>;
      })}
      <Card className="border-border/70">
        <CardHeader className="pb-2"><CardTitle className="text-base">alpha.5 (server / Docker)</CardTitle><CardDescription>{releases.status === "available" && releases.nextPublished ? "A newer release is published. Update this dashboard." : "Staged on main, not released"}</CardDescription></CardHeader>
        <CardContent>
          <Flag label="Version on main" value={mainVersion.status === "available" ? mainVersion.version : "Could not check"} tone="unknown" />
          <Flag label="Tests on latest main" value={ci.status !== "available" ? "Could not check" : passed ? "Passed" : ci.conclusion} tone={passed ? "good" : "warn"} />
          <Flag label="Docker image build in CI" value="Not run" />
          <Flag label="Installer on a real VPS" value="Not tested" />
          <Flag label="Higher reply limit" value="Not yet (128)" />
          <Flag label="Benchmarks" value="Not published" />
          <Flag label="Show HN and Reddit" value="On hold" />
          <p className="mt-2 text-[11px] text-muted-foreground">The last five lines are recorded by hand as of 31 Dec 2026.</p>
        </CardContent>
      </Card>
    </section>

    <section className="mb-6 grid gap-4 md:grid-cols-2">
      <Card className="border-border/70">
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><Server className="h-4 w-4 text-primary" />VPS &amp; API readiness</CardTitle><CardDescription>One KEYO server that this platform is configured to check. Not users’ computers.</CardDescription></CardHeader>
        <CardContent>
          <Flag label="keyo serve" value={{ not_configured: "No server configured", reachable: "Reachable", unreachable: "Unreachable" }[server.status]} tone={server.status === "reachable" ? "good" : server.status === "unreachable" ? "warn" : "unknown"} />
          <Flag label="Refuses requests without a Bearer token" value={server.authEnforced === null ? "Not checked" : server.authEnforced ? "Yes" : "No — fix before use"} tone={server.authEnforced === null ? "unknown" : server.authEnforced ? "good" : "warn"} />
          <Flag label="Accepts the configured token" value={server.tokenAccepted === null ? "Not checked" : server.tokenAccepted ? "Yes" : "No"} tone={server.tokenAccepted === null ? "unknown" : server.tokenAccepted ? "good" : "warn"} />
          <Flag label="Running context" value={server.contextLimit ? String(server.contextLimit) : "Not reported"} tone="unknown" />
          {server.status === "not_configured" && <p className="mt-2 text-xs leading-5 text-muted-foreground">To enable the check, set KEYO_SERVE_URL (HTTPS) and, optionally, KEYO_SERVE_TOKEN on the platform server.</p>}
          <div className="mt-3 border-t border-border/60 pt-3 text-xs leading-5 text-muted-foreground">
            <p className="font-semibold text-foreground">Context presets (keyo serve --context)</p>
            <p>512: default. 1024 and 2048: longer conversations, more memory and time. KEYO will not start a larger preset if free memory is too low. Replies stay capped at 128 tokens.</p>
          </div>
        </CardContent>
      </Card>
      <Card className="border-border/70">
        <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><ShieldCheck className="h-4 w-4 text-primary" />CI &amp; security</CardTitle><CardDescription>Checked {new Date(ops.checkedAt).toLocaleString()}; cached up to 5 minutes.</CardDescription></CardHeader>
        <CardContent>
          {ci.status === "available" ? <>
            <Flag label={`Latest run: ${ci.name} (${ci.sha})`} value={passed ? "Passed" : ci.conclusion} tone={passed ? "good" : "warn"} />
            <a href={ci.url} target="_blank" rel="noreferrer" className="flex min-h-11 items-center text-sm text-primary hover:underline">Open run from {day(ci.updatedAt)}</a>
          </> : <Flag label="Latest workflow run" value="Could not check" tone="unknown" />}
          <Flag label="Code signing" value="Unsigned" />
          <Flag label="MCP Registry listing" value={mcp.status !== "available" ? "Could not check" : mcp.listed ? `Active (v${mcp.version})` : "Not listed"} tone={mcp.status !== "available" ? "unknown" : mcp.listed ? "good" : "warn"} />
          <Flag label="DNS verification record" value={dns.status !== "available" ? "Could not check" : dns.verified ? "Present" : "Missing"} tone={dns.status !== "available" ? "unknown" : dns.verified ? "good" : "warn"} />
        </CardContent>
      </Card>
    </section>
  </>;
}

function accessStatus(invite: InviteRow) {
  return invite.active ? "Viewing now" : invite.lastSeenAt ? `Last opened ${day(invite.lastSeenAt)}` : "Not opened yet";
}
function emailStatus(invite: InviteRow) {
  if (!invite.emailStatus) return "No email sent";
  const labels: Record<string, string> = { accepted: "Email accepted by provider", sending: "Email sending", suppressed: "Email blocked: address bounced or complained", rejected: "Email not sent", uncertain: "Email result unknown" };
  return `${labels[invite.emailStatus] ?? "Email result unknown"}${invite.emailSentAt ? ` · ${day(invite.emailSentAt)}` : ""}`;
}

export function InvitedAccess({ invites, email, onEmail, onInvite, inviting, onResend, resending, onRevoke }: {
  invites: InviteRow[]; email: string; onEmail(value: string): void; onInvite(): void; inviting: boolean;
  onResend(email: string): void; resending: string | null; onRevoke(email: string): void;
}) {
  return <Card className="border-border/70">
    <CardHeader className="pb-3"><CardTitle className="flex items-center gap-2 text-base"><Users className="h-4 w-4 text-primary" />Invited access</CardTitle><CardDescription>Inviting grants view access and emails that address. Revoking removes access.</CardDescription></CardHeader>
    <CardContent>
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={event => { event.preventDefault(); if (email.trim()) onInvite(); }}>
        <Input type="email" value={email} onChange={event => onEmail(event.target.value)} placeholder="developer@example.com" aria-label="Email address to invite" required className="min-h-11" />
        <Button type="submit" className="min-h-11 shrink-0 gap-2" disabled={inviting || !email.trim()}>{inviting ? <Loader2 className="h-4 w-4 animate-spin" /> : <MailPlus className="h-4 w-4" />}Invite email</Button>
      </form>
      <div className="mt-5 border-t border-border/60 pt-3">
        <div className="mb-2 flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Invitations</p><Badge variant="secondary">{invites.length}</Badge></div>
        {invites.length ? <ul className="divide-y divide-border/60">{invites.map(invite => <li key={invite.email} className="py-3">
          <p className="break-all text-sm font-medium">{invite.email}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{accessStatus(invite)} · Added {day(invite.createdAt)}</p>
          <p className="text-xs text-muted-foreground">{emailStatus(invite)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={resending !== null} onClick={() => onResend(invite.email)} aria-label={`Resend invitation to ${invite.email}`}>{resending === invite.email ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}{invite.emailStatus ? "Resend" : "Send email"}</Button>
            <Button type="button" variant="ghost" size="sm" className="min-h-11 text-muted-foreground hover:text-destructive" onClick={() => onRevoke(invite.email)} aria-label={`Revoke access for ${invite.email}`}><X className="mr-1.5 h-4 w-4" />Revoke</Button>
          </div>
        </li>)}</ul> : <div className="rounded-lg bg-muted/40 px-4 py-5 text-center"><p className="text-sm font-medium">No invited emails yet</p><p className="mt-1 text-xs text-muted-foreground">Add a specific email to grant access.</p></div>}
      </div>
    </CardContent>
  </Card>;
}
