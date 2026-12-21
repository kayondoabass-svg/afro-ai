import { useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Loader2,
  Search,
  Smartphone,
  Sparkles,
  VideoOff,
} from "lucide-react";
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

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `idemp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// ============================================================================
// #1 INLINE IMAGE GENERATION (and honest Video unavailable state)
// ============================================================================

interface PersistedImageJob {
  jobId: string;
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  prompt: string;
  idempotencyKey: string;
  error?: string | null;
}

export function InlineVideoUnavailableCard() {
  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-1.5"
      data-testid="inline-card-video-unavailable"
    >
      <div className="flex items-center gap-2">
        <VideoOff className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        <span className="font-semibold">AI Video Generation Temporarily Unavailable</span>
      </div>
      <p className="text-[var(--chat-fg-muted)] leading-relaxed">
        Video generation is paused while we upgrade to the next-generation video model. No credits or daily video quota were used.
      </p>
    </div>
  );
}

export function InlineImageCard({
  sourcePrompt,
  storageKey,
}: {
  sourcePrompt: string;
  storageKey: string;
}) {
  const [persisted, setPersisted] = useState<PersistedImageJob | null>(() =>
    readStore<PersistedImageJob>(storageKey),
  );
  const [prompt, setPrompt] = useState(() => persisted?.prompt || sourcePrompt.trim());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempRef = useRef<string>(persisted?.idempotencyKey || makeIdempotencyKey());

  const persist = (next: PersistedImageJob) => {
    setPersisted(next);
    writeStore(storageKey, next);
  };

  // Resume polling automatically if a job is queued/running (including across page refresh!)
  useEffect(() => {
    if (!persisted?.jobId) return;
    if (persisted.status !== "queued" && persisted.status !== "running") return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/media/jobs/${encodeURIComponent(persisted.jobId)}`, {
          credentials: "include",
        });
        if (!res.ok || cancelled) return;
        const job = await res.json();
        if (cancelled) return;
        const nextStatus = job?.status as PersistedImageJob["status"];
        if (nextStatus && nextStatus !== persisted.status) {
          persist({
            ...persisted,
            status: nextStatus,
            error: job?.error || null,
          });
        }
      } catch {
        // Keep polling on transient network blips
      }
    };
    const timer = window.setInterval(() => void poll(), 2000);
    void poll();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persisted?.jobId, persisted?.status]);

  const handleGenerate = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setError("Describe the image you want to generate.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/media/jobs", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempRef.current,
        },
        body: JSON.stringify({
          kind: "image",
          prompt: cleanPrompt,
          idempotencyKey: idempRef.current,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.message || body?.error || `Could not start image generation (${res.status})`);
      }
      persist({
        jobId: String(body.id),
        status: (body.status || "queued") as PersistedImageJob["status"],
        prompt: cleanPrompt,
        idempotencyKey: idempRef.current,
        error: body.error || null,
      });
    } catch (e: any) {
      setError(e?.message || "Could not start image generation.");
    } finally {
      setSubmitting(false);
    }
  };

  if (persisted?.status === "queued" || persisted?.status === "running") {
    return (
      <div
        className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
        data-testid="inline-card-image-loading"
      >
        <div className="flex items-center gap-2">
          <Loader2 className="w-4 h-4 text-[var(--chat-gold)] animate-spin shrink-0" aria-hidden="true" />
          <span className="font-semibold">Creating your image…</span>
        </div>
        <div className="aspect-square max-w-[280px] w-full rounded-xl border border-[var(--chat-border)] bg-gradient-to-br from-[var(--chat-surface-elevated)] via-[var(--chat-bg)] to-[var(--chat-surface-elevated)] animate-pulse" />
        <p className="text-[11px] text-[var(--chat-fg-muted)] truncate">Prompt: {persisted.prompt}</p>
      </div>
    );
  }

  if (persisted?.status === "succeeded") {
    const assetUrl = `/api/media/jobs/${encodeURIComponent(persisted.jobId)}/asset`;
    return (
      <div
        className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
        data-testid="inline-card-image-ready"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Check className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="font-semibold truncate">Image ready</span>
          </div>
          <a
            href={assetUrl}
            download={`afro-ai-image-${persisted.jobId}.png`}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--chat-border)] bg-[var(--chat-surface-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--chat-fg)] hover:border-[var(--chat-gold)]"
            data-testid="button-inline-image-download"
          >
            <Download className="w-3.5 h-3.5 text-[var(--chat-gold)]" />
            <span>Download</span>
          </a>
        </div>
        <img
          src={assetUrl}
          alt={persisted.prompt}
          className="w-full max-w-[360px] rounded-xl border border-[var(--chat-border)] object-cover"
          data-testid="inline-card-image-preview"
        />
        <p className="text-[11px] text-[var(--chat-fg-muted)]">Available to download for 72 hours.</p>
      </div>
    );
  }

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
      data-testid="inline-card-image"
    >
      <div className="flex items-center gap-2">
        <ImageIcon className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        <span className="font-semibold">Generate Image Directly Here</span>
      </div>

      {(error || persisted?.error) && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error || persisted?.error}
        </p>
      )}

      <label className="block space-y-1">
        <span className="block text-[11px] text-[var(--chat-fg-muted)]">Image prompt</span>
        <textarea
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)] resize-none"
          data-testid="input-inline-image-prompt"
        />
      </label>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--chat-fg-muted)]">Uses 1 image from your daily quota · 1024×1024 PNG</span>
        <Button
          type="button"
          size="sm"
          disabled={submitting}
          onClick={() => void handleGenerate()}
          className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
          data-testid="button-inline-image-generate"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Sparkles className="w-3.5 h-3.5 mr-1" />}
          Confirm &amp; Generate
        </Button>
      </div>
    </div>
  );
}

// ============================================================================
// #9 USAGE / CREDITS & PESAPAL TOP-UP
// ============================================================================

const CREDIT_PACK_OPTIONS = [
  { key: "pack5", label: "$5 Pack", usd: 5 },
  { key: "pack10", label: "$10 Pack", usd: 10 },
  { key: "pack20", label: "$20 Pack", usd: 20 },
  { key: "pack50", label: "$50 Pack", usd: 50 },
] as const;

export function InlineBillingCard({ storageKey }: { storageKey: string }) {
  const [balanceCents, setBalanceCents] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPack, setSelectedPack] = useState<string>("pack10");
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(() => readStore<string>(storageKey));
  const [error, setError] = useState<string | null>(null);
  const idempRef = useRef<string>(makeIdempotencyKey());

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/payg/status", { credentials: "include" });
        if (!res.ok) throw new Error(`Could not load credit balance (${res.status})`);
        const data = await res.json();
        if (active) setBalanceCents(Number(data?.balanceCents ?? data?.creditBalanceCents ?? 0));
      } catch (e: any) {
        if (active) setError(e?.message || "Could not load billing status.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const handleCheckout = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/payg/topup", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempRef.current,
        },
        body: JSON.stringify({ pack: selectedPack, idempotencyKey: idempRef.current }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.message || `Checkout failed (${res.status})`);
      }
      const redirect = body?.redirectUrl || body?.redirect_url;
      if (!redirect) throw new Error("Pesapal checkout URL was not returned.");
      setCheckoutUrl(redirect);
      writeStore(storageKey, redirect);
      setConfirming(false);
    } catch (e: any) {
      setError(e?.message || "Could not start Pesapal checkout.");
    } finally {
      setSubmitting(false);
    }
  };

  const activePack = CREDIT_PACK_OPTIONS.find((p) => p.key === selectedPack) || CREDIT_PACK_OPTIONS[1];

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
      data-testid="inline-card-billing"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CreditCard className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
          <span className="font-semibold">Credits &amp; Pesapal Top-Up</span>
        </div>
        {!loading && balanceCents !== null && (
          <span className="font-semibold text-[var(--chat-gold)]" data-testid="inline-billing-balance">
            ${(balanceCents / 100).toFixed(2)} balance
          </span>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error}
        </p>
      )}

      {checkoutUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-2" data-testid="inline-billing-checkout-ready">
          <span className="text-[11px] text-[var(--chat-fg-muted)]">Pesapal checkout ready (verified server-side on return).</span>
          <a
            href={checkoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-md bg-[var(--chat-gold-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--chat-gold-fg)]"
            data-testid="link-inline-pesapal-pay"
          >
            <span>Open Pesapal</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5">
            {CREDIT_PACK_OPTIONS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => { setSelectedPack(p.key); setConfirming(false); }}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  selectedPack === p.key
                    ? "border-[var(--chat-gold)] bg-[var(--chat-gold-soft)] text-[var(--chat-gold)]"
                    : "border-[var(--chat-border)] bg-[var(--chat-bg)] text-[var(--chat-fg-muted)] hover:text-[var(--chat-fg)]"
                }`}
                data-testid={`button-pack-${p.key}`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[var(--chat-fg-muted)]">Mobile Money, Visa, Mastercard via Pesapal</span>
            {!confirming ? (
              <Button
                type="button"
                size="sm"
                onClick={() => setConfirming(true)}
                className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
                data-testid="button-inline-billing-review"
              >
                Top up {activePack.label}
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={submitting}
                onClick={() => void handleCheckout()}
                className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
                data-testid="button-inline-billing-confirm"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
                Confirm ${activePack.usd} via Pesapal
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ============================================================================
// #3 DOMAIN SEARCH & CONNECT
// ============================================================================

interface DomainResult {
  domainName: string;
  available: boolean;
  price?: number;
}

function extractDomainSeed(prompt: string): string {
  const m = prompt.match(/\b([a-z0-9][a-z0-9-]{1,40}\.[a-z]{2,12})\b/i);
  if (m) return m[1].toLowerCase();
  const words = prompt.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter((w) => w.length >= 3 && !["domain", "buy", "register", "check", "connect", "search", "need", "want", "for", "my", "website", "site", "the"].includes(w));
  return words[0] ? `${words[0]}.com` : "";
}

export function InlineDomainCard({
  sourcePrompt,
  storageKey,
}: {
  sourcePrompt: string;
  storageKey: string;
}) {
  const [tab, setTab] = useState<"search" | "connect">("search");
  const [query, setQuery] = useState(() => extractDomainSeed(sourcePrompt));
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<DomainResult[]>([]);
  const [selectedDomain, setSelectedDomain] = useState<DomainResult | null>(null);
  const [years, setYears] = useState(1);
  const [contact, setContact] = useState({ firstName: "", lastName: "", email: "", phone: "", city: "", country: "UG" });
  const [submitting, setSubmitting] = useState(false);
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(() => readStore<string>(storageKey));
  const [apps, setApps] = useState<Array<{ id: number; title: string; subdomain: string }>>([]);
  const [selectedAppId, setSelectedAppId] = useState<string>("");
  const [connectDomain, setConnectDomain] = useState(() => extractDomainSeed(sourcePrompt));
  const [connectedInfo, setConnectedInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const idempRef = useRef<string>(makeIdempotencyKey());

  useEffect(() => {
    if (tab !== "connect" || apps.length > 0) return;
    (async () => {
      try {
        const res = await fetch("/api/published-apps", { credentials: "include" });
        if (!res.ok) return;
        const list = await res.json();
        if (Array.isArray(list)) {
          setApps(list);
          if (list[0]?.id) setSelectedAppId(String(list[0].id));
        }
      } catch {
        // Ignore
      }
    })();
  }, [tab, apps.length]);

  const handleSearch = async () => {
    const clean = query.trim();
    if (!clean) {
      setError("Enter a domain name to search.");
      return;
    }
    setSearching(true);
    setError(null);
    setSelectedDomain(null);
    try {
      const res = await fetch("/api/domains/check", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: clean }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Domain search failed (${res.status})`);
      setResults(Array.isArray(body) ? body.slice(0, 5) : []);
    } catch (e: any) {
      setError(e?.message || "Could not check domain availability.");
    } finally {
      setSearching(false);
    }
  };

  const handleOrder = async () => {
    if (!selectedDomain) return;
    if (!contact.firstName.trim() || !contact.lastName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email.trim())) {
      setError("Enter registrant first name, last name, and a valid email address.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/domains/order", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempRef.current },
        body: JSON.stringify({
          domainName: selectedDomain.domainName,
          years,
          contact,
          idempotencyKey: idempRef.current,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Domain checkout failed (${res.status})`);
      const url = body?.redirectUrl || body?.redirect_url;
      if (!url) throw new Error("Pesapal checkout URL was not returned.");
      setCheckoutUrl(url);
      writeStore(storageKey, url);
    } catch (e: any) {
      setError(e?.message || "Could not create domain order.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConnect = async () => {
    if (!selectedAppId || !connectDomain.trim()) {
      setError("Select a published app and enter your domain.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/published-apps/${encodeURIComponent(selectedAppId)}/connect-domain`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: connectDomain.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `Could not connect domain (${res.status})`);
      setConnectedInfo(body?.message || "Domain saved. Point a CNAME record to afroaigroup.com and verify.");
    } catch (e: any) {
      setError(e?.message || "Could not connect domain.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
      data-testid="inline-card-domain"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
          <span className="font-semibold">Domains</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => { setTab("search"); setError(null); }}
            className={`rounded-md px-2 py-0.5 text-[11px] ${tab === "search" ? "bg-[var(--chat-gold-soft)] text-[var(--chat-gold)] font-medium" : "text-[var(--chat-fg-muted)]"}`}
          >
            Search &amp; Buy
          </button>
          <button
            type="button"
            onClick={() => { setTab("connect"); setError(null); }}
            className={`rounded-md px-2 py-0.5 text-[11px] ${tab === "connect" ? "bg-[var(--chat-gold-soft)] text-[var(--chat-gold)] font-medium" : "text-[var(--chat-fg-muted)]"}`}
            data-testid="button-domain-tab-connect"
          >
            Connect Existing
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error}
        </p>
      )}

      {tab === "search" ? (
        checkoutUrl ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-2">
            <span className="text-[11px] text-[var(--chat-fg-muted)]">Domain order ready for Pesapal payment.</span>
            <a
              href={checkoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md bg-[var(--chat-gold-strong)] px-2.5 py-1 text-[11px] font-medium text-[var(--chat-gold-fg)]"
            >
              <span>Pay via Pesapal</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex gap-1.5">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="mybusiness.com"
                className="flex-1 min-w-0 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs text-[var(--chat-fg)] outline-none focus:border-[var(--chat-gold)]"
                data-testid="input-inline-domain-query"
              />
              <Button
                type="button"
                size="sm"
                disabled={searching}
                onClick={() => void handleSearch()}
                className="h-8 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
                data-testid="button-inline-domain-search"
              >
                {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              </Button>
            </div>

            {results.length > 0 && (
              <ul className="space-y-1">
                {results.map((r) => (
                  <li key={r.domainName} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5">
                    <span className="font-medium truncate">{r.domainName}</span>
                    {r.available ? (
                      <button
                        type="button"
                        onClick={() => setSelectedDomain(r)}
                        className="shrink-0 rounded-md bg-[var(--chat-gold-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--chat-gold)] hover:underline"
                        data-testid={`button-select-domain-${r.domainName}`}
                      >
                        {r.price ? `$${Number(r.price).toFixed(2)}/yr · Register` : "Register"}
                      </button>
                    ) : (
                      <span className="shrink-0 text-[11px] text-[var(--chat-fg-muted)]">Taken</span>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {selectedDomain && (
              <div className="rounded-lg border border-[var(--chat-gold)]/40 bg-[var(--chat-bg)] p-2.5 space-y-2" data-testid="inline-domain-registrant-form">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">Register {selectedDomain.domainName}</span>
                  <select
                    value={years}
                    onChange={(e) => setYears(Number(e.target.value))}
                    className="rounded border border-[var(--chat-border)] bg-[var(--chat-surface)] px-1.5 py-0.5 text-[11px]"
                    aria-label="Registration years"
                  >
                    <option value={1}>1 year</option>
                    <option value={2}>2 years</option>
                  </select>
                </div>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  <input placeholder="First name" value={contact.firstName} onChange={(e) => setContact({ ...contact, firstName: e.target.value })} className="rounded border border-[var(--chat-border)] bg-[var(--chat-surface)] px-2 py-1 text-xs" />
                  <input placeholder="Last name" value={contact.lastName} onChange={(e) => setContact({ ...contact, lastName: e.target.value })} className="rounded border border-[var(--chat-border)] bg-[var(--chat-surface)] px-2 py-1 text-xs" />
                  <input type="email" placeholder="Registrant email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} className="rounded border border-[var(--chat-border)] bg-[var(--chat-surface)] px-2 py-1 text-xs" />
                  <input placeholder="Phone (+256...)" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} className="rounded border border-[var(--chat-border)] bg-[var(--chat-surface)] px-2 py-1 text-xs" />
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={submitting}
                  onClick={() => void handleOrder()}
                  className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
                  data-testid="button-inline-domain-confirm"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
                  Confirm {years}yr order via Pesapal
                </Button>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="space-y-2">
          {connectedInfo ? (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-emerald-200" data-testid="inline-domain-connected">
              {connectedInfo}
            </p>
          ) : (
            <>
              {apps.length > 1 && (
                <select
                  value={selectedAppId}
                  onChange={(e) => setSelectedAppId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2 py-1.5 text-xs"
                  aria-label="Published app"
                >
                  {apps.map((a) => (
                    <option key={a.id} value={String(a.id)}>{a.title || a.subdomain}</option>
                  ))}
                </select>
              )}
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={connectDomain}
                  onChange={(e) => setConnectDomain(e.target.value)}
                  placeholder="yourdomain.com"
                  className="flex-1 min-w-0 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={submitting || !selectedAppId}
                  onClick={() => void handleConnect()}
                  className="h-8 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
                  data-testid="button-inline-domain-connect"
                >
                  Connect
                </Button>
              </div>
              <p className="text-[11px] text-[var(--chat-fg-muted)]">
                After connecting, add a CNAME pointing to afroaigroup.com (DNS verification runs automatically).
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// #7 SEO & PWA ONE-TAP (with explicit published-app picker + SEO diff preview)
// ============================================================================

export function InlineSeoPwaCard({
  mode,
}: {
  mode: "seo" | "pwa";
}) {
  const [apps, setApps] = useState<Array<{ id: number; title: string; subdomain: string }>>([]);
  const [selectedAppId, setSelectedAppId] = useState<string>("");
  const [loadingApps, setLoadingApps] = useState(true);
  const [currentSeo, setCurrentSeo] = useState<{ metaTitle?: string; metaDescription?: string } | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftDesc, setDraftDesc] = useState("");
  const [pwaSnippet, setPwaSnippet] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/published-apps", { credentials: "include" });
        if (!res.ok) throw new Error(`Could not load published apps (${res.status})`);
        const list = await res.json();
        if (active && Array.isArray(list)) {
          setApps(list);
          if (list[0]?.id) setSelectedAppId(String(list[0].id));
        }
      } catch (e: any) {
        if (active) setError(e?.message || "Could not load your published apps.");
      } finally {
        if (active) setLoadingApps(false);
      }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (mode !== "seo" || !selectedAppId) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/seo/${encodeURIComponent(selectedAppId)}`, { credentials: "include" });
        if (!res.ok) return;
        const data = await res.json();
        if (!active) return;
        setCurrentSeo({ metaTitle: data?.metaTitle || "", metaDescription: data?.metaDescription || "" });
        setDraftTitle(data?.metaTitle || "");
        setDraftDesc(data?.metaDescription || "");
      } catch {
        // Ignore
      }
    })();
    return () => { active = false; };
  }, [mode, selectedAppId]);

  const handleSaveSeo = async () => {
    if (!selectedAppId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/seo/${encodeURIComponent(selectedAppId)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ metaTitle: draftTitle.trim(), metaDescription: draftDesc.trim() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.message || `Failed to save SEO (${res.status})`);
      }
      setCurrentSeo({ metaTitle: draftTitle.trim(), metaDescription: draftDesc.trim() });
      setSaved(true);
    } catch (e: any) {
      setError(e?.message || "Could not save SEO settings.");
    } finally {
      setBusy(false);
    }
  };

  const handleGeneratePwa = async () => {
    if (!selectedAppId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/pwa/generate", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publishedAppId: Number(selectedAppId) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.message || `PWA generation failed (${res.status})`);
      setPwaSnippet(body?.headSnippet || `<link rel="manifest" href="/manifest.json" />`);
    } catch (e: any) {
      setError(e?.message || "Could not generate PWA files.");
    } finally {
      setBusy(false);
    }
  };

  const hasSeoDiff =
    mode === "seo" &&
    currentSeo !== null &&
    (draftTitle.trim() !== (currentSeo.metaTitle || "") || draftDesc.trim() !== (currentSeo.metaDescription || ""));

  return (
    <div
      className="rounded-xl border border-[var(--chat-border)] bg-[var(--chat-surface)] p-3 text-xs text-[var(--chat-fg)] space-y-2.5"
      data-testid={mode === "seo" ? "inline-card-seo" : "inline-card-pwa"}
    >
      <div className="flex items-center gap-2">
        {mode === "seo" ? (
          <Search className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        ) : (
          <Smartphone className="w-4 h-4 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
        )}
        <span className="font-semibold">{mode === "seo" ? "Apply SEO Metadata" : "Make Installable Mobile App (PWA)"}</span>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-red-200" data-testid="inline-card-error">
          {error}
        </p>
      )}

      {loadingApps ? (
        <p className="text-[var(--chat-fg-muted)]">Loading your published apps…</p>
      ) : apps.length === 0 ? (
        <p className="text-[var(--chat-fg-muted)]">Publish an app first, then apply {mode.toUpperCase()} directly from chat.</p>
      ) : (
        <div className="space-y-2">
          {apps.length > 1 && (
            <label className="block space-y-1">
              <span className="block text-[11px] text-[var(--chat-fg-muted)]">Select published app</span>
              <select
                value={selectedAppId}
                onChange={(e) => { setSelectedAppId(e.target.value); setSaved(false); setPwaSnippet(null); }}
                className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2 py-1.5 text-xs"
                data-testid="select-inline-published-app"
              >
                {apps.map((a) => (
                  <option key={a.id} value={String(a.id)}>{a.title || a.subdomain}</option>
                ))}
              </select>
            </label>
          )}

          {mode === "seo" ? (
            saved ? (
              <div className="flex items-center gap-2 text-emerald-300" data-testid="inline-seo-saved">
                <Check className="w-4 h-4 shrink-0" />
                <span>SEO metadata saved to live app.</span>
              </div>
            ) : (
              <div className="space-y-2">
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  maxLength={70}
                  placeholder="Page title (under 60 chars)"
                  className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs"
                  data-testid="input-inline-seo-title"
                />
                <textarea
                  rows={2}
                  value={draftDesc}
                  onChange={(e) => setDraftDesc(e.target.value)}
                  maxLength={170}
                  placeholder="Meta description (under 160 chars)"
                  className="w-full rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-xs resize-none"
                  data-testid="input-inline-seo-description"
                />
                {hasSeoDiff && (
                  <div className="rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-1.5 text-[11px] space-y-0.5" data-testid="inline-seo-diff">
                    <div className="text-[var(--chat-fg-muted)]">Before: {currentSeo?.metaTitle || "(empty)"}</div>
                    <div className="text-[var(--chat-gold)]">After: {draftTitle.trim() || "(empty)"}</div>
                  </div>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={busy || !hasSeoDiff}
                  onClick={() => void handleSaveSeo()}
                  className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
                  data-testid="button-inline-seo-save"
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
                  Apply SEO changes
                </Button>
              </div>
            )
          ) : pwaSnippet ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--chat-border)] bg-[var(--chat-bg)] px-2.5 py-2" data-testid="inline-pwa-ready">
              <span className="text-emerald-300 font-medium">PWA manifest &amp; service worker ready</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(pwaSnippet).catch(() => {});
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
                className="h-7 px-2 text-[11px] border-[var(--chat-border)]"
              >
                {copied ? <Check className="w-3 h-3 mr-1 text-emerald-400" /> : <Copy className="w-3 h-3 mr-1" />}
                {copied ? "Copied" : "Copy snippet"}
              </Button>
            </div>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => void handleGeneratePwa()}
              className="h-7 px-3 text-xs bg-[var(--chat-gold-strong)] hover:bg-[var(--chat-gold-strong-hover)] text-[var(--chat-gold-fg)]"
              data-testid="button-inline-pwa-generate"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : null}
              Generate PWA files
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
