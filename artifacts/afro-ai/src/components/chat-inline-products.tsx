import { useEffect, useState } from "react";
import { BarChart3, Check, ChevronDown, ClipboardList, Copy, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  InlineBillingCard,
  InlineDomainCard,
  InlineImageCard,
  InlineSeoPwaCard,
  InlineVideoUnavailableCard,
} from "./chat-inline-batch-b";
import { InlineChatbotCard, InlineUssdCard } from "./chat-inline-batch-c";
import { InlineGameTurn } from "./inline-game-turn";
import { isStandaloneGameRequest } from "@shared/ui-card";

export type InlineProductKind =
  | "analytics"
  | "forms"
  | "image"
  | "video"
  | "game"
  | "billing"
  | "domain"
  | "seo"
  | "pwa"
  | "ussd"
  | "chatbot";

const ANALYTICS_PROMPT_RE =
  /\b(?:how many (?:visitors|views|visits|people|users)|site traffic|website traffic|app traffic|my analytics|site analytics|visitor stats|page ?views|traffic stats|who visited my (?:site|website|app))\b/i;

const FORMS_PROMPT_RE =
  /\b(?:create|make|build|set ?up|need|add)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:contact|order|booking|registration|signup|sign-up|feedback|survey|lead|newsletter|inquiry|enquiry)?\s*form\b/i;

const VIDEO_PROMPT_RE =
  /\b(?:generate|create|make|render)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:(?:short|promo|marketing|ai|product|\d+-?second)\s+)*video\b/i;

const IMAGE_PROMPT_RE =
  /\b(?:generate|create|make|draw|design|need|give me)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:photo|picture|image|banner|poster|flyer|logo|illustration|artwork|thumbnail|cover image)\b/i;

const BILLING_PROMPT_RE =
  /\b(?:top ?up|buy credits?|add credits?|credit balance|my credits|pesapal|upgrade (?:my )?plan|billing status|daily quota|remaining credits)\b/i;

const DOMAIN_PROMPT_RE =
  /\b(?:buy|register|search|check|connect|link)\s+(?:a\s+|my\s+)?(?:custom\s+)?domain\b|\bis\s+[a-z0-9-]+\.[a-z]{2,10}\s+available\b/i;

const SEO_PROMPT_RE =
  /\b(?:update|improve|optimize|edit|set|apply|fix)\s+(?:my\s+)?(?:site\s+|app\s+|website\s+)?seo\b|\bmeta\s+(?:title|description|tags)\b/i;

const PWA_PROMPT_RE =
  /\b(?:make|turn|convert)\s+(?:my\s+)?(?:site|website|app)\s+(?:into\s+)?(?:a\s+)?(?:pwa|installable|mobile app)\b|\bgenerate\s+pwa\b/i;

const USSD_PROMPT_RE =
  /\b(?:create|build|make|set ?up|need)\s+(?:me\s+)?(?:a\s+|an\s+)?ussd(?:\s+(?:app|menu|service|code|flow))?\b|\*\d{2,4}#/i;

const CHATBOT_PROMPT_RE =
  /\b(?:create|build|make|set ?up|need|add)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:customer\s+|support\s+|website\s+|ai\s+)?chatbot\b/i;

/**
 * Deterministic detector for Wave 1 & 2 inline product cards (Batches A, B & C).
 * Returns at most ONE card kind per assistant turn (and null on greetings,
 * documents, or unrelated turns so chat stays clutter-free).
 */
export function detectInlineProductKind(
  sourcePrompt?: string,
  intent?: string,
): InlineProductKind | null {
  if (!sourcePrompt) return null;
  if (intent === "DOCUMENT_GEN") return null;
  const text = sourcePrompt.trim();
  if (text.length < 6) return null;
  if (VIDEO_PROMPT_RE.test(text)) return "video";
  if (intent === "IMAGE_GEN" || IMAGE_PROMPT_RE.test(text)) return "image";
  if (isStandaloneGameRequest(text)) return "game";
  if (ANALYTICS_PROMPT_RE.test(text)) return "analytics";
  if (FORMS_PROMPT_RE.test(text)) return "forms";
  if (BILLING_PROMPT_RE.test(text)) return "billing";
  if (DOMAIN_PROMPT_RE.test(text)) return "domain";
  if (SEO_PROMPT_RE.test(text)) return "seo";
  if (PWA_PROMPT_RE.test(text)) return "pwa";
  if (USSD_PROMPT_RE.test(text)) return "ussd";
  if (CHATBOT_PROMPT_RE.test(text)) return "chatbot";
  return null;
}

function cardStorageKey(conversationId: number | null, messageId: string, kind: InlineProductKind): string {
  return `afroai:inline-card:${conversationId ?? "draft"}:${messageId}:${kind}`;
}

function readPersistedState<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writePersistedState(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

interface AnalyticsAppSummary {
  id: number;
  title: string;
  subdomain: string;
  totalViews: number;
}

function InlineAnalyticsCard({
  storageKey,
}: {
  storageKey: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [summary, setSummary] = useState<{ totalViews: number; apps: AnalyticsAppSummary[] } | null>(() =>
    readPersistedState<{ totalViews: number; apps: AnalyticsAppSummary[] }>(storageKey),
  );

  const loadAnalytics = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/analytics", { credentials: "include" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || `Could not load analytics (${res.status})`);
      }
      const rows: Array<{ app?: { id?: number; title?: string; subdomain?: string }; views?: Array<{ views?: number }> }> =
        await res.json();
      const apps: AnalyticsAppSummary[] = (Array.isArray(rows) ? rows : []).map((row) => {
        const total = (Array.isArray(row.views) ? row.views : []).reduce((acc, v) => acc + Number(v?.views || 0), 0);
        return {
          id: Number(row.app?.id || 0),
          title: row.app?.title || row.app?.subdomain || "Published app",
          subdomain: row.app?.subdomain || "",
          totalViews: total,
        };
      }).sort((a, b) => b.totalViews - a.totalViews);
      const totalViews = apps.reduce((acc, a) => acc + a.totalViews, 0);
      const next = { totalViews, apps };
      setSummary(next);
      writePersistedState(storageKey, next);
    } catch (e: any) {
      setError(e?.message || "Could not load analytics right now.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!summary) {
      void loadAnalytics();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2"
      data-testid="inline-card-analytics"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BarChart3 className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
          <span className="font-semibold truncate">Site Analytics (Last 30 Days)</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void loadAnalytics()}
          disabled={loading}
          className="h-7 px-2 text-[11px] text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)]"
          data-testid="button-inline-analytics-refresh"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error}
        </p>
      )}

      {!error && loading && !summary && (
        <p className="text-[var(--chat-fg-muted)]">Loading your live traffic…</p>
      )}

      {summary && summary.apps.length === 0 && (
        <p className="text-[var(--chat-fg-muted)]">
          No published apps yet. Publish a website from chat to start tracking visitors.
        </p>
      )}

      {summary && summary.apps.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <span className="text-base font-semibold text-[var(--chat-gold)]">{summary.totalViews.toLocaleString()}</span>
              <span className="ml-1 text-[var(--chat-fg-muted)]">total views</span>
            </div>
            <span className="text-[var(--chat-fg-muted)]">·</span>
            <div>
              <span className="font-semibold">{summary.apps.length}</span>
              <span className="ml-1 text-[var(--chat-fg-muted)]">{summary.apps.length === 1 ? "published app" : "published apps"}</span>
            </div>
          </div>

          {summary.apps.length > 1 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--chat-gold)] hover:underline"
              data-testid="button-inline-analytics-toggle"
            >
              <span>{expanded ? "Hide per-app breakdown" : "Show per-app breakdown"}</span>
              <ChevronDown className={`w-3 h-3 transition-transform ${expanded ? "rotate-180" : ""}`} />
            </button>
          )}

          {(expanded || summary.apps.length === 1) && (
            <ul className="space-y-1 border-t border-[var(--chat-border)] pt-2">
              {summary.apps.slice(0, 6).map((app) => (
                <li key={app.id || app.subdomain} className="flex items-center justify-between gap-2">
                  <span className="truncate text-[var(--chat-fg)]">{app.title}</span>
                  <span className="shrink-0 font-medium text-[var(--chat-fg-muted)]">
                    {app.totalViews.toLocaleString()} views
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

interface CreatedFormState {
  id: number;
  name: string;
  submitUrl: string;
}

function suggestFormName(prompt: string): string {
  const lower = prompt.toLowerCase();
  if (lower.includes("order")) return "Customer Order Form";
  if (lower.includes("booking") || lower.includes("appointment")) return "Booking Form";
  if (lower.includes("registration") || lower.includes("event")) return "Event Registration";
  if (lower.includes("feedback") || lower.includes("survey")) return "Customer Feedback";
  if (lower.includes("newsletter") || lower.includes("signup") || lower.includes("sign-up")) return "Newsletter Signup";
  return "Contact Form";
}

function InlineFormCreatorCard({
  sourcePrompt,
  storageKey,
}: {
  sourcePrompt: string;
  storageKey: string;
}) {
  const [name, setName] = useState(() => suggestFormName(sourcePrompt));
  const [notificationEmail, setNotificationEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [created, setCreated] = useState<CreatedFormState | null>(() =>
    readPersistedState<CreatedFormState>(storageKey),
  );

  const handleCreate = async () => {
    const cleanName = name.trim();
    const cleanEmail = notificationEmail.trim();
    if (!cleanName) {
      setError("Enter a name for your form.");
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError("Enter a valid email address (or leave it blank).");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/forms", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName,
          notificationEmail: cleanEmail || undefined,
          fields: [
            { id: "name", name: "name", label: "Full Name", type: "text", required: true },
            { id: "email", name: "email", label: "Email", type: "email", required: true },
            { id: "message", name: "message", label: "Message", type: "textarea", required: true },
          ],
          submitButtonText: "Send",
          successMessage: "Thank you! We received your submission.",
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.message || `Could not create form (${res.status})`);
      }
      const origin = typeof window !== "undefined" ? window.location.origin : "";
      const next: CreatedFormState = {
        id: Number(body.id),
        name: body.name || cleanName,
        submitUrl: `${origin}/api/forms/${body.id}/submit`,
      };
      setCreated(next);
      writePersistedState(storageKey, next);
    } catch (e: any) {
      setError(e?.message || "Could not create form right now.");
    } finally {
      setSaving(false);
    }
  };

  const copyEmbedSnippet = async () => {
    if (!created) return;
    const snippet = `<form action="${created.submitUrl}" method="POST">\n  <input name="name" placeholder="Full Name" required />\n  <input name="email" type="email" placeholder="Email" required />\n  <textarea name="message" placeholder="Message" required></textarea>\n  <input name="_hp" style="display:none" tabindex="-1" autocomplete="off" />\n  <button type="submit">Send</button>\n</form>`;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedEmbed(true);
      setTimeout(() => setCopiedEmbed(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (created) {
    return (
      <div
        className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2"
        data-testid="inline-card-form-created"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="font-semibold truncate">{created.name} created (#{created.id})</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void copyEmbedSnippet()}
            className="h-7 px-2.5 text-[11px] border-[var(--chat-border)] bg-[var(--chat-surface-elevated)] text-[var(--chat-fg)] gap-1"
            data-testid="button-inline-form-copy-embed"
          >
            {copiedEmbed ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
            <span>{copiedEmbed ? "Copied" : "Copy HTML"}</span>
          </Button>
        </div>
        <p className="text-[11px] text-[var(--chat-fg-muted)] break-all">
          Endpoint: {created.submitUrl} (rate-limited + spam honeypot enabled)
        </p>
      </div>
    );
  }

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
      data-testid="inline-card-form"
    >
      <div className="flex items-center gap-2">
        <ClipboardList className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        <span className="font-semibold">Create Form Directly Here</span>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error}
        </p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--chat-fg-muted)]">Form name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
            data-testid="input-inline-form-name"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--chat-fg-muted)]">Notification email (optional)</span>
          <input
            type="email"
            value={notificationEmail}
            onChange={(e) => setNotificationEmail(e.target.value)}
            placeholder="you@business.com"
            className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
            data-testid="input-inline-form-email"
          />
        </label>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] text-[var(--chat-fg-muted)]">Includes Name, Email, Message + spam guard</span>
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() => void handleCreate()}
          className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
          data-testid="button-inline-form-create"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
          Create form
        </Button>
      </div>
    </div>
  );
}

export function ChatInlineProductCard({
  conversationId,
  messageId,
  sourcePrompt,
  assistantContent,
  intent,
}: {
  conversationId: number | null;
  messageId: string;
  sourcePrompt?: string;
  assistantContent?: string;
  intent?: string;
}) {
  const kind = detectInlineProductKind(sourcePrompt, intent);
  if (!kind) return null;
  const key = cardStorageKey(conversationId, messageId, kind);
  switch (kind) {
    case "analytics":
      return <InlineAnalyticsCard storageKey={key} />;
    case "forms":
      return <InlineFormCreatorCard sourcePrompt={sourcePrompt || ""} storageKey={key} />;
    case "image":
      return (
        <InlineImageCard
          conversationId={conversationId}
          sourcePrompt={sourcePrompt || ""}
          assistantContent={assistantContent}
          storageKey={key}
        />
      );
    case "video":
      return (
        <InlineVideoUnavailableCard
          sourcePrompt={sourcePrompt || ""}
          assistantContent={assistantContent}
        />
      );
    case "game":
      return (
        <InlineGameTurn
          sourcePrompt={sourcePrompt || ""}
          assistantContent={assistantContent}
        />
      );
    case "billing":
      return <InlineBillingCard storageKey={key} />;
    case "domain":
      return <InlineDomainCard sourcePrompt={sourcePrompt || ""} storageKey={key} />;
    case "seo":
      return <InlineSeoPwaCard mode="seo" />;
    case "pwa":
      return <InlineSeoPwaCard mode="pwa" />;
    case "ussd":
      return <InlineUssdCard sourcePrompt={sourcePrompt || ""} storageKey={key} />;
    case "chatbot":
      return <InlineChatbotCard sourcePrompt={sourcePrompt || ""} storageKey={key} />;
  }
}
