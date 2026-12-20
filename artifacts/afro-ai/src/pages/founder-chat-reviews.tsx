import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  HelpCircle,
  Mail,
  Send,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  TrendingUp,
  Users,
} from "lucide-react";

interface AgentSkillItem {
  name: string;
  description: string;
  defaultPolicy: "required" | "available" | "disabled";
  policy: "required" | "available" | "disabled";
  isOverridden: boolean;
  updatedAt: string | null;
}

interface ChatAnalyticsReport {
  month: string;
  totalEvents: number;
  activeUsers: number;
  counts: Record<string, number>;
  models: Record<string, number>;
  skills?: Record<string, { activations: number; up: number; down: number }>;
  rates: {
    errorRate: number;
    quotaBlockRate: number;
    versionSaveRate: number;
    positiveFeedbackRate: number;
  };
  feedback: {
    up: number;
    down: number;
  };
  kbMisses: Array<{ prompt: string; conversationId: number; ts: string }>;
  downVoteReasons: Array<{ reason: string; conversationId: number; ts: string }>;
  digestSentAt?: string | null;
  founderEmail?: string;
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default function FounderChatReviewsPage() {
  const { toast } = useToast();
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);

  const { data, isLoading, isError, refetch } = useQuery<ChatAnalyticsReport>({
    queryKey: ["/api/admin/chat-analytics", month],
    queryFn: async () => {
      const res = await fetch(`/api/admin/chat-analytics?month=${encodeURIComponent(month)}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  const sendReportMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/admin/chat-analytics/send-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ month }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not send monthly email report.");
      return body as { ok: boolean; recipient: string; month: string; sentAt: string };
    },
    onSuccess: (res) => {
      toast({
        title: "Monthly report sent",
        description: `Sent ${res.month} chat review summary to ${res.recipient}.`,
      });
      void refetch();
    },
    onError: (err: any) => {
      toast({
        title: "Could not send email report",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    },
  });

  const { data: skillsData, refetch: refetchSkills } = useQuery<{ count: number; skills: AgentSkillItem[] }>({
    queryKey: ["/api/admin/agent-skills"],
    queryFn: async () => {
      const res = await fetch("/api/admin/agent-skills", { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  const updateSkillPolicy = useMutation({
    mutationFn: async ({ name, policy }: { name: string; policy: "required" | "available" | "disabled" }) => {
      const res = await fetch(`/api/admin/agent-skills/${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ policy }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Could not update skill policy.");
      return body;
    },
    onSuccess: (_res, vars) => {
      toast({ title: "Skill policy updated", description: `${vars.name} is now ${vars.policy}.` });
      void refetchSkills();
    },
    onError: (err: any) => {
      toast({ title: "Update failed", description: err?.message || "Try again.", variant: "destructive" });
    },
  });

  const totalFeedback = (data?.feedback.up || 0) + (data?.feedback.down || 0);
  const pct = (v: number | undefined) => `${Math.round((v || 0) * 100)}%`;

  return (
    <div className="min-h-screen bg-background text-foreground p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <Link href="/founder" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Founder Dashboard
          </Link>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight" data-testid="text-founder-chat-reviews-title">
            Chat Reviews &amp; Quality Analytics
          </h1>
          <p className="text-sm text-muted-foreground">
            Liked vs. disliked replies, customer dislike reasons, KB misses, and automatic monthly founder email reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border bg-card">
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
              aria-label="Previous month"
              data-testid="button-prev-month"
            >
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <span className="px-3 text-sm font-medium inline-flex items-center gap-1.5" data-testid="text-selected-month">
              <Calendar className="w-3.5 h-3.5 text-primary" />
              {formatMonthLabel(month)}
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="h-9 w-9"
              disabled={month >= currentMonth}
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              aria-label="Next month"
              data-testid="button-next-month"
            >
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>

          <Button
            size="sm"
            onClick={() => sendReportMutation.mutate()}
            disabled={sendReportMutation.isPending || isLoading || isError}
            data-testid="button-send-monthly-report"
          >
            <Send className="w-3.5 h-3.5 mr-1.5" />
            {sendReportMutation.isPending ? "Sending..." : "Email Report Now"}
          </Button>
        </div>
      </div>

      {/* Automatic monthly email digest status */}
      <Card className="border-primary/25 bg-primary/5">
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-primary shrink-0" />
            <span>
              <strong>Automatic monthly email:</strong> Sent automatically on the 1st of each month to{" "}
              <span className="font-mono text-xs">{data?.founderEmail || "founder email"}</span>.
            </span>
          </div>
          {data?.digestSentAt ? (
            <Badge variant="outline" className="border-emerald-500/40 text-emerald-400 bg-emerald-500/10 w-fit">
              <CheckCircle2 className="w-3 h-3 mr-1" />
              Sent {new Date(data.digestSentAt).toLocaleDateString()}
            </Badge>
          ) : (
            <Badge variant="secondary" className="w-fit">Not emailed yet for {month}</Badge>
          )}
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 rounded-xl" />
          ))}
        </div>
      ) : isError ? (
        <Card>
          <CardContent className="p-8 text-center space-y-2">
            <p className="font-medium text-destructive">Could not load founder chat analytics.</p>
            <p className="text-xs text-muted-foreground">Make sure you are signed in with the founder account.</p>
          </CardContent>
        </Card>
      ) : data ? (
        <>
          {/* KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Liked Reviews</span>
                  <ThumbsUp className="w-4 h-4 text-emerald-400" />
                </div>
                <p className="text-2xl font-bold text-emerald-400" data-testid="stat-feedback-up">
                  {data.feedback.up}
                </p>
                <p className="text-[11px] text-muted-foreground">Thumbs-up ratings</p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Disliked Reviews</span>
                  <ThumbsDown className="w-4 h-4 text-red-400" />
                </div>
                <p className="text-2xl font-bold text-red-400" data-testid="stat-feedback-down">
                  {data.feedback.down}
                </p>
                <p className="text-[11px] text-muted-foreground">Thumbs-down ratings</p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Positive Rate</span>
                  <TrendingUp className="w-4 h-4 text-primary" />
                </div>
                <p className="text-2xl font-bold" data-testid="stat-positive-rate">
                  {totalFeedback > 0 ? pct(data.rates.positiveFeedbackRate) : "—"}
                </p>
                <p className="text-[11px] text-muted-foreground">{totalFeedback} total review(s)</p>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Active Chat Users</span>
                  <Users className="w-4 h-4 text-blue-400" />
                </div>
                <p className="text-2xl font-bold" data-testid="stat-active-users">
                  {data.activeUsers}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {data.totalEvents} events · {pct(data.rates.errorRate)} errors
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Dislike Reasons + KB Misses */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <ThumbsDown className="w-4 h-4 text-red-400" />
                  Disliked Reply Reasons ({data.downVoteReasons.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {data.downVoteReasons.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    No dislike comments recorded in {formatMonthLabel(month)}.
                  </p>
                ) : (
                  data.downVoteReasons.map((item, idx) => (
                    <div key={`${item.conversationId}-${idx}`} className="rounded-lg border border-border/70 bg-muted/20 p-3 text-sm space-y-1">
                      <p className="text-foreground">{item.reason}</p>
                      <p className="text-[11px] text-muted-foreground">
                        Conversation #{item.conversationId} · {new Date(item.ts).toLocaleString()}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-amber-400" />
                  Unanswered / KB Miss Prompts ({data.kbMisses.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {data.kbMisses.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    No KB misses recorded in {formatMonthLabel(month)}.
                  </p>
                ) : (
                  data.kbMisses.map((item, idx) => (
                    <div key={`${item.conversationId}-${idx}`} className="rounded-lg border border-border/70 bg-muted/20 p-3 text-sm space-y-1">
                      <p className="text-foreground">{item.prompt}</p>
                      <p className="text-[11px] text-muted-foreground">
                        Conversation #{item.conversationId} · {new Date(item.ts).toLocaleString()}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Model Usage & Quality Rates */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-primary" />
                Quality &amp; Model Breakdown
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-3">
                <Badge variant="outline">Version Save Rate: {pct(data.rates.versionSaveRate)}</Badge>
                <Badge variant="outline">Error Rate: {pct(data.rates.errorRate)}</Badge>
                <Badge variant="outline">Quota Block Rate: {pct(data.rates.quotaBlockRate)}</Badge>
              </div>
              {Object.keys(data.models).length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {Object.entries(data.models).map(([model, count]) => (
                    <Badge key={model} variant="secondary" className="font-mono text-xs">
                      {model}: {count}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Afro AI Agent Skills Policy & Impact (Founder-only) */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary" />
                  Afro AI Agent Skills ({skillsData?.count ?? 0} loaded)
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  Applied silently on builder, document, and video turns
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {!skillsData?.skills?.length ? (
                <p className="text-sm text-muted-foreground py-3 text-center">No agent skills loaded.</p>
              ) : (
                skillsData.skills.map((skill) => {
                  const stats = data.skills?.[skill.name];
                  return (
                    <div
                      key={skill.name}
                      className="rounded-lg border border-border/70 bg-muted/15 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      data-testid={`skill-row-${skill.name}`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold">{skill.name}</span>
                          {stats ? (
                            <Badge variant="outline" className="text-[11px]">
                              {stats.activations} run{stats.activations === 1 ? "" : "s"} · {stats.up} liked · {stats.down} disliked
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="text-[11px]">0 runs in {month}</Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground line-clamp-2">{skill.description}</p>
                      </div>
                      <div className="inline-flex rounded-md border bg-background p-0.5 shrink-0">
                        {(["required", "available", "disabled"] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            disabled={updateSkillPolicy.isPending}
                            onClick={() => {
                              if (skill.policy !== p) updateSkillPolicy.mutate({ name: skill.name, policy: p });
                            }}
                            className={`px-2.5 py-1 text-xs rounded capitalize transition-colors ${
                              skill.policy === p
                                ? "bg-primary text-primary-foreground font-medium"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                            data-testid={`skill-policy-${skill.name}-${p}`}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
