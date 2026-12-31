// Readable HTML for public pages, for visitors and AI crawlers that do not run JavaScript.
// React replaces the #root content once it loads. Keep claims to what is verified:
// mobile money is only claimed for paying Afro AI itself.
import { AFRO_AI_FAQS, FAQ_CATEGORIES } from "../client/src/data/faq";
import { SEO_ARTICLES } from "../client/src/data/seo-articles";
import { translations } from "../client/src/lib/translations";

const base = "https://afroaigroup.com";
export const htmlEscape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function inline(text: string) {
  return htmlEscape(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\(((?:https:\/\/|\/)[^)\s]*)\)/g, '<a href="$2">$1</a>');
}

// Small converter for our own article text only; everything is escaped first.
function markdown(source: string) {
  const out: string[] = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${htmlEscape(code.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = /^(#{2,4}) (.*)/.exec(line);
    if (heading) { out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`); i++; continue; }
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].startsWith("|"); i++) {
        if (!/^\|[\s|:-]+$/.test(lines[i])) rows.push(lines[i].split("|").slice(1, -1));
      }
      out.push(`<table>${rows.map((r, n) => `<tr>${r.map(c => n ? `<td>${inline(c.trim())}</td>` : `<th>${inline(c.trim())}</th>`).join("")}</tr>`).join("")}</table>`);
      continue;
    }
    const marker = /^(- |\d+\. )/.exec(line);
    if (marker) {
      const tag = marker[1] === "- " ? "ul" : "ol";
      const pattern = tag === "ul" ? /^- / : /^\d+\. /;
      const items: string[] = [];
      for (; i < lines.length && pattern.test(lines[i]); i++) items.push(`<li>${inline(lines[i].replace(pattern, ""))}</li>`);
      out.push(`<${tag}>${items.join("")}</${tag}>`);
      continue;
    }
    if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    i++;
  }
  return out.join("\n");
}

export type PublicPage = { title: string; description: string; body: string; jsonLd?: object };

const shell = (content: string) => `<main style="max-width:860px;margin:0 auto;padding:32px 24px;font-family:system-ui;line-height:1.6;color:#f5f5f5;background:#0a0a0a"><nav><a href="/">Afro AI</a> · <a href="/pricing">Pricing</a> · <a href="/faq">FAQ</a> · <a href="/articles">Articles</a> · <a href="/about">About</a> · <a href="/keyo-studio">KEYO Studio</a></nav>${content}</main>`;
const list = (items: string[]) => `<ul>${items.map(i => `<li>${inline(i)}</li>`).join("")}</ul>`;

function faqPage(): PublicPage {
  return {
    title: "FAQ — Afro AI | Frequently Asked Questions",
    description: "Answers about Afro AI: building websites and apps, plans, payments, publishing and KEYO Studio.",
    body: `<h1>Afro AI frequently asked questions</h1>${FAQ_CATEGORIES.map(category => {
      const items = AFRO_AI_FAQS.filter(f => f.category === category);
      return items.length ? `<h2>${htmlEscape(category)}</h2>${items.map(f => `<h3>${htmlEscape(f.question)}</h3><p>${inline(f.answer)}</p>`).join("")}` : "";
    }).join("")}`,
    jsonLd: { "@type": "FAQPage", mainEntity: AFRO_AI_FAQS.map(f => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } })) },
  };
}

function pricingPage(): PublicPage {
  const t = (key: string) => (translations.en as Record<string, string>)[key];
  const features = (plan: string, count: number) => list(Array.from({ length: count }, (_, i) => t(`pricing.${plan}.f${i + 1}`)));
  return {
    title: "Pricing Plans — Afro AI | Free, Pro & Business",
    description: "Afro AI app builder plans: free Starter, Pro at US$15 a month, Business at US$29.90 a month, and pay-as-you-go credit packs.",
    body: `<h1>Afro AI pricing</h1><p>Prices are in US dollars.</p>
<h2>${t("pricing.starter")} — ${t("pricing.free")}</h2>${features("starter", 4)}
<h2>${t("pricing.pro")} — US$15 per month</h2>${features("pro", 5)}
<h2>${t("pricing.business")} — US$29.90 per month</h2>${features("business", 6)}
<h2>Pay as you go</h2>${list(["US$5 for 500 credits", "US$10 for 1,000 credits", "US$20 for 2,000 credits", "US$50 for 5,000 credits"])}
<p>${htmlEscape(t("pricing.pesapal"))}</p>
<p>Other products have their own plans: <a href="/chatbot-api">AI Chatbot</a>, <a href="/developer-email">Email API</a> and <a href="/afro-auth">Afro Auth</a>.</p>`,
  };
}

function aboutPage(): PublicPage {
  return {
    title: "About — Afro AI | Built by KEYO TECHNOLOGIES",
    description: "Afro AI is a product of KEYO TECHNOLOGIES, a registered business in Kampala, Uganda, building AI tools for creators and developers.",
    body: `<h1>About Afro AI</h1>
<p>Afro AI is a product of KEYO TECHNOLOGIES, a registered business in Uganda (Registration No. 80030812159711), headquartered in Kampala. We build AI tools for creators and developers in Africa and around the world.</p>
<h2>What we offer</h2>
<p>Describe a website or a browser-based web app, such as a dashboard or booking system, then review and refine the AI-generated result. Native app-store publishing is not included.</p>
${list(["AI website and web app builder", "Project Agent with proposed changes that you review before applying", "Block Builder with 27 page sections and 21 template starters", "Domains, Email API, chatbots, Afro Auth and USSD Builder"])}
<h2>KEYO Studio — Ugandan-built local AI</h2>
<p>KEYO Studio is an open-source local AI runner with its own CPU inference engine. It runs supported model weights on your own device without a paid AI API. It is a developer alpha with unsigned installers. <a href="/keyo-studio">Download KEYO Studio</a>.</p>
<h2>Contact</h2><p><a href="/contact">Contact Afro AI</a></p>`,
    jsonLd: { "@type": "AboutPage", name: "About Afro AI", url: `${base}/about` },
  };
}

function articlePage(pathname: string): PublicPage | null {
  if (pathname === "/articles") {
    return {
      title: "Articles — Afro AI", description: "Guides from Afro AI about websites, chatbots and AI tools for African businesses.",
      body: `<h1>Afro AI articles</h1>${SEO_ARTICLES.map(a => `<h2><a href="/articles/${a.slug}">${htmlEscape(a.title)}</a></h2><p>${htmlEscape(a.excerpt)}</p>`).join("")}`,
    };
  }
  const article = SEO_ARTICLES.find(a => pathname === `/articles/${a.slug}`);
  if (!article) return null;
  return {
    title: `${article.title} — Afro AI`, description: article.excerpt,
    body: `<article><h1>${htmlEscape(article.title)}</h1><p>Published by Afro AI, ${htmlEscape(article.publishedAt)}</p>${markdown(article.content)}</article>`,
    jsonLd: { "@type": "Article", headline: article.title, description: article.excerpt, datePublished: new Date(`${article.publishedAt} UTC`).toISOString().slice(0, 10), url: `${base}${pathname}`, publisher: { "@type": "Organization", name: "Afro AI", url: base } },
  };
}

export function publicPage(rawPath: string): PublicPage | null {
  const pathname = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;
  const page = pathname === "/faq" ? faqPage() : pathname === "/pricing" ? pricingPage() : pathname === "/about" ? aboutPage() : articlePage(pathname);
  return page && { ...page, body: shell(page.body) };
}

export const publicSitemapEntries = () => [
  `  <url><loc>${base}/faq</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>`,
  ...SEO_ARTICLES.map(a => `  <url><loc>${base}/articles/${a.slug}</loc><lastmod>${new Date(`${a.publishedAt} UTC`).toISOString().slice(0, 10)}</lastmod><priority>0.7</priority></url>`),
].join("\n");
