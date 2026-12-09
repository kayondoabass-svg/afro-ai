export type ChatIntent =
  | "DOCUMENT_GEN"
  | "IMAGE_GEN"
  | "VIDEO_GEN"
  | "APP_OR_WEBSITE"
  | "GENERAL_CHAT";

export interface ChatActiveContext {
  currentRoute?: string | null;
  activeProjectId?: number | null;
  hasGeneratedCode?: boolean;
  lastIntent?: ChatIntent | null;
}

export interface ChatCapabilitySpec {
  id: ChatIntent;
  label: string;
  description: string;
  doNotUseFor: string;
}

export const CHAT_CAPABILITIES: Record<ChatIntent, ChatCapabilitySpec> = {
  DOCUMENT_GEN: {
    id: "DOCUMENT_GEN",
    label: "Document",
    description:
      "Creates structured written documents: CVs/resumes, cover letters, business plans, proposals, Word/DOCX reports, PowerPoint/PPTX slide outlines, or Excel/XLSX/CSV tables.",
    doNotUseFor:
      "Do NOT build a web app, HTML page, or IDE project when the user asks for a CV, resume, letter, PPT, slides, Excel, spreadsheet, or Word doc.",
  },
  IMAGE_GEN: {
    id: "IMAGE_GEN",
    label: "Image",
    description: "Generates or edits images, logos, posters, banners, and visual artwork.",
    doNotUseFor: "Do NOT output website HTML/JS code or create a web project when asked for an image.",
  },
  VIDEO_GEN: {
    id: "VIDEO_GEN",
    label: "Video",
    description: "Generates short videos, reels, or motion clips.",
    doNotUseFor: "Do NOT output web apps or static HTML pages when asked for a video.",
  },
  APP_OR_WEBSITE: {
    id: "APP_OR_WEBSITE",
    label: "App Builder",
    description:
      "Builds or modifies websites, web apps, landing pages, PWAs, forms, blocks, USSD flows, dashboards, games, or code projects.",
    doNotUseFor:
      "Do NOT use for standalone CVs, cover letters, PPT decks, Excel sheets, or Word docs unless the user explicitly asks to build a website or web app.",
  },
  GENERAL_CHAT: {
    id: "GENERAL_CHAT",
    label: "General Chat",
    description:
      "Answers questions, explains concepts, brainstorms, gives advice, and chats normally without launching app builders or creating projects.",
    doNotUseFor: "Do NOT create web projects or force HTML output for simple questions or general conversation.",
  },
};

export function isValidChatIntent(value: unknown): value is ChatIntent {
  return (
    typeof value === "string" &&
    (value === "DOCUMENT_GEN" ||
      value === "IMAGE_GEN" ||
      value === "VIDEO_GEN" ||
      value === "APP_OR_WEBSITE" ||
      value === "GENERAL_CHAT")
  );
}

/**
 * Returns a more specific badge label for UI display (e.g. "Document · CV").
 */
export function formatIntentBadgeLabel(intent: ChatIntent, prompt: string): string {
  if (intent === "DOCUMENT_GEN") {
    const text = (prompt || "").toLowerCase();
    if (/\b(cv|resume|curriculum vitae)\b/i.test(text)) return "Document · CV";
    if (/\b(cover letter|application letter|motivation letter)\b/i.test(text)) return "Document · Letter";
    if (/\b(ppt|pptx|powerpoint|slide deck|slides|presentation)\b/i.test(text)) return "Document · Slides";
    if (/\b(excel|xlsx|spreadsheet|csv)\b/i.test(text)) return "Document · Sheet";
    if (/\b(word|docx|proposal|business plan|report|contract|essay)\b/i.test(text)) return "Document · Doc";
    return "Document";
  }
  return CHAT_CAPABILITIES[intent].label;
}

const EXPLICIT_TURN_INTO_WEB_RE =
  /\b(turn (?:this|it|my cv|my resume|the cv|the resume|this document) into (?:a |an )?(?:website|web ?app|portfolio|site|landing page|html|app)|make (?:a |an )?(?:cv |resume |personal )?(?:portfolio )?(?:website|web ?app|site|landing page)|build (?:me )?(?:a |an )?(?:cv |resume |personal )?(?:portfolio |website|web ?app|app|platform|generator|builder|site|landing page|dashboard|game|store|shop|ecommerce|saas)|create (?:a |an )?(?:website|web ?app|webapp|site|landing page|app|pwa|dashboard|game|portfolio website|html page))\b/i;

const EXPLICIT_DOCUMENT_RE =
  /\b(cv|resume|curriculum vitae|cover letter|application letter|motivation letter|resignation letter|recommendation letter|reference letter|ppt|pptx|powerpoint|slide deck|slides|excel|xlsx|spreadsheet|csv|word doc|docx|business plan|business proposal|project proposal|formal letter|essay|speech|minutes of meeting|memo)\b/i;

const EXPLICIT_VIDEO_RE =
  /\b(generate|create|make|render|produce)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:short\s+)?(video|animation|reel|clip|mp4|promo video|motion video)\b/i;

const EXPLICIT_IMAGE_RE =
  /\b(generate|create|make|design|draw|paint|render)\s+(?:me\s+)?(?:a\s+|an\s+)?(image|photo|picture|logo|poster|flyer|illustration|banner|thumbnail|artwork|icon)\b/i;

const EXPLICIT_APP_WEBSITE_RE =
  /\b(website|web ?app|webapp|pwa|landing page|form builder|ussd|codebase|ide project|html page|react app|mobile app|online store|e-?commerce site|portfolio site|portfolio website|dashboard app|html5 game)\b/i;

const GREETING_OR_QA_RE =
  /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|thanks|thank you|how are you|what is|who is|why does|why is|explain|tell me about|help me understand|compare|what are the differences|how does keyo|how do i use keyo)\b/i;

/**
 * Fast deterministic rule classifier (<1ms, zero LLM cost) for clear requests.
 * Returns null when the prompt is genuinely ambiguous so an LLM classifier can decide.
 */
export function quickRuleClassify(
  prompt: string,
  activeContext: ChatActiveContext = {},
): ChatIntent | null {
  const text = (prompt || "").trim();
  if (!text) return "GENERAL_CHAT";

  // 1. Explicit "turn this CV into a portfolio website" or "build a website/app" ALWAYS wins.
  if (EXPLICIT_TURN_INTO_WEB_RE.test(text)) {
    return "APP_OR_WEBSITE";
  }

  // 2. Standalone document requests (CV, resume, cover letter, PPT, Excel, Word, etc.)
  if (EXPLICIT_DOCUMENT_RE.test(text) && !EXPLICIT_APP_WEBSITE_RE.test(text)) {
    return "DOCUMENT_GEN";
  }

  // 3. Explicit video generation requests
  if (EXPLICIT_VIDEO_RE.test(text) && !EXPLICIT_APP_WEBSITE_RE.test(text)) {
    return "VIDEO_GEN";
  }

  // 4. Explicit image generation requests
  if (EXPLICIT_IMAGE_RE.test(text) && !EXPLICIT_APP_WEBSITE_RE.test(text)) {
    return "IMAGE_GEN";
  }

  // 5. Explicit website / web app / game / USSD / PWA requests
  if (EXPLICIT_APP_WEBSITE_RE.test(text)) {
    return "APP_OR_WEBSITE";
  }

  // 6. Follow-up continuity: if the previous turn was a document (e.g. CV), keep
  // iterative edits ("make the summary shorter", "add my teaching experience") in DOCUMENT_GEN.
  if (
    activeContext.lastIntent === "DOCUMENT_GEN" &&
    !activeContext.hasGeneratedCode &&
    /\b(shorter|longer|rewrite|add|remove|update|change|edit|improve|tailor|translate|format|polish|section|summary|experience|skills|education|references|slide|row|column)\b/i.test(
      text,
    )
  ) {
    return "DOCUMENT_GEN";
  }

  // 7. Follow-up continuity: if the user is inside an active website/code project
  // and asks to edit/fix/add/style/deploy it, keep it in APP_OR_WEBSITE.
  if (
    (activeContext.hasGeneratedCode || Boolean(activeContext.activeProjectId)) &&
    /\b(fix|add|update|change|edit|remove|move|resize|recolor|color|theme|section|hero|header|footer|navbar|button|form|page|pricing|menu|cart|checkout|deploy|publish|refactor|component|style|layout|responsive|mobile)\b/i.test(
      text,
    )
  ) {
    return "APP_OR_WEBSITE";
  }

  // 8. Pure greetings or general Q&A on a fresh chat (no active project)
  if (!activeContext.hasGeneratedCode && !activeContext.activeProjectId && GREETING_OR_QA_RE.test(text)) {
    return "GENERAL_CHAT";
  }

  return null;
}

export interface ClassifyIntentResult {
  intent: ChatIntent;
  label: string;
  source: "forced" | "rule" | "llm" | "fallback";
}

export async function classifyIntent(opts: {
  prompt: string;
  activeContext?: ChatActiveContext;
  forcedIntent?: unknown;
  defaultFallback?: ChatIntent;
  callClassifierLLM?: (classifierPrompt: string) => Promise<string>;
}): Promise<ClassifyIntentResult> {
  const { prompt, activeContext = {}, forcedIntent, defaultFallback, callClassifierLLM } = opts;

  if (isValidChatIntent(forcedIntent)) {
    return {
      intent: forcedIntent,
      label: formatIntentBadgeLabel(forcedIntent, prompt),
      source: "forced",
    };
  }

  const ruleMatch = quickRuleClassify(prompt, activeContext);
  if (ruleMatch) {
    return {
      intent: ruleMatch,
      label: formatIntentBadgeLabel(ruleMatch, prompt),
      source: "rule",
    };
  }

  if (callClassifierLLM) {
    const registrySummary = Object.values(CHAT_CAPABILITIES)
      .map((c) => `- ${c.id}: ${c.description} (${c.doNotUseFor})`)
      .join("\n");

    const classifierPrompt = [
      "You are the intent router for Afro AI. Classify the user's message into EXACTLY ONE category ID below.",
      "Return ONLY the category ID (one token, no punctuation, no explanation).",
      "",
      "Categories:",
      registrySummary,
      "",
      `Active context: ${JSON.stringify({
        hasProject: Boolean(activeContext.activeProjectId || activeContext.hasGeneratedCode),
        lastIntent: activeContext.lastIntent || null,
      })}`,
      `User message: ${prompt.slice(0, 1000)}`,
    ].join("\n");

    try {
      const raw = (await callClassifierLLM(classifierPrompt)).trim().toUpperCase().replace(/[^A-Z_]/g, "");
      if (isValidChatIntent(raw)) {
        return {
          intent: raw,
          label: formatIntentBadgeLabel(raw, prompt),
          source: "llm",
        };
      }
    } catch {
      // Fall through to deterministic fallback below.
    }
  }

  const fallback: ChatIntent =
    activeContext.hasGeneratedCode || activeContext.activeProjectId
      ? "APP_OR_WEBSITE"
      : activeContext.lastIntent === "DOCUMENT_GEN"
        ? "DOCUMENT_GEN"
        : defaultFallback ?? "GENERAL_CHAT";

  return {
    intent: fallback,
    label: formatIntentBadgeLabel(fallback, prompt),
    source: "fallback",
  };
}

/**
 * Focused capability-specific system prompt for non-builder intents.
 * (APP_OR_WEBSITE continues to use Afro AI's full BUILDER_SYSTEM_PROMPT.)
 */
export function buildCapabilitySystemPrompt(intent: Exclude<ChatIntent, "APP_OR_WEBSITE">): string {
  const base =
    "You are Afro AI, an intelligent AI assistant built by KEYO TECHNOLOGIES. Follow the user's goal directly, clearly, and accurately.";

  switch (intent) {
    case "DOCUMENT_GEN":
      return `${base}

MODE: DOCUMENT GENERATOR (CV / Resume / Letter / Slides / Spreadsheet / Report).
STRICT RULES:
- NEVER build a website, web app, or coding project for this request.
- NEVER output <!DOCTYPE html>, <html>, <style>, or [BUILD PLAN] tags.
- Deliver a complete, polished, ready-to-use Markdown document directly in chat so the user can copy, paste, or edit it immediately.
- For a CV / resume: include clear sections (Full Name & Contact Header, Professional Summary, Work / Teaching Experience with measurable achievements, Education, Certifications, Key Skills, Languages, and References). Use clean placeholders like [Phone Number] or [Email] only where the user did not supply details — never invent fake personal details.
- For slides / PPT: provide a clean slide-by-slide outline (Slide Title, 3-5 crisp bullet points, and Speaker Notes).
- For spreadsheets / Excel / CSV: provide a clean Markdown table plus formulas or CSV block if helpful.
- For letters / proposals / business plans / reports: use professional structure, headings, and clear action items.
- At the end, you may add one brief sentence offering: "If you'd like to turn this into a live portfolio website or web app later, click **Switch to App Builder** or let me know."`;

    case "IMAGE_GEN":
      return `${base}

MODE: IMAGE ASSISTANT.
STRICT RULES:
- NEVER output website HTML/JS code or create a web app project when the user asked for an image or graphic.
- Help the user craft or refine their image prompt (subject, composition, lighting, color palette, aspect ratio) and guide them to Afro AI's **Images & Videos** studio (/images) to generate high-resolution images with Imagen 3.
- Keep your response concise, practical, and directly usable.`;

    case "VIDEO_GEN":
      return `${base}

MODE: VIDEO ASSISTANT.
STRICT RULES:
- NEVER output website HTML/JS code or create a web app project when the user asked for a video or animation.
- Help the user craft a clear scene-by-scene video prompt (subject, camera movement, lighting, pacing, 5-second clip structure) and guide them to Afro AI's **Images & Videos** studio (/images) to generate videos with Veo 2.
- Keep your response concise, practical, and directly usable.`;

    case "GENERAL_CHAT":
    default:
      return `${base}

MODE: GENERAL CHAT.
STRICT RULES:
- Answer conversationally, clearly, and helpfully.
- Do NOT launch website/app builds, do NOT output <!DOCTYPE html> or [BUILD PLAN], and do NOT ask website-onboarding questions ("what is your business name?") unless the user explicitly asks to build a website or app.
- If the user asks about Afro AI or KEYO products, explain them accurately and concisely.`;
  }
}
