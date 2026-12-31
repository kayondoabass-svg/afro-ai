---
name: KEYO server compatibility and limits
description: API priority, Ollama-style adapter boundary and context presets for the KEYO server
---

For KEYO's server and VPS work (user feedback, 2026-12-31):

- OpenAI-compatible `/v1/chat/completions` is the primary API.
- Ollama-style routes are optional. Keep them unless the user drops them, and only as a JSON adapter over KEYO's own engine, with no Ollama or llama.cpp code.
- Make context size configurable with memory-safe presets (512, 1024, 2048). Measure RAM use before raising the default; do not jump to 8192.

**Why:** KEYO's independent engine is its identity, and small servers can run out of memory with large contexts.

**How to apply:** follow this even where an accepted task description is less specific.
