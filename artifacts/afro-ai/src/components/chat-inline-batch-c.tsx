import { useState } from "react";
import { Bot, Check, Copy, ExternalLink, Loader2, PhoneCall, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";

function readStore<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeStore(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota failures
  }
}

// ============================================================================
// #5 USSD BUILDER INLINE CARD (never renders or stores private apiKey)
// ============================================================================

interface CreatedUssdSummary {
  id: number;
  name: string;
  description: string;
}

export function InlineUssdCard({
  sourcePrompt,
  storageKey,
}: {
  sourcePrompt: string;
  storageKey: string;
}) {
  const [name, setName] = useState(() => {
    const m = sourcePrompt.match(/(?:for|named|called)\s+([A-Za-z0-9][A-Za-z0-9\s-]{2,36})/i);
    return m ? `${m[1].trim()} USSD` : "My Business USSD";
  });
  const [description, setDescription] = useState("Interactive USSD menu powered by Afro AI");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [upgradeHint, setUpgradeHint] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedUssdSummary | null>(() =>
    readStore<CreatedUssdSummary>(storageKey),
  );

  const handleCreate = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Enter a name for your USSD app.");
      return;
    }
    setSaving(true);
    setError(null);
    setUpgradeHint(null);
    try {
      const res = await fetch("/api/ussd/apps", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName.slice(0, 80),
          description: description.trim().slice(0, 155),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 403 && body?.message === "SUBSCRIPTION_REQUIRED") {
        setUpgradeHint("An active USSD plan is required before creating a USSD app.");
        return;
      }
      if (res.status === 403 && body?.message === "APP_LIMIT_REACHED") {
        setUpgradeHint(`You reached your ${body?.plan || "current"} USSD app limit (${body?.limit ?? 1}).`);
        return;
      }
      if (!res.ok) {
        throw new Error(body?.message || `Could not create USSD app (${res.status})`);
      }
      // Security guardrail: store ONLY public metadata; never store or display body.apiKey in chat.
      const next: CreatedUssdSummary = {
        id: Number(body.id),
        name: String(body.name || cleanName),
        description: String(body.description || description.trim()),
      };
      setCreated(next);
      writeStore(storageKey, next);
    } catch (e: any) {
      setError(e?.message || "Could not create USSD app.");
    } finally {
      setSaving(false);
    }
  };

  if (created) {
    return (
      <div
        className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2"
        data-testid="inline-card-ussd-created"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="font-semibold truncate">{created.name} created (#{created.id})</span>
          </div>
          <a
            href="/ussd/apps"
            className="inline-flex items-center gap-1 rounded-md border border-[var(--chat-border)] bg-[var(--chat-surface-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--chat-gold)] hover:underline"
          >
            <span>Manage keys</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
        <div className="rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-2 font-mono text-[11px] text-[var(--chat-fg-muted)] space-y-0.5">
          <div className="text-[var(--chat-fg)] font-semibold">{created.name}</div>
          <div>1. Ask AI Assistant</div>
          <div>2. About</div>
          <div>3. Support</div>
        </div>
        <p className="text-[11px] text-[var(--chat-fg-muted)] flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[var(--chat-gold)] shrink-0" />
          <span>Private gateway credentials are kept hidden from chat — view them in My USSD Apps.</span>
        </p>
      </div>
    );
  }

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
      data-testid="inline-card-ussd"
    >
      <div className="flex items-center gap-2">
        <PhoneCall className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        <span className="font-semibold">Create USSD App Directly Here</span>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error}
        </p>
      )}

      {upgradeHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--chat-gold)]/40 bg-[var(--chat-gold-soft)] px-2.5 py-2" data-testid="inline-ussd-upgrade">
          <span>{upgradeHint}</span>
          <a href="/ussd" className="font-semibold text-[var(--chat-gold)] underline">Activate USSD plan</a>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--chat-fg-muted)]">USSD app name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
            data-testid="input-inline-ussd-name"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--chat-fg-muted)]">Short about text (≤155 chars)</span>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={155}
            className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
            data-testid="input-inline-ussd-desc"
          />
        </label>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--chat-fg-muted)]">Enforces your USSD plan quota automatically</span>
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() => void handleCreate()}
          className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
          data-testid="button-inline-ussd-create"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
          Create USSD app
        </Button>
      </div>
    </div>
  );
}

// ============================================================================
// #6 CHATBOT API INLINE CARD (public embed ID only; NEVER exposes private apiKey)
// ============================================================================

interface CreatedChatbotSummary {
  id: number;
  name: string;
  websiteUrl: string;
  publicEmbedId?: string | null;
}

export function InlineChatbotCard({
  sourcePrompt,
  storageKey,
}: {
  sourcePrompt: string;
  storageKey: string;
}) {
  const [name, setName] = useState("Customer Support Bot");
  const [websiteUrl, setWebsiteUrl] = useState(() => {
    const m = sourcePrompt.match(/\bhttps?:\/\/[^\s]+|\b[a-z0-9][a-z0-9-]{1,40}\.[a-z]{2,12}\b/i);
    if (!m) return "";
    return m[0].startsWith("http") ? m[0] : `https://${m[0]}`;
  });
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [upgradeHint, setUpgradeHint] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedChatbotSummary | null>(() =>
    readStore<CreatedChatbotSummary>(storageKey),
  );

  const handleCreate = async () => {
    const cleanName = name.trim();
    if (!cleanName) {
      setError("Enter a name for your chatbot.");
      return;
    }
    setSaving(true);
    setError(null);
    setUpgradeHint(null);
    try {
      const res = await fetch("/api/chatbots", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: cleanName.slice(0, 80),
          websiteUrl: websiteUrl.trim() || undefined,
          greeting: `Hi! Welcome to ${cleanName.slice(0, 60)}. How can I help you today?`,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status === 403 && (body?.message === "SUBSCRIPTION_REQUIRED" || body?.message === "BOT_LIMIT_REACHED")) {
        setUpgradeHint(
          body?.message === "BOT_LIMIT_REACHED"
            ? `You reached your ${body?.plan || "current"} chatbot limit (${body?.limit ?? 1}).`
            : "Upgrade your Chatbot plan to create additional chatbots.",
        );
        return;
      }
      if (!res.ok) {
        throw new Error(body?.message || `Could not create chatbot (${res.status})`);
      }
      // Security guardrail: NEVER read, store, or display body.apiKey (afroai_...) in chat!
      const next: CreatedChatbotSummary = {
        id: Number(body.id),
        name: String(body.name || cleanName),
        websiteUrl: String(body.websiteUrl || websiteUrl.trim()),
        publicEmbedId: typeof body.publicEmbedId === "string" && !body.publicEmbedId.startsWith("afroai_")
          ? body.publicEmbedId
          : null,
      };
      setCreated(next);
      writeStore(storageKey, next);
    } catch (e: any) {
      setError(e?.message || "Could not create chatbot.");
    } finally {
      setSaving(false);
    }
  };

  if (created) {
    const origin = typeof window !== "undefined" ? window.location.origin : "https://afroaigroup.com";
    const publicSnippet = created.publicEmbedId
      ? `<script src="${origin}/widget.js" data-embed-id="${created.publicEmbedId}" async></script>`
      : null;

    return (
      <div
        className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2"
        data-testid="inline-card-chatbot-created"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="font-semibold truncate">{created.name} created (#{created.id})</span>
          </div>
          <div className="flex items-center gap-1.5">
            {publicSnippet && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(publicSnippet).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="h-7 px-2 text-[11px] border-[var(--chat-border)]"
                data-testid="button-inline-chatbot-copy"
              >
                {copied ? <Check className="w-3 h-3 mr-1 text-emerald-400" /> : <Copy className="w-3 h-3 mr-1" />}
                {copied ? "Copied" : "Copy Embed"}
              </Button>
            )}
            <a
              href="/chatbots"
              className="inline-flex items-center gap-1 rounded-md border border-[var(--chat-border)] bg-[var(--chat-surface-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--chat-gold)] hover:underline"
            >
              <span>Verify domain</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
        <p className="text-[11px] text-[var(--chat-fg-muted)] flex items-center gap-1">
          <ShieldCheck className="w-3.5 h-3.5 text-[var(--chat-gold)] shrink-0" />
          <span>Private API keys are never printed in chat. Complete domain verification in Chatbot API to go live.</span>
        </p>
      </div>
    );
  }

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
      data-testid="inline-card-chatbot"
    >
      <div className="flex items-center gap-2">
        <Bot className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        <span className="font-semibold">Create Customer Chatbot Directly Here</span>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error}
        </p>
      )}

      {upgradeHint && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--chat-gold)]/40 bg-[var(--chat-gold-soft)] px-2.5 py-2" data-testid="inline-chatbot-upgrade">
          <span>{upgradeHint}</span>
          <a href="/chatbots" className="font-semibold text-[var(--chat-gold)] underline">View Chatbot plans</a>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--chat-fg-muted)]">Chatbot name</span>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
            data-testid="input-inline-chatbot-name"
          />
        </label>
        <label className="space-y-1">
          <span className="block text-[11px] text-[var(--chat-fg-muted)]">Website URL (optional)</span>
          <input
            type="url"
            value={websiteUrl}
            onChange={(e) => setWebsiteUrl(e.target.value)}
            placeholder="https://mybusiness.com"
            className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
            data-testid="input-inline-chatbot-url"
          />
        </label>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--chat-fg-muted)]">Enforces plan quota &amp; hides private API secrets</span>
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() => void handleCreate()}
          className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
          data-testid="button-inline-chatbot-create"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
          Create chatbot
        </Button>
      </div>
    </div>
  );
}
