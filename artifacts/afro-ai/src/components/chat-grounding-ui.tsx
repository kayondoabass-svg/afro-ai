import { ArrowDown, BookOpen, FileText, ShieldCheck, Smartphone, Sparkles } from "lucide-react";

export interface ChatGroundedSource {
  label: string;
  kind: "platform_public" | "user_kb" | "workspace";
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
    const label = rawLabel.trim().slice(0, 48);
    if (!cleaned.some((s) => s.label.toLowerCase() === label.toLowerCase())) {
      cleaned.push({ label, kind });
    }
  }
  return cleaned.length > 0 ? cleaned.slice(0, 4) : null;
}

export function ChatSourcePills({ sources }: { sources?: ChatGroundedSource[] }) {
  if (!sources || sources.length === 0) return null;
  return (
    <div
      className="flex flex-wrap items-center gap-1.5 pt-1"
      aria-label="Grounded sources"
      data-testid="chat-source-pills"
    >
      {sources.map((src) => {
        const Icon = src.kind === "workspace" ? FileText : BookOpen;
        return (
          <span
            key={`${src.kind}-${src.label}`}
            className="inline-flex items-center gap-1 rounded-full border border-zinc-700/70 bg-zinc-900/70 px-2.5 py-0.5 text-[11px] font-medium text-zinc-300"
            data-testid="chat-source-pill"
          >
            <Icon className="w-3 h-3 text-amber-400/90 shrink-0" aria-hidden="true" />
            <span className="truncate max-w-[200px]">From: {src.label}</span>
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
      className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-full border border-zinc-700/80 bg-zinc-900/90 text-xs font-medium text-zinc-100 shadow-lg backdrop-blur-md hover:bg-zinc-800 hover:border-amber-400/60 active:scale-95 transition-all ${className}`}
    >
      <ArrowDown className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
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
        label: "Summarize my app",
        prompt: "Read the README and project files in this workspace and summarize what my app does and what I should improve next.",
      },
      {
        id: "check-security",
        label: "Check security",
        prompt: "Review SECURITY.md and my workspace files and highlight any security improvements I should make.",
      },
      {
        id: "mobile-layout",
        label: "Improve mobile layout",
        prompt: "Review how my app looks on mobile screens and suggest concrete responsive layout improvements.",
      },
    ];
  }
  return [
    {
      id: "improve-mobile",
      label: "Improve mobile layout",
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
    <div
      className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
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
            className="inline-flex items-center gap-1.5 shrink-0 rounded-full border border-zinc-800 bg-zinc-900/80 px-3 py-1 text-xs font-medium text-zinc-300 hover:border-amber-400/50 hover:text-zinc-100 hover:bg-zinc-800/80 disabled:opacity-50 transition-colors"
          >
            <Icon className="w-3 h-3 text-amber-400/90" aria-hidden="true" />
            <span>{chip.label}</span>
          </button>
        );
      })}
    </div>
  );
}
