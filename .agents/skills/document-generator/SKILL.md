---
name: document-generator
description: Use when creating, formatting, previewing, or exporting structured documents such as PDF, DOCX, CSV, reports, invoices, or printable worksheets in Afro AI.
---

# Document Generator Conventions

## Core Rules
1. **Structured data first:** Build documents from a clean, validated data model/template before rendering to PDF, DOCX, or CSV so content and layout stay decoupled.
2. **Print-safe layout:** Define explicit page size (A4 / Letter), margins, clean page breaks, and repeating table headers for multi-page documents. Never clip text mid-line.
3. **Safe escaping & encoding:** Properly escape special characters (HTML for PDF, commas/quotes for CSV with UTF-8 encoding) to prevent broken files or injection.
4. **Download & filename hygiene:** Set clear `Content-Type` and `Content-Disposition` headers with sanitized, human-readable filenames (e.g., `invoice-2026-12.pdf`).
5. **Preview before export:** When practical, show an in-app preview so users can catch typos before downloading.

## Verification Checklist
- [ ] Generated files open cleanly with correct formatting and UTF-8 characters.
- [ ] Multi-page tables/lists break cleanly across pages.
- [ ] Filenames are sanitized and descriptive.
