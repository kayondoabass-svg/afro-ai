---
name: build-chatbot
description: Integrate Afro AI's embeddable chatbot widget and knowledge-base RAG workflow safely into a customer website or app. Use when the user asks to add an AI chatbot, support widget, or knowledge assistant.
---

# Building & Embedding a Customer Chatbot

1. **Inspect the Target Page:** Call `list_files` and `read_file` on the site's main HTML or layout component to find the right insertion point before `</body>`.
2. **Separate Public Embed IDs From Private API Keys:**
   - Customer-facing website embeds must use the **public embed ID / widget script** from Afro AI's **Chatbots** dashboard (`/chatbots`), never a private server API secret.
   - Server-to-server chatbot calls (`/api/v1/chatbot/message`) must run from a backend using a secret stored in environment variables / Afro AI Secrets.
3. **Knowledge Base & URL Safety:**
   - Guide the user to upload docs or add public HTTPS website URLs in `/chatbots` (Afro AI enforces SSRF checks automatically).
   - Never hardcode one customer's brand name or copy into generic templates; use the customer's actual business name and tone from the project.
4. **Safe DOM Rendering:** Ensure any custom chat UI renders bot and user messages with `textContent` (never raw `innerHTML`) to prevent prompt-injected XSS.
5. **Review-First Delivery:** Propose the widget integration via `propose_edits` / `propose_operations` and show the exact next step in `/chatbots` to activate and test it.
