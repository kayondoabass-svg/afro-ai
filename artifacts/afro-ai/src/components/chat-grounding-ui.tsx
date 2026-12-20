import { ArrowDown, BookOpen, FileText, ShieldCheck, Smartphone, Sparkles } from "lucide-react";

export interface ChatGroundedSource {
  label: string;
  kind: "platform_public" | "user_kb" | "workspace";
}

function compactSourceLabel(raw: string, kind: ChatGroundedSource["kind"]): string {
  const clean = raw.trim();
  if (kind !== "platform_public") return clean.slice(0, 32);
  const lower = clean.toLowerCase();
  if (lower.includes("media studio")) return "Media Studio";
  if (lower.includes("templates")) return "Templates";
  if (lower.includes("email api")) return "Developer APIs";
  if (lower.includes("afro auth")) return "Afro Auth";
  if (lower.includes("mcp")) return "MCP Guide";
  if (lower.includes("keyo studio")) return "KEYO Studio";
  if (lower.includes("platform overview") || lower.includes("readme")) return "Platform Guide";
  if (lower.startsWith("afro ai faq")) {
    const cat = clean.replace(/^afro ai faq\s*[—–-]\s*/i, "").trim();
    return cat ? `FAQ · ${cat}`.slice(0, 26) : "FAQ";
  }
  return clean.replace(/^afro ai\s+/i, "").slice(0, 26);
}

export function parseGroundedSourcesEvent(evt: unknown): ChatGroundedSource[] | null {
  if (!evt || typeof evt !== "object") return null;
  const candidate = evt as { type?: unknown; sources?: unknown };
  if (candidate.type !== "sources" || !Array.isArray(candidate.sources)) return null;
  const cleaned: ChatGroundedSource[] = [];
  for (const item of candidate.sources) {
    if (!item || typeof item !== "object") continue;
    const rawLabel = (item as { label?: unknown }).label;
    const rawKind = (item as { kind?: unknown }).kind;
    if (typeof rawLabel !== "string" || !rawLabel.trim()) continue;
    const kind: ChatGroundedSource["kind"] =
      rawKind === "platform_public" || rawKind === "user_kb" || rawKind === "workspace"
        ? rawKind
        : "platform_public";
    const label = compactSourceLabel(rawLabel, kind);
    if (!cleaned.some((s) => s.label.toLowerCase() === label.toLowerCase())) {
      cleaned.push({ label, kind });
    }
  }
  return cleaned.length > 0 ? cleaned.slice(0, 2) : null;
}

export function ChatSourcePills({ sources }: { sources?: ChatGroundedSource[] }) {
  if (!sources || sources.length === 0) return null;
  const visibleSources = sources.slice(0, 2);
  return (
    <div
      className="flex flex-wrap items-center gap-1.5 pt-1"
      aria-label="Grounded sources"
      data-testid="chat-source-pills"
    >
      {visibleSources.map((src) => {
        const Icon = src.kind === "workspace" ? FileText : BookOpen;
        return (
          <span
            key={`${src.kind}-${src.label}`}
            className="inline-flex items-center gap-1 rounded-full border border-[var(--chat-border)] bg-[var(--chat-surface)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--chat-fg-muted)]"
            data-testid="chat-source-pill"
          >
            <Icon className="w-3 h-3 text-[var(--chat-gold)] shrink-0" aria-hidden="true" />
            <span className="truncate max-w-[160px]">From: {compactSourceLabel(src.label, src.kind)}</span>
          </span>
        );
      })}
    </div>
  );
}

export function ScrollToBottomButton({
  visible,
  onClick,
  className = "",
}: {
  visible: boolean;
  onClick: () => void;
  className?: string;
}) {
  if (!visible) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Scroll to latest message"
      data-testid="button-scroll-to-bottom"
      className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-full border border-[var(--chat-border-strong)] bg-[var(--chat-surface-elevated)] text-xs font-medium text-[var(--chat-fg)] shadow-lg backdrop-blur-md hover:border-[var(--chat-gold)] active:scale-95 transition-all ${className}`}
    >
      <ArrowDown className="w-3.5 h-3.5 text-[var(--chat-gold)]" aria-hidden="true" />
      <span>Latest</span>
    </button>
  );
}

export interface WorkspaceQuickChip {
  id: string;
  label: string;
  prompt: string;
}

export function getWorkspaceQuickChips(hasWorkspaceFiles: boolean): WorkspaceQuickChip[] {
  if (hasWorkspaceFiles) {
    return [
      {
        id: "summarize-app",
        label: "Summarize",
        prompt: "Read the README and project files in this workspace and summarize what my app does and what I should improve next.",
      },
      {
        id: "check-security",
        label: "Security",
        prompt: "Review SECURITY.md and my workspace files and highlight any security improvements I should make.",
      },
      {
        id: "mobile-layout",
        label: "Mobile UX",
        prompt: "Review how my app looks on mobile screens and suggest concrete responsive layout improvements.",
      },
    ];
  }
  return [
    {
      id: "improve-mobile",
      label: "Mobile UX",
      prompt: "Make this website cleaner and easier to read on mobile phones.",
    },
  ];
}

export function WorkspaceQuickChips({
  hasWorkspaceFiles,
  disabled,
  onSelect,
}: {
  hasWorkspaceFiles: boolean;
  disabled?: boolean;
  onSelect: (prompt: string) => void;
}) {
  const chips = getWorkspaceQuickChips(hasWorkspaceFiles);
  return (
    <div className="relative mb-2">
      <div
        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pr-6 no-scrollbar"
        aria-label="Project quick actions"
        data-testid="workspace-quick-chips"
      >
        {chips.map((chip) => {
          const Icon =
            chip.id === "check-security"
              ? ShieldCheck
              : chip.id === "mobile-layout" || chip.id === "improve-mobile"
              ? Smartphone
              : Sparkles;
          return (
            <button
              key={chip.id}
              type="button"
              disabled={disabled}
              onClick={() => onSelect(chip.prompt)}
              data-testid={`quick-chip-${chip.id}`}
              className="inline-flex items-center gap-1.5 shrink-0 rounded-full border border-[var(--chat-border)] bg-[var(--chat-surface)] px-3 py-1 text-xs font-medium text-[var(--chat-fg-muted)] hover:border-[var(--chat-border-strong)] hover:text-[var(--chat-fg)] hover:bg-[var(--chat-surface-elevated)] disabled:opacity-50 transition-colors"
            >
              <Icon className="w-3 h-3 text-[var(--chat-gold)]" aria-hidden="true" />
              <span>{chip.label}</span>
            </button>
          );
        })}
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[var(--chat-bg)] to-transparent"
      />
    </div>
  );
}
