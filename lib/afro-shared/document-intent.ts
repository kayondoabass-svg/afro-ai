// One definition of "the person wants a document", shared by the server router
// and the chat screen (which rebuilds the document view after a reload).

const EXPLICIT_DOCUMENT_RE =
  /\b(cv|resume|curriculum vitae|cover letter|application letter|motivation letter|resignation letter|recommendation letter|reference letter|ppt|pptx|powerpoint|slide deck|slides|excel|xlsx|spreadsheet|csv|word doc|docx|business plan|business proposal|project proposal|formal letter|essay|speech|minutes of meeting|memo)\b/i;

const EXPLICIT_DOC_WRITE_RE =
  /\b(?:write|draft|compose)\s+(?:me\s+)?(?:a\s+|an\s+)?(?:\w+\s+){0,3}(?:email|apology|letter|proposal|pitch|post|caption|contract|policy|report|tweet|sms|message)\b/i;

const DOC_NOUN =
  "(?:mind[\\s-]?maps?|concept[\\s-]?maps?|flow[\\s-]?charts?|organi[sz]ation(?:al)? charts?|org charts?|diagrams?|lesson[\\s-]?plans?|study[\\s-]?guides?|worksheets?|quiz(?:zes)?|revision notes|invoices?|receipts?|quotations?|itinerar(?:y|ies)|time[\\s-]?tables?|check[\\s-]?lists?|meeting minutes|sops?|rosters?)";
const SOFTWARE = "(?:web ?apps?|apps?|web ?sites?|sites?|web ?pages?|pages?|systems?|platforms?|software|generators?|builders?|tools?|makers?|dashboards?|features?|sections?|forms?|components?|buttons?|games?)";
// Everyday words that are also parts of websites ("the menu", "our policy"), so
// they count only when a new one is asked for: "a menu", "me a price list".
const NEW_DOC_NOUN =
  "(?:contract|agreement|certificate|letter|report|report card|proposal|price[\\s-]?list|menu|quote|payslip|pay slip|agenda|minutes|schedule|budget|(?:business|marketing|study|meal|workout|action|lesson|project) plan|exam|test paper|syllabus|scheme of work|notice|announcement|eulogy|invitation|questionnaire|flash ?card|handout|recipe|newsletter|press release|policy|mou|memorandum of understanding|affidavit|biography|bio)";
const NEW_DOC_RE = new RegExp(
  `(?:\\b(?:a|an|some)\\s+|\\bme\\s+(?:a\\s+|an\\s+)?|^)(?:(?!(?:to|the|on|in|bug)\\b)[\\w'-]+\\s+){0,2}?${NEW_DOC_NOUN}s?\\b(?![\\s-]+${SOFTWARE})`,
  "i",
);
const DOC_NOUN_RE = new RegExp(`\\b${DOC_NOUN}\\b`, "i");
const STARTS_WITH_DOC_RE = new RegExp(`^(?:a |an )?${DOC_NOUN}\\b`, "i");
const ASK_RE = /\b(make|create|draw|do|generate|write|give|need|want|prepare|design|draft|produce|show|can you|could you|help me with)\b/i;

// "an invoice app", "add a quiz to my site", "a website with a mind map".
const SOFTWARE_REQUEST_RE = new RegExp(
  `\\b${DOC_NOUN}[\\s-]+${SOFTWARE}\\b|\\b(?:add|put|embed|insert|include)\\b.*\\b(?:to|on|in|into)\\b.*\\b${SOFTWARE}\\b|\\b(?:build|make|create|design|develop|code)\\b[^.?!]*\\b${SOFTWARE}\\b|\\bfor (?:my|our|the|this) ${SOFTWARE}\\b`,
  "i",
);
// "a mind map of my website" is about the site, not a change to it.
const ABOUT_SOFTWARE_RE = new RegExp(`\\b(?:of|about|explaining|describing|summari[sz]ing)\\s+(?:(?:my|our|the|this|a|an)\\s+)?(?:\\w+\\s+)?${SOFTWARE}\\b`, "gi");
const EDIT_START_RE = /^(?:please\s+)?(?:add|change|update|fix|remove|delete|move|edit)\b/i;

export function isDocumentRequest(prompt: string): boolean {
  const text = (prompt || "").trim();
  if (EXPLICIT_DOCUMENT_RE.test(text)) return true;
  if (EXPLICIT_DOC_WRITE_RE.test(text) && !/\b(website|web ?app|webapp|pwa|landing page|form builder|ussd|codebase|ide project|html page|react app|mobile app|online store|e-?commerce site|portfolio site|portfolio website|dashboard app|html5 game)\b/i.test(text)) return true;
  const everyday = NEW_DOC_RE.test(text);
  if ((!DOC_NOUN_RE.test(text) && !everyday) || EDIT_START_RE.test(text)) return false;
  if (SOFTWARE_REQUEST_RE.test(text.replace(ABOUT_SOFTWARE_RE, ""))) return false;
  const question = /^(?:how|what|why|when|where|who|is|are|does|did)\b/i.test(text);
  if (everyday) return !question && (ASK_RE.test(text) || text.split(/\s+/).length <= 8);
  // A short title-like message ("winter mind map poster for kids") is also a request.
  const shortRequest = !question && text.split(/\s+/).length <= 8 && !/\b(?:my|our|the) /i.test(text);
  return ASK_RE.test(text) || STARTS_WITH_DOC_RE.test(text) || shortRequest;
}

/** A change to the document just delivered, e.g. "add more branches". */
export function isDocumentFollowUp(prompt: string): boolean {
  const text = (prompt || "").trim();
  if (new RegExp(`\\b${SOFTWARE}\\b`, "i").test(text.replace(/\bsections?\b/gi, ""))) return false;
  return /\b(branch(?:es)?|sub-?topics?|mind[\s-]?map|slides?|rows?|columns?|questions?|answer key|quiz|lesson|invoice|worksheet|shorter|longer|rewrite|translate|summary|experience|skills|education|references)\b/i.test(text);
}

export function wantsMindMapPoster(prompt: string): boolean {
  return /\bmind[\s-]?maps?\b/i.test(prompt) && /\b(posters?|infographics?|illustrated|kids?|children|wall chart|cute|cartoon)\b/i.test(prompt);
}
