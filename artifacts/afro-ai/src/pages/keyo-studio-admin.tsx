import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { KeyoDownloadAnalytics } from "@shared/keyo-downloads";
import type { KeyoOps } from "@shared/keyo-ops";
import { DownloadTrends, InvitedAccess, OpsSections, ReleaseCard, type InviteRow } from "@/components/keyo-studio-ops";
import { ModelBreakdown, MODELS_KEY } from "@/components/keyo-model-breakdown";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  ArrowDownToLine,
  ArrowUpRight,
  ChevronDown,
  CircleAlert,
  Code2,
  ExternalLink,
  Eye,
  Fingerprint,
  Github,
  Globe2,
  HeartPulse,
  Loader2,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";

type Invite = InviteRow;
type ReleaseManifest = {
  name?: string;
  version?: string;
  stage?: string;
  downloadUrl?: string;
  bytes?: number;
  sha256?: string;
  runtime?: string;
  desktopDevelopmentRuntime?: string;
  engine?: string;
  dependencyCount?: number;
  implementedArchitectures?: string[];
  pretrainedSmokeCheckedArchitectures?: string[];
  license?: string;
};
type AdminData = {
  isFounder: boolean;
  authorizedUsersCount: number;
  activeViewersCount: number;
  presenceWindowSeconds: number;
  invites: Invite[];
  release: ReleaseManifest;
  publicLinks: { github: string; huggingFace: string };
};

const ADMIN_KEY = ["/api/keyo-studio/admin"];
const DOWNLOADS_KEY = ["/api/keyo-studio/admin/downloads"];
const OPS_KEY = ["/api/keyo-studio/admin/ops"];

function safeDownloadHref(value?: string): string | null {
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function errorStatus(error: unknown): number | undefined {
  const match = String(error instanceof Error ? error.message : error).match(/^(\d{3}):/);
  return match ? Number(match[1]) : undefined;
}

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return "Not listed";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function dateLabel(date: string): string {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime())
    ? "Date unavailable"
    : parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function countLabel(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toLocaleString()
    : "Unavailable";
}

function timestampLabel(value: string | null): string {
  if (!value) return "Not reported";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "Not reported"
    : parsed.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function DownloadsSection({
  query,
}: {
  query: ReturnType<typeof useQuery<KeyoDownloadAnalytics>>;
}) {
  const analytics = query.data;
  return (
    <section className="mb-6" aria-labelledby="download-evidence-title">
      <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-primary">Operational evidence</p>
          <h2 id="download-evidence-title" className="mt-1 text-lg font-semibold tracking-tight">Download activity</h2>
          <p className="mt-1 max-w-3xl text-sm leading-5 text-muted-foreground">Independent source measurements, not a combined audience or installation total.</p>
        </div>
        {analytics && <p className="text-xs text-muted-foreground">External source checks are cached for up to 5 minutes.</p>}
      </div>
      {query.isPending ? (
        <div className="grid gap-4 md:grid-cols-3" aria-label="Loading download analytics">
          {[0, 1, 2].map(item => <div key={item} className="h-52 animate-pulse rounded-xl border border-border/70 bg-muted/35" />)}
        </div>
      ) : query.isError ? (
        <Card className="border-amber-600/25 bg-amber-500/[0.035]">
          <CardContent className="flex flex-col items-start justify-between gap-4 p-5 sm:flex-row sm:items-center">
            <div className="flex gap-3">
              <CircleAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
              <div><p className="text-sm font-semibold">Download evidence could not be loaded</p><p className="mt-1 text-sm text-muted-foreground">The rest of the private dashboard remains available. Retry the analytics endpoint.</p></div>
            </div>
            <Button variant="outline" size="sm" onClick={() => query.refetch()} disabled={query.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${query.isFetching ? "animate-spin" : ""}`} />Retry downloads</Button>
          </CardContent>
        </Card>
      ) : analytics ? (
        <div className="grid items-start gap-4 md:grid-cols-3">
          <Card className="h-full border-border/70">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><ArrowDownToLine className="h-4 w-4 text-primary" />Afro AI transfers</CardTitle>
              <CardDescription>Successful full-file transfers recorded by this service.</CardDescription>
            </CardHeader>
            <CardContent>
              {analytics.platform.status === "available" ? (
                <>
                  <p className="font-mono text-3xl font-semibold tabular-nums">{countLabel(analytics.platform.total)}</p>
                  <p className="mt-1 text-xs text-muted-foreground">Since {analytics.platform.trackingSince ? dateLabel(analytics.platform.trackingSince) : "tracking start not reported"}</p>
                  <p className="mt-3 rounded-lg bg-muted/45 p-3 text-xs leading-5 text-muted-foreground">Historical transfers before tracking began are unknown and are not included.</p>
                  {analytics.platform.byArtifact.length > 0 && <div className="mt-4 space-y-2 border-t border-border/60 pt-3">
                    <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">By artifact</p>
                    {analytics.platform.byArtifact.map(item => <div key={item.name} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0 truncate">{item.name}</span><span className="font-mono tabular-nums">{countLabel(item.count)}</span></div>)}
                  </div>}
                </>
              ) : <SourceUnavailable note={analytics.platform.note} />}
              {!analytics.platform.recordingHealthy && <div role="alert" className="mt-4 flex gap-2 rounded-lg border border-amber-600/25 bg-amber-500/[0.06] p-3 text-xs leading-5 text-amber-900 dark:text-amber-200"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /><span>Transfer recording health needs attention. Counts may be incomplete. {analytics.platform.note}</span></div>}
            </CardContent>
          </Card>

          <Card className="h-full border-border/70">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><Github className="h-4 w-4 text-primary" />GitHub release assets</CardTitle>
              <CardDescription>Real lifetime download counts reported for release archive assets.</CardDescription>
            </CardHeader>
            <CardContent>
              {analytics.github.status === "available" ? <>
                <p className="font-mono text-3xl font-semibold tabular-nums">{countLabel(analytics.github.total)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Asset downloads across reported releases</p>
                <div className="mt-4 grid grid-cols-3 gap-2">
                  {[["Desktop", analytics.github.desktop], ["Source", analytics.github.source], ["Developer bundles", analytics.github.bundles]].map(([label, value]) => <div key={String(label)} className="rounded-lg bg-muted/45 p-2.5"><p className="font-mono text-lg font-semibold tabular-nums">{countLabel(value as number | null)}</p><p className="mt-1 text-[11px] leading-4 text-muted-foreground">{label}</p></div>)}
                </div>
                <p className="mt-3 text-xs leading-5 text-muted-foreground">These are asset downloads—not unique people, users, or installations.</p>
                <p className="mt-2 text-[11px] text-muted-foreground">Checked {timestampLabel(analytics.github.checkedAt)}</p>
                {analytics.github.byRelease.length > 0 && <div className="mt-3 border-t border-border/60 pt-2">
                  {analytics.github.byRelease.map(releaseRow => <details key={releaseRow.version} className="group border-b border-border/50 last:border-0">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-2.5 text-sm [&::-webkit-details-marker]:hidden"><span className="flex items-center gap-2"><ChevronDown className="h-3.5 w-3.5 text-muted-foreground transition-transform group-open:rotate-180" />{releaseRow.version}</span><span className="font-mono tabular-nums">{countLabel(releaseRow.total)}</span></summary>
                    <div className="space-y-2 pb-3 pl-6">{releaseRow.assets.map(asset => <div key={`${releaseRow.version}-${asset.name}`} className="flex items-start justify-between gap-3 text-xs"><span className="min-w-0 break-all text-muted-foreground">{asset.name}<span className="ml-1.5 uppercase tracking-wide text-[10px]">{asset.category}</span></span><span className="shrink-0 font-mono tabular-nums">{countLabel(asset.count)}</span></div>)}</div>
                  </details>)}
                </div>}
              </> : <SourceUnavailable note={analytics.github.note} />}
              <div className="mt-4 border-t border-border/60 pt-3">
                <p className="text-xs font-medium">Tracked archive-link clicks</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums">{countLabel(analytics.outboundClicks.github)}</p>
                <p className="text-xs leading-5 text-muted-foreground">Separate from GitHub’s downloaded-asset counts.</p>
              </div>
            </CardContent>
          </Card>

          <Card className="h-full border-border/70">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><Fingerprint className="h-4 w-4 text-primary" />Hugging Face</CardTitle>
              <CardDescription>Public Space download reporting and tracked referral clicks.</CardDescription>
            </CardHeader>
            <CardContent>
              {analytics.huggingFace.status === "available" ? <>
                <p className="font-mono text-2xl font-semibold tabular-nums">{countLabel(analytics.huggingFace.total)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Public Space download count</p>
                <p className="mt-2 text-[11px] text-muted-foreground">Checked {timestampLabel(analytics.huggingFace.checkedAt)}</p>
              </> : <div className="rounded-lg bg-muted/45 p-3"><p className="text-sm font-semibold">{analytics.huggingFace.status === "not_published" ? "Not published / Unavailable" : "Unavailable"}</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{analytics.huggingFace.note || "No public Space download count is available."}</p></div>}
              <div className="mt-4 border-t border-border/60 pt-3">
                <p className="text-xs font-medium">Tracked archive-link clicks</p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums">{countLabel(analytics.outboundClicks.huggingFace)}</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">Clicks tracked by Afro AI—not completed downloads and not direct Hugging Face traffic.</p>
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}
      {analytics?.note && <p className="mt-3 text-xs leading-5 text-muted-foreground">{analytics.note}</p>}
    </section>
  );
}

function SourceUnavailable({ note }: { note: string }) {
  return <div className="rounded-lg bg-muted/45 p-3"><p className="text-sm font-semibold">Unavailable</p><p className="mt-1 text-xs leading-5 text-muted-foreground">{note || "This source did not provide a count."}</p></div>;
}

export default function KeyoStudioAdmin() {
  const { toast } = useToast();
  const { user } = useAuth();
  const [email, setEmail] = useState("");
  const [revokeEmail, setRevokeEmail] = useState<string | null>(null);
  const [presenceEnabled, setPresenceEnabled] = useState(false);
  const dataRef = useRef<AdminData | undefined>(undefined);

  const adminQuery = useQuery<AdminData>({
    queryKey: [...ADMIN_KEY, user?.id ?? "signed-out"],
    queryFn: async () => (await apiRequest("GET", "/api/keyo-studio/admin")).json(),
    staleTime: 0,
    retry: false,
  });
  const downloadsQuery = useQuery<KeyoDownloadAnalytics>({
    queryKey: DOWNLOADS_KEY,
    queryFn: async () => (await apiRequest("GET", "/api/keyo-studio/admin/downloads")).json(),
    enabled: Boolean(adminQuery.data) && !adminQuery.isError,
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  });
  const opsQuery = useQuery<KeyoOps>({
    queryKey: OPS_KEY,
    queryFn: async () => (await apiRequest("GET", "/api/keyo-studio/admin/ops")).json(),
    enabled: Boolean(adminQuery.data) && !adminQuery.isError,
    staleTime: 60_000,
    retry: false,
  });
  dataRef.current = adminQuery.data;

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ADMIN_KEY });
    void queryClient.invalidateQueries({ queryKey: DOWNLOADS_KEY });
    void queryClient.invalidateQueries({ queryKey: OPS_KEY });
    void queryClient.invalidateQueries({ queryKey: MODELS_KEY });
  };
  const heartbeatMutation = useMutation({
    mutationFn: async () => apiRequest("POST", "/api/keyo-studio/admin/presence", {}),
    onSuccess: refresh,
    onError: () => {
      toast({ title: "Presence could not be renewed", description: "We will try again on the next heartbeat.", variant: "destructive" });
    },
  });
  const inviteMutation = useMutation({
    mutationFn: async (inviteEmail: string) =>
      apiRequest("POST", "/api/keyo-studio/admin/invites", { email: inviteEmail }),
    onSuccess: async (response) => {
      setEmail("");
      const { emailStatus } = await response.json().catch(() => ({ emailStatus: null }));
      toast({ title: "Viewer access granted", description: emailStatus === "accepted"
        ? "The mail provider accepted the invitation email. They must sign in with this address."
        : "No invitation email was confirmed. Use Resend, or send them the dashboard address yourself." });
      refresh();
    },
    onError: (error) => toast({
      title: "Invitation was not added",
      description: error instanceof Error ? error.message.replace(/^\d{3}:\s*/, "") : "Check the email and try again.",
      variant: "destructive",
    }),
  });
  const resendMutation = useMutation({
    mutationFn: async (inviteEmail: string) =>
      (await apiRequest("POST", `/api/keyo-studio/admin/invites/${encodeURIComponent(inviteEmail)}/resend`, {})).json(),
    onSuccess: ({ emailStatus }: { emailStatus: string }) => {
      toast(emailStatus === "accepted"
        ? { title: "Invitation email sent", description: "The mail provider accepted it. Delivery is not confirmed." }
        : { title: "Email not confirmed", description: "Check the status on the invitation before trying again.", variant: "destructive" });
      refresh();
    },
    onError: (error) => toast({
      title: "Could not resend",
      description: error instanceof Error ? error.message.replace(/^\d{3}:\s*/, "").replace(/^\{"message":"(.*)"\}$/, "$1") : "Please try again.",
      variant: "destructive",
    }),
  });
  const revokeMutation = useMutation({
    mutationFn: async (inviteEmail: string) =>
      apiRequest("DELETE", `/api/keyo-studio/admin/invites/${encodeURIComponent(inviteEmail)}`),
    onSuccess: () => {
      setRevokeEmail(null);
      toast({ title: "Invitation revoked", description: "That email no longer has invited access." });
      refresh();
    },
    onError: (error) => toast({
      title: "Could not revoke invitation",
      description: error instanceof Error ? error.message.replace(/^\d{3}:\s*/, "") : "Please try again.",
      variant: "destructive",
    }),
  });

  useEffect(() => {
    if (!adminQuery.data || adminQuery.isError) return;
    let stopped = false;
    const sendHeartbeat = () => {
      if (!stopped && document.visibilityState === "visible" && dataRef.current) {
        heartbeatMutation.mutate();
      }
    };
    setPresenceEnabled(true);
    sendHeartbeat();
    const interval = window.setInterval(sendHeartbeat, 30_000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") sendHeartbeat();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      setPresenceEnabled(false);
      void apiRequest("DELETE", "/api/keyo-studio/admin/presence").catch(() => undefined);
    };
  }, [adminQuery.data?.isFounder, adminQuery.data?.presenceWindowSeconds, adminQuery.isError]);

  const status = errorStatus(adminQuery.error);
  const release = adminQuery.data?.release;
  const downloadHref = useMemo(() => safeDownloadHref(release?.downloadUrl), [release?.downloadUrl]);
  const publicLinks = adminQuery.data?.publicLinks;

  if (adminQuery.isPending) {
    return (
      <main className="min-h-[100dvh] bg-background px-4 py-8 md:px-8">
        <div className="mx-auto max-w-6xl space-y-6" aria-label="Loading KEYO Studio admin">
          <div className="h-8 w-52 animate-pulse rounded bg-muted" />
          <div className="h-36 animate-pulse rounded-2xl bg-muted" />
          <div className="grid gap-5 md:grid-cols-2"><div className="h-64 animate-pulse rounded-2xl bg-muted" /><div className="h-64 animate-pulse rounded-2xl bg-muted" /></div>
        </div>
      </main>
    );
  }

  if (adminQuery.isError) {
    const forbidden = status === 403;
    const unauthorized = status === 401;
    return (
      <main className="min-h-[100dvh] bg-background px-4 py-10 md:px-8">
        <div className="mx-auto max-w-3xl">
          <div className="mb-8 flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-primary text-primary-foreground"><Code2 className="h-5 w-5" /></div>
            <div><p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">Afro AI / private tools</p><h1 className="text-2xl font-semibold tracking-tight">KEYO Studio Runner</h1></div>
          </div>
          <Card className="border-border/70 shadow-sm">
            <CardContent className="flex flex-col items-start gap-4 p-7 md:flex-row md:items-center">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive"><LockKeyhole className="h-5 w-5" /></div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold">{forbidden ? "Private access only" : unauthorized ? "Sign in to continue" : "Studio data unavailable"}</h2>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {forbidden
                    ? "This oversight space is limited to the founder and people explicitly granted access. No release or invitation details are available here."
                    : unauthorized
                      ? "Your session is not authenticated. Sign in with an authorized Afro AI account to view this private studio."
                      : "The private studio could not be reached. No release or invitation details are being shown."}
                </p>
              </div>
              {!forbidden && <Button variant="outline" onClick={() => adminQuery.refetch()} disabled={adminQuery.isFetching}><RefreshCw className={`mr-2 h-4 w-4 ${adminQuery.isFetching ? "animate-spin" : ""}`} />Retry</Button>}
            </CardContent>
          </Card>
        </div>
      </main>
    );
  }

  const data = adminQuery.data;
  if (!data) return null;
  const stage = release?.stage || "stage not reported";

  return (
    <main className="min-h-[100dvh] bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-4 pb-12 pt-6 md:px-8 md:pt-9">
        <header className="mb-8 flex flex-col justify-between gap-5 border-b border-border/70 pb-6 sm:flex-row sm:items-end">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm"><Code2 className="h-5 w-5" /></div>
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.19em] text-muted-foreground"><span>Afro AI</span><span className="text-primary">/</span><span>Founder tools</span></div>
              <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">KEYO Studio Runner</h1>
              <p className="mt-1 text-sm text-muted-foreground">Private oversight for KEYO’s independently built runner.</p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <Badge variant="outline" className="gap-1.5 border-primary/25 bg-primary/5 px-3 py-1.5 text-primary"><ShieldCheck className="h-3.5 w-3.5" />{data.isFounder ? "Founder access" : "Granted access"}</Badge>
            <Button aria-label="Refresh studio data" variant="ghost" size="icon" onClick={refresh} disabled={adminQuery.isFetching || downloadsQuery.isFetching}><RefreshCw className={`h-4 w-4 ${adminQuery.isFetching || downloadsQuery.isFetching ? "animate-spin" : ""}`} /></Button>
          </div>
        </header>

        <section className="mb-6 grid gap-4 md:grid-cols-[1.45fr_1fr]">
          <ReleaseCard query={opsQuery} sourceHref={downloadHref} sourceBytes={formatBytes(release?.bytes)} sourceSha={release?.sha256} sourceVersion={release?.version} />

          <Card className="border-border/70">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><HeartPulse className="h-4 w-4 text-primary" />Access presence</CardTitle>
              <CardDescription>People allowed in the studio and recently active sessions.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-muted/50 p-4"><p className="text-2xl font-semibold tabular-nums">{data.authorizedUsersCount}</p><p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Users className="h-3.5 w-3.5" />Authorized viewers</p></div>
                <div className="rounded-lg bg-primary/5 p-4"><p className="text-2xl font-semibold tabular-nums">{data.activeViewersCount}</p><p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Eye className="h-3.5 w-3.5" />Active in last {data.presenceWindowSeconds}s</p></div>
              </div>
              <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground"><span className={`h-2 w-2 rounded-full ${presenceEnabled ? "bg-emerald-600" : "bg-muted-foreground"}`} />This browser {presenceEnabled ? "renews presence every 30 seconds while visible" : "presence is not active"}</div>
            </CardContent>
          </Card>
        </section>

        <DownloadsSection query={downloadsQuery} />
        {downloadsQuery.data && <DownloadTrends analytics={downloadsQuery.data} />}
        <ModelBreakdown enabled={!adminQuery.isError} />
        <OpsSections query={opsQuery} />

        <section className="grid items-start gap-6 lg:grid-cols-[1.2fr_0.8fr]">
          <Card className="border-border/70">
            <CardHeader className="border-b border-border/60 pb-4">
              <CardTitle className="text-base">Release profile</CardTitle>
              <CardDescription>What this release is—and what it is not.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5 p-5 md:p-6">
              <dl className="grid gap-4 sm:grid-cols-2">
                {[
                  ["Engine", "KEYO’s own engine: JavaScript transformer with C++ SIMD kernels (AVX2+FMA on x86-64, NEON on ARM64)."],
                  ["Where native kernels run", "Desktop installers bundle them. The command line and server use JavaScript unless the native kernel is built and selected."],
                  ["Model formats", "Supported GGUF files and Safetensors folders. Unsupported variants are rejected."],
                  ["Developer runtime", "Node.js 20+ for the command line and server."],
                  ["Signing", "Unsigned. Windows and macOS show a security warning."],
                  ["Next release", "alpha.5 server (VPS) work is staged on main and not released."],
                ].map(([label, value]) => <div key={label}><dt className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt><dd className="mt-1.5 text-sm leading-6">{value}</dd></div>)}
              </dl>
              <div className="rounded-lg border border-amber-600/20 bg-amber-500/5 p-4">
                <p className="flex items-center gap-2 text-sm font-semibold"><CircleAlert className="h-4 w-4 text-amber-700" />Developer alpha</p>
                <p className="mt-1.5 text-sm leading-6 text-muted-foreground">Not a production-ready model runner. No large-model (7B and up) certification, GPU readiness or physical-hardware performance is claimed here.</p>
              </div>
              {release?.license && <p className="text-xs text-muted-foreground">License: {release.license}</p>}
            </CardContent>
          </Card>

          <div className="space-y-6">
            <Card className="border-border/70">
              <CardHeader className="pb-3"><CardTitle className="text-base">Public destinations</CardTitle><CardDescription>Public project references, separate from this private console.</CardDescription></CardHeader>
              <CardContent className="space-y-2">
                <a href="/keyo-studio/workspace/" className="group flex items-center justify-between rounded-lg border border-border/70 px-4 py-3 transition-colors hover:bg-muted/50">
                  <span className="flex items-center gap-3"><Globe2 className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">KEYO Studio page</span><span className="block text-xs text-muted-foreground">Product overview</span></span></span><ArrowUpRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                </a>
                {publicLinks?.github && <a href={publicLinks.github} target="_blank" rel="noreferrer" className="group flex items-center justify-between rounded-lg border border-border/70 px-4 py-3 transition-colors hover:bg-muted/50"><span className="flex items-center gap-3"><Github className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">GitHub source</span><span className="block text-xs text-muted-foreground">Repository</span></span></span><ExternalLink className="h-4 w-4 text-muted-foreground" /></a>}
                {publicLinks?.huggingFace && <a href={publicLinks.huggingFace} target="_blank" rel="noreferrer" className="group flex items-center justify-between rounded-lg border border-border/70 px-4 py-3 transition-colors hover:bg-muted/50"><span className="flex items-center gap-3"><Fingerprint className="h-4 w-4 text-primary" /><span><span className="block text-sm font-medium">Hugging Face</span><span className="block text-xs text-muted-foreground">Project listing</span></span></span><ExternalLink className="h-4 w-4 text-muted-foreground" /></a>}
              </CardContent>
            </Card>

            {data.isFounder && <InvitedAccess invites={data.invites} email={email} onEmail={setEmail}
              onInvite={() => inviteMutation.mutate(email.trim())} inviting={inviteMutation.isPending}
              onResend={value => resendMutation.mutate(value)} resending={resendMutation.isPending ? resendMutation.variables ?? null : null}
              onRevoke={setRevokeEmail} />}
          </div>
        </section>
        <footer className="mt-9 flex flex-col gap-2 border-t border-border/60 pt-4 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span>Private founder oversight. The KEYO runner sends no telemetry unless someone opts in to share a model download count. Nothing here shows activity on users’ computers.</span><span>Presence expires after {data.presenceWindowSeconds} seconds without a heartbeat.</span>
        </footer>
      </div>

      <AlertDialog open={Boolean(revokeEmail)} onOpenChange={(open) => { if (!open && !revokeMutation.isPending) setRevokeEmail(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Revoke this invitation?</AlertDialogTitle><AlertDialogDescription>{revokeEmail} will lose invited access to KEYO Studio. This does not remove the founder.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokeMutation.isPending}>Keep invitation</AlertDialogCancel>
            <AlertDialogAction disabled={revokeMutation.isPending} onClick={(event) => { event.preventDefault(); if (revokeEmail) revokeMutation.mutate(revokeEmail); }}>{revokeMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <X className="mr-2 h-4 w-4" />}Revoke invitation</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
