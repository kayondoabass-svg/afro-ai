import { createHash, randomUUID } from "node:crypto";
import type { Express, Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { pool } from "./db";
import { isAuthenticated } from "./replit_integrations/auth/replitAuth";
import { aiBurstLimiters } from "./replit_integrations/quota";
import { readMedia, mediaExtension, MediaAssetError } from "./media-assets";
import { MediaError, mediaReady, publicMediaJob, submitMedia, findMedia, cancelMedia, startMediaWorker } from "./media-jobs";
import { generateImageWithImagen } from "./imagen";
import { composeImagePrompt } from "./media/image-prompt-director";
import { safeFetchPublic } from "./ssrf-guard";

const owner = (req: Request) => (req as any).user?.claims?.sub as string;
const endpoint = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, _next: NextFunction) => {
    void (async () => {
      try {
        res.setHeader("Cache-Control","private, no-store");
        if (!owner(req)) throw new MediaError(401, "UNAUTHENTICATED", "Please sign in.");
        await mediaReady();
        await fn(req, res);
      } catch (e) {
        if (res.headersSent) return;
        if (e instanceof ZodError) res.status(400).json({ code: "INVALID_MEDIA_REQUEST", error: e.issues.map(i => i.message).join("; ") });
        else if (e instanceof MediaError) res.status(e.status).json({ code: e.code, error: e.message });
        else if (e instanceof MediaAssetError) res.status(e.code==="MEDIA_EXPIRED" ? 410 : 503).json({
          code:e.code,error:e.code==="MEDIA_EXPIRED" ? "This media expired after 72 hours. Generate a new image or video." : "The generated asset is unavailable or invalid.",
        });
        else res.status(503).json({ code: "MEDIA_UNAVAILABLE", error: "Media service is temporarily unavailable." });
      }
    })();
  };

export function registerMediaRoutes(app: Express) {
  app.get("/api/media/jobs", isAuthenticated, endpoint(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id,kind,status,prompt,created_at,error,expires_at,expired_at FROM media_jobs
       WHERE user_id=$1 AND expired_at IS NULL AND (expires_at IS NULL OR expires_at>now())
       ORDER BY created_at DESC LIMIT 100`, [owner(req)]);
    res.json({ jobs: rows.map(publicMediaJob) });
  }));
  app.post("/api/media/jobs", isAuthenticated,
    (req, res, next) => (req.body?.kind === "video" ? aiBurstLimiters.video : aiBurstLimiters.image)(req, res, next),
    endpoint(async (req, res) => {
      res.status(202).json(publicMediaJob(await submitMedia(owner(req), req.body)));
    }));
  app.get("/api/media/jobs/:id", isAuthenticated, endpoint(async (req, res) => {
    const job = await findMedia(owner(req), String(req.params.id));
    const isExpired = Boolean(job.expired_at) || Boolean(job.expires_at && new Date(job.expires_at).getTime() <= Date.now());
    if (isExpired) {
      return res.json({ ...publicMediaJob(job), status: "expired" });
    }
    const ageMs = job.created_at ? Date.now() - new Date(job.created_at).getTime() : 0;
    if ((job.status === "queued" || job.status === "running") && ageMs > 3 * 60_000) {
      const timeoutMsg = "This generation timed out during a server restart. Tap Retry to try again.";
      await pool.query(
        `UPDATE media_jobs SET status='failed', error=$1 WHERE id=$2 AND user_id=$3 AND status IN ('queued','running')`,
        [timeoutMsg, job.id, owner(req)],
      ).catch(() => {});
      return res.json({ ...publicMediaJob(job), status: "failed", error: timeoutMsg });
    }
    res.json(publicMediaJob(job));
  }));
  app.post("/api/media/jobs/:id/cancel", isAuthenticated, endpoint(async (req, res) => {
    res.json(publicMediaJob(await cancelMedia(owner(req), String(req.params.id))));
  }));
  app.post("/api/media/jobs/:id/edit", isAuthenticated, aiBurstLimiters.image, endpoint(async (req, res) => {
    const userId = owner(req);
    const parentId = String(req.params.id);
    const instruction = typeof req.body?.instruction === "string" ? req.body.instruction.trim() : "";
    if (instruction.length < 2 || instruction.length > 600) {
      throw new MediaError(400, "INVALID_EDIT_INSTRUCTION", "Describe what you would like to change.");
    }
    const idempotencyKey =
      typeof req.body?.idempotencyKey === "string" && req.body.idempotencyKey.trim().length > 0
        ? req.body.idempotencyKey.trim().slice(0, 128)
        : (req.get("Idempotency-Key") || `edit:${parentId}:${randomUUID()}`).slice(0, 128);

    // Guardrail #1: Check idempotencyKey BEFORE reserving quota so flaky retries never charge twice.
    const existingRes = await pool.query(
      `SELECT id,kind,status,prompt,created_at,error,expires_at,expired_at FROM media_jobs WHERE user_id=$1 AND idempotency_key=$2 LIMIT 1`,
      [userId, idempotencyKey],
    );
    if (existingRes.rows[0]) {
      return res.status(200).json(publicMediaJob(existingRes.rows[0]));
    }

    const parent = await findMedia(userId, parentId);
    const parentBytes = parent.status === "succeeded" ? await readMedia(parent).catch(() => null) : null;
    const directed = await composeImagePrompt(
      { userRequest: instruction, parentPrompt: parent.prompt },
      {
        safeFetchText: async (url) => {
          const { response } = await safeFetchPublic(url, { timeoutMs: 2500, maxRedirects: 2 });
          const html = await response.text();
          return html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, " ").replace(/\s+/g, " ").trim();
        },
      },
    );

    const editedJob = await submitMedia(userId, {
      kind: "image",
      prompt: directed.prompt,
      idempotencyKey,
    });

    // Record parent linkage & run true image-to-image referenceBytes edit when parent bytes exist.
    await pool.query(
      `UPDATE media_jobs SET parent_job_id=$1, aspect_ratio=$2, alt_text=$3, brand_domain=$4 WHERE id=$5 AND user_id=$6`,
      [parent.id, directed.aspectRatio, directed.altText, directed.brandDomain, editedJob.id, userId],
    ).catch(() => {});

    if (parentBytes && editedJob.status === "queued") {
      void (async () => {
        try {
          const out = await generateImageWithImagen(directed.prompt, {
            aspectRatio: directed.aspectRatio,
            referenceBytes: parentBytes,
            referenceMimeType: parent.mime_type || "image/png",
          });
          await pool.query(
            `UPDATE media_jobs SET status='succeeded', asset_bytes=$1, mime_type=$2, model_used=$3, error=NULL, expires_at=now() + interval '72 hours' WHERE id=$4 AND user_id=$5`,
            [Buffer.from(out.b64_json, "base64"), out.mimeType, out.modelUsed || null, editedJob.id, userId],
          );
        } catch {
          // Leave queued for the durable media worker fallback if direct edit fails
        }
      })();
    }

    // Persist matching ui_cards row when conversationId is supplied so edits survive reloads.
    const conversationId = Number(req.body?.conversationId);
    if (Number.isSafeInteger(conversationId) && conversationId > 0) {
      await pool.query(
        `INSERT INTO ui_cards (id, user_id, conversation_id, kind, status, media_job_id, payload, idempotency_key)
         VALUES ($1, $2, $3, 'image', $4, $5, $6::jsonb, $7)
         ON CONFLICT (user_id, idempotency_key) DO NOTHING`,
        [
          randomUUID(),
          userId,
          conversationId,
          editedJob.status,
          editedJob.id,
          JSON.stringify({ kind: "image", jobId: editedJob.id, aspectRatio: directed.aspectRatio, altText: directed.altText, parentJobId: parent.id }),
          idempotencyKey,
        ],
      ).catch(() => {});
    }

    res.status(202).json({ ...publicMediaJob(editedJob), parentJobId: parent.id, aspectRatio: directed.aspectRatio });
  }));
  app.get("/api/media/jobs/:id/asset", isAuthenticated, endpoint(async (req, res) => {
    const job = await findMedia(owner(req), String(req.params.id));
    if (job.status !== "succeeded") throw new MediaError(409, "MEDIA_NOT_READY", "No completed asset is available.");
    const bytes = await readMedia(job);
    const ext = mediaExtension(job.kind, job.mime_type);
    const etag = `"${createHash("sha256").update(bytes).digest("hex").slice(0, 24)}"`;
    res.setHeader("ETag", etag);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.query.download === "1") {
      res.setHeader("Content-Disposition", `attachment; filename="afro-ai-${job.id.slice(0, 8)}.${ext}"`);
    } else if (req.headers["if-none-match"] === etag) {
      return res.status(304).end();
    } else {
      res.setHeader("Content-Disposition", `inline; filename="afro-ai-${job.id.slice(0, 8)}.${ext}"`);
    }
    res.type(job.mime_type).send(bytes);
  }));
  // Keep legacy response shapes, but route every call through the SAME atomic
  // reservation and durable queue. No legacy direct-provider quota bypass.
  for (const kind of ["image", "video"] as const) {
    app.post(`/api/generate-${kind}`, isAuthenticated, aiBurstLimiters[kind], endpoint(async (req, res) => {
      if ((req.body?.aspectRatio && req.body.aspectRatio !== "1:1") ||
          (req.body?.size && req.body.size !== "1024x1024")) {
        throw new MediaError(400, "UNSUPPORTED_MEDIA_OPTIONS", "Durable image generation currently supports square 1024x1024 images only.");
      }
      let job = await submitMedia(owner(req), {
        kind, prompt: req.body?.prompt,
        ...(kind === "video" ? { duration: req.body?.durationSeconds ?? 5 } : {}),
        idempotencyKey: req.body?.idempotencyKey ?? req.get("Idempotency-Key"),
      });
      res.setHeader("X-Media-Job-Id", job.id);
      const deadline = Date.now() + 7 * 60_000;
      while (["queued", "running"].includes(job.status) && Date.now() < deadline && !res.destroyed) {
        await new Promise(r => setTimeout(r, 1500));
        job = await findMedia(owner(req), job.id);
      }
      if (res.destroyed) return;
      if (job.status === "succeeded") {
        const b64 = (await readMedia(job)).toString("base64");
        res.json(kind === "image"
          ? { b64_json: b64, mimeType: job.mime_type, jobId: job.id }
          : { videoBase64: b64, mimeType: job.mime_type, durationSeconds: job.duration, jobId: job.id });
      } else if (job.status === "queued" || job.status === "running") {
        res.status(202).json(publicMediaJob(job));
      } else res.status(409).json({ ...publicMediaJob(job), error: job.error || "Generation cancelled." });
    }));
  }
  startMediaWorker();
}