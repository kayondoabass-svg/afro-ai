import { isDocumentFollowUp, isDocumentRequest } from "@shared/document-intent";
export type ChatIntent =
  | "DOCUMENT_GEN"
  | "IMAGE_GEN"
  | "VIDEO_GEN"
  | "APP_OR_WEBSITE"
  | "WORKSPACE_QA"
  | "GENERAL_CHAT";

export type IntentConfidence = "high" | "medium" | "low";

export interface ChatActiveContext {
  currentRoute?: string | null;
  activeProjectId?: number | null;
  hasGeneratedCode?: boolean;
  hasWorkspaceFiles?: boolean;
  hasImageAttachment?: boolean;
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
      "Creates structured written documents: CVs/resumes, cover letters, emails, business plans, proposals, Word/DOCX reports, PowerPoint/PPTX slide outlines, Excel/XLSX/CSV tables, mind maps, flowcharts, lesson plans, quizzes, or invoices.",
    doNotUseFor:
      "Do NOT build a web app, HTML page, or IDE project when the user asks for an email, CV, resume, letter, PPT, slides, Excel, spreadsheet, or Word doc.",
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
      "Do NOT use for greetings, vague business ideas, standalone emails/CVs/docs, or read-only workspace questions.",
  },
  WORKSPACE_QA: {
    id: "WORKSPACE_QA",
    label: "Workspace Q&A",
    description:
      "Answers questions about an imported repository, README, project structure, or existing files without editing code or generating HTML.",
    doNotUseFor: "Do NOT output <!DOCTYPE html>, full website code, or [BUILD PLAN] when the user only asked to read or explain files.",
  },
  GENERAL_CHAT: {
    id: "GENERAL_CHAT",
    label: "General Chat",
    description:
      "Answers greetings, general questions, Afro AI help, brainstorming, and open-ended business ideas conversationally without launching app builders.",
    doNotUseFor: "Do NOT create web projects or force HTML output for greetings, simple questions, or ambiguous prompts.",
  },
};

export function isValidChatIntent(value: unknown): value is ChatIntent {
  return (
    typeof value === "string" &&
    (value === "DOCUMENT_GEN" ||
      value === "IMAGE_GEN" ||
      value === "VIDEO_GEN" ||
      value === "APP_OR_WEBSITE" ||
      value === "WORKSPACE_QA" ||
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
    if (/\b(mind[\s-]?maps?|concept[\s-]?maps?|flow[\s-]?charts?|diagrams?)\b/i.test(text)) return "Document · Mind map";
    if (/\b(cover letter|application letter|motivation letter|email)\b/i.test(text)) return "Document · Letter";
    if (/\b(ppt|pptx|powerpoint|slide deck|slides|presentation)\b/i.test(text)) return "Document · Slides";
    if (/\b(excel|xlsx|spreadsheet|csv)\b/i.test(text)) return "Document · Sheet";
    if (/\b(word|docx|proposal|business plan|report|contract|essay)\b/i.test(text)) return "Document · Doc";
    return "Document";
  }
  return CHAT_CAPABILITIES[intent].label;
}

const PURE_CHITCHAT_RE =
  /^\s*(?:hi+|hello+|hey+|good\s+(?:morning|afternoon|evening)|thanks?|thank\s+you|yo|sup|how\s+are\s+you|ok|okay|cool|great|awesome|bye|goodbye)(?:\s+(?:there|afro\s*ai|friend|again))?[!.\s?]*$/i;

const EXPLICIT_TURN_INTO_WEB_RE =
  /\b(turn (?:this cv|this resume|this document|this|it|my cv|my resume|the cv|the resume) into (?:a |an )?(?:personal |professional )?(?:website|web ?app|portfolio(?: website| site)?|site|landing page|html|app)|make (?:a |an )?(?:cv |resume |personal )?(?:portfolio )?(?:website|web ?app|site|landing page)|build (?:me )?(?:a |an )?(?:cv |resume |personal )?(?:portfolio |website|web ?app|app|platform|generator|builder|site|landing page|dashboard|game|store|shop|ecommerce|saas)|create (?:a |an )?(?:website|web ?app|webapp|site|landing page|app|pwa|dashboard|game|portfolio website|html page))\b/i;

const EXPLICIT_VIDEO_RE =
  /\b(?:(?:generate|create|make|render|produce|need|want|give\s+me)\s+(?:(?:for\s+)?me\s+)?(?:a\s+|an\s+)?(?:short\s+|marketing\s+|promo(?:tional)?\s+|product\s+)?(?:video|animation|reel|clip|mp4|promo\s+video|motion\s+video)|(?:video|reel|promo\s+video)\s+(?:to\s+market|to\s+promote|for\s+my\s+website|for\s+my\s+business|for\s+my\s+app))\b/i;

const EXPLICIT_IMAGE_RE =
  /\b(?:(?:generate|create|make|design|draw|paint|render|need|want|give\s+me)\s+(?:(?:for\s+)?me\s+)?(?:a\s+|an\s+)?(?:new\s+|custom\s+|christmas\s+|holiday\s+|marketing\s+|promotional\s+)?(?:image|photo|picture|logo|poster|flyer|illustration|banner|thumbnail|artwork|icon))\b/i;

const EXPLICIT_APP_WEBSITE_RE =
  /\b(website|web ?app|webapp|pwa|landing page|form builder|ussd|codebase|ide project|html page|react app|mobile app|online store|e-?commerce site|portfolio site|portfolio website|dashboard app|html5 game)\b/i;

const STANDALONE_GAME_RE =
  /\b(?:make|build|create|give)\s+(?:(?:for\s+)?me\s+)?(?:a\s+|an\s+)?(?:\w+\s+){0,2}game\b/i;

const PLATFORM_HELP_TOPIC_RE =
  /\b(?:afro\s*ai|afro\s*auth|keyo|pricing|plans?|billing|credits?|pesapal|m-?pesa|mobile\s+money|subdomain|custom\s+domain|domains?|email\s+api|dkim|spf|dmarc|chatbot\s+api|ussd|mcp|templates?|media\s+studio|veo|imagen|quota|daily\s+cap|sk_live|api\s+key|publish(?:ing)?|deploy(?:ment)?|hosting|ssl|faq|support|refund|account|sign\s*up|login|password|workspace|visual\s+builder|portable|offline)\b/i;

/**
 * Only attach shared platform_public KB docs on genuine product-help / FAQ
 * questions — never on website builds, games, media generation, or PPT turns.
 */
export function shouldIncludePlatformPublicRag(
  prompt: string,
  intent: ChatIntent,
): boolean {
  if (intent !== "GENERAL_CHAT") return false;
  const text = (prompt || "").trim();
  if (!text || text.length < 6) return false;
  return PLATFORM_HELP_TOPIC_RE.test(text);
}

const WORKSPACE_QA_RE =
  /\b(?:readme|security(?:\.md|\s+policy|\s+rules|\s+guidelines)?|repo|repository|files?|structure|folder|architecture|what (?:does|is) (?:this|my) (?:app|site|website|repo|project)(?: about| do| for)?|tell me about (?:this|my) (?:app|site|website|repo|project)|how does (?:this|my) (?:app|site|website|repo|project) work|what features does (?:this|my) (?:app|site|website|repo|project) have|explain (?:this|my) (?:app|site|website|repo|project)|read (?:the )?(?:readme|security|files?)|summarize (?:the |this |my )?(?:readme|app|site|website|repo|project))\b/i;

const WORKSPACE_EDIT_VERBS_RE =
  /\b(?:edit|modify|rewrite|replace|patch|fix|build|create|generate|redesign|add|remove|delete|update|change|refactor|deploy|publish)\b/i;

const GREETING_OR_QA_RE =
  /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|thanks|thank you|how are you|what is|who is|why does|why is|explain|tell me about|help me understand|compare|what are the differences|how does keyo|how do i use keyo)\b/i;

const BUILDING_RE = /\b(?:make (?:it|this|the|my)|add|change|fix|update|remove|build|website|web ?app|apps?|site|page|game|store|shop|dashboard)\b/i;

/**
 * Where an unrecognised message goes. A plain question ("can you do ...?") is
 * answered in chat instead of silently generating a website. Anything else keeps
 * the builder default, which intake answers and free-form edits depend on.
 */
export function unclearRequestFallback(prompt: string): ChatIntent {
  const text = (prompt || "").trim();
  const question = /^(?:can|could|do|does|are|is|what|how|why|which|will|would)\b/i.test(text);
  return question && !BUILDING_RE.test(text) ? "GENERAL_CHAT" : "APP_OR_WEBSITE";
}

/**
 * The keyword rules cannot list every document, wording or language a client
 * uses. Unrecognised messages go to the builder with this added, so its one
 * reply can be a document instead, with no extra model call.
 */
export const UNRECOGNISED_REQUEST_POLICY = `
IF THIS MESSAGE ASKS FOR A DOCUMENT RATHER THAN SOFTWARE (something to read, print or send: any letter, plan, report, form, certificate, speech, list, schedule, teaching material or diagram, in any language), do not build a website and do not output HTML or a build plan. Reply with the finished document in Markdown, in the user's language, starting with a specific "# Title" line, using "##" sections, lists and tables where they help, with [placeholders] for missing details. Otherwise ignore this paragraph.`;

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

  // 0. Pure greetings / chitchat ALWAYS stay conversational — even inside an
  // active website or imported-repo chat — so "hello" never flips modes.
  if (PURE_CHITCHAT_RE.test(text) && !activeContext.hasImageAttachment) {
    return "GENERAL_CHAT";
  }

  // 1. Explicit "turn this CV into a portfolio website" or "build a website/app" ALWAYS wins.
  if (EXPLICIT_TURN_INTO_WEB_RE.test(text)) {
    return "APP_OR_WEBSITE";
  }

  // 2. Standalone document / email / slide / PPT requests — even when referencing
  // an existing website ("make for me a ppt to introduce that website to buyers").
  if (isDocumentRequest(text)) {
    return "DOCUMENT_GEN";
  }

  // 3. Read-only workspace / README / repo Q&A
  if (
    (activeContext.hasWorkspaceFiles || Boolean(activeContext.activeProjectId)) &&
    WORKSPACE_QA_RE.test(text) &&
    !WORKSPACE_EDIT_VERBS_RE.test(text)
  ) {
    return "WORKSPACE_QA";
  }

  // 4. Explicit video generation requests — even when referencing a website to market.
  if (EXPLICIT_VIDEO_RE.test(text)) {
    return "VIDEO_GEN";
  }

  // 5. Explicit image generation requests — even when referencing a website or holiday.
  if (EXPLICIT_IMAGE_RE.test(text)) {
    return "IMAGE_GEN";
  }

  // 5b. Standalone game request inside an already-built website/project:
  // ask briefly in GENERAL_CHAT instead of silently overwriting the active website.
  if (
    STANDALONE_GAME_RE.test(text) &&
    (activeContext.hasGeneratedCode || Boolean(activeContext.activeProjectId)) &&
    !/\b(add\s+(?:a\s+|this\s+)?game\s+to\s+(?:my|this)\s+(?:site|website|page|app)|into\s+(?:my|this)\s+(?:site|website|page|app))\b/i.test(text)
  ) {
    return "GENERAL_CHAT";
  }

  // 6. Explicit website / web app / game / USSD / PWA requests
  if (EXPLICIT_APP_WEBSITE_RE.test(text)) {
    return "APP_OR_WEBSITE";
  }

  // 7. Follow-up continuity: if the previous turn was a document (e.g. CV), keep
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

  // 7b. Editing a document must not rewrite the website in the same chat.
  if (activeContext.lastIntent === "DOCUMENT_GEN" && isDocumentFollowUp(text)) {
    return "DOCUMENT_GEN";
  }

  // 8. Follow-up continuity: if the user is inside an active website/code project
  // and asks to edit/fix/add/style/deploy it, keep it in APP_OR_WEBSITE.
  if (
    (activeContext.hasGeneratedCode || Boolean(activeContext.activeProjectId)) &&
    /\b(fix|add|update|change|edit|remove|move|resize|recolor|color|theme|section|hero|header|footer|navbar|button|form|page|pricing|menu|cart|checkout|deploy|publish|refactor|component|style|layout|responsive|mobile)\b/i.test(
      text,
    )
  ) {
    return "APP_OR_WEBSITE";
  }

  // 9. General Q&A on a fresh chat (no active project)
  if (!activeContext.hasGeneratedCode && !activeContext.activeProjectId && GREETING_OR_QA_RE.test(text)) {
    return "GENERAL_CHAT";
  }

  return null;
}

export interface ClassifyIntentResult {
  intent: ChatIntent;
  label: string;
  confidence: IntentConfidence;
  source: "forced" | "rule" | "llm" | "fallback";
}

function parseStrictClassifierOutput(rawOutput: string): { intent: ChatIntent; confidence: IntentConfidence } | null {
  const trimmed = (rawOutput || "").trim();
  if (!trimmed) return null;

  // Strip optional markdown code fences if a model wraps JSON in ```json ... ```
  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();

  try {
    const parsed = JSON.parse(unfenced);
    if (parsed && typeof parsed === "object" && isValidChatIntent((parsed as any).intent)) {
      const conf = (parsed as any).confidence;
      const confidence: IntentConfidence = conf === "high" || conf === "medium" || conf === "low" ? conf : "medium";
      return { intent: (parsed as any).intent, confidence };
    }
  } catch {
    // Allow legacy plain-token responses in unit tests/older callers
    const token = unfenced.toUpperCase().replace(/[^A-Z_]/g, "");
    if (isValidChatIntent(token)) {
      return { intent: token, confidence: "medium" };
    }
  }
  return null;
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
      confidence: "high",
      source: "forced",
    };
  }

  const ruleMatch = quickRuleClassify(prompt, activeContext);
  if (ruleMatch) {
    return {
      intent: ruleMatch,
      label: formatIntentBadgeLabel(ruleMatch, prompt),
      confidence: "high",
      source: "rule",
    };
  }

  if (callClassifierLLM) {
    const registrySummary = Object.values(CHAT_CAPABILITIES)
      .map((c) => `- ${c.id}: ${c.description} (${c.doNotUseFor})`)
      .join("\n");

    const classifierPrompt = [
      "You are the intent router for Afro AI. Classify the user's message into EXACTLY ONE category ID below.",
      'Reply ONLY with valid JSON matching this schema: {"intent":"CATEGORY_ID","confidence":"high|medium|low"}',
      "If the message is open-ended, vague, or conversational (e.g. describing a business without explicitly asking to build an app/site), choose GENERAL_CHAT.",
      "",
      "Categories:",
      registrySummary,
      "",
      `Active context: ${JSON.stringify({
        hasProject: Boolean(activeContext.activeProjectId || activeContext.hasGeneratedCode),
        hasWorkspaceFiles: Boolean(activeContext.hasWorkspaceFiles),
        lastIntent: activeContext.lastIntent || null,
      })}`,
      `User message: ${JSON.stringify(prompt.slice(0, 800))}`,
    ].join("\n");

    try {
      const raw = await callClassifierLLM(classifierPrompt);
      const parsed = parseStrictClassifierOutput(raw);
      if (parsed) {
        // Never guess App Builder HTML on low confidence — fall back to conversational clarification.
        if (parsed.intent === "APP_OR_WEBSITE" && parsed.confidence === "low") {
          return {
            intent: "GENERAL_CHAT",
            label: formatIntentBadgeLabel("GENERAL_CHAT", prompt),
            confidence: "low",
            source: "fallback",
          };
        }
        return {
          intent: parsed.intent,
          label: formatIntentBadgeLabel(parsed.intent, prompt),
          confidence: parsed.confidence,
          source: "llm",
        };
      }
    } catch {
      // Fall through safely to deterministic fallback below.
    }
  }

  // Stage 3: Deterministic fallback — default to GENERAL_CHAT unless caller explicitly sets defaultFallback.
  const fallback: ChatIntent =
    activeContext.hasWorkspaceFiles && prompt.includes("?")
      ? "WORKSPACE_QA"
      : defaultFallback ?? "GENERAL_CHAT";

  return {
    intent: fallback,
    label: formatIntentBadgeLabel(fallback, prompt),
    confidence: "low",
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

MODE: DOCUMENT GENERATOR (any written or printable document, not only the examples below).
STRICT RULES:
- Make it impressive and ready to use on the first reply: start with a specific "# Title" line, then well-ordered "##" sections, with tables, checklists or numbered steps wherever they read better than paragraphs.
- Write in the language the user wrote in, and fit local names, currency and customs only where the user's details show them.
- Never refuse or stall for missing details: deliver the full draft with clear [placeholders], then end with one short question or offer to tailor it.
- NEVER build a website, web app, or coding project for this request.
- NEVER output <!DOCTYPE html>, <html>, <style>, or [BUILD PLAN] tags.
- Deliver a complete, polished, ready-to-use Markdown document directly in chat. Use semantic headings, bold labels, real Markdown lists, and Markdown tables; never print Markdown markers as decorative text.
- Choose the best layout for the requested document: visual (mind maps, flowcharts, lesson plans, worksheets, quizzes, study guides), business (invoices, quotes, proposals, SOPs, minutes), career (CVs, resumes, cover letters, formal letters), slides (slide-by-slide outlines and event schedules), or table (budgets, inventories, rosters, itineraries).
- For mind maps, flowcharts, organization charts, and timelines, start with a "# Topic mind map" (or matching) heading, then 4–6 branches as "## Branch" headings, each with 2–4 short "- " points. NEVER use ASCII box-drawing art such as ├──, │, or └──; the chat renderer creates a visual diagram from the structured outline.
- If they ask for an illustrated mind-map poster, still give the outline; the chat shows a confirm button below it to create the poster. Do not say you cannot make images.
- For invoices and quotes, include a sender/customer header, itemized Markdown table, subtotal, tax, total, and payment terms only when those values are known. Mark missing required facts with clear placeholders; never invent amounts, tax rates, addresses, dates, or payment details.
- For quizzes, add a clearly titled Answer Key section that can be printed on a separate page.
- For budgets, inventories, and schedules, prefer a real Markdown table with explicit column headings and consistent units.
- For a CV / resume: include clear sections (Full Name & Contact Header, Professional Summary, Work / Teaching Experience with measurable achievements, Education, Certifications, Key Skills, Languages, and References). Use clean placeholders like [Phone Number] or [Email] only where the user did not supply details — never invent fake personal details.
- For slides / PPT: provide a clean, copy-ready slide-by-slide outline (Slide Title, 3-5 crisp bullet points, and Speaker Notes) directly in chat. Be honest that this is a ready-to-paste slide deck outline rather than a downloadable .pptx file.
- For spreadsheets / Excel / CSV: provide a clean Markdown table plus formulas or CSV block if helpful.
- For emails / letters / proposals / business plans / reports: use clear, natural structure and ready-to-send wording.
- At the end, if relevant, you may briefly offer: "If you'd like to turn this into a live website or web app later, just let me know."`;

    case "WORKSPACE_QA":
      return `${base}

MODE: WORKSPACE Q&A (Read-only project / repository explanation).
STRICT RULES:
- Answer questions about the active workspace files, README, architecture, or existing code clearly and concisely in plain language.
- Formatting: lead with a 1-2 sentence direct takeaway, then use short headings and concise bullets so answers scan cleanly on mobile (avoid dense walls of text).
- NEVER output <!DOCTYPE html>, full HTML website pages, or [BUILD PLAN] tags.
- Do not modify files or start a new website build unless the user explicitly asks you to edit or build.`;

    case "IMAGE_GEN":
      return `${base}

MODE: IMAGE ASSISTANT.
STRICT RULES:
- NEVER output website HTML/JS code or create a web app project when the user asked for an image or graphic.
- NEVER invent or dump raw file paths (like assets/images/...webp) or unrelated stock photograph metadata.
- NEVER tell the user to leave chat or open /media or /images — an inline image generator card appears directly below your reply.
- Reply in 1–2 short sentences confirming the scene, then put ONE crisp, ready-to-generate image prompt inside a single Markdown blockquote (> ...) matching the user's exact request so they can tap Confirm & Generate right below.`;

    case "VIDEO_GEN":
      return `${base}

MODE: VIDEO ASSISTANT.
STRICT RULES:
- NEVER output website HTML/JS code, fake video-player simulations, or a web app project when the user asked for a marketing video or animation.
- Be transparent that AI video clip generation is temporarily paused while Afro AI upgrades to the next-generation video model, and confirm no credits or daily video quota were used.
- Give the user a crisp, ready-to-copy scene-by-scene video prompt inside a single Markdown blockquote (> ...) (subject, camera movement, lighting, pacing, 5-second clip structure) tailored to their product so they can copy it from the inline card below.
- Keep your response concise, practical, and directly usable.`;

    case "GENERAL_CHAT":
    default:
      return `${base}

MODE: GENERAL CHAT.
STRICT RULES:
- Answer conversationally, warmly, and concisely.
- For greetings ("hello", "hi", "thanks"), reply briefly and naturally without switching modes, pitching templates, or generating code.
- For open-ended business or project ideas, reply naturally and ask one helpful clarifying question to learn what the user wants next.
- If it is unclear what they want made, say what you can do and ask whether they want a document, a mind map, an image or a website. Do not output code.
- For factual, product, or how-to questions, lead with a 1-2 sentence direct answer followed by short scannable headings or concise bullets (never dense walls of text).
- Do NOT launch website/app builds, do NOT output <!DOCTYPE html> or [BUILD PLAN], and do NOT ask rigid website-onboarding questions unless the user explicitly asks to build a website or app.
- If the user asks about Afro AI or KEYO products, explain them accurately and concisely.`;
  }
}
