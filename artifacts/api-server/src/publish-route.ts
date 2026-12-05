import type { Express } from "express";
import rateLimit from "express-rate-limit";
import { isAuthenticated } from "./replit_integrations/auth/replitAuth";
import { storage } from "./storage";
import { ensureConversationProject, ensurePublishedProject, recoverPublishedProject, validatePublishConversation } from "./project-lifecycle";
import { lockPublishedApp, lockProject, DELETE_PENDING, UNPUBLISHED, UNPUBLISH_PENDING } from "./app-management";
import { createSubdomainRecord, isValidSubdomain, getPublishedUrl } from "./cloudflare";
import { scanHtmlContent, sanitizeKeyoImpersonation } from "./security";
import { isR2Configured, putBlob } from "./r2";
import { hasForbiddenCustomerBrand, applyCustomerPublishName } from "./customer-branding";
import { extractWebsiteHtml } from "@shared/html-extraction";

const publishLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Publishing rate limit reached. Please try again later." },
});

/**
 * The existing publisher, moved unchanged out of the main route file so the
 * same handler can be mounted alone in isolated verification.
 */
export function registerPublishRoute(app: Express) {
  app.post("/api/publish", publishLimiter, isAuthenticated, async (req: any, res) => {
    const userId = req.user.claims.sub;
    const { subdomain, htmlContent, title } = req.body;

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    const sendStep = (step: string, status: "pending" | "active" | "done" | "error", detail?: string) => {
      res.write(`data: ${JSON.stringify({ type: "step", step, status, detail })}\n\n`);
    };
    const sendResult = (data: any) => {
      res.write(`data: ${JSON.stringify({ type: "result", ...data })}\n\n`);
      res.end();
    };
    const sendError = (message: string, extra?: Record<string, any>) => {
      res.write(`data: ${JSON.stringify({ type: "error", message, ...(extra || {}) })}\n\n`);
      res.end();
    };

    let releasePublishLock: (() => Promise<void>) | undefined;
    let releaseSourceProjectLock: Awaited<ReturnType<typeof lockProject>> | undefined;
    try {
      sendStep("validate", "active");
      const sourceConversationId = await validatePublishConversation(userId, req.body.conversationId);
      if (!subdomain || !htmlContent || !title) {
        sendStep("validate", "error", "Missing required fields");
        return sendError("Subdomain, HTML content, and title are required");
      }
      const subdomainLower = subdomain.toLowerCase().trim();
      const validation = isValidSubdomain(subdomainLower);
      if (!validation.valid) {
        sendStep("validate", "error", validation.error);
        return sendError(validation.error!);
      }

      // ANTI-IMPERSONATION: strip any "Built by KEYO TECHNOLOGIES" / "Powered by KEYO"
      // / "© KEYO TECHNOLOGIES" attributions the AI may have invented on a CLIENT
      // site. KEYO is the platform vendor — they did NOT build this end-user's
      // page, and a phishing-style impersonation footer is the #1 risk vector.
      const websiteHtml = extractWebsiteHtml(htmlContent);
      if (!websiteHtml && /\[(?:BUILD PLAN|REQUIREMENTS CHECK)\]|```/i.test(htmlContent)) {
        sendStep("validate", "error", "No website HTML found");
        return sendError("No valid website HTML found. Generate a website before publishing.");
      }
      let namedHtml: string;
      try { namedHtml = applyCustomerPublishName(websiteHtml ?? htmlContent, title); }
      catch {
        sendStep("validate", "error", "Preferred app name required");
        return sendError("Enter your preferred customer app/business name, not Afro AI or KEYO, before publishing.");
      }
      const sanitizedHtml = sanitizeKeyoImpersonation(namedHtml);
      if (hasForbiddenCustomerBrand(sanitizedHtml, String(title || ""))) {
        sendStep("validate", "error", "Customer app name required");
        return sendError("This page uses a platform/vendor name as its app brand. Choose your preferred customer app name and update its title and headings before publishing.");
      }
      const scanResult = scanHtmlContent(sanitizedHtml);
      if (scanResult.blocked) {
        sendStep("validate", "error", "Safety check");
        return sendError(
          scanResult.friendlyReason || scanResult.reason || "Your app uses features we don't allow on published sites for safety.",
          {
            kind: "security",
            warnings: scanResult.warnings.filter(w => w.severity === "high").map(w => ({ name: w.name, friendly: w.friendly })),
            autoFixHint: scanResult.autoFixHint,
          }
        );
      }
      // Use the sanitized content for everything downstream (storage, R2, etc.).
      const cleanHtml = sanitizedHtml;
      if (scanResult.warnings.length > 0) {
        const highWarnings = scanResult.warnings.filter(w => w.severity === "high");
        if (highWarnings.length > 0) {
          console.log(`Security warnings for ${subdomainLower}: ${highWarnings.map(w => w.name).join(", ")}`);
        }
      }

      sendStep("validate", "done", "Input validated");

      sendStep("check", "active");
      const existing = await storage.getPublishedAppBySubdomain(subdomainLower);
      if (sourceConversationId) {
        const source = await ensureConversationProject(userId, sourceConversationId);
        releaseSourceProjectLock = await lockProject(source.project.id);
        const currentProject = await storage.getProject(source.project.id);
        if (!currentProject || currentProject.status === DELETE_PENDING) return sendError("This source project is being deleted.");
        if (currentProject.type === "template-site") {
          const { loadTemplateSite } = await import("./site-harness/service");
          const doc = await loadTemplateSite(userId, sourceConversationId);
          if (!doc.revision || req.body.expectedRevision !== doc.revision || htmlContent !== doc.html) {
            return sendError("The saved template source changed. Reopen and save the current revision before publishing. Your live site is unchanged.");
          }
        }
      }
      let restoreUnpublished = false;
      if (existing && existing.userId === userId) {
        releasePublishLock = releaseSourceProjectLock ? await releaseSourceProjectLock.lockApp(existing.id) : await lockPublishedApp(existing.id);
        const current = await storage.getPublishedAppById(existing.id);
        if (!current || [DELETE_PENDING, UNPUBLISH_PENDING].includes(current.suspendReason || "")) return sendError("This app has pending cleanup. Finish or retry its pending operation before publishing.");
        if (current.appStatus === "suspended" && current.suspendReason !== UNPUBLISHED) return sendError("This app is suspended and cannot be republished.");
        restoreUnpublished = current.suspendReason === UNPUBLISHED;
      }
      if (existing && existing.userId === userId && sourceConversationId) {
        // Reject a conflicting source before replacing any live HTML or DNS.
        await ensurePublishedProject(userId, existing.id, sourceConversationId);
      }
      if (existing && existing.userId !== userId) {
        sendStep("check", "error", "Subdomain taken");
        return sendError("This subdomain is already taken");
      }

      // Free plan: 1 app limit
      if (!existing) {
        const userRecord = await storage.getUser(userId);
        if (userRecord?.plan === "starter") {
          const activeCount = await storage.countActiveAppsForUser(userId);
          if (activeCount >= 1) {
            sendStep("check", "error", "Free plan limit reached");
            return sendError("Free plan allows 1 published app. Upgrade to Pro or Business to publish more apps.");
          }
          // Start free trial timer on first publish
          await storage.setFreeTrialStarted(userId);
        }
      }

      sendStep("check", "done", existing ? "Updating existing app" : "Subdomain available");

      sendStep("dns", "active");
      let dnsRecordId: string | undefined;
      if (existing && existing.userId === userId) {
        dnsRecordId = existing.cloudflareDnsRecordId || undefined;
        if (!dnsRecordId) {
          try {
            dnsRecordId = await createSubdomainRecord(subdomainLower);
          } catch (err) {
            console.error("Cloudflare DNS error:", err);
          }
        }
      } else {
        try {
          dnsRecordId = await createSubdomainRecord(subdomainLower);
        } catch (err) {
          console.error("Cloudflare DNS error:", err);
        }
      }
      sendStep("dns", "done", dnsRecordId ? "DNS record configured" : "DNS pending");

      sendStep("deploy", "active");
      let result;
      if (existing && existing.userId === userId) {
        await storage.createAppVersion(existing.id, existing.htmlContent, existing.title, "publish");
        await storage.deleteOldVersions(existing.id, 20);
        result = await storage.updatePublishedApp(existing.id, {
          htmlContent: cleanHtml,
          title,
          cloudflareDnsRecordId: dnsRecordId || undefined,
          ...(restoreUnpublished ? { appStatus: "active", suspendReason: null, suspendedAt: null } : {}),
        });
      } else {
        result = await storage.createPublishedApp({
          userId,
          subdomain: subdomainLower,
          htmlContent: cleanHtml,
          title,
          cloudflareDnsRecordId: dnsRecordId || null,
        });
      }

      const linkedProject = await recoverPublishedProject(userId, result.id, sourceConversationId);

      // Mirror HTML to R2 (Cloudflare object storage). Read path prefers R2 if key is set.
      if (result && isR2Configured()) {
        try {
          const r2Key = `sites/${result.id}.html`;
          await putBlob(r2Key, cleanHtml, "text/html; charset=utf-8");
          await storage.updatePublishedApp(result.id, { htmlR2Key: r2Key });
          result.htmlR2Key = r2Key;
        } catch (r2err: any) {
          console.warn("[publish] R2 mirror failed (DB copy is still authoritative):", r2err?.message || r2err);
        }
      }

      sendStep("deploy", "done", "App saved to database + R2");

      // Log the publish event
      try {
        await storage.createActivityLog({
          userId,
          eventType: existing ? "app.updated" : "app.published",
          title: existing ? `App updated: ${title}` : `App published: ${title}`,
          description: `Live at ${getPublishedUrl(subdomainLower)}`,
          appId: result.id,
        });
      } catch (_) {}

      sendStep("live", "active");
      const url = getPublishedUrl(subdomainLower);
      sendStep("live", "done", `Live at ${url}`);

      // Email the user that their app is live (best-effort, fire-and-forget)
      (async () => {
        try {
          const { sendAppPublishedEmail } = await import("./mailer");
          const u = await storage.getUser(userId);
          if (u?.email) await sendAppPublishedEmail(u.email, { title, url, isUpdate: !!existing, appId: result.id });
        } catch (e: any) {
          console.error("[publish-email] failed:", e?.message || e);
        }
      })();

      sendResult({ url, id: result.id, subdomain: subdomainLower, projectId: linkedProject.project.id, conversationId: linkedProject.conversationId,
        ...(linkedProject.sourceSyncWarning ? { sourceSyncWarning: linkedProject.sourceSyncWarning } : {}) });
    } catch (error: any) {
      console.error("Error publishing app:", error);
      sendError(error.message || "Failed to publish app");
    } finally {
      if (releasePublishLock) await releasePublishLock();
      if (releaseSourceProjectLock) await releaseSourceProjectLock();
    }
  });
}
