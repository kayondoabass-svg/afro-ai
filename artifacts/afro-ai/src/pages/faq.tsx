import { useMemo, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, ChevronDown, HelpCircle, Mail, Search, Sparkles } from "lucide-react";
import { AFRO_AI_FAQS, FAQ_CATEGORIES, type FaqCategory } from "@/data/faq";
import afroLogo from "@assets/IMG_5719_1771852498362.png";

export default function FaqPage() {
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<FaqCategory | "All">("All");
  const [openIds, setOpenIds] = useState<Record<string, boolean>>(() => ({
    [AFRO_AI_FAQS[0].id]: true,
  }));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return AFRO_AI_FAQS.filter((item) => {
      if (activeCategory !== "All" && item.category !== activeCategory) return false;
      if (!q) return true;
      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [query, activeCategory]);

  const toggleItem = (id: string) => {
    setOpenIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const faqSchema = useMemo(
    () =>
      JSON.stringify({
        "@context": "https://schema.org",
        "@type": "FAQPage",
        mainEntity: AFRO_AI_FAQS.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      }),
    [],
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: faqSchema }} />

      <nav className="sticky top-0 z-50 backdrop-blur-xl bg-background/80 border-b">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2.5">
            <img src={afroLogo} alt="Afro AI" className="w-8 h-8 object-contain" />
            <span className="font-bold text-lg tracking-tight">Afro AI</span>
          </Link>
          <div className="flex items-center gap-2 sm:gap-3">
            <Link href="/pricing">
              <Button variant="ghost" size="sm">Pricing</Button>
            </Link>
            <Link href="/contact">
              <Button variant="ghost" size="sm">Contact</Button>
            </Link>
            <Link href="/login">
              <Button size="sm" data-testid="button-faq-get-started">
                <Sparkles className="w-3.5 h-3.5 mr-1.5" />
                Start Building
              </Button>
            </Link>
          </div>
        </div>
      </nav>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-10">
        <div className="space-y-4 text-center">
          <Badge variant="outline" className="bg-primary/10 text-primary border-primary/30 px-3 py-1">
            <HelpCircle className="w-3.5 h-3.5 mr-1.5" />
            Frequently Asked Questions
          </Badge>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight">
            Answers about Afro AI
          </h1>
          <p className="text-muted-foreground max-w-2xl mx-auto text-base sm:text-lg">
            Everything you need to know about building websites and apps, publishing with custom domains, payments, and developer tools.
          </p>
        </div>

        {/* Search + Category filter */}
        <div className="space-y-4">
          <div className="relative">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search questions (e.g. domains, Pesapal, GitHub, free plan, Afro Auth)..."
              className="pl-10 h-11 rounded-xl"
              aria-label="Search Afro AI FAQs"
              data-testid="input-faq-search"
            />
          </div>

          <div className="flex flex-wrap gap-2" role="tablist" aria-label="FAQ categories">
            {(["All", ...FAQ_CATEGORIES] as const).map((cat) => {
              const selected = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-medium border transition-colors ${
                    selected
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-card/60 text-muted-foreground border-border hover:text-foreground hover:border-primary/40"
                  }`}
                  data-testid={`faq-category-${cat.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* FAQ Accordion List */}
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-border bg-card/50 p-8 text-center space-y-3">
            <p className="text-base font-medium">No matching questions found</p>
            <p className="text-sm text-muted-foreground">
              Try a different keyword or reach out to our team directly.
            </p>
            <Button variant="outline" size="sm" onClick={() => { setQuery(""); setActiveCategory("All"); }}>
              Clear filters
            </Button>
          </div>
        ) : (
          <div className="space-y-3" data-testid="faq-list">
            {filtered.map((item) => {
              const isOpen = Boolean(openIds[item.id]);
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-border/80 bg-card/60 overflow-hidden transition-colors hover:border-primary/40"
                  data-testid={`faq-item-${item.id}`}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleItem(item.id)}
                    className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left"
                  >
                    <div className="space-y-1 min-w-0">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-primary/90">
                        {item.category}
                      </span>
                      <h2 className="text-base sm:text-lg font-semibold leading-snug">
                        {item.question}
                      </h2>
                    </div>
                    <ChevronDown
                      className={`w-5 h-5 shrink-0 text-muted-foreground transition-transform duration-200 ${
                        isOpen ? "rotate-180 text-primary" : ""
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-5 pt-0 text-sm sm:text-base text-muted-foreground leading-relaxed border-t border-border/40">
                      <p className="pt-3">{item.answer}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Support CTA */}
        <section className="rounded-2xl border border-primary/25 bg-primary/5 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold">Still have a question?</h2>
            <p className="text-sm text-muted-foreground">
              Our team is happy to help you set up your website, domain, or developer integration.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <a href="mailto:Support@afroaigroup.com">
              <Button variant="outline" size="sm">
                <Mail className="w-4 h-4 mr-1.5" />
                Support@afroaigroup.com
              </Button>
            </a>
            <Link href="/contact">
              <Button size="sm">Contact Us</Button>
            </Link>
          </div>
        </section>

        <div className="pt-2">
          <Link href="/" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="w-4 h-4" />
            Back to homepage
          </Link>
        </div>
      </main>
    </div>
  );
}
