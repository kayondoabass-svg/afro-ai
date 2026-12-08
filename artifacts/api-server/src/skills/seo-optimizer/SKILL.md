---
name: seo-optimizer
description: Optimize a website or landing page for search engines and social sharing (semantic HTML, meta tags, Open Graph, Twitter cards, canonical URLs, structured data, and performance). Use when the user asks to improve SEO, metadata, or search ranking.
---

# SEO Optimization Playbook

1. **Inspect Existing Markup:** Call `list_files` and `read_file` on `index.html` or the main landing page component.
2. **Audit Core On-Page Signals:**
   - Unique, descriptive `<title>` (50–60 chars) and `<meta name="description">` (140–160 chars).
   - Single `<h1>` per page with logical `<h2>`/`<h3>` hierarchy and semantic landmarks (`<header>`, `<main>`, `<nav>`, `<footer>`).
   - Open Graph (`og:title`, `og:description`, `og:image`, `og:type`, `og:url`) and Twitter Card tags.
   - `<link rel="canonical" ...>` and `<meta name="viewport" content="width=device-width, initial-scale=1">`.
   - Descriptive `alt` attributes on every `<img>` and accessible button/link labels.
   - JSON-LD structured data (`Organization`, `WebSite`, `Product`, or `LocalBusiness`) when appropriate—rendered safely as static JSON without user-controlled script injection.
3. **Propose Clean Edits:** Use `propose_operations` or `propose_edits` to apply the SEO improvements for user review, and remind the owner they can also manage published-app SEO settings in Afro AI's **SEO Tools** panel.
