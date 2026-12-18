export type FaqCategory =
  | "Getting Started"
  | "Building & Publishing"
  | "Pricing & Payments"
  | "Domains & Hosting"
  | "Developer Products"
  | "Security & Support";

export interface FaqItem {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
  featured?: boolean;
}

export const FAQ_CATEGORIES: FaqCategory[] = [
  "Getting Started",
  "Building & Publishing",
  "Pricing & Payments",
  "Domains & Hosting",
  "Developer Products",
  "Security & Support",
];

export const AFRO_AI_FAQS: FaqItem[] = [
  {
    id: "what-is-afro-ai",
    category: "Getting Started",
    question: "What is Afro AI?",
    answer:
      "Afro AI is an all-in-one AI platform built by KEYO TECHNOLOGIES that lets you create, preview, and publish websites, web apps, tools, and business software simply by describing what you want in plain language. It also includes templates, domains, transactional email, embeddable chatbots, Afro Auth, and USSD tools.",
    featured: true,
  },
  {
    id: "do-i-need-to-code",
    category: "Getting Started",
    question: "Do I need coding experience to use Afro AI?",
    answer:
      "No. You can describe your business or idea in everyday language — in English, Swahili, French, Luganda, Yoruba, Hausa, Arabic, and more — and Afro AI builds the site for you. You can also start from 21 business templates or the visual Block Builder without writing a single line of code. Experienced developers can inspect code, import GitHub repositories, and export full projects.",
    featured: true,
  },
  {
    id: "free-plan-included",
    category: "Pricing & Payments",
    question: "Can I start for free without a credit card?",
    answer:
      "Yes. You can sign up and start on the Starter plan for free with no credit card required. Free accounts include daily AI chat and image quotas that reset at midnight, plus free template building and subdomain publishing. You can upgrade to Pro, Business, or Pay-As-You-Go credit packs whenever you need higher limits or more apps.",
    featured: true,
  },
  {
    id: "payment-methods",
    category: "Pricing & Payments",
    question: "How can I pay in Africa and internationally?",
    answer:
      "Afro AI processes payments through Pesapal, supporting African Mobile Money (such as MTN Mobile Money, Airtel Money, and M-Pesa where supported), Visa, Mastercard, and bank transfers. Prices are converted from USD into your local currency at checkout.",
    featured: true,
  },
  {
    id: "how-publishing-works",
    category: "Building & Publishing",
    question: "How do I publish my website and connect a custom domain?",
    answer:
      "Once your website or app looks right in the live preview, click Publish to put it online on a free Afro AI subdomain in seconds. When you are ready for your own brand address (such as .africa, .co.ug, .co.ke, .ng, or .com), you can register a domain directly in Afro AI's Domain Store and connect it to your published site from your dashboard.",
    featured: true,
  },
  {
    id: "github-and-ownership",
    category: "Building & Publishing",
    question: "Do I own the websites and code I build on Afro AI?",
    answer:
      "Yes. Your projects, brand name, and exported code belong to you. You can download your project as a ZIP archive, import an existing GitHub repository to continue working on it, or push updates back to GitHub. Published sites use your own business name and copyright — never Afro AI or KEYO branding unless you explicitly ask for it.",
    featured: true,
  },
  {
    id: "chat-modes",
    category: "Building & Publishing",
    question: "Can Afro AI chat, write documents, and answer questions about my files without rebuilding my site?",
    answer:
      "Yes. Afro AI automatically detects what you are asking for: casual greetings and questions stay conversational, document requests (like CVs, cover letters, emails, proposals, or slide outlines) produce clean copy-ready documents without HTML, questions about an imported repository explain your files without editing them, and website/app requests open the builder.",
  },
  {
    id: "undo-and-versions",
    category: "Building & Publishing",
    question: "What if an edit breaks my page? Can I undo it?",
    answer:
      "Every saved website update creates a version snapshot automatically. You can open Version History in your chat workspace to preview earlier versions and restore any previous snapshot with one click.",
  },
  {
    id: "custom-domains-ssl",
    category: "Domains & Hosting",
    question: "Do published sites include HTTPS and fast hosting?",
    answer:
      "Yes. Published websites are served over HTTPS through Cloudflare with fast global delivery and R2 storage so your customers get quick load times on mobile networks across Africa and worldwide.",
  },
  {
    id: "generated-media-retention",
    category: "Domains & Hosting",
    question: "How long are AI-generated images and videos kept?",
    answer:
      "Temporary images and videos generated in the media studio are retained for 72 hours after completion so you can review and download them. Any image you explicitly save or attach into a published website is stored permanently with your project.",
  },
  {
    id: "developer-products",
    category: "Developer Products",
    question: "What developer APIs and tools come with Afro AI?",
    answer:
      "Beyond the website builder, Afro AI includes Afro Auth (multi-tenant login & sessions for customer apps worldwide), Email API (transactional email via AWS SES with domain verification and bounce protection), Chatbot API (embeddable AI chatbots with knowledge bases), USSD Builder (visual USSD menus for African mobile networks), and MCP integrations.",
  },
  {
    id: "what-is-keyo-studio",
    category: "Developer Products",
    question: "What is KEYO Studio?",
    answer:
      "KEYO Studio is KEYO TECHNOLOGIES' open-source local AI runner and developer studio. It lets developers run compatible open-weight GGUF models locally and offline, while Afro AI powers cloud creation, hosting, and business infrastructure.",
  },
  {
    id: "affiliate-and-partner",
    category: "Pricing & Payments",
    question: "What is the difference between the Affiliate Program and the Partner Program?",
    answer:
      "Individuals and creators can join the Affiliate Program to share referral links and earn a 10% commission. Registered businesses and agencies with teams can apply to the Partner Program to deliver websites, apps, and digital services for clients on Afro AI.",
  },
  {
    id: "account-security",
    category: "Security & Support",
    question: "How does Afro AI protect my account and API keys?",
    answer:
      "Accounts require email verification and support Google, GitHub, and email/password sign-in backed by Cloudflare Turnstile bot protection. Project secrets and API keys are stored encrypted per project, and public chatbot embed IDs are kept separate from private API credentials.",
  },
  {
    id: "contact-support",
    category: "Security & Support",
    question: "How do I get help if I run into an issue?",
    answer:
      "You can reach our support team anytime at Support@afroaigroup.com or through the Contact page. Include your project name and a brief description of what happened so we can help quickly.",
  },
];
