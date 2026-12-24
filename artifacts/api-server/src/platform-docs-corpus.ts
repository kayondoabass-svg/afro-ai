import fs from "fs";
import path from "path";
import { AFRO_AI_FAQS, FAQ_CATEGORIES } from "../../afro-ai/src/data/faq";
import { AUTH_PRODUCT_GUIDE } from "./auth-product-guide";
import { MCP_PRODUCT_GUIDE } from "./mcp-product-guide";
import { TEMPLATE_BUILDER_PRODUCT_GUIDE } from "./template-builder-product-guide";
import { PROJECT_API_PRODUCT_GUIDE } from "./project-api-product-guide";
import { WEBSITE_IMAGE_PRODUCT_GUIDE } from "./website-image-product-guide";
import { SECRET_HANDLING_PRODUCT_GUIDE } from "./secret-handling-product-guide";
import { WHATS_NEW_PRODUCT_GUIDE } from "./whats-new-product-guide";

export interface PlatformPublicDocSpec {
  key: string;
  title: string;
  sourceRef: string;
  content: string;
}

const FORBIDDEN_ROUTE_RE = /\/(dashboard|admin|console|shell|team|api\/admin)(\/|-|$)/i;

/** Enforce that only approved public afroaigroup.com URLs are ever registered as platform_public. */
export function assertSafePlatformSourceRef(sourceRef: string): void {
  let parsed: URL;
  try {
    parsed = new URL(sourceRef);
  } catch {
    throw new Error(`Invalid platform_public sourceRef URL: ${sourceRef}`);
  }
  if (parsed.protocol !== "https:" || parsed.hostname !== "afroaigroup.com") {
    throw new Error(`platform_public sourceRef must be on https://afroaigroup.com: ${sourceRef}`);
  }
  if (FORBIDDEN_ROUTE_RE.test(parsed.pathname)) {
    throw new Error(`Private route cannot be indexed into platform_public: ${parsed.pathname}`);
  }
}

function readRepoReadme(repoRoot: string): string {
  const readmePath = path.join(repoRoot, "README.md");
  if (!fs.existsSync(readmePath)) return "";
  return fs.readFileSync(readmePath, "utf8").trim();
}

/**
 * Build the complete, audited set of approved `platform_public` documents directly
 * from authoritative repository data/guides — never from client-rendered SPA HTML shells
 * and never from private `/dashboard/*` routes.
 */
export function buildPlatformPublicCorpus(repoRoot = process.cwd()): PlatformPublicDocSpec[] {
  const docs: PlatformPublicDocSpec[] = [];

  // 1. Structured FAQs — one clean document per category so each Q&A chunks with full context.
  for (const category of FAQ_CATEGORIES) {
    const items = AFRO_AI_FAQS.filter((item) => item.category === category);
    if (items.length === 0) continue;
    const slug = category.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const content = [
      `Afro AI Frequently Asked Questions — ${category}`,
      ...items.map((item) => `Q: ${item.question}\nA: ${item.answer}`),
    ].join("\n\n");
    docs.push({
      key: `faq-${slug}`,
      title: `Afro AI FAQ — ${category}`,
      sourceRef: `https://afroaigroup.com/faq#${slug}`,
      content,
    });
  }

  // 2. Cleaned Platform README
  const readme = readRepoReadme(repoRoot);
  if (readme) {
    docs.push({
      key: "platform-readme",
      title: "Afro AI Platform Overview (README)",
      sourceRef: "https://afroaigroup.com/",
      content: readme,
    });
  }

  // 3. Public product & developer guides (approved, customer-facing)
  docs.push(
    {
      key: "guide-whats-new",
      title: "What's New in Afro AI",
      sourceRef: "https://afroaigroup.com/faq#whats-new",
      content: WHATS_NEW_PRODUCT_GUIDE.trim(),
    },
    {
      key: "guide-afro-auth",
      title: "Afro Auth Developer Guide",
      sourceRef: "https://afroaigroup.com/afro-auth",
      content: AUTH_PRODUCT_GUIDE.trim(),
    },
    {
      key: "guide-templates",
      title: "Afro AI Templates & Visual Builder Guide",
      sourceRef: "https://afroaigroup.com/templates",
      content: TEMPLATE_BUILDER_PRODUCT_GUIDE.trim(),
    },
    {
      key: "guide-mcp",
      title: "Afro AI MCP Integrations Guide",
      sourceRef: "https://afroaigroup.com/mcp",
      content: MCP_PRODUCT_GUIDE.trim(),
    },
    {
      key: "guide-developer-apis",
      title: "Afro AI Email API, Chatbots, USSD & Domains Guide",
      sourceRef: "https://afroaigroup.com/developer-email",
      content: [
        PROJECT_API_PRODUCT_GUIDE.trim(),
        "",
        "Afro AI Developer Email API (/developer-email, /docs/email-api): Transactional email sending backed by AWS SES with per-project domain verification (DKIM, SPF, DMARC), scoped server-only sk_live API keys, automatic bounce and complaint suppression, and delivery logs via /api/email-api/send.",
        "",
        "Afro AI Chatbot API (/chatbot-api): Create embeddable AI support chatbots trained on your business knowledge or scheduled website scans. Public embed IDs are kept separate from private API credentials, and allowed domains can be verified.",
        "",
        "Afro AI USSD Builder (/ussd-builder): Visual USSD flow builder and simulator for interactive feature-phone menu services (like *123#) across African mobile networks.",
        "",
        "Afro AI Domain Store (/domains): Register popular African and international domains (.africa, .co.ug, .co.ke, .ng, .com) or connect an existing domain from another registrar via DNS verification and HTTPS hosting.",
      ].join("\n"),
    },
    {
      key: "guide-media-and-security",
      title: "Afro AI Media Studio & Security Guidelines",
      sourceRef: "https://afroaigroup.com/media",
      content: [
        WEBSITE_IMAGE_PRODUCT_GUIDE.trim(),
        "",
        SECRET_HANDLING_PRODUCT_GUIDE.trim(),
        "",
        "AI Media Studio (/media): Generate custom brand images across 1:1, 16:9, 9:16, 4:3, and 3:4 aspect ratios on all plans, plus 5-second AI video clips on Business and Pay-As-You-Go plans. Temporary media outputs expire 72 hours after completion; images saved into a published website are stored permanently.",
      ].join("\n"),
    },
    {
      key: "guide-keyo-studio",
      title: "KEYO Studio Local Runner Guide",
      sourceRef: "https://afroaigroup.com/keyo-studio",
      content: [
        "KEYO Studio (/keyo-studio and /keyo-studio/portable/) is KEYO TECHNOLOGIES' open-source, offline-capable local AI runner with a KEYO-owned JavaScript CPU engine.",
        "Portable browser app: Open /keyo-studio/portable/, accept a pinned model's licence (such as SmolLM2-135M-Instruct or Qwen2.5-0.5B-Instruct), download or import all model files into local OPFS, load the model, and chat offline with conversation history saved in IndexedDB.",
        "Limits: CPU execution (F32/F16/BF16), 512-token context, up to 128 output tokens, separate model weight downloads, debug-signed Android APK on GitHub Releases, and no native iOS or GPU support yet.",
      ].join("\n\n"),
    },
  );

  for (const doc of docs) {
    assertSafePlatformSourceRef(doc.sourceRef);
  }

  return docs;
}
