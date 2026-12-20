---
name: video-generation
description: Use when building or updating AI video generation workflows, async render queues, media previews, download actions, or video credit/quota checks in Afro AI.
---

# Video Generation Conventions

## Core Rules
1. **Async jobs only:** Never block an HTTP request waiting for video rendering. Enqueue the job, return a `jobId` immediately, and update the UI via polling or status events.
2. **Check credits before queuing:** Verify the user's remaining quota/credits server-side before starting a render, and refund/release credits automatically if rendering fails.
3. **Clear progress UX:** Show job states (*Queued → Rendering → Finalizing → Ready / Failed*) with an estimated wait hint and option to navigate away safely without losing the job.
4. **Media delivery:** Provide an inline video preview player with poster thumbnail, download button, and clear file format/duration details.
5. **Safe error recovery:** On failure or timeout, show a friendly message with a one-click *Retry* button and preserve the user's original prompt/settings.

## Verification Checklist
- [ ] Submitting a job returns immediately with a trackable `jobId`.
- [ ] Quota/credits are reserved safely and rolled back on failure.
- [ ] Users can preview, download, or retry completed/failed videos.
