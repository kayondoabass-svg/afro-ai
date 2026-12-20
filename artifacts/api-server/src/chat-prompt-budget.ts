import type { ChatMessage } from "./ai-chat-provider";
import type { ChatIntent } from "./services/chatRouter";

export const PROMPT_VERSIONS = {
  founder: "founder-v2.1",
  builder: "builder-v2.1",
  document: "document-v2.1",
  workspaceQa: "workspace-qa-v2.1",
  generalChat: "general-chat-v2.1",
  media: "media-v2.1",
} as const;

export function resolvePromptVersion(isFounder: boolean, intent: ChatIntent): string {
  if (isFounder) return PROMPT_VERSIONS.founder;
  switch (intent) {
    case "APP_OR_WEBSITE":
      return PROMPT_VERSIONS.builder;
    case "DOCUMENT_GEN":
      return PROMPT_VERSIONS.document;
    case "WORKSPACE_QA":
      return PROMPT_VERSIONS.workspaceQa;
    case "IMAGE_GEN":
    case "VIDEO_GEN":
      return PROMPT_VERSIONS.media;
    default:
      return PROMPT_VERSIONS.generalChat;
  }
}

/**
 * Tiny, strictly intent-gated few-shot examples for known tricky routing cases.
 * Returns empty string for APP_OR_WEBSITE / media / document so Starter builder budgets stay lean.
 */
export function getIntentFewShotBlock(intent: ChatIntent): string {
  if (intent === "GENERAL_CHAT") {
    return `\n\n=== CALIBRATION EXAMPLES ===
- User: "hello" (even inside an imported project) -> Reply warmly in 1-2 sentences and ask what they'd like to do; do NOT output HTML or a build plan.
- User: "How do I send emails with Afro AI?" -> Answer plainly from Afro AI's Email API docs (/email-api, AWS SES, verified domain, sk_live_ key on server) without generating a website.
=== END CALIBRATION EXAMPLES ===`;
  }
  if (intent === "WORKSPACE_QA") {
    return `\n\n=== CALIBRATION EXAMPLES ===
- User: "What does this repo do?" -> Summarize directly from the active workspace README/files in plain language; do NOT emit HTML or modify files.
=== END CALIBRATION EXAMPLES ===`;
  }
  return "";
}

export function estimateMessageTokens(content: ChatMessage["content"]): number {
  if (typeof content === "string") {
    return Math.ceil(content.length / 4) + 4;
  }
  if (Array.isArray(content)) {
    let total = 4;
    for (const part of content) {
      if (part.type === "text") total += Math.ceil((part.text || "").length / 4);
      else if (part.type === "image_url") total += 256; // conservative image token estimate
    }
    return total;
  }
  return 4;
}

export interface TrimHistoryResult {
  messages: ChatMessage[];
  trimmedTurns: number;
  estimatedInputTokens: number;
}

/**
 * Gracefully trims ONLY the oldest complete user+assistant turn pairs from
 * conversation history before fitJobOutput runs.
 *
 * Invariants:
 * - Never modifies or trims the system prompt (passed separately for estimation only).
 * - Never drops the latest user message.
 * - Preserves clean user/assistant role alternation for Gemini & OpenAI.
 * - If even system + latest user message exceeds maxBudgetTokens, leaves the latest
 *   user message intact so fitJobOutput still enforces its 402 safety protection.
 */
export function trimConversationHistoryForBudget(params: {
  systemContent: string;
  history: ChatMessage[];
  maxBudgetTokens: number;
  reservedOutputTokens: number;
}): TrimHistoryResult {
  const { systemContent, history, maxBudgetTokens, reservedOutputTokens } = params;
  const systemTokens = estimateMessageTokens(systemContent);
  const inputLimit = Math.max(0, maxBudgetTokens - reservedOutputTokens);

  const calcTotal = (msgs: ChatMessage[]) =>
    systemTokens + msgs.reduce((sum, m) => sum + estimateMessageTokens(m.content), 0);

  if (history.length <= 1 || calcTotal(history) <= inputLimit) {
    return {
      messages: history,
      trimmedTurns: 0,
      estimatedInputTokens: calcTotal(history),
    };
  }

  // Always preserve the final user turn (everything from the last user message onward)
  let lastUserIdx = -1;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  if (lastUserIdx <= 0) {
    return {
      messages: history,
      trimmedTurns: 0,
      estimatedInputTokens: calcTotal(history),
    };
  }

  const keptTail = history.slice(lastUserIdx);
  const prior = history.slice(0, lastUserIdx);

  // Group prior messages into oldest-first turns, marking ONLY complete user+assistant pairs as trimmable
  const units: Array<{ msgs: ChatMessage[]; trimmable: boolean }> = [];
  let i = 0;
  while (i < prior.length) {
    const cur = prior[i];
    const next = prior[i + 1];
    if (cur.role === "user" && next && next.role === "assistant") {
      units.push({ msgs: [cur, next], trimmable: true });
      i += 2;
    } else {
      units.push({ msgs: [cur], trimmable: false });
      i += 1;
    }
  }

  let trimmedTurns = 0;
  while (units.length > 0 && units[0].trimmable) {
    const candidate = [...units.flatMap((u) => u.msgs), ...keptTail];
    if (calcTotal(candidate) <= inputLimit) {
      return {
        messages: candidate,
        trimmedTurns,
        estimatedInputTokens: calcTotal(candidate),
      };
    }
    units.shift();
    trimmedTurns++;
  }

  const remaining = [...units.flatMap((u) => u.msgs), ...keptTail];
  // If still over budget (e.g. unpaired oversized message or single latest turn), fitJobOutput handles 402 safely
  return {
    messages: remaining,
    trimmedTurns,
    estimatedInputTokens: calcTotal(remaining),
  };
}
