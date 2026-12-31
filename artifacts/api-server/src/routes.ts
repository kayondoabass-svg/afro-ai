import { registerPublicAuthDocs } from "./public-auth-docs";
import { admitUssdSession, reserveProductAi, finishProductAi } from "./product-runtime";
import { ProductAccessError, isExpired } from "./product-policy";
import { registerFounderOversight } from "./founder-oversight";
import { suspensionReason } from "./app-suspension-policy";
import { AppStatusConflict } from "./app-suspension";
import { registerAuthBranding, ownedAuthProject, syncAuthEntitlement } from "./auth-branding";
import { AUTH_PACKAGES } from "../shared/auth-packages";
import { registerProgrammeRoutes, programmeError } from "./programmes/routes";
import { submitApplication, review as reviewProgramme, manualPayout } from "./programmes/actions";
import { creditProgrammePayment, trackProgrammeClick } from "./programmes/billing";
import { registerKeyoStudio, release as keyoRelease } from "./keyo-studio";
import { publicSitemapEntries } from "./public-pages";
import { registerKeyoStudioAdmin } from "./keyo-studio-admin";
import { keyoAdminStore } from "./keyo-studio-admin-store";
import { sendKeyoStudioInviteEmail } from "./mailer";
import { registerApiVersionDocs, versionedApiNotFound } from "./api-versioning";
import { scanFailure, manualKnowledge, CUSTOMER_CHAT_POLICY, verifyWidgetHtml } from "./chatbot-support";
import { chatbotBrowserOrigin, registerChatbotVerificationRoutes, saveChatbotInstallation, saveChatbotReplyTest } from "./chatbot-verification";
import { saveScan } from "./chatbot-scan-persistence";
import { registerIntegrationProjectRoutes, integrationHandler } from "./integration-project-routes";
import { ownedEmailProject, legacyEmailProject, linkEmailProjectDomain, storeProjectEmailDomain, createProjectEmailKey, revokeProjectEmailKey, emailKeyAccess, emailProjectAllowsDomain } from "./email-projects";
import { resolvePrivateChatbotApiKey, chatbotLegacyApiAllowed } from "./chatbot-api-credentials";
import { pool } from "./db";
import {
  normalizeSecretKeyName,
  getOrInitOwnedProjectVault,
  encryptProjectSecret,
  encryptUserScopedSecret,
} from "./services/vaultService";
import { notifyProjectSecretsChanged } from "./services/project-shell";
import { settlePayment, verifyPaymentIdentity, reviewPaymentReversal } from "./payment-settlement";
import { reconcilePendingPayment } from "./payment-reconciliation";
import { recoverableCheckout } from "./payment-recovery";
import { purchaseDetails } from "@shared/purchase-details";
import { PRODUCT_PRICES } from "@shared/product-catalog";
import { registerMcpManagement } from "./mcp/server";
import { registerProductChat } from "./mcp/internal-chat";
import { presentPayment } from "./payment-presentation";
import { domainCheckoutHandler, lockDomainCheckout } from "./domain-checkout";
import { paymentBrowserGuard, checkoutResponse, paymentReturnPage, registerPaymentCheckoutStatus } from "./payment-checkout";
import { sql } from "drizzle-orm";
import { fetchPublicPage, scrapeUrl } from "./url-scrape";
import { registerChatbotKnowledgeRoutes, archiveScan, deleteKnowledgeFolder, createWidgetWithPrivateKnowledge, KnowledgeFileError } from "./chatbot-knowledge-files";
import { registerAppInstallRoutes } from "./app-installs";
import { registerDomainManagementRoutes, validateNameservers } from "./domain-management";
import { completeDomainRegistration, RegistrationError } from "./domain-registration";
import { verifyAppDomain } from "./domain-connection";
import { customerListingSchema, removeOwnedCollaborator } from "./customer-tool-access";
import type { Express } from "express";
import { createServer, type Server } from "http";
import crypto from "crypto";
import { setupAuth, registerAuthRoutes, isAuthenticated, isFounder, FOUNDER_EMAIL } from "./replit_integrations/auth";
import { FOUNDER_EMAILS } from "./replit_integrations/auth/storage";
import { isFounderEmail, presentEmailApiKey } from "./founder-access";
import { registerChatRoutes } from "./replit_integrations/chat";
import { registerVibeRoutes } from "./vibe-routes";
import { registerImageRoutes } from "./replit_integrations/image";
import { registerAudioRoutes } from "./replit_integrations/audio";
import { registerKnowledgeUploadRoutes } from "./knowledge-upload-routes";
import {
  aiBurstLimiters,
  aiQuotaGuard,
  publicAiBurstLimiter,
  assertOwnerDailyCap,
  recordAiUsage,
  checkAndBumpPublicGlobalCap,
  checkAndBumpPublicIpCap,
} from "./replit_integrations/quota";
import { storage } from "./storage";
import { ensureConversationProject, ensurePublishedProject, recoverPublishedProject, reconcilePublishedProjects, validatePublishConversation, ProjectLifecycleError } from "./project-lifecycle";
import { registerPublishRoute } from "./publish-route";
import { getAppLibrary, linkedPublicationIds, removePublishedApp, lockPublishedApp, lockProject, DELETE_PENDING, UNPUBLISHED, UNPUBLISH_PENDING } from "./app-management";
import { insertProjectSchema, appViews, emailApiKeys, emailApiDomains, emailApiLogs, emailSuppressions } from "@shared/schema";
import { handleSnsRequest, isSuppressed, addSuppression, removeSuppression, getReputationStats } from "./ses-webhook";
import { conversations } from "@shared/models/chat";
import { db } from "./db";
import { eq as dbEq, sql as dbSql, and as dbAnd, desc as dbDesc } from "drizzle-orm";
import { createSubdomainRecord, deleteSubdomainRecord, isValidSubdomain, getPublishedUrl } from "./cloudflare";
import { registerIpnUrl, submitOrder, getTransactionStatus, isPaymentComplete, isPaymentFailed } from "./payment-provider";
import { analyzeImage } from "./gemini";
import { checkDomainAvailability, checkSingleDomain, registerDomain, listDomains, getDomainInfo, renewDomain, setNameservers, getCostPrice } from "./namedotcom";
import { sendSms as atSendSms, getAccountBalance as atGetBalance, isAtConfigured, atMode } from "./africastalking";
import { scanHtmlContent, sanitizeKeyoImpersonation, publishedAppHeaders } from "./security";
import { injectFeedbackWidget } from "./feedback-widget";
import { insertAppFeedbackSchema } from "@shared/schema";
import { uploadToR2, deleteFromR2, isR2Configured, putBlob, getBlobText, deleteBlob } from "./r2";
import rateLimit from "express-rate-limit";
import multer from "multer";
import path from "path";
import fs from "fs";
import express from "express";
import { SESClient, VerifyDomainDkimCommand, VerifyDomainIdentityCommand, GetIdentityVerificationAttributesCommand, SetIdentityMailFromDomainCommand } from "@aws-sdk/client-ses";
import { normalizeSendingDomain } from "../shared/customer-api-setup";
import { emailDomainError } from "./email-domain-errors";
import bcrypt from "bcryptjs";
import { productSelfKnowledge } from "./product-self-knowledge";
import { fullstackAccess } from "./fullstack-access";
import { registerProjectInfrastructureRoutes, isManagementOrigin } from "./project-infrastructure/routes";
import { deleteFullstackProject } from "./project-infrastructure/service";
import { createFullstackProject, initializeFullstackProject, FullstackSetupError } from "./fullstack-projects";
import { ProjectFileError } from "./project-file-policy";
import { hasForbiddenCustomerBrand, applyCustomerPublishName } from "./customer-branding";
import { ZodError } from "zod";
import { resolveEmailKey, reserveEmailSend, settleEmailSend, emailPayloadHash } from "./email-delivery";
import { sendEmail as sendProjectEmail } from "./email-provider";
import { extractWebsiteHtml } from "@shared/html-extraction";
import { registerWebsiteAssetRoutes } from "./website-assets/routes";
import { registerTemplateSiteRoutes } from "./site-harness/routes";
import { assertPublicUrl, safeFetchPublic, readBoundedText, SsrfBlockedError } from "./ssrf-guard";
import {
  pickEmailCampaignUpdate,
  pickApiIntegrationFields,
  mergePreservedIntegrationSecrets,
  maskApiIntegration,
  pickWebhookFields,
  mergePreservedWebhookSecret,
  maskWebhook,
} from "./payload-sanitizers";

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests, please try again later." },
});

const importLimiter = rateLimit({
  windowMs: 60_000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many import requests. Please wait a minute." },
});

const outboundTestLimiter = rateLimit({
  windowMs: 60_000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many test requests. Please wait a minute." },
});

const ipnLimiter = rateLimit({
  windowMs: 60_000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many IPN requests." },
});

let uploadDir = process.env.NODE_ENV === "production"
  ? path.join("/tmp", "uploads")
  : path.join(process.cwd(), "public", "uploads");
try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch (e) {
  console.warn("Could not create upload directory (read-only fs), falling back to /tmp/uploads");
  uploadDir = path.join("/tmp", "uploads");
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const blocked = /svg/i;
    const allowedMime = /^(image|video)\/|^application\/(pdf|json|csv)$|^text\/(plain|csv|markdown)$/;
    const allowedExt = /\.(pdf|csv|txt|md|json)$/i;
    if (blocked.test(file.mimetype) || blocked.test(file.originalname)) {
      cb(new Error("SVG files are not allowed for security reasons"));
    } else if (allowedMime.test(file.mimetype) || allowedExt.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error("Only images, videos, PDFs, CSVs, and text files are allowed"));
    }
  },
});

const zipUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = file.mimetype === "application/zip" || file.mimetype === "application/x-zip-compressed" || file.originalname.endsWith(".zip");
    ok ? cb(null, true) : cb(new Error("Only ZIP files are allowed"));
  },
});

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  app.use("/uploads", express.static(uploadDir));
  registerApiVersionDocs(app);
  registerKeyoStudio(app);

  // ── Login-bounce diagnostics ───────────────────────────────────────────────
  // Fired by the React app when it boots up with NO active session despite
  // having a fresh "I just logged in" marker. That means the session cookie
  // was lost between the login response and the next page load — typically
  // a host-only cookie dropped by an apex/www canonical redirect on certain
  // mobile browsers. Surfaces in server logs so the team can monitor the
  // rate of these events after the canonical-host fix in client/src/main.tsx.
  // No DB write, no PII beyond the user-agent the browser already sends.
  app.post("/api/_diagnostics/login-bounce", express.json({ limit: "4kb" }), (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const at = typeof body.at === "number" ? new Date(body.at).toISOString() : "unknown";
      const host = String(body.host || "unknown").slice(0, 80);
      const path = String(body.path || "unknown").slice(0, 120);
      const to = body.to ? String(body.to).slice(0, 120) : "(none)";
      const ua = String(body.ua || req.headers["user-agent"] || "unknown").slice(0, 200);
      const referrer = body.referrer ? String(body.referrer).slice(0, 200) : "(none)";
      console.warn(
        `[login-bounce] cookie lost after login — host=${host} landed=${path} intended=${to} at=${at} ref=${referrer} ua="${ua}"`,
      );
    } catch {
      /* never throw — diagnostics must not break the page */
    }
    res.status(204).end();
  });

  // ── Internal SES proxy for the Cloudflare Worker (cf-auth) ──────────────
  // The Worker forwards transactional mail (password resets, etc.) here so
  // every outgoing message goes through the same SES domain identity. Auth
  // is HMAC-SHA256 of the raw body using the shared JWT_SECRET — no extra
  // secret to manage. Bypasses the API rate-limiter on purpose; it's gated
  // by the signature check.
  app.post("/api/internal/cf-mail", async (req, res) => {
    try {
      const sig = String(req.headers["x-cf-sig"] || "");
      const secret = process.env.JWT_SECRET;
      if (!sig || !secret) return res.status(401).json({ message: "unauthorized" });

      const raw = (req.rawBody as Buffer | undefined)?.toString("utf8") || JSON.stringify(req.body || {});
      const expected = crypto.createHmac("sha256", secret).update(raw).digest("hex");
      const a = Buffer.from(sig, "hex");
      const b = Buffer.from(expected, "hex");
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ message: "bad signature" });
      }

      const { to, subject, html, text } = req.body || {};
      if (!to || !subject || !html) {
        return res.status(400).json({ message: "to, subject and html are required" });
      }

      const fromAddress = process.env.EMAIL_API_DEMO_FROM || "noreply@afroaigroup.com";
      const { sendEmail } = await import("./email-provider");
      await sendEmail({ from: fromAddress, to, subject, html, text });
      res.json({ ok: true });
    } catch (err: any) {
      console.error("[cf-mail] failed:", err?.message || err);
      res.status(500).json({ message: "send failed" });
    }
  });

  // Lightweight health check used by deploy/rollback scripts and uptime
  // monitors. Intentionally does NOT touch the DB so a transient DB blip
  // doesn't trigger an automatic deploy rollback.
  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Serve SEO files explicitly so crawlers always find them
  registerPublicAuthDocs(app);
  app.get("/robots.txt", (_req, res) => {
    res.type("text/plain").send(
      "User-agent: *\n" +
      "Allow: /\n" +
      "Disallow: /api/\n" +
      "Disallow: /dashboard\n" +
      "Disallow: /chat\n" +
      "Disallow: /deployments\n" +
      "Disallow: /settings\n" +
      "Disallow: /billing\n" +
      "Disallow: /files\n" +
      "Disallow: /logs\n" +
      "Disallow: /console\n" +
      "Disallow: /shell\n" +
      "Disallow: /secrets\n" +
      "Disallow: /founder\n" +
      "Disallow: /admin-command\n" +
      "Disallow: /d1\n" +
      "Disallow: /overview\n\n" +
      "Disallow: /keyo-studio/workspace/\n\n" +
      "Sitemap: https://afroaigroup.com/sitemap.xml\n"
    );
  });
  app.get("/sitemap.xml", (_req, res) => {
    const today = new Date().toISOString().split("T")[0];
    res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://afroaigroup.com/afro-auth</loc></url>
  <url><loc>https://afroaigroup.com/docs/auth</loc></url>
  <url><loc>https://afroaigroup.com/</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>
  <url><loc>https://afroaigroup.com/keyo-studio</loc><lastmod>2026-10-11</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://afroaigroup.com/pricing</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.9</priority></url>
  <url><loc>https://afroaigroup.com/templates</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.9</priority></url>
  <url><loc>https://afroaigroup.com/marketplace</loc><lastmod>${today}</lastmod><changefreq>daily</changefreq><priority>0.8</priority></url>
  <url><loc>https://afroaigroup.com/chatbot-api</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://afroaigroup.com/developer-email</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://afroaigroup.com/docs/email-api</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>
  <url><loc>https://afroaigroup.com/ussd-builder</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://afroaigroup.com/domain-names</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.8</priority></url>
  <url><loc>https://afroaigroup.com/blog</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.8</priority></url>
  <url><loc>https://afroaigroup.com/articles</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>0.7</priority></url>
  <url><loc>https://afroaigroup.com/about</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>
  <url><loc>https://afroaigroup.com/affiliate</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>
  <url><loc>https://afroaigroup.com/contact</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>
  <url><loc>https://afroaigroup.com/privacy</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>
  <url><loc>https://afroaigroup.com/terms</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>
  <url><loc>https://afroaigroup.com/cookies</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>
  <url><loc>https://afroaigroup.com/refund-policy</loc><lastmod>${today}</lastmod><changefreq>yearly</changefreq><priority>0.3</priority></url>
${publicSitemapEntries()}
</urlset>`);
  });

  const serveSuspendedPage = (res: any) => res.status(403).set("Cache-Control", "no-store").send(
    '<!DOCTYPE html><html><head><title>Site Suspended</title></head>' +
    '<body style="font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0a0a0a;color:#ef4444;">' +
    '<div style="text-align:center;"><h1>Site Suspended</h1><p style="color:#888;">This site has been temporarily taken offline.</p>' +
    '<a href="https://afroaigroup.com" style="color:#d4af37;">Afro AI</a></div></body></html>'
  );

  const serveNotFoundPage = (res: any) => res.status(404).send(
    '<!DOCTYPE html><html><head><title>Not Found</title>' +
    '<style>body{font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0a0a0a;color:#d4af37;}' +
    '.c{text-align:center;}h1{font-size:3rem;}p{color:#888;}</style></head>' +
    '<body><div class="c"><h1>404</h1><p>This site doesn\'t exist yet.</p>' +
    '<a href="https://afroaigroup.com" style="color:#d4af37;">Build one with Afro AI</a></div></body></html>'
  );

  app.use(async (req, res, next) => {
    const host = req.hostname || req.headers.host?.split(":")[0] || "";
    const baseDomain = "afroaigroup.com";

    if (host !== baseDomain && host.endsWith("." + baseDomain)) {
      const subdomain = host.replace("." + baseDomain, "");
      if (subdomain && subdomain !== "www" && subdomain !== "api") {
        try {
          const publishedApp = await storage.getPublishedAppBySubdomain(subdomain);
          if (publishedApp) {
            if ([DELETE_PENDING, UNPUBLISHED, UNPUBLISH_PENDING].includes(publishedApp.suspendReason || "")) return res.status(410).set("Cache-Control", "no-store").send("This website is offline.");
            if (publishedApp.appStatus === "suspended") return serveSuspendedPage(res);
            publishedAppHeaders(res);
            let body = publishedApp.htmlContent;
            if (publishedApp.htmlR2Key && isR2Configured()) {
              const r2Body = await getBlobText(publishedApp.htmlR2Key);
              if (r2Body) body = r2Body;
            }
            return res.send(injectFeedbackWidget(extractWebsiteHtml(body) ?? body, publishedApp.subdomain));
          }
          return serveNotFoundPage(res);
        } catch (err) {
          console.error("Subdomain routing error:", err);
          return res.status(500).send("Internal server error");
        }
      }
    } else if (host !== baseDomain && host !== "localhost" && !host.includes("replit") && !host.includes("127.0.0.1")) {
      try {
        const publishedApp = await storage.getPublishedAppByCustomDomain(host);
        if (publishedApp) {
          if ([DELETE_PENDING, UNPUBLISHED, UNPUBLISH_PENDING].includes(publishedApp.suspendReason || "")) return res.status(410).set("Cache-Control", "no-store").send("This website is offline.");
          if (publishedApp.appStatus === "suspended") return serveSuspendedPage(res);
          publishedAppHeaders(res);
          let body = publishedApp.htmlContent;
          if (publishedApp.htmlR2Key && isR2Configured()) {
            const r2Body = await getBlobText(publishedApp.htmlR2Key);
            if (r2Body) body = r2Body;
          }
          return res.send(injectFeedbackWidget(extractWebsiteHtml(body) ?? body, publishedApp.subdomain));
        }
      } catch (err) {
        console.error("Custom domain routing error:", err);
      }
    }
    next();
  });

  await setupAuth(app);
  registerKeyoStudioAdmin(app, { authenticate: isAuthenticated, founderEmail: FOUNDER_EMAIL, store: keyoAdminStore, getRelease: keyoRelease,
    sendInvite: sendKeyoStudioInviteEmail,
    allowedOrigins: ["https://afroaigroup.com", "https://www.afroaigroup.com"] });
  registerAppInstallRoutes(app, isFounder);
  registerFounderOversight(app, isFounder);
  registerProgrammeRoutes(app, { isAuthenticated, isFounder });
  registerDomainManagementRoutes(app, isAuthenticated);
  registerAuthRoutes(app);

  // ── Sentry pipeline test (founder-only) ─────────────────────────────────
  // MUST be registered AFTER setupAuth() so the cfBridge middleware has
  // populated req.isAuthenticated / req.user before isFounder runs.
  // Hit GET /api/_diagnostics/sentry-test as a founder to confirm Sentry is
  // wired up end-to-end. Throws a tagged error inside the request handler so
  // it flows through our error middleware → Sentry capture → dashboard.
  app.get("/api/_diagnostics/sentry-test", isFounder, (req, _res, _next) => {
    const traceId = (req as any).traceId || "unknown";
    throw new Error(`Sentry pipeline test — traceId=${traceId} — safe to ignore.`);
  });
  registerChatRoutes(app);
  registerWebsiteAssetRoutes(app);
  registerTemplateSiteRoutes(app);
  app.get("/api/founder/template-harness", isAuthenticated, isFounder, async (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    const { templateOperationSnapshot } = await import("./site-harness/diagnostics");
    const { boundedProviderSnapshot } = await import("./provider-availability");
    res.json({ templates: templateOperationSnapshot(), providers: boundedProviderSnapshot() });
  });
  registerProjectInfrastructureRoutes(app);
  registerVibeRoutes(app);
  registerImageRoutes(app);
  registerAudioRoutes(app);
  registerKnowledgeUploadRoutes(app);

  // Sign-in service mail, sent through whichever provider this server uses.
  app.post("/api/internal/mail-relay", async (req, res) => {
    const { relayMail } = await import("./mail-relay");
    const result = await relayMail(req.body?.token);
    res.setHeader("Cache-Control", "no-store");
    res.status(result.status).json(result.body);
  });

  // Delivery, bounce and complaint reports from your own mail server.
  app.post("/api/mail/events", async (req, res) => {
    const { receiveMailEvent } = await import("./mail-events");
    const result = await receiveMailEvent(req.headers.authorization, req.body);
    res.status(result.status).json(result.body);
  });

  // ============ INTERNAL EMAIL (Cloudflare Worker → Express SES) ============
  // The Cloudflare Worker (cloudflare/src/index.ts) calls this endpoint to
  // send transactional mail through our single AWS SES sender, instead of
  // talking to Resend directly. Authenticated via a shared secret header.
  // Set INTERNAL_EMAIL_SECRET in both Express env and `wrangler secret put`.
  app.post("/api/internal/send-email", express.json({ limit: "32kb" }), async (req, res) => {
    try {
      const secret = process.env.INTERNAL_EMAIL_SECRET;
      if (!secret) {
        console.error("[internal-email] INTERNAL_EMAIL_SECRET not set");
        return res.status(503).json({ ok: false, message: "Email bridge not configured." });
      }
      const auth = req.header("authorization") || "";
      const provided = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      // Constant-time compare to avoid leaking the secret length via timing.
      const a = Buffer.from(provided);
      const b = Buffer.from(secret);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        return res.status(401).json({ ok: false, message: "Unauthorized." });
      }

      const { template, to, vars } = req.body ?? {};
      if (typeof to !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return res.status(400).json({ ok: false, message: "Invalid recipient." });
      }
      const v = (vars && typeof vars === "object") ? vars : {};

      const mailer = await import("./mailer");
      let sent = false;
      switch (template) {
        case "password_reset":
          sent = await mailer.sendPasswordResetEmail(to, {
            name: String(v.name || ""),
            resetUrl: String(v.resetUrl || ""),
          });
          break;
        case "set_password":
          sent = await mailer.sendSetPasswordEmail(to, {
            name: String(v.name || ""),
            resetUrl: String(v.resetUrl || ""),
          });
          break;
        default:
          return res.status(400).json({ ok: false, message: "Unknown template." });
      }
      return res.json({ ok: sent });
    } catch (err: any) {
      console.error("[internal-email] error:", err?.message || err);
      return res.status(500).json({ ok: false, message: "Send failed." });
    }
  });

  app.post("/api/upload", isAuthenticated, upload.array("files", 5), async (req: any, res) => {
    try {
      const files = req.files as Express.Multer.File[];
      if (!files || files.length === 0) {
        return res.status(400).json({ message: "No files uploaded" });
      }
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const useR2 = isR2Configured();
      const result = await Promise.all(files.map(async (f) => {
        const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
        const ext = path.extname(f.originalname);
        const filename = uniqueSuffix + ext;
        let fileUrl: string;

        if (useR2) {
          try {
            fileUrl = await uploadToR2(f.buffer, filename, f.mimetype);
          } catch (r2Err: any) {
            console.warn("R2 upload failed, falling back to local disk:", r2Err?.message || r2Err);
            const filePath = path.join(uploadDir, filename);
            fs.writeFileSync(filePath, f.buffer);
            fileUrl = `/uploads/${filename}`;
          }
        } else {
          const filePath = path.join(uploadDir, filename);
          fs.writeFileSync(filePath, f.buffer);
          fileUrl = `/uploads/${filename}`;
        }

        const entry: any = {
          filename,
          originalName: f.originalname,
          mimetype: f.mimetype,
          size: f.size,
          url: fileUrl,
        };

        if (f.mimetype.startsWith("image/")) {
          entry.dataUrl = `data:${f.mimetype};base64,${f.buffer.toString("base64")}`;
        }

        if (userId) {
          try {
            await storage.createUserFile({ userId, filename, originalName: f.originalname, mimetype: f.mimetype, size: f.size, url: fileUrl });
          } catch (_) {}
        }
        return entry;
      }));
      res.json(result);
    } catch (error: any) {
      console.error("Error uploading file:", error);
      res.status(500).json({ message: error.message || "Failed to upload file" });
    }
  });

  // ============ USER FILES ============
  app.get("/api/files", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const files = await storage.getUserFiles(userId);
      res.json(files);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/files/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const fileId = parseInt(req.params.id);
      const files = await storage.getUserFiles(userId);
      const file = files.find(f => f.id === fileId);
      if (!file) return res.status(404).json({ message: "File not found" });
      if (file.url.startsWith("http")) {
        await deleteFromR2(file.url);
      } else {
        const filePath = path.join(process.cwd(), "public", file.url);
        if (fs.existsSync(filePath)) { try { fs.unlinkSync(filePath); } catch (_) {} }
      }
      await storage.deleteUserFile(fileId);
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============ ZIP EXPORTS ============
  app.get("/api/zip-exports", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const exports = await storage.getZipExports(userId);
      res.json(exports);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.post("/api/zip-exports", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { projectName, conversationId, fileCount } = req.body;
      // Only associate the export with a conversation the caller actually owns.
      let safeConversationId: number | null = null;
      if (conversationId) {
        const guard = await assertConversationOwner(parseInt(conversationId), req);
        if (guard.ok) safeConversationId = parseInt(conversationId);
      }
      const exp = await storage.createZipExport({ userId, projectName: projectName || "afro-ai-project", conversationId: safeConversationId, fileCount: fileCount || 1 });
      res.json(exp);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============ APP & PROJECT SECRETS (AES-256-GCM ENVELOPE ENCRYPTED) ============
  const maskSecretRow = (row: any) => ({
    id: row.id,
    key: row.key,
    key_name: row.key,
    maskedValue: "••••••••••••",
    masked_value: "••••••••••••",
    encrypted: Boolean(row.encrypted_value || row.encryptedValue),
    projectId: row.project_id ?? row.projectId ?? null,
    appId: row.app_id ?? row.appId ?? null,
    createdAt: row.created_at ?? row.createdAt,
    updatedAt: row.updated_at ?? row.updatedAt ?? row.created_at ?? row.createdAt,
  });

  app.get("/api/projects/:projectId/secrets", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const projectId = parseInt(req.params.projectId, 10);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return res.status(400).json({ message: "Invalid projectId" });
      }
      const project = await getOrInitOwnedProjectVault(projectId, userId);
      if (!project) return res.status(403).json({ message: "Access denied to this project vault." });

      const result = await pool.query(
        `SELECT id, key, project_id, app_id, encrypted_value, created_at, updated_at
         FROM app_secrets
         WHERE project_id = $1 AND user_id = $2
         ORDER BY key ASC`,
        [projectId, userId],
      );
      res.json({
        projectId,
        projectName: project.name,
        vaultInitialized: true,
        secrets: result.rows.map(maskSecretRow),
      });
    } catch {
      res.status(500).json({ message: "Failed to load project secrets." });
    }
  });

  app.post("/api/projects/:projectId/secrets", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const projectId = parseInt(req.params.projectId, 10);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return res.status(400).json({ message: "Invalid projectId" });
      }
      const project = await getOrInitOwnedProjectVault(projectId, userId);
      if (!project) return res.status(403).json({ message: "Access denied to this project vault." });

      let cleanKey: string;
      try {
        cleanKey = normalizeSecretKeyName(req.body?.key ?? req.body?.key_name);
      } catch (err: any) {
        return res.status(400).json({ message: err.message });
      }
      const rawValue = typeof req.body?.value === "string" ? req.body.value : "";
      if (!rawValue || rawValue.length > 16_384) {
        return res.status(400).json({ message: "Secret value is required (max 16 KB)." });
      }

      const encrypted = encryptProjectSecret(rawValue, project);
      const saved = await pool.query(
        `INSERT INTO app_secrets (user_id, project_id, app_id, key, value, encrypted_value, iv, auth_tag, updated_at)
         VALUES ($1, $2, NULL, $3, '[encrypted]', $4, $5, $6, NOW())
         ON CONFLICT (project_id, key) WHERE project_id IS NOT NULL
         DO UPDATE SET
           value = '[encrypted]',
           encrypted_value = EXCLUDED.encrypted_value,
           iv = EXCLUDED.iv,
           auth_tag = EXCLUDED.auth_tag,
           updated_at = NOW()
         RETURNING id, key, project_id, app_id, encrypted_value, created_at, updated_at`,
        [userId, projectId, cleanKey, encrypted.encrypted_value, encrypted.iv, encrypted.auth_tag],
      );
      await storage.createActivityLog({
        userId,
        eventType: "secret.created",
        title: `Project secret saved: ${cleanKey}`,
        description: `Encrypted in project #${projectId} vault`,
        appId: null,
      });
      notifyProjectSecretsChanged(projectId);
      res.status(201).json({ success: true, secret: maskSecretRow(saved.rows[0]) });
    } catch {
      res.status(500).json({ message: "Failed to save project secret." });
    }
  });

  app.delete("/api/projects/:projectId/secrets/:secretId", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const projectId = parseInt(req.params.projectId, 10);
      const secretId = parseInt(req.params.secretId, 10);
      if (!Number.isInteger(projectId) || !Number.isInteger(secretId)) {
        return res.status(400).json({ message: "Invalid projectId or secretId" });
      }
      const project = await getOrInitOwnedProjectVault(projectId, userId);
      if (!project) return res.status(403).json({ message: "Access denied to this project vault." });

      const deleted = await pool.query(
        `DELETE FROM app_secrets WHERE id = $1 AND project_id = $2 AND user_id = $3 RETURNING id`,
        [secretId, projectId, userId],
      );
      if (deleted.rows.length === 0) return res.status(404).json({ message: "Secret not found" });
      notifyProjectSecretsChanged(projectId);
      res.json({ success: true });
    } catch {
      res.status(500).json({ message: "Failed to delete project secret." });
    }
  });

  app.get("/api/secrets", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (req.query.projectId) {
        const projectId = parseInt(req.query.projectId as string, 10);
        if (!Number.isInteger(projectId) || projectId <= 0) {
          return res.status(400).json({ message: "Invalid projectId" });
        }
        const project = await getOrInitOwnedProjectVault(projectId, userId);
        if (!project) return res.status(403).json({ message: "You do not own that project" });
        const result = await pool.query(
          `SELECT id, key, project_id, app_id, encrypted_value, created_at, updated_at
           FROM app_secrets
           WHERE project_id = $1 AND user_id = $2
           ORDER BY key ASC`,
          [projectId, userId],
        );
        return res.json(result.rows.map(maskSecretRow));
      }
      const appId = req.query.appId ? (req.query.appId === "global" ? null : parseInt(req.query.appId as string, 10)) : undefined;
      if (typeof appId === "number") {
        const appRow = await storage.getPublishedAppById(appId);
        if (!appRow || appRow.userId !== userId) {
          return res.status(403).json({ message: "You do not own that app" });
        }
      }
      const secrets = await storage.getAppSecrets(userId, appId);
      // Never return plaintext secret values to the browser
      res.json(secrets.map(maskSecretRow));
    } catch {
      res.status(500).json({ message: "Failed to load secrets." });
    }
  });

  app.post("/api/secrets", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { value, appId, projectId } = req.body;
      let cleanKey: string;
      try {
        cleanKey = normalizeSecretKeyName(req.body?.key ?? req.body?.key_name);
      } catch (err: any) {
        return res.status(400).json({ message: err.message });
      }
      if (!value || typeof value !== "string" || value.length > 16_384) {
        return res.status(400).json({ message: "Secret value is required (max 16 KB)" });
      }

      if (projectId) {
        const pid = parseInt(String(projectId), 10);
        const project = Number.isInteger(pid) ? await getOrInitOwnedProjectVault(pid, userId) : null;
        if (!project) return res.status(403).json({ message: "You do not own that project" });
        const encrypted = encryptProjectSecret(value, project);
        const saved = await pool.query(
          `INSERT INTO app_secrets (user_id, project_id, app_id, key, value, encrypted_value, iv, auth_tag, updated_at)
           VALUES ($1, $2, NULL, $3, '[encrypted]', $4, $5, $6, NOW())
           ON CONFLICT (project_id, key) WHERE project_id IS NOT NULL
           DO UPDATE SET
             value = '[encrypted]',
             encrypted_value = EXCLUDED.encrypted_value,
             iv = EXCLUDED.iv,
             auth_tag = EXCLUDED.auth_tag,
             updated_at = NOW()
           RETURNING id, key, project_id, app_id, encrypted_value, created_at, updated_at`,
          [userId, pid, cleanKey, encrypted.encrypted_value, encrypted.iv, encrypted.auth_tag],
        );
        await storage.createActivityLog({ userId, eventType: "secret.created", title: `Secret saved: ${cleanKey}`, description: `Encrypted in project #${pid}`, appId: null });
        return res.json(maskSecretRow(saved.rows[0]));
      }

      const parsedAppId = appId ? parseInt(String(appId), 10) : null;
      if (parsedAppId) {
        const app = await storage.getPublishedAppById(parsedAppId);
        if (!app || app.userId !== userId) {
          return res.status(403).json({ message: "You do not own that app" });
        }
      }
      const encrypted = encryptUserScopedSecret(value, userId);
      const saved = await pool.query(
        `INSERT INTO app_secrets (user_id, project_id, app_id, key, value, encrypted_value, iv, auth_tag, updated_at)
         VALUES ($1, NULL, $2, $3, '[encrypted]', $4, $5, $6, NOW())
         RETURNING id, key, project_id, app_id, encrypted_value, created_at, updated_at`,
        [userId, parsedAppId, cleanKey, encrypted.encrypted_value, encrypted.iv, encrypted.auth_tag],
      );
      await storage.createActivityLog({ userId, eventType: "secret.created", title: `Secret added: ${cleanKey}`, description: parsedAppId ? `Added to app #${parsedAppId}` : "Global secret", appId: parsedAppId });
      res.json(maskSecretRow(saved.rows[0]));
    } catch {
      res.status(500).json({ message: "Failed to save secret." });
    }
  });

  app.patch("/api/secrets/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const secretId = parseInt(req.params.id, 10);
      const { value } = req.body;
      if (!Number.isInteger(secretId) || typeof value !== "string" || !value || value.length > 16_384) {
        return res.status(400).json({ message: "Valid secret id and value are required" });
      }
      const existing = await pool.query(
        `SELECT id, project_id FROM app_secrets WHERE id = $1 AND user_id = $2`,
        [secretId, userId],
      );
      const row = existing.rows[0];
      if (!row) return res.status(404).json({ message: "Secret not found" });

      let encrypted: { encrypted_value: string; iv: string; auth_tag: string };
      if (row.project_id) {
        const project = await getOrInitOwnedProjectVault(row.project_id, userId);
        if (!project) return res.status(403).json({ message: "Access denied to this project vault." });
        encrypted = encryptProjectSecret(value, project);
      } else {
        encrypted = encryptUserScopedSecret(value, userId);
      }
      const updated = await pool.query(
        `UPDATE app_secrets
         SET value = '[encrypted]', encrypted_value = $1, iv = $2, auth_tag = $3, updated_at = NOW()
         WHERE id = $4 AND user_id = $5
         RETURNING id, key, project_id, app_id, encrypted_value, created_at, updated_at`,
        [encrypted.encrypted_value, encrypted.iv, encrypted.auth_tag, secretId, userId],
      );
      res.json(maskSecretRow(updated.rows[0]));
    } catch {
      res.status(500).json({ message: "Failed to update secret." });
    }
  });

  app.delete("/api/secrets/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const ok = await storage.deleteAppSecret(parseInt(req.params.id, 10), userId);
      if (!ok) return res.status(404).json({ message: "Secret not found" });
      res.json({ success: true });
    } catch {
      res.status(500).json({ message: "Failed to delete secret." });
    }
  });

  // ============ LEGACY/GENERAL D1 (Admin Console — Founder only) ============
  // The raw console exposes the full legacy database, never project files. Restrict to founder to
  // prevent any logged-in user from reading other users' rows or schema.
  const legacyD1Failure = (res: any, error: any) => {
    if (error?.name === "LegacyD1IdentityError") {
      return res.status(503).json({ message: "Legacy D1 target is not configured or its identity could not be verified" });
    }
    return res.status(502).json({ message: "Legacy D1 operation failed" });
  };
  app.get("/api/d1/status", isFounder, async (_req, res) => {
    try {
      const { legacyD1Status } = await import("./legacy-d1");
      res.json(await legacyD1Status());
    } catch (error: any) {
      legacyD1Failure(res, error);
    }
  });

  app.get("/api/d1/tables", isFounder, async (_req, res) => {
    try {
      const { legacyD1ListTables } = await import("./legacy-d1");
      const tables = await legacyD1ListTables();
      res.json({ tables });
    } catch (error: any) {
      legacyD1Failure(res, error);
    }
  });

  app.post("/api/d1/query", isFounder, async (req: any, res) => {
    try {
      const { sql, params } = req.body;
      if (!sql) return res.status(400).json({ message: "SQL is required" });
      const forbidden = /^\s*(drop\s+table|delete\s+from|truncate|drop\s+database)/i;
      if (forbidden.test(sql)) return res.status(400).json({ message: "Destructive statements require explicit confirmation" });
      const { legacyD1Query } = await import("./legacy-d1");
      const result = await legacyD1Query(sql, params || []);
      res.json(result);
    } catch (error: any) {
      legacyD1Failure(res, error);
    }
  });

  app.post("/api/d1/query/unsafe", isFounder, async (req: any, res) => {
    try {
      const { sql, params } = req.body;
      if (!sql) return res.status(400).json({ message: "SQL is required" });
      const { legacyD1Query } = await import("./legacy-d1");
      const result = await legacyD1Query(sql, params || []);
      res.json(result);
    } catch (error: any) {
      legacyD1Failure(res, error);
    }
  });

  app.get<{ name: string }>("/api/d1/tables/:name/info", isFounder, async (req, res) => {
    try {
      const { legacyD1GetTableInfo } = await import("./legacy-d1");
      const info = await legacyD1GetTableInfo(req.params.name);
      res.json({ columns: info });
    } catch (error: any) {
      legacyD1Failure(res, error);
    }
  });

  app.get<{ name: string }>("/api/d1/tables/:name/rows", isFounder, async (req, res) => {
    try {
      const limit = parseInt((req.query.limit as string) || "100");
      const offset = parseInt((req.query.offset as string) || "0");
      const { legacyD1GetTableRows } = await import("./legacy-d1");
      const result = await legacyD1GetTableRows(req.params.name, limit, offset);
      res.json(result);
    } catch (error: any) {
      legacyD1Failure(res, error);
    }
  });

  // ---- Project Files (D1) ----
  // All legacy CRUD endpoints delegate to the same authorized file service.
  const projectFileFailure = (res: any, error: any) => {
    const safe = error?.name === "ProjectFileError";
    res.status(safe ? error.status : 503).json({ message: safe ? error.message : "REDACTED: [project]: project file operation failed" });
  };
  app.post("/api/d1/project-files/init", isAuthenticated, async (_req, res) => {
    try {
      const { initializeProjectFiles } = await import("./project-files");
      await initializeProjectFiles();
      res.json({ success: true });
    } catch (error: any) {
      projectFileFailure(res, error);
    }
  });

  app.get("/api/d1/project-files", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { conversationId } = req.query;
      const { listProjectFileRecords } = await import("./project-files");
      res.json(await listProjectFileRecords(userId, conversationId));
    } catch (error: any) {
      projectFileFailure(res, error);
    }
  });

  app.get("/api/d1/project-files/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { getProjectFileRecord, validateProjectFiles } = await import("./project-files");
      const file = await getProjectFileRecord(userId, req.params.id);
      validateProjectFiles([file]);
      res.json(file);
    } catch (error: any) {
      projectFileFailure(res, error);
    }
  });

  app.post("/api/d1/project-files", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { conversationId, name, path, language, content, encoding } = req.body;
      const { saveProjectFiles, listProjectFileRecords } = await import("./project-files");
      const files = await saveProjectFiles(userId, conversationId, req.body.files ?? [
        { name, path: path ?? name, language: language ?? (encoding === "base64" ? "binary" : "html"), content: content ?? "", encoding },
      ], req.body.mode ?? "merge");
      const records = await listProjectFileRecords(userId, conversationId);
      res.json({ success: true, files, id: records.find((file: any) => file.path === (path ?? name))?.id });
    } catch (error: any) {
      projectFileFailure(res, error);
    }
  });

  app.put("/api/d1/project-files/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { content } = req.body;
      const { getProjectFileRecord, saveProjectFiles } = await import("./project-files");
      const file = await getProjectFileRecord(userId, req.params.id);
      await saveProjectFiles(userId, file.conversation_id, [{ ...file, content }], "merge");
      res.json({ success: true, updatedAt: new Date().toISOString() });
    } catch (error: any) {
      projectFileFailure(res, error);
    }
  });

  app.delete("/api/d1/project-files/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { deleteProjectFile } = await import("./project-files");
      await deleteProjectFile(userId, req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      projectFileFailure(res, error);
    }
  });

  app.post("/api/d1/sync", isFounder, async (_req, res) => {
    try {
      const { legacyD1Query, legacyD1Status } = await import("./legacy-d1");
      await legacyD1Status();
      const users = await storage.getAllUsers();
      await legacyD1Query(`CREATE TABLE IF NOT EXISTS synced_users (
        id TEXT PRIMARY KEY,
        email TEXT,
        name TEXT,
        plan TEXT,
        created_at TEXT
      )`);
      for (const u of users) {
        await legacyD1Query(
          `INSERT OR REPLACE INTO synced_users (id, email, name, plan, created_at) VALUES (?, ?, ?, ?, ?)`,
          [u.id, u.email || "", u.name || u.firstName || "", u.plan || "free", u.createdAt ? String(u.createdAt) : ""]
        );
      }
      res.json({ success: true, synced: users.length });
    } catch (error: any) {
      legacyD1Failure(res, error);
    }
  });

  // ============ ACTIVITY LOGS ============
  app.get("/api/logs", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 100;
      const logs = await storage.getActivityLogs(userId, limit);
      res.json(logs);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  app.delete("/api/logs/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const ok = await storage.deleteActivityLog(parseInt(req.params.id), userId);
      if (!ok) return res.status(404).json({ message: "Log not found" });
      res.json({ success: true });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============ OVERVIEW STATS ============
  app.get("/api/overview", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const [apps, projects, files, logs, forms] = await Promise.all([
        storage.getPublishedAppsByUser(userId),
        storage.getProjectsByUser(userId),
        storage.getUserFiles(userId),
        storage.getActivityLogs(userId, 10),
        storage.getFormsByUser(userId),
      ]);
      const totalViews = await Promise.all(apps.map(async (a) => {
        const views = await db.select({ total: dbSql<number>`coalesce(sum(${appViews.views}), 0)` }).from(appViews).where(dbEq(appViews.publishedAppId, a.id));
        return Number(views[0]?.total || 0);
      }));
      const formSubmissionCounts = await Promise.all(forms.map(f => storage.getFormSubmissionCount(f.id)));
      res.json({
        totalApps: apps.length,
        activeApps: apps.filter(a => a.appStatus === "active").length,
        totalProjects: projects.length,
        totalViews: totalViews.reduce((a, b) => a + b, 0),
        totalFiles: files.length,
        totalForms: forms.length,
        totalSubmissions: formSubmissionCounts.reduce((a, b) => a + b, 0),
        recentLogs: logs,
        recentApps: apps.slice(0, 5),
      });
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============ WEBSITE IMPORT ============
  app.post("/api/import/url", isAuthenticated, importLimiter, async (req: any, res) => {
    try {
      const { url } = req.body;
      if (!url || typeof url !== "string" || !url.startsWith("http")) {
        return res.status(400).json({ message: "Valid URL required (must start with http/https)" });
      }
      const { response: resp, finalUrl } = await safeFetchPublic(url, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; AfroAI/1.0; +https://afroaigroup.com)" },
        allowedPorts: [80, 443],
        maxRedirects: 5,
        timeoutMs: 12000,
      });
      if (!resp.ok) throw new Error(`Could not fetch page — server returned ${resp.status}`);
      let html = await readBoundedText(resp, 2_000_000);
      // Make relative URLs absolute so assets still load in preview
      const origin = new URL(finalUrl).origin;
      html = html.replace(/((?:src|href|action)=["'])(\/(?!\/))/gi, `$1${origin}/`);
      // Strip script tags that would break the sandbox
      html = html.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "");
      res.json({ html, sourceUrl: finalUrl, title: (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1]?.trim() || finalUrl });
    } catch (e: any) {
      if (e instanceof SsrfBlockedError) return res.status(400).json({ message: e.message });
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/import/zip", isAuthenticated, importLimiter, zipUpload.single("file"), async (req: any, res) => {
    try {
      if (!req.file) return res.status(400).json({ message: "No ZIP file uploaded" });
      const AdmZip = (await import("adm-zip")).default;
      const zip = new AdmZip(req.file.buffer);
      const entries = zip.getEntries().filter(e => !e.isDirectory);
      // Prefer root index.html, then any index.html, then first .html
      const htmlEntry =
        entries.find(e => e.entryName === "index.html") ||
        entries.find(e => e.entryName.toLowerCase().endsWith("/index.html")) ||
        entries.find(e => e.entryName.toLowerCase().endsWith(".html"));
      if (!htmlEntry) return res.status(400).json({ message: "No HTML file found in the ZIP. Make sure your ZIP contains at least one .html file." });
      let html = htmlEntry.getData().toString("utf8");
      // Embed CSS files found in the ZIP inline so they work in the preview
      const cssEntries = entries.filter(e => e.entryName.endsWith(".css"));
      for (const css of cssEntries) {
        const cssText = css.getData().toString("utf8");
        const cssFilename = css.entryName.split("/").pop()!;
        html = html.replace(new RegExp(`<link[^>]*href=["'][^"']*${cssFilename}["'][^>]*>`, "gi"),
          `<style>/* ${cssFilename} */\n${cssText}</style>`);
      }
      res.json({ html, filename: htmlEntry.entryName, fileCount: entries.length });
    } catch (e: any) {
      res.status(500).json({ message: e.message });
    }
  });

  app.post("/api/analyze-image", isAuthenticated, async (req: any, res) => {
    try {
      const { imageBase64, mimeType, prompt } = req.body;

      if (!imageBase64 || !mimeType) {
        return res.status(400).json({ message: "imageBase64 and mimeType are required" });
      }

      if (!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) {
        return res.status(500).json({ message: "Image analysis service is not configured. Please contact support." });
      }

      const base64Size = Math.round((imageBase64.length * 3) / 4 / 1024);
      console.log(`[Gemini] Analyzing image: ${mimeType}, ~${base64Size}KB`);

      const analysis = await analyzeImage(imageBase64, mimeType, prompt || undefined);
      console.log(`[Gemini] Analysis complete: ${analysis.substring(0, 100)}...`);
      res.json({ analysis });
    } catch (error: any) {
      console.error("[Gemini] Analysis error:", error.message || error);
      res.status(500).json({ message: error.message || "Failed to analyze image. Please try again with a clearer photo." });
    }
  });

  app.get("/api/projects", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const projects = await storage.getProjectsByUser(userId);
      res.json(projects);
    } catch (error) {
      console.error("Error fetching projects:", error);
      res.status(500).json({ message: "Failed to fetch projects" });
    }
  });

  // Latest preview HTML for a project — used by the in-app /preview/:id page
  app.get("/api/projects/:id/preview", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const projectId = parseInt(req.params.id);
      if (!projectId || Number.isNaN(projectId)) {
        return res.status(400).json({ message: "Invalid project id" });
      }
      const project = await storage.getProject(projectId);
      if (!project || project.userId !== userId) {
        return res.status(404).json({ message: "Project not found" });
      }

      // Find conversations for this project, then the latest app version across them
      const convos = await db
        .select()
        .from(conversations)
        .where(dbEq(conversations.projectId, projectId))
        .orderBy(dbSql`${conversations.createdAt} DESC`);

      let latestVersion: any = null;
      for (const c of convos) {
        const versions = await storage.getAppVersions(c.id);
        if (versions.length > 0) {
          if (!latestVersion || new Date(versions[0].createdAt) > new Date(latestVersion.createdAt)) {
            latestVersion = versions[0];
          }
        }
      }

      if (project.type === "template-site" && convos.length) {
        const { loadTemplateSite } = await import("./site-harness/service");
        const original = [...convos].sort((a, b) => a.id - b.id)[0];
        const site = await loadTemplateSite(userId, original.id);
        latestVersion = { htmlContent: site.html, label: "Saved template site", createdAt: null };
      }

      // Also try to fall back to a published app for this project (matched by title)
      let publishedUrl: string | null = null;
      try {
        const apps = await storage.getPublishedAppsByUser(userId);
        const linkedIds = await linkedPublicationIds(userId, projectId);
        const match = apps.find(a => linkedIds.includes(a.id) && a.appStatus === "active");
        if (match) {
          publishedUrl = match.customDomain
            ? `https://${match.customDomain}`
            : `https://${match.subdomain}.afroaigroup.com`;
          if (!latestVersion) {
            latestVersion = { htmlContent: match.htmlContent, label: "Published version", createdAt: match.updatedAt };
          }
        }
      } catch {}

      res.json({
        project: { id: project.id, name: project.name, description: project.description, type: project.type },
        hasContent: !!latestVersion,
        htmlContent: latestVersion?.htmlContent ? (extractWebsiteHtml(latestVersion.htmlContent) ?? latestVersion.htmlContent) : "",
        label: latestVersion?.label || null,
        updatedAt: latestVersion?.createdAt || null,
        publishedUrl,
      });
    } catch (error) {
      console.error("Error fetching project preview:", error);
      res.status(500).json({ message: "Failed to load preview" });
    }
  });

  // App version history routes
  // Helper: ensure the caller owns the conversation that holds these versions.
  // Founders may inspect any conversation; regular users only their own.
  const assertConversationOwner = async (conversationId: number, req: any): Promise<{ ok: true } | { ok: false; status: number; message: string }> => {
    if (!Number.isFinite(conversationId)) return { ok: false, status: 400, message: "Invalid conversation id" };
    const userId = req.user?.claims?.sub;
    if (!userId) return { ok: false, status: 401, message: "Not authenticated" };
    const [conv] = await db.select({ userId: conversations.userId }).from(conversations).where(dbEq(conversations.id, conversationId)).limit(1);
    if (!conv) return { ok: false, status: 404, message: "Conversation not found" };
    const email = req.user?.claims?.email;
    const isFounderUser = !!email && FOUNDER_EMAILS.includes(email);
    // Legacy rows without a userId are treated as orphaned: only founders may read them.
    if (conv.userId !== userId && !isFounderUser) {
      return { ok: false, status: 403, message: "You don't have access to this conversation's history" };
    }
    return { ok: true };
  };

  app.get("/api/conversations/:id/versions", isAuthenticated, async (req: any, res) => {
    try {
      const conversationId = parseInt(req.params.id);
      const guard = await assertConversationOwner(conversationId, req);
      if (!guard.ok) return res.status(guard.status).json({ message: guard.message });
      const versions = await storage.getAppVersions(conversationId);
      res.json(versions.map(version => ({
        ...version,
        htmlContent: extractWebsiteHtml(version.htmlContent) ?? version.htmlContent,
      })));
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch versions" });
    }
  });

  app.get("/api/versions/:id", isAuthenticated, async (req: any, res) => {
    try {
      const version = await storage.getAppVersion(parseInt(req.params.id));
      if (!version) return res.status(404).json({ message: "Version not found" });
      const guard = await assertConversationOwner(version.conversationId, req);
      if (!guard.ok) return res.status(guard.status).json({ message: guard.message });
      res.json({ ...version, htmlContent: extractWebsiteHtml(version.htmlContent) ?? version.htmlContent });
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch version" });
    }
  });

  app.patch("/api/user/experience", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub;
      const { level } = req.body;
      if (!["beginner", "intermediate", "expert"].includes(level)) {
        return res.status(400).json({ message: "Invalid experience level" });
      }
      await storage.updateUserExperience(userId, level);
      res.json({ success: true, level });
    } catch (error) {
      console.error("Error updating experience level:", error);
      res.status(500).json({ message: "Failed to update experience level" });
    }
  });

  app.get("/api/projects/fullstack-access", isAuthenticated, async (req: any, res) => {
    try { res.json(await fullstackAccess(req.user.claims.sub)); }
    catch { res.status(503).json({ allowed: false, message: "Could not verify paid access." }); }
  });

  app.post("/api/projects/:id/initialize", isAuthenticated, async (req: any, res) => {
    try { res.json(await initializeFullstackProject(req.user.claims.sub, Number(req.params.id))); }
    catch (error) {
      if (error instanceof FullstackSetupError) return res.status(503).json({ message: error.message, project: error.project });
      if (error instanceof ProjectFileError) return res.status(error.status).json({ message: error.message });
      res.status(503).json({ message: "Project setup unavailable. Retry setup from your project card." });
    }
  });

  app.post("/api/projects", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const parsed = insertProjectSchema.parse({
        name: req.body.name, description: req.body.description, type: req.body.type, userId, status: "draft",
      });
      if (!parsed.name.trim() || parsed.name.length > 160 || (parsed.description?.length ?? 0) > 10000) {
        return res.status(400).json({ message: "Project name or description exceeds the allowed length." });
      }
      const project = parsed.type === "fullstack"
        ? await createFullstackProject(parsed) : await storage.createProject(parsed);
      res.status(201).json(project);
    } catch (error) {
      if (error instanceof FullstackSetupError) return res.status(503).json({ message: error.message, project: error.project });
      if (error instanceof ProjectFileError) return res.status(error.status).json({ message: error.message });
      if (error instanceof ZodError) return res.status(400).json({ message: "Invalid project details" });
      console.error("Error creating project:", error);
      res.status(500).json({ message: "Failed to create project" });
    }
  });

  app.delete("/api/projects/:id", isAuthenticated, async (req: any, res) => {
    let releaseProjectLock: Awaited<ReturnType<typeof lockProject>> | undefined;
    try {
      const id = parseInt(req.params.id);
      const project = await storage.getProject(id);
      if (!project) {
        return res.status(404).json({ message: "Project not found" });
      }
      const userId = req.user.claims.sub;
      if (project.userId !== userId) {
        return res.status(403).json({ message: "Forbidden" });
      }
      if (req.body?.confirmation !== "DELETE") return res.status(400).json({ message: "Type DELETE to confirm this app deletion." });
      releaseProjectLock = await lockProject(id);
      if (project.type === "fullstack") {
        if (!isManagementOrigin(req.headers.origin)) return res.status(403).json({ message: "Use the signed-in Afro AI dashboard for this operation." });
        await deleteFullstackProject(userId, id);
        return res.json({ ok: true, removedPublished: [] });
      }
      const { pool } = await import("./db");
      await pool.query("UPDATE projects SET status = $1 WHERE id = $2 AND user_id = $3", [DELETE_PENDING, id, userId]);
      const removedPublished: { id: number; subdomain: string }[] = [];
      const linkedIds = await linkedPublicationIds(userId, id);
      const ownedApps = await storage.getPublishedAppsByUser(userId);
      for (const app of ownedApps.filter(app => linkedIds.includes(app.id))) {
        removedPublished.push(await removePublishedApp(userId, app.id, false, releaseProjectLock));
      }

      await storage.deleteProject(id);
      res.json({ ok: true, removedPublished });
    } catch (error) {
      if (error instanceof ProjectLifecycleError) return res.status(error.status).json({ message: error.message, cleanupPending: error.status === 503 });
      if (error instanceof ProjectFileError) return res.status(error.status).json({ message: error.message });
      console.error("Error deleting project:", error);
      res.status(500).json({ message: "Failed to delete project" });
    } finally {
      if (releaseProjectLock) await releaseProjectLock();
    }
  });

  app.get("/api/app-library", isAuthenticated, async (req: any, res) => {
    try { res.json(await getAppLibrary(req.user.claims.sub)); }
    catch { res.status(503).json({ message: "Could not load your apps." }); }
  });

  app.post("/api/projects/reconcile-published", isAuthenticated, async (req: any, res) => {
    try { res.json(await reconcilePublishedProjects(req.user.claims.sub)); }
    catch { res.status(503).json({ message: "Could not recover published projects. Your live sites have not been changed." }); }
  });

  app.post("/api/conversations/:id/sync-source", isAuthenticated, async (req: any, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Invalid conversation." });
      const { syncGeneratedSource } = await import("./project-source-sync");
      res.json(await syncGeneratedSource(req.user.claims.sub, id));
    } catch (error) { projectFileFailure(res, error); }
  });

  app.post("/api/published-apps/:id/project", isAuthenticated, async (req: any, res) => {
    try { res.json(await recoverPublishedProject(req.user.claims.sub, Number(req.params.id))); }
    catch (error) {
      res.status(error instanceof ProjectLifecycleError ? error.status : 503).json({
        message: error instanceof ProjectLifecycleError ? error.message : "Could not open the saved project. Your live site has not been changed.",
      });
    }
  });

  app.get("/api/published-apps", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const apps = await storage.getPublishedAppsByUser(userId);
      res.json(apps);
    } catch (error) {
      console.error("Error fetching published apps:", error);
      res.status(500).json({ message: "Failed to fetch published apps" });
    }
  });

  registerPublishRoute(app);

  app.get("/api/published-apps/:id/versions", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;
      const apps = await storage.getPublishedAppsByUser(userId);
      const app = apps.find(a => a.id === id);
      if (!app) return res.status(404).json({ error: "App not found or access denied" });
      const versions = await storage.getPublishedAppVersions(id);
      res.json(versions.map(v => ({
        id: v.id,
        versionNumber: v.versionNumber,
        title: v.title,
        snapshotReason: v.snapshotReason,
        createdAt: v.createdAt,
      })));
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.post("/api/published-apps/:id/restore/:versionId", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const versionId = parseInt(req.params.versionId);
      const userId = req.user.claims.sub;
      const apps = await storage.getPublishedAppsByUser(userId);
      const app = apps.find(a => a.id === id);
      if (!app) return res.status(404).json({ error: "App not found or access denied" });
      const restored = await storage.restoreAppVersion(id, versionId);
      res.json({ success: true, app: restored });
    } catch (error: any) {
      res.status(500).json({ error: error.message });
    }
  });

  app.delete("/api/published-apps/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user.claims.sub;
      const apps = await storage.getPublishedAppsByUser(userId);
      const app = apps.find(a => a.id === id);

      if (!app) {
        return res.status(404).json({ message: "Published app not found" });
      }

      if (req.body?.confirmation !== "DELETE") return res.status(400).json({ message: "Type DELETE to confirm this app deletion." });
      await removePublishedApp(userId, id);
      res.status(204).send();
    } catch (error) {
      if (error instanceof ProjectLifecycleError) return res.status(error.status).json({ message: error.message, cleanupPending: error.status === 503 });
      console.error("Error deleting published app:", error);
      res.status(500).json({ message: "Failed to delete published app" });
    }
  });

  app.post("/api/published-apps/:id/unpublish", isAuthenticated, async (req: any, res) => {
    if (req.body?.confirmation !== "UNPUBLISH") return res.status(400).json({ message: "Confirm unpublishing this website." });
    try { res.json(await removePublishedApp(req.user.claims.sub, Number(req.params.id), true)); }
    catch (error) {
      res.status(error instanceof ProjectLifecycleError ? error.status : 503).json({
        message: error instanceof ProjectLifecycleError ? error.message : "Could not unpublish this website.", cleanupPending: true,
      });
    }
  });

  app.get("/api/check-subdomain/:subdomain", async (req: any, res) => {
    try {
      const subdomain = req.params.subdomain.toLowerCase().trim();
      const validation = isValidSubdomain(subdomain);
      if (!validation.valid) {
        return res.json({ available: false, error: validation.error });
      }
      const existing = await storage.getPublishedAppBySubdomain(subdomain);
      if (!existing) {
        return res.json({ available: true });
      }
      const userId = req.user?.claims?.sub;
      if (userId && existing.userId === userId) {
        return res.json({ available: true, owned: true });
      }
      res.json({ available: false });
    } catch (error) {
      console.error("Error checking subdomain:", error);
      res.status(500).json({ available: false, error: "Failed to check subdomain" });
    }
  });

  const feedbackPostLimiter = rateLimit({
    windowMs: 60_000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many feedback submissions. Please wait a minute." },
  });

  app.post<{ subdomain: string }>("/api/feedback/:subdomain", feedbackPostLimiter, async (req, res) => {
    try {
      const subdomain = (req.params.subdomain || "").toLowerCase().trim();
      const app = await storage.getPublishedAppBySubdomain(subdomain);
      if (!app) return res.status(404).json({ message: "Site not found" });
      if (app.appStatus === "suspended") return res.status(403).json({ message: "Site is unavailable" });
      const parsed = insertAppFeedbackSchema.safeParse({
        publishedAppId: app.id,
        visitorName: (req.body?.visitorName ?? "Anonymous").toString().slice(0, 80) || "Anonymous",
        message: (req.body?.message ?? "").toString(),
        elementSelector: req.body?.elementSelector ? String(req.body.elementSelector).slice(0, 500) : null,
        pageUrl: req.body?.pageUrl ? String(req.body.pageUrl).slice(0, 500) : null,
      });
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.errors[0]?.message || "Invalid feedback" });
      }
      const row = await storage.createAppFeedback(parsed.data);
      res.status(201).json({ id: row.id, ok: true });
    } catch (err) {
      console.error("[feedback] create error:", err);
      res.status(500).json({ message: "Failed to send feedback" });
    }
  });

  app.get("/api/published-apps/:id/feedback", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;
      const app = await storage.getPublishedAppById(id);
      if (!app || app.userId !== userId) return res.status(404).json({ message: "Not found" });
      const onlyOpen = req.query.open === "1";
      const items = await storage.getAppFeedback(id, { onlyOpen });
      const openCount = await storage.getAppFeedbackCount(id, true);
      res.json({ items, openCount });
    } catch (err) {
      console.error("[feedback] list error:", err);
      res.status(500).json({ message: "Failed to load feedback" });
    }
  });

  app.patch("/api/published-apps/:id/feedback/:fbId", isAuthenticated, async (req: any, res) => {
    try {
      const appId = parseInt(req.params.id);
      const fbId = parseInt(req.params.fbId);
      const userId = req.user?.claims?.sub;
      const app = await storage.getPublishedAppById(appId);
      if (!app || app.userId !== userId) return res.status(404).json({ message: "Not found" });
      const fb = await storage.getAppFeedbackById(fbId);
      if (!fb || fb.publishedAppId !== appId) return res.status(404).json({ message: "Feedback not found" });
      const resolved = req.body?.resolved === true;
      const updated = await storage.resolveAppFeedback(fbId, resolved);
      res.json(updated);
    } catch (err) {
      console.error("[feedback] update error:", err);
      res.status(500).json({ message: "Failed to update feedback" });
    }
  });

  app.delete("/api/published-apps/:id/feedback/:fbId", isAuthenticated, async (req: any, res) => {
    try {
      const appId = parseInt(req.params.id);
      const fbId = parseInt(req.params.fbId);
      const userId = req.user?.claims?.sub;
      const app = await storage.getPublishedAppById(appId);
      if (!app || app.userId !== userId) return res.status(404).json({ message: "Not found" });
      const fb = await storage.getAppFeedbackById(fbId);
      if (!fb || fb.publishedAppId !== appId) return res.status(404).json({ message: "Feedback not found" });
      await storage.deleteAppFeedback(fbId);
      res.json({ ok: true });
    } catch (err) {
      console.error("[feedback] delete error:", err);
      res.status(500).json({ message: "Failed to delete feedback" });
    }
  });

  app.post("/api/published-apps/:id/connect-domain", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;
      const { domain } = req.body;

      if (!domain) return res.status(400).json({ message: "Domain is required" });

      const domainClean = domain.toLowerCase().trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (!/^[a-z0-9]([a-z0-9\-\.]*[a-z0-9])?$/.test(domainClean) || domainClean.length < 4) {
        return res.status(400).json({ message: "Invalid domain format" });
      }
      if (domainClean === "afroaigroup.com" || domainClean.endsWith(".afroaigroup.com")) {
        return res.status(400).json({ message: "Cannot use an afroaigroup.com domain here" });
      }

      const userApps = await storage.getPublishedAppsByUser(userId);
      const app = userApps.find((a) => a.id === id);
      if (!app || app.userId !== userId) {
        return res.status(404).json({ message: "App not found" });
      }

      const existing = await storage.getPublishedAppByCustomDomain(domainClean);
      if (existing && existing.id !== id) {
        return res.status(409).json({ message: "This domain is already connected to another app" });
      }

      await storage.updatePublishedApp(id, { customDomain: domainClean, customDomainVerified: false });
      res.json({ success: true, domain: domainClean, message: "Domain saved. Now verify it by adding a CNAME record." });
    } catch (error) {
      console.error("Error connecting domain:", error);
      res.status(500).json({ message: "Failed to connect domain" });
    }
  });

  app.post("/api/published-apps/:id/verify-domain", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;

      const userApps = await storage.getPublishedAppsByUser(userId);
      const app = userApps.find((a) => a.id === id);
      if (!app || app.userId !== userId) {
        return res.status(404).json({ message: "App not found" });
      }
      if (!app.customDomain) {
        return res.status(400).json({ message: "No custom domain set for this app" });
      }

      const dns = await import("dns");
      const { Resolver } = dns.promises;
      const resolver = new Resolver();
      const target = "afroaigroup.com";
      let verified = false;
      let dnsError = "";

      try {
        verified = await verifyAppDomain(app.customDomain, resolver, target);
        if (!verified) dnsError = `DNS does not point to ${target}. Set the CNAME or apex ALIAS/flattened record at your DNS provider and allow time for propagation.`;
      } catch (dnsErr: any) {
        dnsError = dnsErr.code === "ENODATA" || dnsErr.code === "ENOTFOUND"
          ? `No CNAME record found for ${app.customDomain}`
          : `DNS lookup failed: ${dnsErr.message}`;
      }

      if (verified) {
        await storage.updatePublishedApp(id, { customDomainVerified: true });
        return res.json({ success: true, verified: true, message: "Domain verified successfully!" });
      }
      res.json({ success: false, verified: false, message: dnsError || "Domain not verified yet. DNS may take up to 24 hours to propagate." });
    } catch (error) {
      console.error("Error verifying domain:", error);
      res.status(500).json({ message: "Verification failed" });
    }
  });

  app.delete("/api/published-apps/:id/custom-domain", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;

      const userApps = await storage.getPublishedAppsByUser(userId);
      const app = userApps.find((a) => a.id === id);
      if (!app || app.userId !== userId) {
        return res.status(404).json({ message: "App not found" });
      }

      await storage.updatePublishedApp(id, { customDomain: null as any, customDomainVerified: false });
      res.json({ success: true, message: "Custom domain removed" });
    } catch (error) {
      console.error("Error removing domain:", error);
      res.status(500).json({ message: "Failed to remove domain" });
    }
  });

  app.get("/api/forms", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub;
      const userForms = await storage.getFormsByUser(userId);
      const formsWithCounts = await Promise.all(
        userForms.map(async (f) => ({
          ...f,
          submissionCount: await storage.getFormSubmissionCount(f.id),
        }))
      );
      res.json(formsWithCounts);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch forms" });
    }
  });

  app.post("/api/forms", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub;
      const { name, description, fields, submitButtonText, successMessage, notificationEmail } = req.body;
      if (!name?.trim()) return res.status(400).json({ message: "Form name is required" });
      const cleanEmail = typeof notificationEmail === "string" ? notificationEmail.trim() : "";
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ message: "Enter a valid notification email address" });
      }
      const form = await storage.createForm({
        userId,
        name: name.trim().slice(0, 120),
        description: description || null,
        fields: Array.isArray(fields) ? fields.slice(0, 25) : [],
        submitButtonText: submitButtonText || "Submit",
        successMessage: successMessage || "Thank you! Your submission has been received.",
        notificationEmail: cleanEmail || null,
        isActive: true,
      });
      res.status(201).json(form);
    } catch (error) {
      res.status(500).json({ message: "Failed to create form" });
    }
  });

  app.get("/api/forms/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;
      const form = await storage.getForm(id);
      if (!form || form.userId !== userId) return res.status(404).json({ message: "Form not found" });
      res.json(form);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch form" });
    }
  });

  app.put("/api/forms/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;
      const form = await storage.getForm(id);
      if (!form || form.userId !== userId) return res.status(404).json({ message: "Form not found" });
      const { name, description, fields, submitButtonText, successMessage, notificationEmail, isActive } = req.body;
      const updated = await storage.updateForm(id, {
        name: name?.trim() || form.name,
        description: description ?? form.description,
        fields: fields ?? form.fields,
        submitButtonText: submitButtonText || form.submitButtonText,
        successMessage: successMessage || form.successMessage,
        notificationEmail: notificationEmail ?? form.notificationEmail,
        isActive: isActive ?? form.isActive,
      });
      res.json(updated);
    } catch (error) {
      res.status(500).json({ message: "Failed to update form" });
    }
  });

  app.delete("/api/forms/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;
      const form = await storage.getForm(id);
      if (!form || form.userId !== userId) return res.status(404).json({ message: "Form not found" });
      await storage.deleteForm(id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ message: "Failed to delete form" });
    }
  });

  app.get("/api/forms/:id/submissions", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const userId = req.user?.claims?.sub;
      const form = await storage.getForm(id);
      if (!form || form.userId !== userId) return res.status(404).json({ message: "Form not found" });
      const submissions = await storage.getFormSubmissions(id);
      res.json(submissions);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch submissions" });
    }
  });

  app.delete("/api/forms/:formId/submissions/:subId", isAuthenticated, async (req: any, res) => {
    try {
      const formId = parseInt(req.params.formId);
      const subId = parseInt(req.params.subId);
      const userId = req.user?.claims?.sub;
      const form = await storage.getForm(formId);
      if (!form || form.userId !== userId) return res.status(404).json({ message: "Form not found" });
      // Scope the delete by formId so a submission from another form cannot be deleted
      const ok = await storage.deleteFormSubmission(subId, formId);
      if (!ok) return res.status(404).json({ message: "Submission not found" });
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ message: "Failed to delete submission" });
    }
  });

  app.post("/api/forms/:id/submit", apiLimiter, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const form = await storage.getForm(id);
      if (!form) return res.status(404).json({ message: "Form not found" });
      if (!form.isActive) return res.status(403).json({ message: "This form is not accepting submissions" });
      const payload = (req.body && typeof req.body === "object") ? { ...req.body } : {};
      // Basic honeypot spam guard: bots filling hidden _hp field are silently discarded.
      if (typeof payload._hp === "string" && payload._hp.trim().length > 0) {
        return res.json({ success: true, message: form.successMessage });
      }
      delete payload._hp;
      // Validate email-typed fields when present.
      const configuredFields: any[] = Array.isArray(form.fields) ? form.fields : [];
      for (const f of configuredFields) {
        if (f?.type === "email" && f?.name) {
          const val = String(payload[f.name] ?? "").trim();
          if (val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
            return res.status(400).json({ message: `Please enter a valid email for ${f.label || f.name}` });
          }
        }
      }
      const submitterIp = req.ip || req.headers["x-forwarded-for"] as string || "";
      const submission = await storage.createFormSubmission({
        formId: id,
        data: payload,
        submitterIp: submitterIp.toString().slice(0, 45),
      });
      res.json({ success: true, message: form.successMessage, submissionId: submission.id });
      // Fire form.submitted webhooks (fire-and-forget)
      fireWebhooks(form.userId, "form.submitted", { formId: id, formName: form.name, submissionId: submission.id, data: payload }).catch(() => {});
    } catch (error) {
      res.status(500).json({ message: "Failed to submit form" });
    }
  });

  app.get("/site/:subdomain", async (req, res) => {
    try {
      const subdomain = req.params.subdomain.toLowerCase().trim();
      const publishedApp = await storage.getPublishedAppBySubdomain(subdomain);
      if (!publishedApp) {
        return res.status(404).send(`
          <!DOCTYPE html>
          <html><head><title>Not Found</title>
          <style>body{font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#0a0a0a;color:#d4af37;}
          .c{text-align:center;}h1{font-size:3rem;}p{color:#888;}</style></head>
          <body><div class="c"><h1>404</h1><p>This site doesn't exist yet.</p><a href="/" style="color:#d4af37;">Build one with Afro AI</a></div></body></html>
        `);
      }
      if ([DELETE_PENDING, UNPUBLISHED, UNPUBLISH_PENDING].includes(publishedApp.suspendReason || "")) return res.status(410).set("Cache-Control", "no-store").send("This website is offline.");
      if (publishedApp.appStatus === "suspended") {
        const isFreeExpiry = publishedApp.suspendReason?.includes("30-day");
        return res.status(403).set("Cache-Control", "no-store").send(`<!DOCTYPE html>
          <html><head><title>Site Suspended — Afro AI</title>
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <style>
            *{margin:0;padding:0;box-sizing:border-box;}
            body{font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#0a0a0a;color:#fff;padding:20px;}
            .container{text-align:center;max-width:520px;}
            .icon{width:80px;height:80px;border-radius:50%;background:rgba(212,175,55,0.1);display:flex;align-items:center;justify-content:center;margin:0 auto 24px;}
            .icon svg{width:40px;height:40px;stroke:#d4af37;}
            h1{font-size:1.75rem;font-weight:700;margin-bottom:12px;color:#d4af37;}
            p{color:#aaa;font-size:0.95rem;line-height:1.6;margin-bottom:10px;}
            .reason{background:rgba(212,175,55,0.08);border:1px solid rgba(212,175,55,0.25);border-radius:10px;padding:14px 18px;margin:20px 0;font-size:0.88rem;color:#ccc;line-height:1.5;}
            .cta{display:inline-block;margin-top:8px;padding:12px 28px;background:#d4af37;color:#000;border-radius:8px;font-weight:700;font-size:0.95rem;text-decoration:none;}
            .cta:hover{background:#e5c455;}
            a.plain{color:#d4af37;text-decoration:none;}
            a.plain:hover{text-decoration:underline;}
            .footer{margin-top:32px;padding-top:20px;border-top:1px solid #1a1a1a;font-size:0.8rem;color:#444;}
          </style></head>
          <body>
            <div class="container">
              <div class="icon"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/></svg></div>
              <h1>${isFreeExpiry ? "Free Trial Ended" : "Site Suspended"}</h1>
              ${isFreeExpiry
                ? `<p>This app was built on Afro AI's free plan, which keeps your app live for <strong>30 days</strong>. That window has now closed.</p>
                   <div class="reason">The saved app has not been deleted. Its owner can still access saved work with the existing daily free-use limits. A hosting plan is required to restore public access.</div>
                   <a class="cta" href="https://afroaigroup.com/dashboard">Open Owner Dashboard</a>`
                : `<p>This website has been temporarily taken offline.</p>
                   <p>If you are the owner, log in to your <a class="plain" href="https://afroaigroup.com">Afro AI dashboard</a> to resolve this.</p>`
              }
              <div class="footer">Built with <a class="plain" href="https://afroaigroup.com">Afro AI</a> — Born in Africa, Built for the World</div>
            </div>
          </body></html>
        `);
      }
      publishedAppHeaders(res);
      // Record analytics view (fire and forget)
      storage.recordAppView(publishedApp.id).catch(() => {});
      // Inject SEO tags if configured
      const seo = await storage.getAppSeo(publishedApp.id).catch(() => null);
      let html = extractWebsiteHtml(publishedApp.htmlContent) ?? publishedApp.htmlContent;
      if (seo && (seo.seoTitle || seo.seoDescription || seo.seoKeywords || seo.ogImage)) {
        const seoTags: string[] = [];
        if (seo.seoTitle) seoTags.push(`<title>${seo.seoTitle}</title>`);
        if (seo.seoDescription) seoTags.push(`<meta name="description" content="${seo.seoDescription}">`);
        if (seo.seoKeywords) seoTags.push(`<meta name="keywords" content="${seo.seoKeywords}">`);
        if (seo.robots) seoTags.push(`<meta name="robots" content="${seo.robots}">`);
        if (seo.ogTitle || seo.seoTitle) seoTags.push(`<meta property="og:title" content="${seo.ogTitle || seo.seoTitle}">`);
        if (seo.seoDescription) seoTags.push(`<meta property="og:description" content="${seo.seoDescription}">`);
        if (seo.ogImage) seoTags.push(`<meta property="og:image" content="${seo.ogImage}"><meta name="twitter:image" content="${seo.ogImage}"><meta name="twitter:card" content="summary_large_image">`);
        const injection = seoTags.join("\n  ");
        html = html.replace(/<\/head>/i, `  ${injection}\n</head>`);
      }
      res.send(html);
    } catch (error) {
      console.error("Error serving published app:", error);
      res.status(500).send("Internal server error");
    }
  });

  app.get("/api/referral", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const code = await storage.getUserReferralCode(userId);
      const stats = await storage.getUserReferralStats(userId);
      const referrals = await storage.getReferralsByReferrer(userId);
      const baseUrl = process.env.BASE_URL || `https://${req.headers.host}`;
      res.json({
        referralCode: code,
        referralLink: `${baseUrl}?ref=${code}`,
        ...stats,
        referrals,
      });
    } catch (error) {
      console.error("Error fetching referral info:", error);
      res.status(500).json({ message: "Failed to fetch referral info" });
    }
  });

  // ============ Africa's Talking (founder-only diagnostics) ============
  app.get("/api/founder/at/status", isFounder, async (_req, res) => {
    try {
      const mode = atMode();
      if (mode === "unconfigured") {
        return res.json({ configured: false, mode, balance: null, currency: null });
      }
      const bal = await atGetBalance();
      res.json({ configured: true, mode, balance: bal.amount, currency: bal.currency, raw: bal.balance });
    } catch (e: any) {
      res.json({ configured: isAtConfigured(), mode: atMode(), error: e.message });
    }
  });

  // Strict throttle on cost-incurring test endpoint (defence-in-depth on top of founder auth)
  const atTestSmsLimiter = rateLimit({ windowMs: 60_000, max: 5, standardHeaders: true, legacyHeaders: false });
  app.post("/api/founder/at/test-sms", atTestSmsLimiter, isFounder, async (req, res) => {
    try {
      const to = typeof req.body?.to === "string" ? req.body.to.trim() : "";
      const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
      // E.164: + then 8–15 digits, single recipient only
      if (!/^\+[1-9]\d{7,14}$/.test(to)) {
        return res.status(400).json({ ok: false, message: "Phone must be in E.164 format, e.g. +256700000000" });
      }
      if (message.length < 1 || message.length > 160) {
        return res.status(400).json({ ok: false, message: "Message must be 1–160 characters for the test endpoint" });
      }
      const result = await atSendSms({ to, message });
      const recipients = result?.SMSMessageData?.Recipients || [];
      res.json({ ok: true, mode: atMode(), summary: result?.SMSMessageData?.Message, recipients });
    } catch (e: any) {
      res.status(502).json({ ok: false, message: e.message });
    }
  });

  app.get("/api/admin/test-pesapal", isFounder, async (req, res) => {
    try {
      const { getAuthToken } = await import("./pesapal");
      await getAuthToken();
      res.json({ success: true, message: "Pesapal credentials verified successfully" });
    } catch (e: any) {
      res.status(400).json({ success: false, message: e.message });
    }
  });

  app.get("/api/admin/payments", isFounder, async (_req, res) => {
    try {
      const allPayments = await storage.getAllPaymentsWithUser(200);
      const recovery = allPayments.length ? (await pool.query(`SELECT p.id,
        CASE WHEN p.status='pending' THEN p.submission_state ELSE NULL END AS submission_state,
        EXISTS(SELECT 1 FROM payment_reversal_reviews r WHERE r.payment_id=p.id AND r.state='needs_review') AS reversal_review
        FROM payments p WHERE p.id=ANY($1::int[])`, [allPayments.map(p => p.id)])).rows : [];
      const byId = new Map(recovery.map(r => [r.id, r]));
      res.json(await Promise.all(allPayments.map(async payment => ({
        ...await presentPayment(payment, id => storage.getDomainOrder(id)),
        submissionState: byId.get(payment.id)?.submission_state ?? null,
        reversalReview: byId.get(payment.id)?.reversal_review ?? false,
      }))));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Send a follow-up email to a customer about a specific payment.
  // type "congrats" → congratulations (best for completed); "nudge" → try-again (best for pending/failed)
  app.post<{ id: string }>("/api/admin/payments/:id/email", isFounder, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ message: "Invalid payment ID" });
      const type = req.body?.type;
      if (type !== "congrats" && type !== "nudge") {
        return res.status(400).json({ message: "Invalid email type" });
      }
      const payment = await storage.getPaymentById(id);
      if (!payment) return res.status(404).json({ message: "Payment not found" });
      if (payment.purchaseDetails?.category === "domain") {
        const view = await presentPayment(payment, domainId => storage.getDomainOrder(domainId));
        if ((type === "congrats" && view.fulfilmentStatus !== "active") ||
            (type === "nudge" && payment.status === "completed")) {
          return res.status(409).json({ message: "This domain payment must not receive an activation or repeat-payment email. Review its registration status first." });
        }
      }
      const user = await storage.getUser(payment.userId);
      const to = user?.email;
      if (!to) return res.status(400).json({ message: "This customer has no email address on file." });
      const customerName = [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim();
      const mailer = await import("./mailer");
      const opts = {
        customerName,
        plan: payment.plan,
        amount: String(payment.amount),
        currency: payment.currency || "",
      };
      const sent = type === "congrats"
        ? await mailer.sendPaymentCongratsEmail(to, opts)
        : await mailer.sendPaymentNudgeEmail(to, opts);
      if (!sent) {
        return res.status(502).json({ message: "Email could not be sent — the address may be unsubscribed or invalid." });
      }
      res.json({ success: true, to });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Reconcile pending payments by re-checking their status with Pesapal
  app.post("/api/admin/payments/reconcile", isFounder, async (_req, res) => {
    try {
      const allPayments = await storage.getAllPayments(500);
      const pending = allPayments.filter(
        (p): p is typeof p & { pesapalTrackingId: string } =>
          p.status === "pending" && typeof p.pesapalTrackingId === "string" && p.pesapalTrackingId.length > 0
      );
      let activated = 0;
      let failed = 0;
      const results: any[] = [];
      for (const payment of pending) {
        try {
          const status = await getTransactionStatus(payment.pesapalTrackingId);
          const outcome = await reconcilePendingPayment(payment, payment.pesapalTrackingId, status, {
            processCompletedPayment,
            reviewPaymentReversal: (merchantReference, trackingId, reversalStatus) =>
              reviewPaymentReversal(pool, merchantReference, trackingId, reversalStatus),
            markFailed: async paymentId => {
              await pool.query("UPDATE payments SET status='failed' WHERE id=$1 AND status='pending'", [paymentId]);
            },
          });
          if (outcome.result === "activated") activated++;
          if (outcome.result === "failed") failed++;
          results.push({ ref: payment.merchantReference, ...outcome });
        } catch (err: any) {
          results.push({ ref: payment.merchantReference, result: "error", error: err.message });
        }
      }
      res.json({ checked: pending.length, activated, failed, results });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // For an order Pesapal accepted but whose initial response was lost. The
  // founder obtains its tracking ID from the merchant portal; the provider's
  // server-side status must still match our saved order before any activation.
  app.post("/api/admin/payments/:id/verify-tracking", isFounder, paymentBrowserGuard, async (req, res) => {
    const id = Number(req.params.id);
    const trackingId = req.body?.trackingId;
    if (!Number.isSafeInteger(id) || id <= 0 || typeof trackingId !== "string" ||
        !/^[a-f0-9-]{36}$/i.test(trackingId)) return res.status(400).json({ message: "Invalid payment or tracking ID." });
    try {
      const payment = await storage.getPaymentById(id);
      if (!payment) return res.status(404).json({ message: "Payment not found." });
      const status = await getTransactionStatus(trackingId);
      verifyPaymentIdentity(payment, trackingId, status);
      if (status.status_code === 3) await reviewPaymentReversal(pool, payment.merchantReference, trackingId, status);
      else if (isPaymentComplete(status)) await processCompletedPayment(payment.merchantReference, status, trackingId);
      else if (isPaymentFailed(status)) await pool.query(
        "UPDATE payments SET status='failed',pesapal_tracking_id=$2 WHERE id=$1 AND status='pending'", [id, trackingId]);
      else await pool.query("UPDATE payments SET pesapal_tracking_id=$2,submission_state='ready' WHERE id=$1 AND status='pending'", [id, trackingId]);
      res.json({ paymentId: id, providerStatus: status.status_code, verified: true });
    } catch {
      res.status(409).json({ message: "Provider order could not be verified against this purchase. Nothing was activated." });
    }
  });

  app.delete<{ id: string }>("/api/admin/payments/:id", isFounder, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      if (isNaN(id)) return res.status(400).json({ message: "Invalid payment ID" });
      await storage.deletePayment(id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/admin/stats", isFounder, async (req, res) => {
    try {
      const stats = await storage.getPlatformStats();
      res.json(stats);
    } catch (error) {
      console.error("Error fetching admin stats:", error);
      res.status(500).json({ message: "Failed to fetch stats" });
    }
  });

  // ────────────────────────────────────────────────────────────────────────
  // Founder Command Center: AI-driven source code surgery.
  // Two-step flow: propose (AI generates patch plan, returns planId)
  // then apply (founder confirms by sending planId, server writes files).
  // Hard guardrails enforced in server/founder-surgery.ts:
  //   - Only files inside client/src/, client/public/, server/, shared/
  //   - Auth files, env, package.json, vite/drizzle/tsconfig configs blocked
  //   - Every replaced file is backed up to .surgery-backups/<ts>/
  //   - Audit log appended to .surgery-log.jsonl
  // ────────────────────────────────────────────────────────────────────────
  app.post("/api/founder/surgery/propose", isFounder, express.json({ limit: "256kb" }), async (req: any, res) => {
    try {
      const { proposeSurgery } = await import("./founder-surgery");
      const instruction = String(req.body?.instruction || "").trim();
      if (!instruction) return res.status(400).json({ error: "instruction is required" });
      if (instruction.length > 4000) return res.status(400).json({ error: "instruction too long (max 4000 chars)" });
      const founderId = req.user?.claims?.sub || req.user?.claims?.id || "founder";
      const result = await proposeSurgery({ instruction, founderId });
      res.json(result);
    } catch (err: any) {
      console.error("[surgery/propose] error:", err);
      res.status(500).json({ error: err?.message || "Failed to plan surgery." });
    }
  });

  app.post("/api/founder/surgery/apply", isFounder, express.json({ limit: "32kb" }), async (req: any, res) => {
    try {
      const { applySurgery } = await import("./founder-surgery");
      const planId = String(req.body?.planId || "").trim();
      if (!planId) return res.status(400).json({ error: "planId is required" });
      const founderId = req.user?.claims?.sub || req.user?.claims?.id || "founder";
      const result = await applySurgery({ planId, founderId });
      res.json(result);
    } catch (err: any) {
      console.error("[surgery/apply] error:", err);
      res.status(400).json({ error: err?.message || "Failed to apply surgery." });
    }
  });

  app.get("/api/admin/users", isFounder, async (req, res) => {
    try {
      const allUsers = await storage.getAllUsers();
      res.json(allUsers);
    } catch (error) {
      console.error("Error fetching users:", error);
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  app.get("/api/admin/projects", isFounder, async (req, res) => {
    try {
      const allProjects = await storage.getAllProjects();
      res.json(allProjects);
    } catch (error) {
      console.error("Error fetching projects:", error);
      res.status(500).json({ message: "Failed to fetch projects" });
    }
  });

  app.get("/api/admin/published-apps", isFounder, async (req, res) => {
    try {
      const allApps = await storage.getAllPublishedApps();
      res.json(allApps);
    } catch (error) {
      console.error("Error fetching published apps:", error);
      res.status(500).json({ message: "Failed to fetch published apps" });
    }
  });

  app.post("/api/admin/published-apps/:id/suspend", isFounder, async (req: any, res) => {
    if (!/^[1-9]\d*$/.test(String(req.params.id)) || !Number.isSafeInteger(Number(req.params.id)))
      return res.status(400).json({ message: "Invalid app ID." });
    let reason: string;
    try { reason = suspensionReason(req.body?.reason); }
    catch { return res.status(400).json({ message: "Enter a suspension reason between 5 and 1000 characters." }); }
    try {
      const id = parseInt(req.params.id);
      const updated = await storage.suspendPublishedApp(id, reason, String(req.user.claims.sub));
      res.set("Cache-Control", "private, no-store");
      res.json({ id: updated.id, appStatus: updated.appStatus, suspendReason: updated.suspendReason, suspendedAt: updated.suspendedAt });
    } catch (error) {
      console.error("Error suspending app:", error);
      res.status(500).json({ message: "Failed to suspend app" });
    }
  });

  app.post("/api/admin/published-apps/:id/reactivate", isFounder, async (req: any, res) => {
    if (!/^[1-9]\d*$/.test(String(req.params.id)) || !Number.isSafeInteger(Number(req.params.id)))
      return res.status(400).json({ message: "Invalid app ID." });
    try {
      const id = parseInt(req.params.id);
      const updated = await storage.reactivatePublishedApp(id, String(req.user.claims.sub));
      res.set("Cache-Control", "private, no-store");
      res.json({ id: updated.id, appStatus: updated.appStatus, suspendReason: updated.suspendReason, suspendedAt: updated.suspendedAt });
    } catch (error) {
      if (error instanceof AppStatusConflict) return res.status(409).json({ message: error.message });
      console.error("Error reactivating app:", error);
      res.status(500).json({ message: "Failed to reactivate app" });
    }
  });

  app.post("/api/admin/users/:userId/suspend-apps", isFounder, async (req: any, res) => {
    let reason: string;
    try { reason = suspensionReason(req.body?.reason); }
    catch { return res.status(400).json({ message: "Enter a suspension reason between 5 and 1000 characters." }); }
    try {
      const { userId } = req.params;
      await storage.suspendAppsByUser(userId, reason, String(req.user.claims.sub));
      res.json({ message: "All active apps suspended" });
    } catch (error) {
      console.error("Error suspending user apps:", error);
      res.status(500).json({ message: "Failed to suspend user apps" });
    }
  });

  app.post("/api/admin/users/:userId/set-plan", isFounder, async (req: any, res) => {
    try {
      const { userId } = req.params;
      const { plan } = req.body;
      if (!["starter", "pro", "business", "payg"].includes(plan)) {
        return res.status(400).json({ message: "Invalid plan" });
      }
      await storage.adminSetUserPlan(userId, plan);
      res.json({ message: `Plan updated to ${plan}` });
    } catch (error) {
      console.error("Error setting user plan:", error);
      res.status(500).json({ message: "Failed to update plan" });
    }
  });

  app.post("/api/admin/users/:userId/add-credits", isFounder, async (req: any, res) => {
    try {
      const { userId } = req.params;
      const { dollars } = req.body;
      if (!dollars || isNaN(dollars) || dollars <= 0) {
        return res.status(400).json({ message: "Invalid amount" });
      }
      const cents = Math.round(parseFloat(dollars) * 100);
      await storage.adminAddPaygCredits(userId, cents);
      res.json({ message: `Added $${dollars} PAYG credits` });
    } catch (error) {
      console.error("Error adding credits:", error);
      res.status(500).json({ message: "Failed to add credits" });
    }
  });

  app.post("/api/admin/users/:userId/reactivate-apps", isFounder, async (req: any, res) => {
    try {
      const { userId } = req.params;
      await storage.reactivateAppsByUser(userId);
      res.json({ message: "Hosting-expiry suspensions cleared. Administrative suspensions and pending removals were preserved." });
    } catch (error) {
      console.error("Error reactivating user apps:", error);
      res.status(500).json({ message: "Failed to reactivate user apps" });
    }
  });

  app.get("/api/usage", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const stats = await storage.getUsageStatsByUser(userId);
      res.json(stats);
    } catch (error) {
      console.error("Error fetching usage:", error);
      res.status(500).json({ message: "Failed to fetch usage data" });
    }
  });

  app.get("/api/payments", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const userPayments = await storage.getPaymentsByUser(userId);
      res.json(await Promise.all(userPayments.map(payment => presentPayment(payment, id => storage.getDomainOrder(id)))));
    } catch (error) {
      console.error("Error fetching payments:", error);
      res.status(500).json({ message: "Failed to fetch payments" });
    }
  });

  app.get("/api/payments/:id/receipt", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const paymentId = Number(req.params.id);
      if (!Number.isSafeInteger(paymentId) || paymentId < 1) return res.status(400).json({ message: "Invalid payment." });
      const payment = await storage.getPaymentById(paymentId);

      if (!payment || payment.userId !== userId) {
        return res.status(404).json({ message: "Payment not found" });
      }

      const user = await storage.getUser(userId);
      const presentation = await presentPayment(payment, id => storage.getDomainOrder(id));

      res.json({
        receipt: {
          id: payment.id,
          userId,
          purchaseDetails: payment.purchaseDetails ?? purchaseDetails(payment.plan),
          completedAt: payment.completedAt,
          fulfilmentStatus: presentation.fulfilmentStatus,
          purchaseDetailsSource: presentation.purchaseDetailsSource,
          date: payment.createdAt,
          plan: payment.plan,
          amount: payment.amount,
          currency: payment.currency,
          paymentMethod: payment.paymentMethod,
          confirmationCode: payment.confirmationCode,
          status: payment.status,
          merchantReference: payment.merchantReference,
          customerName: user ? [user.firstName, user.lastName].filter(Boolean).join(" ") : "Customer",
          customerEmail: user?.email || "",
          business: "KEYO TECHNOLOGIES",
          registrationNo: "80030812159711",
          platform: "Afro AI (afroaigroup.com)",
        },
      });
    } catch (error) {
      console.error("Error fetching receipt:", error);
      res.status(500).json({ message: "Failed to fetch receipt" });
    }
  });

  registerAuthBranding(app, isAuthenticated);
  registerMcpManagement(app, isAuthenticated, pool);
  registerProductChat(app, isAuthenticated, pool,
    async id => (await import("./replit_integrations/chat/storage")).chatStorage.getConversation(id));
  let cachedIpnId: string | null = null;

  const PLAN_PRICES_USD: Record<string, number> = { pro: 15, business: 29.90, ...PRODUCT_PRICES };
  const CHATBOT_PLAN_CONFIG: Record<string, { repliesLimit: number; botsLimit: number }> = {
    "chatbot-starter":  { repliesLimit: 1000,  botsLimit: 1 },
    "chatbot-business": { repliesLimit: 5000,  botsLimit: 5 },
    "chatbot-agency":   { repliesLimit: 20000, botsLimit: -1 },
  };
  const { CREDIT_PACKS, creditCheckoutModeError, normalizeCreditCountryCode } = await import("@shared/credit-checkout");
  const PAYG_PACK_PRICES_USD: Record<string, number> = Object.fromEntries(CREDIT_PACKS.map(p => [p.key, p.usd]));
  const PAYG_PACK_CREDITS: Record<string, number> = Object.fromEntries(CREDIT_PACKS.map(p => [p.key, p.credits]));
  // Currencies confirmed supported by Pesapal production API
  const PESAPAL_SUPPORTED_CURRENCIES = new Set(["USD", "KES", "UGX", "TZS", "RWF", "ZMW", "GHS", "ZAR", "NGN", "EGP", "XAF", "XOF", "GBP", "EUR"]);

  app.post("/api/subscribe", apiLimiter, isAuthenticated, paymentBrowserGuard, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const { plan, countryCode, firstName, lastName, phoneNumber } = req.body;
      if ((req.body.billingPeriod && req.body.billingPeriod !== "monthly") ||
          (req.body.billing && req.body.billing !== "monthly") || req.body.annual === true) {
        return res.status(400).json({ message: "Only monthly plan purchases are currently supported. Review the monthly price before paying." });
      }

      if (!plan) {
        return res.status(400).json({ message: "Plan is required" });
      }

      const validPlans = ["pro", "business", "chatbot-starter", "chatbot-business", "chatbot-agency","auth-builder","auth-business","auth-scale"];
      if (!validPlans.includes(plan)) {
        return res.status(400).json({ message: "Invalid plan" });
      }
      let authProject: Awaited<ReturnType<typeof ownedAuthProject>> | null = null;
      if (plan.startsWith("auth-")) {
        if (typeof req.body.projectId !== "string") return res.status(400).json({message:"Choose your Auth project before purchasing."});
        try { authProject = await ownedAuthProject(userId, req.body.projectId); }
        catch { return res.status(404).json({message:"Auth project not found."}); }
      }

      const userEmail = req.user.claims.email || req.user.claims.preferred_username;
      if (!userEmail) {
        return res.status(400).json({ message: "User email not available" });
      }

      const usdAmount = PLAN_PRICES_USD[plan];
      let currency = "USD";
      let amount = usdAmount;

      if (countryCode) {
        const { getCurrencyForCountry, convertUsdToLocal } = await import("@shared/currencies");
        const currencyInfo = getCurrencyForCountry(countryCode);
        if (currencyInfo && PESAPAL_SUPPORTED_CURRENCIES.has(currencyInfo.code)) {
          currency = currencyInfo.code;
          amount = Math.round(convertUsdToLocal(usdAmount, countryCode));
        }
        // If currency not supported by Pesapal, keep USD amount as-is
      }

      const baseUrl = process.env.BASE_URL || `https://${req.headers.host}`;

      if (!cachedIpnId) {
        try {
          cachedIpnId = await registerIpnUrl(`${baseUrl}/api/pesapal/ipn`);
        } catch (err) {
          console.error("Failed to register IPN URL:", err);
          return res.status(500).json({ message: "Payment service configuration error" });
        }
      }

      const { payment, order } = await recoverableCheckout(pool, {
        userId, plan, amount: amount.toString(), currency,
        purchaseDetails: authProject ? {...purchaseDetails(plan)!,projectId:authProject.id,projectName:authProject.name} : purchaseDetails(plan),
      }, {
          currency,
          amount,
          description: `Afro AI ${plan.charAt(0).toUpperCase() + plan.slice(1)} Plan Subscription`,
          callback_url: `${baseUrl}/api/pesapal/callback${req.body.embedded === true ? "?embedded=1" : ""}`,
          notification_id: cachedIpnId,
          billing_address: {
            email_address: userEmail,
            phone_number: phoneNumber || undefined,
            country_code: countryCode || undefined,
            first_name: firstName || undefined,
            last_name: lastName || undefined,
          },
        }, req.get("Idempotency-Key"));

      res.json({
        ...checkoutResponse(payment, order),
        orderTrackingId: order.order_tracking_id,
        merchantReference: order.merchant_reference,
      });
    } catch (error: any) {
      if (error instanceof ProductAccessError) return res.status(error.status).json({ message: error.message, code: error.code, paymentId: error.paymentId });
      console.error("Error creating subscription:", error);
      const msg = error.message || "";
      const friendlyMsg = msg.includes("amount_exceeds_default_limit") || msg.includes("amount exceeds")
        ? "Payment gateway limit reached. Our team is working to resolve this — please try again shortly or contact support@afroaigroup.com."
        : msg || "Failed to create subscription";
      res.status(500).json({ message: friendlyMsg });
    }
  });

  // PAYG: Get current credit balance
  app.get("/api/payg/status", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const status = await storage.getPaygStatus(userId);
      const { observeCreditBalance, queueCreditBalanceCheck } = await import("./credit-balance-alerts");
      let lowCredit = null;
      try { lowCredit = await observeCreditBalance(userId, typeof req.query.currency === "string" ? req.query.currency : undefined); }
      catch { console.warn("[credit-alert] In-app balance reminder unavailable."); }
      if (lowCredit) queueCreditBalanceCheck(userId);
      res.setHeader("Cache-Control", "private, no-store");
      res.json({ ...status, lowCredit });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // PAYG: Set spending limit
  app.post("/api/payg/limit", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const limitDollars = Number(req.body?.limitDollars);
      if (!Number.isFinite(limitDollars) || limitDollars < 0 || limitDollars > 500) {
        return res.status(400).json({ message: "Limit must be between $0 (off) and $500" });
      }
      await storage.setPaygLimit(userId, Math.round(limitDollars * 100));
      res.json({ success: true, limitCents: Math.round(limitDollars * 100) });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // PAYG: Buy credit pack via Pesapal
  app.post("/api/payg/topup", apiLimiter, isAuthenticated, paymentBrowserGuard, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const modeError = creditCheckoutModeError(req.body);
      if (modeError) return res.status(modeError.status).json({ code: modeError.code, message: modeError.message });
      const { pack } = req.body;
      const countryCode = normalizeCreditCountryCode(req.body.countryCode);
      if (req.body.countryCode != null && req.body.countryCode !== "" && !countryCode) {
        return res.status(400).json({ code: "INVALID_COUNTRY", message: "countryCode must be a two-letter country code." });
      }
      if (!CREDIT_PACKS.some(p => p.key === pack)) {
        return res.status(400).json({ message: "Invalid pack. Choose: pack5, pack10, pack20, pack50" });
      }
      const userEmail = req.user.claims.email || req.user.claims.preferred_username;
      if (!userEmail) return res.status(400).json({ message: "Your account needs an email address before checkout." });
      const usdAmount = PAYG_PACK_PRICES_USD[pack];
      const credits = PAYG_PACK_CREDITS[pack];
      let currency = "USD";
      let amount = usdAmount;
      if (countryCode) {
        const { getCurrencyForCountry, convertUsdToLocal } = await import("@shared/currencies");
        const currencyInfo = getCurrencyForCountry(countryCode);
        if (currencyInfo && PESAPAL_SUPPORTED_CURRENCIES.has(currencyInfo.code)) {
          currency = currencyInfo.code;
          amount = Math.round(convertUsdToLocal(usdAmount, countryCode));
        }
        // If currency not supported by Pesapal, keep USD amount as-is
      }
      const baseUrl = process.env.BASE_URL || `https://${req.headers.host}`;
      if (!cachedIpnId) {
        try {
          cachedIpnId = await registerIpnUrl(`${baseUrl}/api/pesapal/ipn`);
        } catch (err) {
          console.error("[PAYG] Failed to register IPN URL:", err);
          return res.status(500).json({ message: "Payment service configuration error" });
        }
      }
      const { payment, order } = await recoverableCheckout(pool, {
        userId, plan: `payg-${pack}`, amount: amount.toString(), currency, purchaseDetails: purchaseDetails(`payg-${pack}`),
      }, {
          currency,
          amount,
          description: `Afro AI Credits — $${usdAmount} pack (${credits.toLocaleString()} credits)`,
          callback_url: `${baseUrl}/api/pesapal/callback${req.body.embedded === true ? "?embedded=1" : ""}`,
          notification_id: cachedIpnId,
          billing_address: { email_address: userEmail, country_code: countryCode },
        }, req.get("Idempotency-Key"));
      res.json({ ...checkoutResponse(payment, order), credits, usdAmount });
    } catch (e: any) {
      if (e instanceof ProductAccessError) return res.status(e.status).json({ message: e.message, code: e.code, paymentId: e.paymentId });
      console.error("PAYG top-up error:", e);
      const msg2 = e.message || "";
      const friendlyMsg2 = msg2.includes("amount_exceeds_default_limit") || msg2.includes("amount exceeds")
        ? "Payment gateway limit reached. Our team is working to resolve this — please try again shortly or contact support@afroaigroup.com."
        : msg2 || "Failed to initiate top-up";
      res.status(500).json({ message: friendlyMsg2 });
    }
  });

  async function processCompletedPayment(merchantRef: string, status: any, trackingId: string) {
    const settled = await settlePayment(pool, merchantRef, trackingId, status, isFounderEmail);
    if (String(settled.payment.plan).startsWith("auth-")) {
      // Completion is durable in PostgreSQL. Do not report active/send a receipt
      // until the Auth Worker can enforce the newly purchased entitlement.
      await syncAuthEntitlement(settled.payment.user_id);
    }
    if (settled.payment.plan === "domain-registration") {
      try { await completeDomainRegistration(settled.payment.purchase_details.domainOrderId, settled.payment.user_id); }
      catch (error) {
        // Payment is verified. Preserve review/in-progress states; never create another charge.
        if (!(error instanceof RegistrationError)) throw error;
        if (![409, 503].includes(error.status)) throw error;
      }
    }
    if (!settled.newlyCompleted) return true;
    const existingPayment = await storage.getPaymentByMerchantRef(merchantRef);
    if (!existingPayment) {
      console.error(`No payment record found for merchantRef: ${merchantRef}`);
      return false;
    }

    const userId = existingPayment.userId;
    const plan = existingPayment.plan;

    // Send receipt email (best-effort, never block plan activation)
    try {
      const { sendReceiptEmail } = await import("./mailer");
      const buyer = await storage.getUser(userId);
      if (buyer?.email) {
        const presentation = await presentPayment(existingPayment, id => storage.getDomainOrder(id));
        await sendReceiptEmail(buyer.email, {
          customerName: [buyer.firstName, buyer.lastName].filter(Boolean).join(" ") || buyer.email.split("@")[0],
          plan,
          userId, paymentId: existingPayment.id, purchaseDetails: existingPayment.purchaseDetails,
          fulfilmentStatus: presentation.fulfilmentStatus,
          amount: String(existingPayment.amount),
          currency: existingPayment.currency || "USD",
          method: status.payment_method || "—",
          confirmationCode: status.confirmation_code || "—",
          merchantRef,
          date: new Date().toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }),
        });
      }
    } catch (emailErr: any) {
      console.error("[receipt-email] failed:", emailErr?.message || emailErr);
    }

    // Durable, idempotent programme accounting; never initiates a payout.
    try {
      await creditProgrammePayment(existingPayment.id);
    } catch {
      console.error("[programmes] Payment saved; commission reconciliation is pending.");
    }

    // Access and credit activation have already committed atomically above.
    if (!["pro", "business"].includes(plan)) return true;

    try {
      const user = await storage.getUser(userId);
      if (user?.referredBy) {
        const referrer = await storage.getUserByReferralCode(user.referredBy);
        if (referrer) {
          const commission = Math.round(status.amount * 0.1);
          await storage.updateReferralStatus(userId, "paid", commission, plan);
          await storage.addReferralCredit(referrer.id, commission);
        }
      }
    } catch (refErr) {
      console.error("Error processing referral commission:", refErr);
    }

    return true;
  }

  registerPaymentCheckoutStatus(app, isAuthenticated, {
    getPayment: id => storage.getPaymentById(id),
    recoveryState: async id => {
      const result = await pool.query(`SELECT CASE WHEN p.status='pending' THEN p.submission_state ELSE NULL END AS submission_state,
        EXISTS(SELECT 1 FROM payment_reversal_reviews r WHERE r.payment_id=p.id AND r.state='needs_review') AS reversal_review
        FROM payments p WHERE p.id=$1`, [id]);
      return { submissionState: result.rows[0]?.submission_state ?? null, reversalReview: result.rows[0]?.reversal_review ?? false };
    },
    resumeCompleted: async payment => {
      if (payment.purchaseDetails?.category === "auth") return true;
      if (payment.purchaseDetails?.category !== "domain") return false;
      const domain = await storage.getDomainOrder(payment.purchaseDetails.domainOrderId);
      return !!domain && domain.userId === payment.userId && domain.status === "pending_payment";
    },
    fulfilmentStatus: async payment => {
      const reversal = await pool.query("SELECT 1 FROM payment_reversal_reviews WHERE payment_id=$1 AND state='needs_review'", [payment.id]);
      if (reversal.rowCount) return "review";
      if (payment.purchaseDetails?.category === "auth") {
        if (payment.status!=="completed") return "pending";
        try { await syncAuthEntitlement(payment.userId); return "active"; } catch { return "activation_pending"; }
      }
      if (payment.purchaseDetails?.category !== "domain") return payment.status === "completed" ? "active" : "pending";
      const domain = await storage.getDomainOrder(payment.purchaseDetails.domainOrderId);
      return domain && domain.userId === payment.userId ? domain.status : "review";
    },
    reconcile: async payment => {
      const status = await getTransactionStatus(payment.pesapalTrackingId);
      if (status.status_code === 3) return reviewPaymentReversal(pool, payment.merchantReference, payment.pesapalTrackingId, status);
      if (isPaymentComplete(status)) await processCompletedPayment(payment.merchantReference, status, payment.pesapalTrackingId);
      else if (isPaymentFailed(status)) {
        verifyPaymentIdentity(payment, payment.pesapalTrackingId, status);
        await pool.query("UPDATE payments SET status='failed' WHERE id=$1 AND status='pending'", [payment.id]);
      }
    },
  });

  app.get("/api/pesapal/ipn", ipnLimiter, async (req, res) => {
    try {
      const { OrderTrackingId, OrderMerchantReference, OrderNotificationType } = req.query;

      if (!OrderTrackingId || !OrderMerchantReference) {
        return res.status(400).json({ message: "Missing required parameters" });
      }

      const trackingId = OrderTrackingId as string;
      const merchantRef = OrderMerchantReference as string;

      console.log(`IPN received: trackingId=${trackingId}, merchantRef=${merchantRef}, type=${OrderNotificationType}`);

      const status = await getTransactionStatus(trackingId);

      if (status.status_code === 3) {
        await reviewPaymentReversal(pool, merchantRef, trackingId, status);
      } else if (isPaymentComplete(status)) {
        await processCompletedPayment(merchantRef, status, trackingId);
      } else if (isPaymentFailed(status)) {
        const existingPayment = await storage.getPaymentByMerchantRef(merchantRef);
        if (existingPayment) verifyPaymentIdentity(existingPayment, trackingId, status);
        if (existingPayment && existingPayment.status === "pending") {
          await pool.query("UPDATE payments SET status='failed' WHERE id=$1 AND status='pending'", [existingPayment.id]);
        }
        console.log(`Payment failed for ${merchantRef}: ${status.payment_status_description}`);
      }

      res.json({ orderNotificationType: OrderNotificationType, orderTrackingId: trackingId, orderMerchantReference: merchantRef, status: 200 });
    } catch (error: any) {
      console.error("Error processing IPN:", error);
      res.status(500).json({ message: error.message || "Failed to process IPN" });
    }
  });

  app.get("/api/pesapal/callback", async (req, res) => {
    try {
      const { OrderTrackingId, OrderMerchantReference } = req.query;

      if (!OrderTrackingId) {
        return res.redirect("/?payment=error&reason=missing_tracking_id");
      }

      const trackingId = OrderTrackingId as string;
      const merchantRef = (OrderMerchantReference as string) || "";

      const status = await getTransactionStatus(trackingId);

      if (status.status_code === 3) {
        await reviewPaymentReversal(pool, merchantRef, trackingId, status);
        return paymentReturnPage(res);
      } else if (isPaymentComplete(status)) {
        await processCompletedPayment(merchantRef, status, trackingId);
        if (req.query.embedded === "1") return paymentReturnPage(res);
        const payment = await storage.getPaymentByMerchantRef(merchantRef);
        const paidPlan = payment?.plan || "pro";
        if (paidPlan.startsWith("chatbot-")) {
          return res.redirect(`/chatbots?welcome=true&plan=${encodeURIComponent(paidPlan)}`);
        }
        if (paidPlan.startsWith("ussd-")) {
          return res.redirect(`/ussd?payment=success&plan=${encodeURIComponent(paidPlan)}`);
        }
        return res.redirect(`/?payment=success&plan=${encodeURIComponent(paidPlan)}`);
      } else if (isPaymentFailed(status)) {
        const existingPayment = await storage.getPaymentByMerchantRef(merchantRef);
        if (existingPayment) verifyPaymentIdentity(existingPayment, trackingId, status);
        if (existingPayment && existingPayment.status === "pending") {
          await pool.query("UPDATE payments SET status='failed' WHERE id=$1 AND status='pending'", [existingPayment.id]);
        }
        if (req.query.embedded === "1") return paymentReturnPage(res);
        return res.redirect(`/?payment=failed&reason=${encodeURIComponent(status.payment_status_description || "Payment failed")}`);
      } else {
        if (req.query.embedded === "1") return paymentReturnPage(res);
        return res.redirect(`/?payment=pending&trackingId=${encodeURIComponent(trackingId)}`);
      }
    } catch (error: any) {
      console.error("Error handling payment callback:", error);
      if (req.query.embedded === "1") return paymentReturnPage(res);
      return res.redirect(`/?payment=error&reason=${encodeURIComponent(error.message || "Unknown error")}`);
    }
  });

  // ============ BLOG / CMS ROUTES ============
  app.get("/api/blog", isAuthenticated, async (req: any, res) => {
    try {
      const posts = await storage.getBlogPostsByUser(req.user.claims.sub);
      res.json(posts);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/blog", isAuthenticated, async (req: any, res) => {
    try {
      const { title, content, excerpt, coverImage, status } = req.body;
      if (!title) return res.status(400).json({ message: "Title is required" });
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") + "-" + Date.now();
      const post = await storage.createBlogPost({
        userId: req.user.claims.sub, title, slug, content: content || "", excerpt: excerpt || null,
        coverImage: coverImage || null, status: status || "draft",
        publishedAt: status === "published" ? new Date() : null,
      });
      res.json(post);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.put("/api/blog/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const post = await storage.getBlogPost(id);
      if (!post || post.userId !== req.user.claims.sub) return res.status(404).json({ message: "Post not found" });
      const { title, content, excerpt, coverImage, status } = req.body;
      const updated = await storage.updateBlogPost(id, {
        title, content, excerpt, coverImage, status,
        publishedAt: status === "published" && !post.publishedAt ? new Date() : post.publishedAt,
      });
      res.json(updated);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.delete("/api/blog/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const post = await storage.getBlogPost(id);
      if (!post || post.userId !== req.user.claims.sub) return res.status(404).json({ message: "Post not found" });
      await storage.deleteBlogPost(id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ EMAIL SUBSCRIBERS ROUTES ============
  app.get("/api/email/subscribers", isAuthenticated, async (req: any, res) => {
    try {
      const subs = await storage.getEmailSubscribersByUser(req.user.claims.sub);
      res.json(subs);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/email/subscribers", isAuthenticated, async (req: any, res) => {
    try {
      const { email, name, tags } = req.body;
      if (!email) return res.status(400).json({ message: "Email is required" });
      const sub = await storage.addEmailSubscriber({ userId: req.user.claims.sub, email, name: name || null, status: "active", tags: tags || [] });
      res.json(sub);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.patch("/api/email/subscribers/:id/status", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub;
      const ok = await storage.updateEmailSubscriberStatus(parseInt(req.params.id), req.body.status, userId);
      if (!ok) return res.status(404).json({ message: "Subscriber not found" });
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.delete("/api/email/subscribers/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub;
      const ok = await storage.deleteEmailSubscriber(parseInt(req.params.id), userId);
      if (!ok) return res.status(404).json({ message: "Subscriber not found" });
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ EMAIL CAMPAIGNS ROUTES ============
  app.get("/api/email/campaigns", isAuthenticated, async (req: any, res) => {
    try {
      const campaigns = await storage.getEmailCampaignsByUser(req.user.claims.sub);
      res.json(campaigns);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/email/campaigns", isAuthenticated, async (req: any, res) => {
    try {
      const { name, subject, htmlContent } = req.body;
      if (!name || !subject) return res.status(400).json({ message: "Name and subject are required" });
      const campaign = await storage.createEmailCampaign({ userId: req.user.claims.sub, name, subject, htmlContent: htmlContent || "", status: "draft", recipientCount: 0 });
      res.json(campaign);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.put("/api/email/campaigns/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const campaign = await storage.getEmailCampaign(id);
      if (!campaign || campaign.userId !== req.user.claims.sub) return res.status(404).json({ message: "Campaign not found" });
      const patch = pickEmailCampaignUpdate(req.body);
      const updated = await storage.updateEmailCampaign(id, patch);
      res.json(updated);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.delete("/api/email/campaigns/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const campaign = await storage.getEmailCampaign(id);
      if (!campaign || campaign.userId !== req.user.claims.sub) return res.status(404).json({ message: "Campaign not found" });
      await storage.deleteEmailCampaign(id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Send a campaign to all active subscribers (via Afro AI's own SES)
  // Sender is hardcoded to support@afroaigroup.com (verified domain) — clients cannot override.
  app.post("/api/email/campaigns/:id/send", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const campaign = await storage.getEmailCampaign(id);
      if (!campaign || campaign.userId !== req.user.claims.sub) return res.status(404).json({ message: "Campaign not found" });
      if (!campaign.htmlContent || !campaign.htmlContent.trim()) {
        return res.status(400).json({ message: "Campaign has no HTML content. Edit the campaign and add content first." });
      }
      // Prevent double-send: claim the campaign by flipping status to "sending" only if currently not sending
      if (campaign.status === "sending") {
        return res.status(409).json({ message: "This campaign is already being sent. Please wait." });
      }
      await storage.updateEmailCampaign(id, { status: "sending" } as any);

      const fromAddress = "Afro AI <support@afroaigroup.com>";
      const allSubs = await storage.getEmailSubscribersByUser(req.user.claims.sub);
      const activeSubs = allSubs.filter(s => s.status === "active");

      if (activeSubs.length === 0) {
        await storage.updateEmailCampaign(id, { status: "draft" } as any);
        return res.status(400).json({ message: "No active subscribers to send to." });
      }

      // Hard cap to protect SES reputation from accidental floods
      const MAX_RECIPIENTS = 1000;
      if (activeSubs.length > MAX_RECIPIENTS) {
        await storage.updateEmailCampaign(id, { status: "draft" } as any);
        return res.status(400).json({ message: `Recipient limit is ${MAX_RECIPIENTS}. Contact support to send to more subscribers.` });
      }

      let sent = 0;
      let failed = 0;
      const errors: string[] = [];

      // Send sequentially with small delay to respect provider rate limits
      const { sendEmail } = await import("./email-provider");
      for (const sub of activeSubs) {
        try {
          await sendEmail({
            from: fromAddress,
            to: sub.email,
            subject: campaign.subject,
            html: campaign.htmlContent,
          });
          sent++;
        } catch (err: any) {
          failed++;
          if (errors.length < 5) errors.push(`${sub.email}: ${err.message}`);
          // If we hit a throttle, back off to avoid cascading failures
          if (/Throttl|Rate exceeded|rate.limit/i.test(err.message || "")) {
            await new Promise(r => setTimeout(r, 1500));
          }
        }
        await new Promise(r => setTimeout(r, 120));
      }

      await storage.updateEmailCampaign(id, {
        status: sent > 0 ? "sent" : "failed",
        recipientCount: sent,
        sentAt: new Date(),
      } as any);

      res.json({ success: true, sent, failed, total: activeSubs.length, errors });
    } catch (e: any) {
      // Best-effort recovery: revert status so the user can retry
      try { await storage.updateEmailCampaign(parseInt(req.params.id), { status: "draft" } as any); } catch {}
      res.status(500).json({ message: e.message });
    }
  });

  // ============ ANALYTICS ============
  app.get("/api/analytics", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const data = await storage.getAppViewsByUser(userId);
      res.json(data);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/analytics/:appId", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub;
      const app = await storage.getPublishedAppById(parseInt(req.params.appId));
      if (!app || app.userId !== userId) return res.status(404).json({ message: "App not found" });
      const stats = await storage.getAppViewStats(parseInt(req.params.appId));
      res.json(stats);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ MARKETPLACE ============
  app.get("/api/marketplace", async (req: any, res) => {
    try {
      const { category, search } = req.query;
      const listings = await storage.getMarketplaceListings(category as string, search as string);
      res.json(listings);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/marketplace/mine", isAuthenticated, async (req: any, res) => {
    try {
      const listings = await storage.getMarketplaceListingsByUser(req.user.claims.sub);
      res.json(listings);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/marketplace/:id", async (req: any, res) => {
    try {
      const listing = await storage.getMarketplaceListing(parseInt(req.params.id));
      if (!listing || listing.status !== "active") return res.status(404).json({ message: "Not found" });
      res.json(listing);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/marketplace", isAuthenticated, async (req: any, res) => {
    try {
      const input = customerListingSchema.safeParse(req.body);
      if (!input.success) return res.status(400).json({ message: "Invalid marketplace listing fields" });
      const listing = await storage.createMarketplaceListing({ ...input.data, userId: req.user.claims.sub });
      res.json(listing);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.patch("/api/marketplace/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const existing = await storage.getMarketplaceListing(id);
      if (!existing || existing.userId !== req.user.claims.sub) return res.status(403).json({ message: "Not authorized" });
      const input = customerListingSchema.partial().safeParse(req.body);
      if (!input.success) return res.status(400).json({ message: "Invalid marketplace listing fields" });
      const updated = await storage.updateMarketplaceListing(id, input.data);
      res.json(updated);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.delete("/api/marketplace/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const existing = await storage.getMarketplaceListing(id);
      if (!existing || existing.userId !== req.user.claims.sub) return res.status(403).json({ message: "Not authorized" });
      await storage.deleteMarketplaceListing(id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/marketplace/:id/clone", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const listing = await storage.getMarketplaceListing(id);
      if (!listing || listing.status !== "active") return res.status(404).json({ message: "Not found" });
      await storage.incrementListingDownloads(id);
      res.json({ htmlContent: extractWebsiteHtml(listing.htmlContent) ?? listing.htmlContent, title: listing.title });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ COLLABORATION ============
  app.get("/api/collaborate/project/:projectId", isAuthenticated, async (req: any, res) => {
    try {
      const projectId = parseInt(req.params.projectId);
      const project = await storage.getProject(projectId);
      if (!project || project.userId !== req.user.claims.sub) return res.status(403).json({ message: "Not authorized" });
      const collaborators = await storage.getCollaboratorsByProject(projectId);
      res.json(collaborators);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/collaborate/shared", isAuthenticated, async (req: any, res) => {
    try {
      const user = req.user as any;
      const email = user.email || user.claims?.email || "";
      const shared = await storage.getSharedProjectsByEmail(email);
      res.json(shared);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/collaborate/invite", isAuthenticated, async (req: any, res) => {
    try {
      const { projectId, inviteEmail, role } = req.body;
      const project = await storage.getProject(parseInt(projectId));
      if (!project || project.userId !== req.user.claims.sub) return res.status(403).json({ message: "Not authorized" });
      const collaborator = await storage.addCollaborator({ projectId: parseInt(projectId), inviteEmail, role: role || "viewer", status: "pending" });
      res.json(collaborator);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.delete("/api/collaborate/:id", isAuthenticated, async (req: any, res) => {
    try {
      const removed = await removeOwnedCollaborator(Number(req.params.id), req.user.claims.sub);
      if (!removed) return res.status(404).json({ message: "Collaboration invitation not found" });
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ DOMAIN RESELLER (name.com) ============
  // Public domain search — rate limited per IP (no auth needed so users can search freely)
  const _publicDomainSearchHits = new Map<string, { count: number; resetAt: number }>();
  let _publicDomainGlobal = { count: 0, resetAt: Date.now() + 60_000 };
  function publicDomainSearchAllowed(ip: string): "ok" | "ip" | "global" {
    const now = Date.now();
    // Global cap to protect upstream registrar API even against IP spoofing/DDoS
    if (_publicDomainGlobal.resetAt < now) _publicDomainGlobal = { count: 0, resetAt: now + 60_000 };
    if (_publicDomainGlobal.count >= 300) return "global";
    _publicDomainGlobal.count++;

    const rec = _publicDomainSearchHits.get(ip);
    if (!rec || rec.resetAt < now) {
      _publicDomainSearchHits.set(ip, { count: 1, resetAt: now + 60_000 });
      return "ok";
    }
    if (rec.count >= 30) return "ip";
    rec.count++;
    return "ok";
  }
  app.post("/api/public/domains/check", async (req: any, res) => {
    try {
      // trust-proxy is on, so req.ip is the real client IP from the proxy chain
      const ip = (req.ip || "unknown").toString();
      const gate = publicDomainSearchAllowed(ip);
      if (gate !== "ok") return res.status(429).json({ message: gate === "global" ? "Search service is busy. Please try again shortly." : "Too many searches. Please wait a minute." });
      const { query } = req.body;
      if (!query || typeof query !== "string") return res.status(400).json({ message: "Search query required" });
      const cleaned = query.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
      if (cleaned.length < 1 || cleaned.length > 64) return res.status(400).json({ message: "Invalid search term" });
      const results = await checkDomainAvailability(cleaned);
      res.json(results);
    } catch (e: any) {
      console.error("[public-domain-search]", e);
      res.status(500).json({ message: e.message || "Search failed" });
    }
  });

  app.post("/api/domains/check", isAuthenticated, async (req: any, res) => {
    try {
      const { query } = req.body;
      if (!query) return res.status(400).json({ message: "Search query required" });
      const results = await checkDomainAvailability(query.trim());
      res.json(results);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/domains/check-single", isAuthenticated, async (req: any, res) => {
    try {
      const { domainName } = req.body;
      if (!domainName) return res.status(400).json({ message: "Domain name required" });
      const result = await checkSingleDomain(domainName.trim().toLowerCase());
      res.json(result);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/domains/my", isAuthenticated, async (req: any, res) => {
    try {
      const orders = await storage.getDomainOrdersByUser(req.user.claims.sub);
      res.json(orders);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/domains/order", apiLimiter, isAuthenticated, paymentBrowserGuard,
    domainCheckoutHandler({ storage, provider: { registerIpnUrl, submitOrder }, getCostPrice,
      acquireLock: key => lockDomainCheckout(pool, key) }));

  app.post("/api/domains/activate/:orderId", isAuthenticated, async (req: any, res) => {
    try {
      const order = await completeDomainRegistration(Number(req.params.orderId), req.user.claims.sub);
      res.json({ success: true, order });
    } catch (e: any) {
      res.status(e instanceof RegistrationError ? e.status : 503).json({
        message: e instanceof RegistrationError ? e.message : "Payment verification unavailable. Try again shortly.",
      });
    }
  });

  app.get("/api/domains/info/:domainName", isAuthenticated, async (req: any, res) => {
    try {
      const orders = await storage.getDomainOrdersByUser(req.user.claims.sub);
      const owned = orders.find(order => order.domainName.toLowerCase() === String(req.params.domainName).toLowerCase() && order.status === "active");
      if (!owned) return res.status(404).json({ message: "Active domain not found" });
      const info = await getDomainInfo(req.params.domainName);
      res.json(info);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/domains/nameservers/:orderId", isAuthenticated, async (req: any, res) => {
    try {
      const orderId = parseInt(req.params.orderId);
      const order = await storage.getDomainOrder(orderId);
      if (!order || order.userId !== req.user.claims.sub) return res.status(403).json({ message: "Not authorized" });
      if (order.status !== "active") return res.status(403).json({ message: "Domain must be active" });
      let nameservers: string[];
      try { nameservers = validateNameservers(req.body?.nameservers); }
      catch (error: any) { return res.status(400).json({ message: error.message }); }
      await setNameservers(order.domainName, nameservers);
      await storage.updateDomainOrder(orderId, { nameservers });
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ PWA GENERATOR ============
  app.post("/api/pwa/generate", isAuthenticated, async (req: any, res) => {
    try {
      const { publishedAppId } = req.body;
      const app = await storage.getPublishedAppById(parseInt(publishedAppId));
      if (!app || app.userId !== req.user.claims.sub) return res.status(403).json({ message: "Not authorized" });
      const appName = app.title || "My App";
      const slug = app.subdomain;
      const manifest = {
        name: appName,
        short_name: appName.substring(0, 12),
        start_url: `/site/${slug}`,
        display: "standalone",
        background_color: "#0a0a0a",
        theme_color: "#d4af37",
        description: `${appName} - Built with Afro AI`,
        icons: [
          { src: "https://afroaigroup.com/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "https://afroaigroup.com/icon-512.png", sizes: "512x512", type: "image/png" }
        ]
      };
      const serviceWorker = `const CACHE_NAME='afroai-pwa-v1';const URLS=['./'];self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE_NAME).then(c=>c.addAll(URLS))));self.addEventListener('fetch',e=>e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request))));`;
      const pwaSnippet = `<link rel="manifest" href="/manifest.json">\n<meta name="theme-color" content="#d4af37">\n<script>if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js');}</script>`;
      res.json({ manifest, serviceWorker, pwaSnippet, appName });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // === AFFILIATE PROGRAM ===

  const affiliateApplyLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many affiliate applications. Please try again later." },
  });

  // View-access gate for affiliate management. Allows the founder AND active
  // manager-level team members (e.g. country/regional managers) to *read*
  // affiliate stats. Write actions (approve/reject/pay) stay founder-only.
  const isFounderOrTeamViewer: import("express").RequestHandler = async (req: any, res, next) => {
    if (!req.isAuthenticated?.()) return res.status(401).json({ message: "Unauthorized" });
    const email = req.user?.claims?.email;
    if (email && FOUNDER_EMAILS.includes(email)) return next();
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const member = userId ? await storage.getTeamMemberByUserId(userId) : undefined;
      const { isManagerRole } = await import("@shared/team-constants");
      if (member && member.status === "active" && isManagerRole(member.role)) return next();
    } catch (e: any) {
      console.error("[affiliate-team-viewer]", e?.message || e);
    }
    return res.status(403).json({ message: "Forbidden: manager access required" });
  };

  app.post("/api/affiliate/apply", affiliateApplyLimiter, async (req, res) => {
    try {
      res.json(await submitApplication("affiliate", req.body, FOUNDER_EMAIL));
    } catch (e) { programmeError(res,e); }
  });

  // Public: record a click when a visitor lands on a ?ref= affiliate link.
  app.post("/api/affiliate/track", async (req, res) => {
    try {
      const code = String(req.body?.code || req.query?.code || "").trim();
      if (code) await trackProgrammeClick(code);
      res.json({ success: true });
    } catch { res.json({ success: true }); } // never surface errors to a public pixel
  });

  // Public (token-gated): an approved affiliate's self-service dashboard.
  app.get("/api/affiliate/portal/:token", async (req, res) => {
    try {
      const affiliate = await storage.getAffiliateByPortalToken(req.params.token);
      if (!affiliate || affiliate.status !== "approved") {
        return res.status(404).json({ message: "Affiliate dashboard not found" });
      }
      const [referrals, commissions] = await Promise.all([
        storage.getAffiliateReferrals(affiliate.id),
        storage.getAffiliateCommissions(affiliate.id),
      ]);
      const pendingCents = commissions.filter((c) => c.status === "pending").reduce((s, c) => s + c.amountCents, 0);
      res.json({
        affiliate: {
          fullName: affiliate.fullName,
          referralCode: affiliate.referralCode,
          referralLink: `https://afroaigroup.com?ref=${affiliate.referralCode}`,
          clicks: affiliate.clicks,
          referralCount: affiliate.referralCount,
          convertedCount: affiliate.convertedCount,
          totalEarnedCents: affiliate.totalEarnedCents,
          totalPaidCents: affiliate.totalPaidCents,
          pendingCents,
          createdAt: affiliate.createdAt,
        },
        referrals: referrals.map((r) => ({ id: r.id, referredEmail: r.referredEmail, status: r.status, firstPaidAt: r.firstPaidAt, createdAt: r.createdAt })),
        commissions: commissions.map((c) => ({ id: c.id, amountCents: c.amountCents, baseAmountCents: c.baseAmountCents, commissionPercent: c.commissionPercent, currency: c.currency, periodMonth: c.periodMonth, status: c.status, createdAt: c.createdAt })),
      });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.get("/api/affiliate/applications", isAuthenticated, isFounderOrTeamViewer, async (_req: any, res) => {
    try {
      const applications = await storage.getAllAffiliateApplications();
      res.json(applications);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Founder + manager team members: per-affiliate drill-down — referrals + commission records.
  app.get("/api/affiliate/applications/:id", isAuthenticated, isFounderOrTeamViewer, async (req: any, res) => {
    try {
      const affiliate = await storage.getAffiliateApplicationById(parseInt(req.params.id));
      if (!affiliate) return res.status(404).json({ message: "Affiliate not found" });
      const [referrals, commissions] = await Promise.all([
        storage.getAffiliateReferrals(affiliate.id),
        storage.getAffiliateCommissions(affiliate.id),
      ]);
      res.json({ affiliate, referrals, commissions });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.patch("/api/affiliate/applications/:id/status", isFounder, async (req: any, res) => {
    try {
      res.json(await reviewProgramme("affiliate",Number(req.params.id),req.user.claims.sub,
        {decision:req.body.status,notes:req.body.notes??""}));
    } catch (e) { programmeError(res,e); }
  });

  // Founder: record a manually completed payment; this does not transfer funds.
  app.patch("/api/affiliate/applications/:id/pay", isFounder, async (req: any, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: "Invalid affiliate ID." });
      res.json(await manualPayout("affiliate",id,req.user.claims.sub,req.body));
    } catch (e) { programmeError(res,e); }
  });

  // ============ COUNTRY/RESELLER PARTNER PROGRAM ============
  // Public: submit application
  app.post("/api/reseller/apply", affiliateApplyLimiter, async (req, res) => {
    try {
      res.json(await submitApplication("business",req.body,FOUNDER_EMAIL));
    } catch (e) { programmeError(res,e); }
  });

  // Public: directory of approved partners
  app.get("/api/reseller/directory", async (_req, res) => {
    try {
      const list = await storage.getAllPartners({ onlyPublic: true });
      res.json(list);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Public: capture lead, route to country partner if exists
  app.post("/api/reseller/lead", async (req, res) => {
    try {
      const { name, email, country } = req.body;
      if (!name || !email) return res.status(400).json({ message: "Name and email required" });
      let partnerId = null;
      if (country) {
        const partner = await storage.getPartnerByCountry(country);
        if (partner) partnerId = partner.id;
      }
      const lead = await storage.createPartnerLead({
        partnerId, name, email,
        phone: req.body.phone || null,
        company: req.body.company || null,
        country: country || null,
        message: req.body.message || null,
        source: req.body.source || "contact_form",
        status: "new",
      });
      res.json({ success: true, leadId: lead.id, routedToPartner: !!partnerId });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Authenticated partner: get their portal data
  app.get("/api/partner/me", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const partner = await storage.getPartnerByUserId(userId);
      if (!partner) {
        const u = await storage.getUser(userId);
        // Allow founder to view a sample/preview if no partner record exists
        if (u?.isFounder) {
          return res.json({ partner: null, customers: [], commissions: [], leads: [], payouts: [], stats: { totalCustomers: 0, activeCustomers: 0, pendingCommissionCents: 0, paidCommissionCents: 0, leadsThisMonth: 0, conversionRate: 0 } });
        }
        return res.json({ partner: null });
      }
      const [customers, commissions, leads, payouts] = await Promise.all([
        storage.getPartnerCustomers(partner.id),
        storage.getPartnerCommissions(partner.id),
        storage.getPartnerLeads(partner.id),
        storage.getPartnerPayouts(partner.id),
      ]);
      const now = new Date();
      const leadsThisMonth = leads.filter(l => {
        const d = new Date(l.createdAt);
        return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
      }).length;
      const converted = leads.filter(l => l.status === "converted").length;
      const conversionRate = leads.length > 0 ? Math.round((converted / leads.length) * 100) : 0;
      res.json({
        partner,
        customers,
        commissions,
        leads,
        payouts,
        stats: {
          totalCustomers: customers.length,
          activeCustomers: customers.filter((c: any) => c.firstPaidAt).length,
          pendingCommissionCents: commissions.filter((c: any) => c.status === "pending" || c.status === "approved").reduce((s: number, c: any) => s + c.amountCents, 0),
          paidCommissionCents: commissions.filter((c: any) => c.status === "paid").reduce((s: number, c: any) => s + c.amountCents, 0),
          leadsThisMonth,
          conversionRate,
        },
      });
    } catch (e: any) {
      console.error("[partner/me]", e);
      res.status(500).json({ message: e.message });
    }
  });

  // Founder admin endpoints
  app.get("/api/founder/partners/stats", isFounder, async (_req, res) => {
    try {
      const stats = await storage.getAllPartnerStats();
      res.json(stats);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });
  app.get("/api/founder/partners/applications", isFounder, async (_req, res) => {
    try { res.json(await storage.getAllPartnerApplications()); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
  });
  app.get("/api/founder/partners", isFounder, async (_req, res) => {
    try { res.json(await storage.getAllPartners()); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
  });
  app.get("/api/founder/partners/commissions", isFounder, async (_req, res) => {
    try { res.json(await storage.getAllPartnerCommissions()); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
  });
  app.get("/api/founder/partners/leads", isFounder, async (_req, res) => {
    try { res.json(await storage.getAllPartnerLeads()); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
  });
  app.get("/api/founder/partners/payouts", isFounder, async (_req, res) => {
    try { res.json(await storage.getAllPartnerPayouts()); }
    catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Founder: approve application -> creates partner
  app.post("/api/founder/partners/applications/:id/approve", isFounder, async (req: any, res) => {
    try {
      res.json(await reviewProgramme("business",Number(req.params.id),req.user.claims.sub,
        {...req.body,decision:"approved"}));
    } catch (e) { programmeError(res,e); }
  });

  app.post("/api/founder/partners/applications/:id/reject", isFounder, async (req: any, res) => {
    try {
      res.json(await reviewProgramme("business",Number(req.params.id),req.user.claims.sub,
        {decision:"rejected",notes:req.body.notes??""}));
    } catch (e) { programmeError(res,e); }
  });

  // Founder: link a partner to a user account so they can access the portal
  app.patch<{ id: string }>("/api/founder/partners/:id", isFounder, async (req, res) => {
    try {
      const id = parseInt(req.params.id);
      const partner=await storage.getPartnerById(id);
      if(!partner)return res.status(404).json({message:"Partner not found"});
      if(req.body.userId!==undefined||req.body.tier!==undefined||req.body.commissionPercent!==undefined||req.body.status!==undefined)
        return res.status(409).json({message:"Use the programme review controls. Ownership is established through verified applicant access."});
      if(typeof req.body.publicListed!=="boolean")return res.status(400).json({message:"Choose the directory listing preference."});
      const updated = await storage.updatePartner(id, {publicListed:req.body.publicListed});
      res.json(updated);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Founder: record a manual commission (e.g. when reconciling subscriptions)
  app.post<{ id: string }>("/api/founder/partners/:id/commissions", isFounder, async (req, res) => {
    try {
      const partnerId = parseInt(req.params.id);
      const partner = await storage.getPartnerById(partnerId);
      if (!partner) return res.status(404).json({ message: "Partner not found" });
      const baseAmountCents = parseInt(req.body.baseAmountCents) || 0;
      const commissionPercent = req.body.commissionPercent ?? partner.commissionPercent;
      const amountCents = Math.round(baseAmountCents * commissionPercent / 100);
      const commission = await storage.createPartnerCommission({
        partnerId,
        userId: req.body.userId || null,
        amountCents,
        baseAmountCents,
        commissionPercent,
        currency: req.body.currency || "USD",
        description: req.body.description || null,
        periodMonth: req.body.periodMonth || new Date().toISOString().slice(0, 7),
        status: "pending",
      });
      res.json(commission);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // Legacy entry point uses the same confirmed, offline-only accounting path.
  app.post("/api/founder/partners/:id/payouts", isFounder, async (req:any, res) => {
    try {
      const partnerId = parseInt(req.params.id);
      const partner=await storage.getPartnerById(partnerId);
      if(!partner?.applicationId)return res.status(404).json({message:"Partner not found"});
      res.json(await manualPayout("business",partner.applicationId,req.user.claims.sub,req.body));
    } catch (e) { programmeError(res,e); }
  });
  app.patch("/api/founder/partners/payouts/:id/status", isFounder, async (req, res) => {
    res.status(409).json({message:"Historical payout records are retained. Use Partner Programmes to record a completed manual payment against unpaid commissions."});
  });

  // ============ WEBHOOK DELIVERY HELPER ============
  async function fireWebhooks(userId: string, event: string, payload: any, publishedAppId?: number) {
    try {
      const hooks = await storage.getWebhooksByEvent(userId, event, publishedAppId);
      for (const hook of hooks) {
        try {
          const body = JSON.stringify({ event, timestamp: new Date().toISOString(), ...payload });
          const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "AfroAI-Webhooks/1.0" };
          if (hook.secret) {
            const sig = crypto.createHmac("sha256", hook.secret).update(body).digest("hex");
            headers["X-Afroai-Signature"] = `sha256=${sig}`;
          }
          const { response: result } = await safeFetchPublic(hook.url, {
            method: "POST",
            headers,
            body,
            maxRedirects: 3,
            timeoutMs: 10000,
          });
          await storage.updateWebhook(hook.id, { lastTriggeredAt: new Date(), lastStatus: result.status });
        } catch {}
      }
    } catch {}
  }

  // ============ API INTEGRATIONS ============
  app.get("/api/integrations", isAuthenticated, async (req: any, res) => {
    try {
      const rows = await storage.getApiIntegrations(req.user.claims.sub);
      res.json(rows.map(maskApiIntegration));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/integrations", isAuthenticated, async (req: any, res) => {
    try {
      const fields = pickApiIntegrationFields(req.body);
      if (!fields.name || !fields.baseUrl) {
        return res.status(400).json({ message: "Name and baseUrl are required" });
      }
      await assertPublicUrl(fields.baseUrl);
      if (fields.authConfig) {
        try {
          const cfg = JSON.parse(fields.authConfig);
          if (cfg?.tokenUrl) await assertPublicUrl(String(cfg.tokenUrl));
        } catch (err: any) {
          if (err instanceof SsrfBlockedError) throw err;
        }
      }
      const created = await storage.createApiIntegration({ ...fields, userId: req.user.claims.sub } as any);
      res.json(maskApiIntegration(created));
    } catch (e: any) {
      if (e instanceof SsrfBlockedError) return res.status(400).json({ message: e.message });
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/integrations/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const existing = await storage.getApiIntegration(id);
      if (!existing || existing.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      const fields = mergePreservedIntegrationSecrets(pickApiIntegrationFields(req.body), existing);
      if (fields.baseUrl) await assertPublicUrl(fields.baseUrl);
      if (fields.authConfig) {
        try {
          const cfg = JSON.parse(fields.authConfig);
          if (cfg?.tokenUrl) await assertPublicUrl(String(cfg.tokenUrl));
        } catch (err: any) {
          if (err instanceof SsrfBlockedError) throw err;
        }
      }
      const updated = await storage.updateApiIntegration(id, fields);
      res.json(updated ? maskApiIntegration(updated) : updated);
    } catch (e: any) {
      if (e instanceof SsrfBlockedError) return res.status(400).json({ message: e.message });
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/integrations/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const existing = await storage.getApiIntegration(id);
      if (!existing || existing.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      await storage.deleteApiIntegration(id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/integrations/:id/test", isAuthenticated, outboundTestLimiter, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const integration = await storage.getApiIntegration(id);
      if (!integration || integration.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      await assertPublicUrl(integration.baseUrl);
      const headers: Record<string, string> = {};
      if (integration.headers) { try { Object.assign(headers, JSON.parse(integration.headers)); } catch {} }
      const authCfg = integration.authConfig ? (() => { try { return JSON.parse(integration.authConfig!); } catch { return {}; } })() : {};

      if (integration.authType === "apikey" && integration.authKey && integration.authValue) {
        headers[integration.authKey] = integration.authValue;
      } else if (integration.authType === "bearer" && integration.authValue) {
        headers["Authorization"] = `Bearer ${integration.authValue}`;
      } else if (integration.authType === "basic" && integration.authValue) {
        headers["Authorization"] = `Basic ${Buffer.from(integration.authValue).toString("base64")}`;
      } else if (integration.authType === "customtoken" && integration.authKey && integration.authValue) {
        headers[integration.authKey] = integration.authValue;
      } else if (integration.authType === "oauth2" && authCfg.tokenUrl && authCfg.clientId && authCfg.clientSecret) {
        const { response: tokenRes } = await safeFetchPublic(authCfg.tokenUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "client_credentials", client_id: authCfg.clientId, client_secret: authCfg.clientSecret, ...(authCfg.scope ? { scope: authCfg.scope } : {}) }),
          maxRedirects: 3,
          timeoutMs: 8000,
        });
        const tokenText = await readBoundedText(tokenRes, 256_000);
        const tokenData = JSON.parse(tokenText);
        if (tokenData.access_token) headers["Authorization"] = `Bearer ${tokenData.access_token}`;
        else throw new Error(`OAuth2 token error: ${tokenRes.status}`);
      } else if (integration.authType === "hmac" && integration.authKey && authCfg.secret) {
        const { createHmac } = await import("crypto");
        const ts = Date.now().toString();
        const payload = `${ts}.${integration.baseUrl}`;
        const sig = createHmac(authCfg.algorithm || "sha256", authCfg.secret).update(payload).digest("hex");
        headers[integration.authKey] = `${authCfg.prefix || ""}${sig}`;
        headers["X-Timestamp"] = ts;
      } else if (integration.authType === "awssigv4" && authCfg.accessKey && authCfg.secretKey) {
        const aws4 = (await import("aws4")).default;
        const urlObj = new URL(integration.baseUrl);
        const opts: any = {
          host: urlObj.hostname, path: urlObj.pathname + urlObj.search,
          method: integration.method, service: authCfg.service || "execute-api",
          region: authCfg.region || "us-east-1",
        };
        aws4.sign(opts, { accessKeyId: authCfg.accessKey, secretAccessKey: authCfg.secretKey });
        Object.assign(headers, opts.headers);
      } else if (integration.authType === "digest" && integration.authValue) {
        const [digestUser, ...restParts] = integration.authValue.split(":");
        const digestPass = restParts.join(":");
        const { response: challengeRes } = await safeFetchPublic(integration.baseUrl, {
          method: integration.method,
          maxRedirects: 3,
          timeoutMs: 5000,
        });
        const wwwAuth = challengeRes.headers.get("www-authenticate") || "";
        const realmMatch = wwwAuth.match(/realm="([^"]+)"/);
        const nonceMatch = wwwAuth.match(/nonce="([^"]+)"/);
        if (realmMatch && nonceMatch) {
          const { createHash } = await import("crypto");
          const realm = realmMatch[1]; const nonce = nonceMatch[1];
          const urlPath = new URL(integration.baseUrl).pathname;
          const ha1 = createHash("md5").update(`${digestUser}:${realm}:${digestPass}`).digest("hex");
          const ha2 = createHash("md5").update(`${integration.method}:${urlPath}`).digest("hex");
          const response = createHash("md5").update(`${ha1}:${nonce}:${ha2}`).digest("hex");
          headers["Authorization"] = `Digest username="${digestUser}", realm="${realm}", nonce="${nonce}", uri="${urlPath}", response="${response}"`;
        }
      }

      const start = Date.now();
      const isBodyMethod = ["POST","PUT","PATCH"].includes(integration.method);
      if (isBodyMethod) headers["Content-Type"] = "application/json";
      const { response: testRes } = await safeFetchPublic(integration.baseUrl, {
        method: integration.method,
        headers,
        ...(isBodyMethod ? { body: JSON.stringify(req.body.body || {}) } : {}),
        maxRedirects: 3,
        timeoutMs: 10000,
      });
      const elapsed = Date.now() - start;
      const ct = testRes.headers.get("content-type") || "";
      const rawText = await readBoundedText(testRes, 1_000_000);
      const responseBody = ct.includes("application/json")
        ? (() => { try { return JSON.parse(rawText); } catch { return rawText; } })()
        : rawText;
      await storage.updateApiIntegration(id, { lastTestedAt: new Date(), lastTestStatus: testRes.status });
      res.json({ status: testRes.status, elapsed, body: responseBody, headers: Object.fromEntries(testRes.headers.entries()) });
    } catch (e: any) {
      if (e instanceof SsrfBlockedError) return res.status(400).json({ message: e.message });
      try { await storage.updateApiIntegration(parseInt(req.params.id), { lastTestStatus: 0 }); } catch {}
      res.status(500).json({ message: e.message });
    }
  });

  app.get("/api/integrations/:id/snippet", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const i = await storage.getApiIntegration(id);
      if (!i || i.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      let authLine = "";
      let preSnippet = "";
      const cfg = i.authConfig ? (() => { try { return JSON.parse(i.authConfig!); } catch { return {}; } })() : {};
      if (i.authType === "apikey" && i.authKey) authLine = `\n    "${i.authKey}": "YOUR_API_KEY",`;
      else if (i.authType === "bearer") authLine = `\n    "Authorization": "Bearer YOUR_TOKEN",`;
      else if (i.authType === "basic") authLine = `\n    "Authorization": "Basic " + btoa("user:password"),`;
      else if (i.authType === "customtoken" && i.authKey) authLine = `\n    "${i.authKey}": "YOUR_TOKEN",`;
      else if (i.authType === "oauth2") {
        preSnippet = `// Step 1: Get OAuth2 access token\nconst tokenRes = await fetch("${cfg.tokenUrl || "YOUR_TOKEN_URL"}", {\n  method: "POST",\n  headers: { "Content-Type": "application/x-www-form-urlencoded" },\n  body: new URLSearchParams({ grant_type: "client_credentials", client_id: "YOUR_CLIENT_ID", client_secret: "YOUR_CLIENT_SECRET"${cfg.scope ? `, scope: "${cfg.scope}"` : ""} })\n});\nconst { access_token } = await tokenRes.json();\n\n// Step 2: Call API with token\n`;
        authLine = `\n    "Authorization": \`Bearer \${access_token}\`,`;
      } else if (i.authType === "hmac" && i.authKey) {
        preSnippet = `// Generate HMAC signature\nconst ts = Date.now().toString();\nconst sig = await crypto.subtle.importKey("raw", new TextEncoder().encode("YOUR_SECRET"), { name: "HMAC", hash: "${cfg.algorithm === "sha512" ? "SHA-512" : "SHA-256"}" }, false, ["sign"]).then(k => crypto.subtle.sign("HMAC", k, new TextEncoder().encode(ts + "." + "${i.baseUrl}"))).then(b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""));\n\n`;
        authLine = `\n    "${i.authKey}": "${cfg.prefix || ""}"+sig,\n    "X-Timestamp": ts,`;
      } else if (i.authType === "awssigv4") {
        preSnippet = `// AWS SigV4 requires server-side signing via aws4 or @aws-sdk\n// Install: npm install aws4\nconst aws4 = require("aws4");\nconst opts = aws4.sign({ host: "${new URL(i.baseUrl).hostname}", path: "${new URL(i.baseUrl).pathname}", method: "${i.method}", service: "${cfg.service || "execute-api"}", region: "${cfg.region || "us-east-1"}" }, { accessKeyId: "YOUR_ACCESS_KEY", secretAccessKey: "YOUR_SECRET_KEY" });\n\n`;
      } else if (i.authType === "digest") {
        preSnippet = `// Digest Auth requires a challenge-response round-trip\n// First GET to retrieve WWW-Authenticate header, then compute MD5 digest\n// Consider using a library like 'node-fetch' with digest auth support\n\n`;
        authLine = `\n    "Authorization": "Digest username=\\"user\\", realm=\\"realm\\", nonce=\\"nonce\\", uri=\\"${new URL(i.baseUrl).pathname}\\", response=\\"md5hash\\"",`;
      }
      const isBody = ["POST","PUT","PATCH"].includes(i.method);
      const snippet = `${preSnippet}// ${i.name}\nconst response = await fetch("${i.baseUrl}", {\n  method: "${i.method}",\n  headers: {${authLine}\n    "Content-Type": "application/json"\n  }${isBody ? ',\n  body: JSON.stringify({\n    // your request body here\n  })' : ''}\n});\n\nconst data = await response.json();\nconsole.log(data);`;
      res.json({ snippet });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ WEBHOOKS ============
  app.get("/api/webhooks", isAuthenticated, async (req: any, res) => {
    try {
      const hooks = await storage.getWebhooks(req.user.claims.sub);
      res.json(hooks.map(maskWebhook));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/webhooks", isAuthenticated, async (req: any, res) => {
    try {
      const fields = pickWebhookFields(req.body);
      if (!fields.name || !fields.url) {
        return res.status(400).json({ message: "Name and URL are required" });
      }
      await assertPublicUrl(fields.url);
      const created = await storage.createWebhook({ ...fields, userId: req.user.claims.sub } as any);
      res.json(maskWebhook(created));
    } catch (e: any) {
      if (e instanceof SsrfBlockedError) return res.status(400).json({ message: e.message });
      res.status(500).json({ message: e.message });
    }
  });

  app.patch("/api/webhooks/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const existing = await storage.getWebhook(id);
      if (!existing || existing.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      const fields = mergePreservedWebhookSecret(pickWebhookFields(req.body), existing);
      if (fields.url) await assertPublicUrl(fields.url);
      const updated = await storage.updateWebhook(id, fields);
      res.json(updated ? maskWebhook(updated) : updated);
    } catch (e: any) {
      if (e instanceof SsrfBlockedError) return res.status(400).json({ message: e.message });
      res.status(500).json({ message: e.message });
    }
  });

  app.delete("/api/webhooks/:id", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const existing = await storage.getWebhook(id);
      if (!existing || existing.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      await storage.deleteWebhook(id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/webhooks/:id/test", isAuthenticated, outboundTestLimiter, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id);
      const hook = await storage.getWebhook(id);
      if (!hook || hook.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      const body = JSON.stringify({ event: "test", timestamp: new Date().toISOString(), message: "Test webhook from Afro AI", hookId: hook.id, hookName: hook.name });
      const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "AfroAI-Webhooks/1.0" };
      if (hook.secret) {
        const sig = crypto.createHmac("sha256", hook.secret).update(body).digest("hex");
        headers["X-Afroai-Signature"] = `sha256=${sig}`;
      }
      const { response: testRes } = await safeFetchPublic(hook.url, {
        method: "POST",
        headers,
        body,
        maxRedirects: 3,
        timeoutMs: 10000,
      });
      await storage.updateWebhook(id, { lastTriggeredAt: new Date(), lastStatus: testRes.status });
      res.json({ status: testRes.status, ok: testRes.ok });
    } catch (e: any) {
      if (e instanceof SsrfBlockedError) return res.status(400).json({ message: e.message });
      res.status(500).json({ message: e.message });
    }
  });

  // ============ APP SEO ============
  app.get("/api/seo/:publishedAppId", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.publishedAppId);
      const appRecord = await storage.getPublishedAppById(id);
      if (!appRecord || appRecord.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      res.json(await storage.getAppSeo(id) || {});
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.put("/api/seo/:publishedAppId", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.publishedAppId);
      const appRecord = await storage.getPublishedAppById(id);
      if (!appRecord || appRecord.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      res.json(await storage.upsertAppSeo({ publishedAppId: id, ...req.body }));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/seo/:publishedAppId/analyze", isAuthenticated, aiBurstLimiters.chat, aiQuotaGuard("chat"), async (req: any, res) => {
    const ctx = (req as any).aiContext as { userId: string; plan: any; cost: number; kind: "chat" } | undefined;
    try {
      const id = parseInt(req.params.publishedAppId);
      const appRecord = await storage.getPublishedAppById(id);
      if (!appRecord || appRecord.userId !== req.user.claims.sub) return res.status(404).json({ message: "Not found" });
      const seo = await storage.getAppSeo(id);
      const htmlSnippet = appRecord.htmlContent.slice(0, 4000);
      const prompt = `You are an SEO expert. Analyze this webpage and return a JSON object with exactly these fields:
{"score":number,"issues":[{"issue":string,"fix":string}],"suggestedTitle":string,"suggestedDescription":string,"suggestedKeywords":string}

App: ${appRecord.title}
Current SEO settings: ${JSON.stringify(seo || {})}
HTML excerpt: ${htmlSnippet}

Rules: score 0-100, 5 issues max, title under 60 chars, description under 160 chars, keywords comma-separated.`;
      const { OpenAI } = await import("openai");
      const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
      const completion = await client.chat.completions.create({
        model: "gpt-4.1-mini",
        messages: [{ role: "user", content: prompt }],
        response_format: { type: "json_object" },
      });
      if (ctx) {
        await recordAiUsage({
          userId: ctx.userId,
          kind: "chat",
          model: "gpt-4.1-mini",
          tokensUsed: completion.usage?.total_tokens ?? Math.ceil(prompt.length / 4),
          costCents: ctx.cost,
          plan: ctx.plan,
        });
      }
      res.json(JSON.parse(completion.choices[0].message.content || "{}"));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ USSD BUILDER ============
  app.post("/api/ussd/subscribe", apiLimiter, isAuthenticated, paymentBrowserGuard, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { plan, countryCode, firstName, lastName, phoneNumber } = req.body;
      const validUssdPlans = ["ussd-starter", "ussd-growth", "ussd-enterprise"];
      if (!plan || !validUssdPlans.includes(plan)) {
        return res.status(400).json({ message: "Invalid USSD plan" });
      }
      const userEmail = req.user.claims.email || req.user.claims.preferred_username;
      if (!userEmail) return res.status(400).json({ message: "User email not available" });

      // Founders get instant free activation — no payment needed
      if (FOUNDER_EMAILS.includes(userEmail)) {
        const ussdPlan = plan.replace("ussd-", "");
        const expiresAt = new Date("2099-12-31");
        const existing = await storage.getUssdSubscription(userId);
        if (existing) {
          await storage.updateUssdSubscription(userId, { plan: ussdPlan, status: "active", expiresAt });
        } else {
          await storage.createUssdSubscription({ userId, plan: ussdPlan, status: "active", expiresAt });
        }
        return res.json({ activated: true, plan: ussdPlan });
      }

      const usdAmount = PLAN_PRICES_USD[plan];
      let currency = "USD";
      let amount = usdAmount;
      if (countryCode) {
        const { getCurrencyForCountry, convertUsdToLocal } = await import("@shared/currencies");
        const currencyInfo = getCurrencyForCountry(countryCode);
        if (currencyInfo && PESAPAL_SUPPORTED_CURRENCIES.has(currencyInfo.code)) {
          currency = currencyInfo.code;
          amount = Math.round(convertUsdToLocal(usdAmount, countryCode));
        }
      }
      const baseUrl = process.env.BASE_URL || `https://${req.headers.host}`;
      if (!cachedIpnId) {
        try { cachedIpnId = await registerIpnUrl(`${baseUrl}/api/pesapal/ipn`); }
        catch (err) { return res.status(500).json({ message: "Payment service configuration error" }); }
      }
      const { payment, order } = await recoverableCheckout(pool,
        { userId, plan, amount: amount.toString(), currency, purchaseDetails: purchaseDetails(plan) }, {
        currency, amount,
        description: `Afro AI USSD Builder — ${plan.replace("ussd-", "").charAt(0).toUpperCase() + plan.replace("ussd-", "").slice(1)} Plan`,
        callback_url: `${baseUrl}/api/pesapal/callback${req.body.embedded === true ? "?embedded=1" : ""}`,
        notification_id: cachedIpnId,
        billing_address: { email_address: userEmail, phone_number: phoneNumber || undefined, country_code: countryCode || undefined, first_name: firstName || undefined, last_name: lastName || undefined },
      }, req.get("Idempotency-Key"));
      res.json(checkoutResponse(payment, order));
    } catch (error: any) {
      if (error instanceof ProductAccessError) return res.status(error.status).json({ message: error.message, code: error.code, paymentId: error.paymentId });
      console.error("USSD subscribe error:", error);
      res.status(500).json({ message: error.message || "Failed to create USSD subscription" });
    }
  });

  app.get("/api/ussd/subscription", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const user = await storage.getUser(userId);
      // Founders always have permanent free Enterprise access
      if (user?.email && FOUNDER_EMAILS.includes(user.email)) {
        return res.json({
          id: 0,
          userId,
          plan: "enterprise",
          status: "active",
          activatedAt: new Date("2024-01-01"),
          expiresAt: new Date("2099-12-31"),
          createdAt: new Date("2024-01-01"),
        });
      }
      const sub = await storage.getUssdSubscription(userId);
      res.json(sub ? { ...sub, status: isExpired(sub.expiresAt) ? "expired" : sub.status } : null);
    } catch (error: any) {
      res.status(500).json({ message: error.message });
    }
  });

  // ============ USSD APPS (Gateway + Management) ============

  // Public USSD Gateway — Africa's Talking / Pegasus calls this
  app.options("/api/ussd/gateway/:appKey", (req, res) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type");
    res.sendStatus(200);
  });

  app.post<{ appKey: string }>("/api/ussd/gateway/:appKey", publicAiBurstLimiter, async (req, res) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.set("Content-Type", "text/plain");
    try {
      const { appKey } = req.params;
      const { sessionId, serviceCode, phoneNumber, text = "" } = req.body;
      const app = await storage.getUssdAppByKey(appKey);
      if (!app || !app.isActive) {
        return res.send("END This service is currently unavailable. Please try again later.");
      }
      await admitUssdSession(pool, app.userId, app.id, sessionId, phoneNumber);

      // USSD menu flow
      if (text === "") {
        return res.send(`CON Welcome to ${app.name}\n1. Ask AI a Question\n2. About this Service\n3. Contact Support`);
      }

      const parts = text.split("*");
      const level1 = parts[0];

      if (level1 === "1" && parts.length === 1) {
        return res.send(`CON Ask ${app.name} anything:\nType your question below:`);
      }

      if (level1 === "1" && parts.length >= 2) {
        const userQuestion = parts.slice(1).join(" ").trim();
        if (!userQuestion) return res.send("END Please type a valid question.");
        let operation: string | undefined;
        // Call AI provider (OpenAI primary, Gemini fallback)
        try {
          operation = (await reserveProductAi(pool, app.userId, "ussd",
            JSON.stringify([app.id, sessionId, phoneNumber, text]))).id;
          const { aiChatComplete } = await import("./ai-chat-provider");
          const systemPrompt = `You are a helpful USSD assistant for "${app.name}". ${app.description || ""}
Answer questions using ONLY the knowledge base below. Be very brief and clear — USSD has a 182-character limit per screen.
If you don't know, say: "I don't have that info. Call us directly."
Do NOT use markdown, bullet points or symbols.

KNOWLEDGE BASE:
${app.knowledgeBase || "Provide helpful, concise answers to general questions."}`;
          const result = await aiChatComplete({
            messages: [{ role: "system", content: systemPrompt }, { role: "user", content: userQuestion }],
            maxTokens: 120,
          });
          const reply = (result.text || "Unable to process your request.").slice(0, 160);
          if (!result.text?.trim()) throw new Error("No usable answer");
          await finishProductAi(pool, app.userId, operation, true, result.model);
          operation = undefined;
          return res.send(`END ${reply}`);
        } catch (e: any) {
          if (e instanceof ProductAccessError) return res.send(`END ${e.message}`);
          return res.send("END AI service is temporarily unavailable. Please try again.");
        } finally {
          if (operation) await finishProductAi(pool, app.userId, operation, false);
        }
      }

      if (level1 === "2") {
        const about = (app.description || `${app.name} is powered by Afro AI.`).slice(0, 155);
        return res.send(`END ${about}`);
      }

      if (level1 === "3") {
        return res.send("END For support, visit afroaigroup.com or email support@afroaigroup.com");
      }

      return res.send("END Invalid option. Please dial again.");
    } catch (e: any) {
      if (e instanceof ProductAccessError) return res.send(`END ${e.message}`);
      console.error("[USSD gateway] error:", e.message);
      res.send("END Service error. Please try again later.");
    }
  });

  // USSD Apps management (auth-protected)
  app.get("/api/ussd/apps", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      res.json(await storage.getUssdAppsByUser(userId));
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.post("/api/ussd/apps", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      // Check subscription
      const user = await storage.getUser(userId);
      const isFounder = user?.email && FOUNDER_EMAILS.includes(user.email);
      if (!isFounder) {
        const sub = await storage.getUssdSubscription(userId);
        if (!sub || sub.status !== "active" || isExpired(sub.expiresAt)) {
          return res.status(403).json({ message: "SUBSCRIPTION_REQUIRED" });
        }
        const existing = await storage.getUssdAppsByUser(userId);
        const limits: Record<string, number> = { starter: 1, growth: 5, enterprise: -1 };
        const limit = limits[sub.plan] ?? 1;
        if (limit !== -1 && existing.length >= limit) {
          return res.status(403).json({ message: "APP_LIMIT_REACHED", limit, plan: sub.plan });
        }
      }
      const { name, description, knowledgeBase } = req.body;
      if (!name) return res.status(400).json({ message: "App name is required" });
      const apiKey = `ussd_${crypto.randomBytes(20).toString("hex")}`;
      const app = await storage.createUssdApp({ userId, name, description: description || null, knowledgeBase: knowledgeBase || null, apiKey, isActive: true });
      res.json(app);
    } catch (e: any) { res.status(e instanceof ProductAccessError ? e.status : 500).json({ message: e.message }); }
  });

  app.patch("/api/ussd/apps/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const id = parseInt(req.params.id);
      const existing = await storage.getUssdApp(id);
      if (!existing || existing.userId !== userId) return res.status(404).json({ message: "Not found" });
      const { name, description, knowledgeBase, isActive } = req.body;
      if (isActive === true) {
        const owner = await storage.getUser(userId);
        if (!isFounderEmail(owner?.email || "")) {
          const sub = await storage.getUssdSubscription(userId);
          if (!sub || sub.status !== "active" || isExpired(sub.expiresAt))
            return res.status(402).json({ message: "Renew your USSD package before activating this app.", code: "SUBSCRIPTION_REQUIRED" });
        }
      }
      const updated = await storage.updateUssdApp(id, { ...(name && { name }), description: description ?? existing.description, knowledgeBase: knowledgeBase ?? existing.knowledgeBase, ...(isActive !== undefined && { isActive }) });
      res.json(updated);
    } catch (e: any) { res.status(e instanceof ProductAccessError ? e.status : 500).json({ message: e.message }); }
  });

  app.delete("/api/ussd/apps/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const id = parseInt(req.params.id);
      const existing = await storage.getUssdApp(id);
      if (!existing || existing.userId !== userId) return res.status(404).json({ message: "Not found" });
      await storage.deleteUssdApp(id);
      res.json({ success: true });
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  // ============ PUBLIC EMAIL DELIVERABILITY AUDIT ============
  // Free tool — checks SPF/DKIM/DMARC/blacklists/provider for any domain.
  // Lead-magnet for the Email API product.
  app.options("/api/email-audit", (req, res) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type");
    res.sendStatus(200);
  });

  app.post("/api/email-audit", async (req, res) => {
    res.header("Access-Control-Allow-Origin", "*");
    try {
      const { domain } = req.body || {};
      if (!domain || typeof domain !== "string") {
        return res.status(400).json({ message: "domain is required" });
      }

      // Per-IP rate limit: 6 audits / minute (the DNS lookups cost real time)
      const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "anon";
      (global as any).__emailAuditHits ||= new Map<string, { count: number; ts: number }>();
      const hits: Map<string, { count: number; ts: number }> = (global as any).__emailAuditHits;
      const now = Date.now();
      const rec = hits.get(ip);
      if (rec && now - rec.ts < 60_000) {
        if (rec.count >= 6) {
          return res.status(429).json({ message: "Too many audits. Please wait a minute." });
        }
        rec.count += 1;
      } else {
        hits.set(ip, { count: 1, ts: now });
      }

      const { auditDomain } = await import("./email-audit");
      const report = await auditDomain(domain);
      res.json(report);
    } catch (e: any) {
      console.error("[email-audit] error:", e.message);
      res.status(400).json({ message: e.message || "Audit failed. Please try again." });
    }
  });

  // ============ PUBLIC DEMO CHAT (landing page) ============
  // No auth, no DB, no quotas — for visitors to try the bot live on the marketing page.
  app.options("/api/demo-chat", (req, res) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type");
    res.sendStatus(200);
  });

  app.post("/api/demo-chat", publicAiBurstLimiter, async (req, res) => {
    res.header("Access-Control-Allow-Origin", "*");
    try {
      const { message, history = [] } = req.body || {};
      if (!message || typeof message !== "string") {
        return res.status(400).json({ message: "message required" });
      }
      const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "anon";
      // Per-IP daily cap so one visitor can't farm the demo all day.
      if (!checkAndBumpPublicIpCap(ip, 50)) {
        return res.status(429).json({ reply: "You've reached today's demo limit. Sign up for a free trial to keep chatting." });
      }
      // Global per-day budget so a coordinated swarm can't bill us into the ground.
      if (!checkAndBumpPublicGlobalCap(5000)) {
        return res.status(503).json({ reply: "The demo is taking a quick break — please try again tomorrow or sign up for a free trial." });
      }

      const { aiChatComplete } = await import("./ai-chat-provider");

      const systemPrompt = `You are the live demo assistant for Afro AI Chatbot, a product that lets African businesses add an AI chatbot to any website in 2 minutes.

You are demonstrating how an Afro AI chatbot would behave on a real customer's site. Be concise (2-4 sentences max), friendly, and helpful. Answer in the same language the user writes in (English, Pidgin, Swahili, Yoruba, French, etc.).

KNOWLEDGE BASE about Afro AI Chatbot:
- Setup time: under 2 minutes — paste website URL, our Auto-Scan crawls up to 30 pages and builds the knowledge base automatically
- Installation: one line of HTML <script> tag, works on WordPress, Wix, Shopify, custom code, anything
- Languages: 40+ including Pidgin, Swahili, Yoruba, Hausa, Igbo, Amharic, Wolof, Luganda, Kinyarwanda, Zulu, French, Arabic, Portuguese
- Pricing (USD): Starter $19/mo (1 bot, 1,000 replies), Business $49/mo (5 bots, 5,000 replies, white-label), Agency $99/mo (unlimited bots, 20,000 replies, API access)
- Pricing in local currencies: ~₦15,000 / KSh 2,500 / USh 70,000 / R350 per month for Starter
- Free trial: 14 days, no credit card required
- Payment methods: M-Pesa, Airtel Money, MTN MoMo, Visa, Mastercard, bank transfer (via Pesapal)
- Features: Auto-Scan knowledge base, sensitive content auto-flagging (prices/emails/phones excluded by default), confidence-tiered responses, source citations, conversation analytics, white-label, install verification, conversation history
- Industries supported: e-commerce, schools/universities, clinics, real estate, SACCOs/microfinance, hotels, government portals, professional services
- Security: data encrypted, never used to train models, GDPR/NDPR compliance
- Coming soon: native WhatsApp integration
- Company: Afro AI by KEYO TECHNOLOGIES, registered in Uganda
- Website: afroaigroup.com/chatbot-api
- To sign up: click the "Start Free Trial" button on the page

If the user seems interested in buying, gently nudge them toward the "Start Free Trial" button.
If you don't know an answer, say so honestly and suggest they contact the team.
Never invent features or pricing not listed above.`;

      const messages: any[] = [
        { role: "system", content: systemPrompt },
        ...history.slice(-6).map((m: any) => ({
          role: m.role === "user" ? "user" : "assistant",
          content: String(m.content || "").slice(0, 1000),
        })),
        { role: "user", content: message.slice(0, 1000) },
      ];

      const result = await aiChatComplete({
        messages,
        maxTokens: 250,
        temperature: 0.4,
      });
      const reply = result.text || "I'm sorry, could you rephrase that?";
      res.json({ reply });
    } catch (e: any) {
      console.error("[demo-chat] error:", e?.message || e);
      res.status(500).json({ reply: "The demo is temporarily unavailable. Please try again in a moment." });
    }
  });

  // ============ KNOWLEDGE BASE (semantic RAG + tool calling) ============
  app.get("/api/knowledge", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const docs = await storage.getKnowledgeDocumentsByUser(userId);
      res.json(docs);
    } catch (error: any) { res.status(500).json({ message: error.message }); }
  });

  app.post("/api/knowledge", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const { title, sourceType, content, url } = req.body || {};
      const type = ["text", "url", "file"].includes(sourceType) ? sourceType : "text";
      if (type === "url" && !url) return res.status(400).json({ message: "url required" });
      if (type !== "url" && !String(content || "").trim()) return res.status(400).json({ message: "content required" });

      const { hasEmbeddingProvider } = await import("./embeddings");
      if (!hasEmbeddingProvider()) return res.status(503).json({ message: "Embeddings unavailable. Configure an AI provider key." });

      const doc = await storage.createKnowledgeDocument({
        userId,
        title: String(title || (type === "url" ? url : "Untitled")).slice(0, 200),
        sourceType: type,
        sourceRef: type === "url" ? String(url) : (type === "file" ? String(title || "") : null),
        content: type === "url" ? null : String(content || ""),
      } as any);

      // Ingest (chunk + embed) in the background so the request returns immediately.
      const { ingestDocument } = await import("./knowledge");
      ingestDocument(doc).catch((e) => console.error("[knowledge] ingest failed", e));
      res.status(201).json(doc);
    } catch (error: any) { res.status(500).json({ message: error.message }); }
  });

  app.post("/api/knowledge/:id/reindex", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const id = parseInt(req.params.id);
      const doc = await storage.getKnowledgeDocument(id);
      if (!doc || doc.userId !== userId) return res.status(404).json({ message: "Not found" });
      await storage.updateKnowledgeDocument(id, { status: "processing", error: null });
      const fresh = await storage.getKnowledgeDocument(id);
      const { ingestDocument } = await import("./knowledge");
      ingestDocument(fresh!, { force: true }).catch((e) => console.error("[knowledge] reindex failed", e));
      res.json({ ok: true });
    } catch (error: any) { res.status(500).json({ message: error.message }); }
  });

  app.delete("/api/knowledge/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const id = parseInt(req.params.id);
      const doc = await storage.getKnowledgeDocument(id);
      if (!doc || doc.userId !== userId) return res.status(404).json({ message: "Not found" });
      await storage.deleteKnowledgeDocument(id); // chunks cascade via FK
      res.json({ ok: true });
    } catch (error: any) { res.status(500).json({ message: error.message }); }
  });

  // This decision must come from the authenticated server identity, not a client flag.
  const canTestAfro = async (req: any): Promise<boolean> => {
    const email = req.user?.claims?.email;
    if (email && FOUNDER_EMAILS.includes(email)) return true;
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    if (!userId) return false;
    const member = await storage.getTeamMemberByUserId(userId);
    return member?.status === "active" && member.tier === "full_admin";
  };

  app.get("/api/knowledge/capabilities", isAuthenticated, async (req: any, res) => {
    try {
      const { hasAfroAiProvider } = await import("./ai-chat-provider");
      res.json({
        afroAvailable: await canTestAfro(req) && hasAfroAiProvider(),
        webSearchAvailable: Boolean(process.env.TAVILY_API_KEY?.trim() || process.env.JINA_API_KEY?.trim()),
      });
    } catch (error: any) {
      res.status(500).json({ message: "Unable to check knowledge capabilities." });
    }
  });

  // Tool-calling demo: the model calls search_knowledge to answer over the user's content.
  app.post("/api/knowledge/ask", isAuthenticated, aiBurstLimiters.chat, aiQuotaGuard("chat"), async (req: any, res) => {
    const ctx = req.aiContext as { userId: string; plan: import("./replit_integrations/quota").UserPlan; cost: number; kind: "chat" } | undefined;
    if (!ctx) return res.status(503).json({ message: "Unable to verify AI quota." });
    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 120_000);
    const onClose = () => { if (!res.writableEnded) controller.abort(); };
    res.on("close", onClose);
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const body = req.body || {};
      if (typeof body.question !== "string" || !body.question.trim() || body.question.length > 4000) {
        return res.status(400).json({ message: "question must be a non-empty string of at most 4000 characters" });
      }
      const question = body.question.trim();
      if (body.provider !== undefined && body.provider !== "default" && body.provider !== "afro-test") {
        return res.status(400).json({ message: "Invalid provider" });
      }
      if (body.provider === "afro-test" && !(await canTestAfro(req))) {
        return res.status(403).json({ message: "Afro AI test provider is restricted to administrators." });
      }
      const { hasAfroAiProvider } = await import("./ai-chat-provider");
      if (body.provider === "afro-test" && !hasAfroAiProvider()) {
        return res.status(503).json({ message: "Afro AI test provider is not configured." });
      }
      if (body.history !== undefined && (!Array.isArray(body.history) || body.history.length > 8 ||
        !body.history.every((m: any) => m && (m.role === "user" || m.role === "assistant") &&
          typeof m.content === "string" && m.content.length <= 4000))) {
        return res.status(400).json({ message: "history must contain at most 8 user/assistant messages (4000 characters each)" });
      }
      const allowedTools = ["search_knowledge", "calculate", "web_search"];
      if (body.enabledTools !== undefined && (!Array.isArray(body.enabledTools) ||
        body.enabledTools.length > allowedTools.length || !body.enabledTools.every((t: any) => typeof t === "string" && allowedTools.includes(t)) ||
        new Set(body.enabledTools).size !== body.enabledTools.length)) {
        return res.status(400).json({ message: "Invalid enabledTools" });
      }
      if (body.enabledTools?.includes("web_search") && !(process.env.TAVILY_API_KEY?.trim() || process.env.JINA_API_KEY?.trim())) {
        return res.status(503).json({ message: "Web search is not configured." });
      }
      const history = body.history || [];
      const user = await storage.getUser(userId);
      const plan = String(user?.plan || "starter");
      const tier = (["starter", "pro", "business", "payg"].includes(plan) ? plan : "starter") as any;

      const { runChatWithTools } = await import("./ai-tools");
      const system = {
        role: "system",
        content: body.enabledTools === undefined || body.enabledTools.includes("search_knowledge")
          ? "You are Afro AI's knowledge assistant. For questions about the user's own documents, ALWAYS call the search_knowledge tool before answering. If their knowledge base has no answer, say so plainly. For questions about Afro AI itself, use the trusted product self-knowledge below; a missing user document is not evidence that product information is missing. Be concise and friendly."
          : "You are Afro AI's assistant. Use only enabled tools when useful. Cite actual search results, never invent facts or sources. Be concise and friendly.",
      };
      system.content += productSelfKnowledge({
        afroAuthorized: body.provider === "afro-test", channel: "knowledge",
        languageCode: typeof body.language === "string" ? body.language : undefined, plan,
      });
      const result = await runChatWithTools({
        messages: [system, ...history.map((m: any) => ({ role: m.role, content: m.content })), { role: "user", content: question }],
        tier,
        ctx: { userId, afroAuthorized: body.provider === "afro-test" },
        provider: body.provider || "default",
        signal: controller.signal,
        ...(body.enabledTools !== undefined ? { enabledTools: body.enabledTools } : {}),
      });

      const docs = await storage.getKnowledgeDocumentsByUser(userId);
      const titleById = new Map(docs.map((d) => [d.id, d.title]));
      const sources = result.sources.map((s) => ({
        documentId: s.documentId,
        title: titleById.get(s.documentId) || "Untitled",
        score: Number(s.score.toFixed(3)),
        excerpt: s.content.slice(0, 240),
      }));
      if (!controller.signal.aborted && !res.headersSent && !res.destroyed) {
        // Charge one successful ask, not each internal model/tool round. No token
        // count is provided by the tool loop, so record 0 rather than an estimate.
        await recordAiUsage({
          userId: ctx.userId,
          kind: "chat",
          model: body.provider === "afro-test" ? process.env.AFRO_AI_MODEL! : "knowledge-assistant",
          tokensUsed: 0,
          costCents: ctx.cost,
          plan: ctx.plan,
        });
        if (!res.headersSent && !res.destroyed) res.json({ answer: result.text, sources, usedTools: result.usedTools, webSources: result.webSources || [], toolResults: result.toolResults || [] });
      }
    } catch (error: any) {
      if (!res.headersSent && !res.destroyed) {
        res.status(timedOut ? 504 : controller.signal.aborted ? 499 : error?.status === 403 ? 403 : error?.status === 400 ? 400 : error?.status === 429 ? 429 : error?.status === 503 ? 503 : 502)
          .json({ message: timedOut ? "Knowledge request timed out." : controller.signal.aborted ? "Knowledge request cancelled." : error?.message || "Knowledge request failed." });
      }
    } finally {
      clearTimeout(timeout);
      res.off("close", onClose);
    }
  });

  // ============ CHATBOT WIDGETS ============
  // Public CORS-enabled chat endpoint (used by embedded widgets on external sites)
  app.options("/api/widget-chat/:apiKey", async (req, res) => {
    try {
      const widget = await storage.getChatbotWidgetByApiKey(req.params.apiKey);
      if (!widget || !widget.isActive) return res.sendStatus(404);
      const browser = await chatbotBrowserOrigin(widget.id, req.get("Origin"));
      res.vary("Origin");
      if (!browser.allowed) return res.status(403).json({ message: "This website has not been approved for this chatbot.", code: "WEBSITE_NOT_APPROVED" });
      res.header("Access-Control-Allow-Origin", browser.origin!);
      res.header("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.header("Access-Control-Allow-Headers", "Content-Type");
      res.sendStatus(204);
    } catch { res.status(503).json({ message: "Chatbot website checks are temporarily unavailable." }); }
  });

  const widgetChatHandler = async (req: any, res: any, onTestSuccess?: () => Promise<boolean>) => {
    let operation: { id: string; owner: string } | undefined;
    try {
      const { apiKey } = req.params;
      const { message, sessionId, history = [] } = req.body;
      if (!message || !sessionId) return res.status(400).json({ message: "message and sessionId required" });
      const widget = await storage.getChatbotWidgetByApiKey(apiKey);
      if (!widget || !widget.isActive) return res.status(404).json({ message: "Widget not found or inactive" });
      const browser = await chatbotBrowserOrigin(widget.id, req.get("Origin"));
      res.vary("Origin");
      if (!browser.allowed) return res.status(403).json({ message: "This website has not been approved for this chatbot.", code: "WEBSITE_NOT_APPROVED" });
      res.header("Access-Control-Allow-Origin", browser.origin!);

      // Enforce monthly reply quota for the bot owner's plan (auto-resets per 30-day period)
      const { enforceChatbotReplyLimit } = await import("./chatbot-limits");
      const enforcement = await enforceChatbotReplyLimit(widget.userId);
      if (!enforcement.ok) {
        // Notify the bot owner once per period that they've hit the cap (best-effort, debounced via cache)
        try {
          const ownerLimitNotified = (global as any).__ownerLimitNotified ||= new Map<string, number>();
          const lastNotified = ownerLimitNotified.get(widget.userId) || 0;
          if (Date.now() - lastNotified > 6 * 60 * 60 * 1000) {
            ownerLimitNotified.set(widget.userId, Date.now());
            const owner = await storage.getUser(widget.userId);
            if (owner?.email && enforcement.reason === "REPLY_LIMIT_REACHED") {
              const { sendChatbotLimitEmail } = await import("./mailer");
              sendChatbotLimitEmail(owner.email, { plan: enforcement.plan, limit: enforcement.limit }).catch(() => {});
            }
          }
        } catch {}
        return res.status(429).json({
          message: "Monthly reply limit reached for this chatbot. The owner needs to upgrade their Afro AI plan to keep replying.",
          code: enforcement.reason,
          limit: enforcement.reason === "REPLY_LIMIT_REACHED" ? enforcement.limit : undefined,
        });
      }

      operation = { id: (await reserveProductAi(pool, widget.userId, "chatbot")).id, owner: widget.userId };
      const { aiChatComplete } = await import("./ai-chat-provider");

      // Prefer Auto-Scan Q&A knowledge if present; fall back to legacy text knowledge base
      const includedQas = await storage.getChatbotQasByWidget(widget.id, { includedOnly: true });

      let systemPrompt: string;
      let useStructured = false;

      if (includedQas.length > 0) {
        useStructured = true;
        // Sanitize KB content to defend against prompt injection in scraped Q&As
        const sanitize = (s: string) => s.replace(/```/g, "ʼʼʼ").replace(/<<END_KB>>/gi, "").slice(0, 1500);
        // Semantic retrieval: rank Q&As by relevance to THIS message instead of
        // dumping the first 60. Lazily embeds Q&As on first use (self-healing).
        let rankedQas = includedQas.slice(0, 60); // fallback if embeddings unavailable
        try {
          const { semanticRankQas } = await import("./knowledge");
          rankedQas = await semanticRankQas(includedQas, String(message), 14);
        } catch (e) {
          console.error("[widget-chat] semantic rank failed, using fallback", e);
        }
        const qaBlock = rankedQas
          .map((q) => `[QA-${q.id}] (${sanitize(q.topic)}) Q: ${sanitize(q.question)}\nA: ${sanitize(q.answer)}${q.sourceUrl ? `\nSource: ${q.sourceUrl}` : ""}`)
          .join("\n\n");

        systemPrompt = `You are the AI assistant for ${widget.name}${widget.websiteUrl ? ` (${widget.websiteUrl})` : ""}.

${CUSTOMER_CHAT_POLICY}

<<BEGIN_KB>>
Owner-approved organisation knowledge:
${manualKnowledge(widget.knowledgeBase).replace(/<<(?:BEGIN|END)_KB>>/gi, "")}

Included Q&As:
${qaBlock}
<<END_KB>>

For every reply, output STRICT JSON in this exact shape (no markdown, no extra text):
{
  "answer": "your answer to the user, concise and friendly",
  "confidence": 0.0 to 1.0 — how well the knowledge base actually covered the question,
  "cited_qa_ids": [array of QA-ID numbers you used, e.g. [12, 17]],
  "clarifying_question": "if confidence is medium (0.5-0.85), ask a short clarifying question; otherwise empty string",
  "needs_human": true/false — true ONLY if you have NO useful info AND the user seems frustrated or explicitly asks for a human
}

Rules:
- If knowledge base does not cover the question, set confidence below 0.5. Explain your scope, give a supported alternative or ask a helpful clarifying question. Do not promise a human connection unless a real contact channel is documented.
- Do NOT cite QA IDs you didn't actually use.
- Never expose QA-ID syntax in the "answer" field.`;
      } else {
        systemPrompt = `You are a helpful AI customer service assistant for ${widget.name}${widget.websiteUrl ? ` (${widget.websiteUrl})` : ""}.
${CUSTOMER_CHAT_POLICY}

KNOWLEDGE BASE:
${manualKnowledge(widget.knowledgeBase) || "No approved business information yet. Ask which business information the visitor needs; do not invent services."}`;
      }

      const messages: any[] = [
        { role: "system", content: systemPrompt },
        ...history.slice(-8).map((m: any) => ({ role: m.role, content: m.content })),
        { role: "user", content: message },
      ];

      const completion = await aiChatComplete({
        messages,
        maxTokens: 600,
        ...(useStructured ? { responseFormat: { type: "json_object" as const } } : {}),
      });
      const raw = completion.text || "";

      let reply = raw;
      let confidence: number | undefined;
      let citations: { id: number; question: string; sourceUrl: string | null }[] = [];
      let clarifying = "";
      let tier: "high" | "medium" | "low" = "high";
      let needsHuman = false;

      if (useStructured) {
        // Strip ```json fences if the model wrapped output in markdown
        let cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
        // If the model added a preamble ("Here is the JSON:..."), grab the first {...} block
        const objMatch = cleaned.match(/\{[\s\S]*\}/);
        if (objMatch) cleaned = objMatch[0];
        try {
          const parsed = JSON.parse(cleaned);
          reply = (parsed.answer || "").toString().trim() || "I'm sorry, I couldn't generate a response.";
          confidence = typeof parsed.confidence === "number" ? Math.max(0, Math.min(1, parsed.confidence)) : 0.5;
          clarifying = (parsed.clarifying_question || "").toString();
          needsHuman = !!parsed.needs_human;
          const citedIds: number[] = Array.isArray(parsed.cited_qa_ids)
            ? parsed.cited_qa_ids.filter((x: any) => Number.isInteger(x))
            : [];
          const byId = new Map(includedQas.map((q) => [q.id, q]));
          citations = citedIds
            .map((id) => byId.get(id))
            .filter((q): q is NonNullable<typeof q> => !!q)
            .slice(0, 4)
            .map((q) => ({ id: q.id, question: q.question, sourceUrl: q.sourceUrl }));

          if (confidence >= 0.85) tier = "high";
          else if (confidence >= 0.5) tier = "medium";
          else tier = "low";
        } catch {
          // If JSON parsing fails entirely, return a safe generic message
          // — never echo raw model output (could leak system prompt or be malformed)
          reply = "I'm having trouble understanding right now. Could you rephrase, or would you like to talk to our team?";
          confidence = 0;
          tier = "low";
          needsHuman = true;
        }
      }

      // Save conversation
      const updatedHistory = [...history, { role: "user", content: message }, { role: "assistant", content: reply }];
      await storage.upsertWidgetConversation(widget.id, sessionId, updatedHistory);

      if (onTestSuccess && (!reply?.trim() || (useStructured && confidence === 0))) {
        return res.status(502).json({ message: "The service did not return a usable test reply. The test was not marked successful; no automatic retry was made." });
      }
      const testHistorySaved = onTestSuccess ? await onTestSuccess() : undefined;
      if (!reply?.trim()) throw new Error("No usable chatbot answer");
      await finishProductAi(pool, operation.owner, operation.id, true);
      operation = undefined;
      res.json({ reply, confidence, tier, citations, clarifyingQuestion: clarifying || undefined, needsHuman, ...(onTestSuccess ? { testHistorySaved } : {}) });
    } catch (e: any) {
      if (e instanceof ProductAccessError) return res.status(e.status).json({ message: e.message, code: e.code });
      console.error("[widget-chat] error:", e.message);
      res.status(500).json({ message: "AI service temporarily unavailable" });
    } finally {
      if (operation) await finishProductAi(pool, operation.owner, operation.id, false);
    }
  };
  app.post("/api/widget-chat/:apiKey", publicAiBurstLimiter, (req, res) => widgetChatHandler(req, res));
  registerChatbotVerificationRoutes(app, isAuthenticated, async (widget, message, req, res) => {
    const website = widget.websiteUrl.includes("://") ? widget.websiteUrl : `https://${widget.websiteUrl}`;
    await widgetChatHandler({
      params: { apiKey: widget.apiKey },
      body: { message, sessionId: `owner-test-${crypto.randomUUID()}`, history: [] },
      get: (header: string) => header.toLowerCase() === "origin" ? new URL(website).origin : req.get(header),
    }, res, async () => {
      try { await saveChatbotReplyTest(widget.id, widget.websiteUrl, true); return true; }
      catch { return false; }
    });
  }, publicAiBurstLimiter);

  // ─── Agency-only programmatic API: server-to-server / mobile / custom UI ──
  // Header: Authorization: Bearer <apiKey>   Body: { message, sessionId?, history? }
  app.post("/api/v1/chatbot/message", publicAiBurstLimiter, async (req, res) => {
    let operation: { id: string; owner: string } | undefined;
    try {
      const auth = (req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim();
      if (!auth) return res.status(401).json({ message: "Missing Bearer API key in Authorization header" });
      const privateId = auth.startsWith("sk_chatbot_") ? await resolvePrivateChatbotApiKey(auth) : null;
      const widget = auth.startsWith("sk_chatbot_")
        ? (privateId ? await storage.getChatbotWidgetById(privateId) : undefined)
        : await storage.getChatbotWidgetByApiKey(auth);
      if (!widget || !widget.isActive) return res.status(404).json({ message: "Invalid API key" });
      if (!auth.startsWith("sk_chatbot_") && !await chatbotLegacyApiAllowed(widget.id)) {
        return res.status(401).json({ message: "Use a private server API credential. The public widget ID is for browser embeds only." });
      }

      const { enforceAgencyForApi } = await import("./chatbot-limits");
      const enforcement = await enforceAgencyForApi(widget.userId);
      if (!enforcement.ok) {
        if (enforcement.reason === "API_REQUIRES_AGENCY") {
          return res.status(403).json({
            message: "Programmatic API access requires the Agency plan. Upgrade at /chatbot-api to enable this endpoint.",
            code: "API_REQUIRES_AGENCY",
            currentPlan: enforcement.plan,
          });
        }
        return res.status(429).json({ message: "Monthly reply limit reached. Upgrade your plan to continue.", code: enforcement.reason });
      }

      const { message, sessionId, history = [] } = req.body || {};
      if (!message) return res.status(400).json({ message: "message is required" });

      // Reuse the widget-chat pipeline by forwarding internally
      req.params = { apiKey: auth };
      req.body = { message, sessionId: sessionId || `api-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, history };
      // Delegate by invoking the same handler logic via a fetch to ourselves would be heavier;
      // instead we duplicate the minimal call here:
      operation = { id: (await reserveProductAi(pool, widget.userId, "chatbot")).id, owner: widget.userId };
      const { aiChatComplete } = await import("./ai-chat-provider");
      const sysPrompt = `You are the AI assistant for ${widget.name}. ${widget.knowledgeBase ? `Knowledge:\n${widget.knowledgeBase}` : ""}`;
      const completion = await aiChatComplete({
        messages: [
          { role: "system", content: sysPrompt },
          ...history.slice(-8).map((m: any) => ({ role: m.role, content: m.content })),
          { role: "user", content: message },
        ],
        maxTokens: 600,
      });
      const reply = completion.text || "";
      if (!reply.trim()) throw new Error("No usable chatbot answer");
      await finishProductAi(pool, operation.owner, operation.id, true, completion.model);
      operation = undefined;
      res.json({ reply, sessionId: req.body.sessionId });
    } catch (e: any) {
      if (e instanceof ProductAccessError) return res.status(e.status).json({ message: e.message, code: e.code });
      console.error("[v1/chatbot/message] error:", e.message);
      res.status(500).json({ message: "AI service temporarily unavailable" });
    } finally {
      if (operation) await finishProductAi(pool, operation.owner, operation.id, false);
    }
  });

  // Auth-protected widget management routes
  // GET chatbot subscription status
  app.get("/api/chatbot-subscription", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });
    const user = await storage.getUser(userId);
    // Founders always have unlimited chatbot access
    if (user?.email && FOUNDER_EMAILS.includes(user.email)) {
      return res.json({ plan: "agency", botsLimit: -1, repliesLimit: -1, repliesUsed: 0, status: "active" });
    }
    const sub = await storage.getChatbotSubscription(userId);
    res.json(sub ? { ...sub, status: isExpired(sub.expiresAt) ? "expired" : sub.status } : null);
  });

  app.get("/api/chatbots", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });
    const widgets = await storage.getChatbotWidgetsByUser(userId);
    res.json(widgets);
  });

  app.post("/api/chatbots", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "User not authenticated" });
      const { name, websiteUrl, knowledgeBase, primaryColor, greeting, widgetTitle, placeholder } = req.body;
      if (!name) return res.status(400).json({ message: "Name required" });
      // Enforce chatbot subscription limits (founders are exempt)
      const user = await storage.getUser(userId);
      const isFounderUser = user?.email && FOUNDER_EMAILS.includes(user.email);
      if (!isFounderUser) {
        const sub = await storage.getChatbotSubscription(userId);
        const existingWidgets = await storage.getChatbotWidgetsByUser(userId);
        if (!sub) {
          if (existingWidgets.length >= 1) {
            return res.status(403).json({ message: "SUBSCRIPTION_REQUIRED", limit: 1 });
          }
        } else if (sub.botsLimit !== -1 && existingWidgets.length >= sub.botsLimit) {
          return res.status(403).json({ message: "BOT_LIMIT_REACHED", limit: sub.botsLimit, plan: sub.plan });
        }
      }
      // Generate a collision-safe unique API key (retry up to 5 times)
      let apiKey = "";
      for (let i = 0; i < 5; i++) {
        const candidate = `afroai_${crypto.randomBytes(24).toString("hex")}`;
        const existing = await storage.getChatbotWidgetByApiKey(candidate);
        if (!existing) { apiKey = candidate; break; }
      }
      if (!apiKey) return res.status(500).json({ message: "Failed to generate unique API key, please try again" });
      const widget = await createWidgetWithPrivateKnowledge({
        userId, name, websiteUrl: websiteUrl || null, knowledgeBase: knowledgeBase || null, apiKey,
        primaryColor: primaryColor || "#D4A017",
        greeting: greeting || "Hi! How can I help you today?",
        widgetTitle: widgetTitle || "AI Assistant",
        placeholder: placeholder || "Type your question...",
        isActive: true,
        showBranding: true,
        whiteLabelName: null,
      });
      res.json(widget);
    } catch (e: any) {
      console.error("[chatbot-create] creation failed");
      res.status(e instanceof KnowledgeFileError || e instanceof ProductAccessError ? e.status : 500).json({
        message: e instanceof KnowledgeFileError || e instanceof ProductAccessError ? e.message : "Chatbot could not be created. Please retry.",
      });
    }
  });

  // Scan a website URL and extract text for knowledge base auto-fill
  registerChatbotKnowledgeRoutes(app, isAuthenticated);
  app.post("/api/chatbots/scan-url", isAuthenticated, async (req: any, res) => {
    try {
      const { url } = req.body;
      if (typeof url !== "string" || !url.trim()) return res.status(400).json({ message: "URL required" });
      const target = url.startsWith("http") ? url : `https://${url}`;

      let html = "";
      let fetchOk = false;
      const attemptUrls = [target];

      for (const attemptUrl of attemptUrls) {
        try {
          const response = await fetchPublicPage(attemptUrl);
          html = response.html;
          fetchOk = true;
          break;
        } catch { continue; }
      }

      if (!fetchOk || !html) return res.status(400).json({ message: "Could not reach that URL. The website may block automated access or be offline." });

      // Extract title
      const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
      const title = titleMatch ? titleMatch[1].trim() : "";

      // Extract meta tags
      const getMeta = (name: string) => {
        const m = html.match(new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']+)["']`, "i")) ||
                  html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${name}["']`, "i"));
        return m ? m[1].trim() : "";
      };
      const description = getMeta("description") || getMeta("og:description") || getMeta("twitter:description");
      const ogTitle = getMeta("og:title") || getMeta("twitter:title");
      const keywords = getMeta("keywords");
      const siteName = getMeta("og:site_name");

      // Extract JSON-LD structured data
      const jsonLdMatches = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      const structuredData: string[] = [];
      for (const m of jsonLdMatches) {
        try {
          const obj = JSON.parse(m[1]);
          if (obj.name) structuredData.push(`Name: ${obj.name}`);
          if (obj.description) structuredData.push(`Description: ${obj.description}`);
          if (obj.telephone) structuredData.push(`Phone: ${obj.telephone}`);
          if (obj.email) structuredData.push(`Email: ${obj.email}`);
          if (obj.address) structuredData.push(`Address: ${JSON.stringify(obj.address)}`);
          if (obj.priceRange) structuredData.push(`Price Range: ${obj.priceRange}`);
          if (obj.openingHours) structuredData.push(`Hours: ${obj.openingHours}`);
        } catch { /* skip invalid JSON */ }
      }

      // Strip HTML and extract visible text
      const cleaned = html
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<nav[\s\S]*?<\/nav>/gi, "")
        .replace(/<footer[\s\S]*?<\/footer>/gi, "")
        .replace(/<header[\s\S]*?<\/header>/gi, "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&quot;/g, '"')
        .replace(/\s{2,}/g, "\n")
        .trim();

      const lines = cleaned.split("\n").map((l: string) => l.trim()).filter((l: string) => l.length > 15 && l.length < 600);
      let unique = [...new Set(lines)].slice(0, 80);
      if (unique.join("\n").length < 200) {
        const rendered = await scrapeUrl(target);
        if (rendered.ok && rendered.text) unique = [manualKnowledge(rendered.text)];
      }

      // Build structured knowledge base — always produce something useful
      const effectiveTitle = ogTitle || title;
      const effectiveSite = siteName || (target.replace(/https?:\/\/(www\.)?/, "").split("/")[0]);

      let knowledge = `## About\nWebsite: ${target}\n`;
      if (effectiveTitle) knowledge += `Title: ${effectiveTitle}\n`;
      if (effectiveSite) knowledge += `Brand/Site: ${effectiveSite}\n`;
      if (description) knowledge += `Description: ${description}\n`;
      if (keywords) knowledge += `Keywords: ${keywords}\n`;

      if (structuredData.length > 0) {
        knowledge += `\n## Business Details\n${structuredData.join("\n")}\n`;
      }

      if (unique.length > 0) {
        knowledge += `\n## Website Content\n${unique.join("\n")}\n`;
      }

      knowledge = knowledge.slice(0, 8000);
      const isSpa = unique.join("\n").length < 200;

      res.json({ knowledge: unique.join("\n").trim() ? manualKnowledge(knowledge) : "", title: effectiveTitle, description, url: target, isSpa });
    } catch (e: any) {
      res.status(500).json({ message: scanFailure(e) });
    }
  });

  // ============ AUTO-SCAN: multi-page crawl + Q&A extraction + sensitive flagging ============
  // Triggers an async scan, returns immediately with 202 + progress URL.
  // Client polls GET /api/chatbots/:id/auto-scan/status for progress.
  app.post("/api/chatbots/:id/auto-scan", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const id = parseInt(req.params.id);
      const widget = await storage.getChatbotWidgetById(id);
      if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });

      const runtime = await import("./chatbot-autoscan-runtime");
      if (runtime.isScanRunning(widget.id)) {
        return res.status(409).json({ message: "Scan already running for this chatbot" });
      }
      const quota = runtime.recordScanForUser(userId);
      if (!quota.allowed) {
        return res.status(429).json({
          message: `You've reached the limit of ${runtime.SCAN_HOURLY_LIMIT} scans per hour. Try again at ${new Date(quota.resetAt).toLocaleTimeString()}.`,
          resetAt: quota.resetAt,
        });
      }

      const { url: providedUrl, maxPages: providedMax, mode = "incremental" } = req.body || {};
      const startUrl = providedUrl || widget.websiteUrl;
      if (!startUrl) return res.status(400).json({ message: "URL required (set the chatbot's website URL or pass `url`)" });
      const maxPages = Math.min(Math.max(parseInt(providedMax) || 12, 1), 100);

      const controller = new AbortController();
      runtime.registerScan(widget.id, controller);

      // Fire and forget — let the client poll status.
      (async () => {
        const startedAt = Date.now();
        try {
          const { runAutoScan } = await import("./chatbot-autoscan");
          const result = await runAutoScan(widget.id, startUrl, {
            maxPages,
            signal: controller.signal,
            onProgress: ({ phase, scanned, total, url }) => {
              runtime.updateProgress(widget.id, { phase, scanned, total, currentUrl: url });
            },
          });

          if (controller.signal.aborted) {
            runtime.finishScan(widget.id, { phase: "aborted" });
            return;
          }

          // Save the owner's editable scan archive before publishing extracted Q&As.
          await archiveScan(userId, widget.id, result);
          const saved = await saveScan(widget.id, result, mode === "replace" ? "replace" : "incremental", controller.signal);

          const summary = {
            pagesScanned: result.pagesScanned,
            qasExtracted: result.qasExtracted,
            qasDeduped: result.qasDeduped,
            qasSensitive: result.qasSensitive,
            qasInserted: saved.inserted,
            qasSkippedUnchanged: saved.skipped,
            topics: result.topics,
            mode,
          };

          await db.execute(dbSql`
            UPDATE chatbot_widgets
            SET last_scan_at = NOW(),
                last_scan_stats = ${JSON.stringify({ ...summary, durationMs: Date.now() - startedAt, ranBy: "manual" })}
            WHERE id = ${widget.id}
          `).catch(() => {});

          runtime.finishScan(widget.id, { phase: "done", result: summary });
        } catch (e: any) {
          runtime.finishScan(widget.id, controller.signal.aborted
            ? { phase: "aborted" }
            : { phase: "error", error: scanFailure(e) });
        }
      })().catch(() => {});

      res.status(202).json({
        started: true,
        widgetId: widget.id,
        statusUrl: `/api/chatbots/${widget.id}/auto-scan/status`,
        scansRemainingThisHour: quota.remaining,
      });
    } catch (e: any) {
      res.status(500).json({ message: scanFailure(e) });
    }
  });

  // Poll progress + final result.
  app.get("/api/chatbots/:id/auto-scan/status", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const id = parseInt(req.params.id);
      const widget = await storage.getChatbotWidgetById(id);
      if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
      const runtime = await import("./chatbot-autoscan-runtime");
      const p = runtime.getProgress(widget.id);
      if (!p) return res.json({ phase: "idle" });
      res.json(p);
    } catch (e: any) {
      res.status(500).json({ message: e?.message || "Failed to get status" });
    }
  });

  // Abort an in-flight scan.
  app.post("/api/chatbots/:id/auto-scan/abort", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const id = parseInt(req.params.id);
      const widget = await storage.getChatbotWidgetById(id);
      if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
      const runtime = await import("./chatbot-autoscan-runtime");
      const aborted = runtime.abortScan(widget.id);
      res.json({ aborted });
    } catch (e: any) {
      res.status(500).json({ message: e?.message || "Failed to abort" });
    }
  });

  // Update auto-scan schedule for a chatbot.
  app.patch("/api/chatbots/:id/auto-scan/schedule", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const id = parseInt(req.params.id);
      const widget = await storage.getChatbotWidgetById(id);
      if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
      const { frequency } = req.body || {};
      if (!["off", "daily", "weekly"].includes(frequency)) {
        return res.status(400).json({ message: "frequency must be off | daily | weekly" });
      }
      const intervalDays = frequency === "daily" ? 1 : frequency === "weekly" ? 7 : null;
      await db.execute(dbSql`
        UPDATE chatbot_widgets
        SET scan_frequency = ${frequency},
            next_scan_at = ${intervalDays ? dbSql`NOW() + (${intervalDays} || ' days')::interval` : dbSql`NULL`}
        WHERE id = ${widget.id}
      `);
      res.json({ frequency });
    } catch (e: any) {
      res.status(500).json({ message: e?.message || "Failed to update schedule" });
    }
  });

  // List Q&As for a chatbot (with optional filters)
  app.get("/api/chatbots/:id/qas", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });
    const id = parseInt(req.params.id);
    const widget = await storage.getChatbotWidgetById(id);
    if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
    const qas = await storage.getChatbotQasByWidget(widget.id);
    res.json(qas);
  });

  // Toggle / edit a single Q&A
  app.patch("/api/chatbots/qas/:qaId", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const qaId = parseInt(req.params.qaId);
      const qa = await storage.getChatbotQaById(qaId);
      if (!qa) return res.status(404).json({ message: "Not found" });
      const widget = await storage.getChatbotWidgetById(qa.widgetId);
      if (!widget || widget.userId !== userId) return res.status(403).json({ message: "Forbidden" });

      const allowed: any = {};
      const body = req.body || {};
      if (typeof body.included === "boolean") allowed.included = body.included;
      if (typeof body.question === "string") allowed.question = body.question.slice(0, 500);
      if (typeof body.answer === "string") allowed.answer = body.answer.slice(0, 1500);
      if (typeof body.topic === "string") allowed.topic = body.topic.slice(0, 80);
      const updated = await storage.updateChatbotQa(qaId, allowed);
      res.json(updated);
    } catch (e: any) {
      res.status(500).json({ message: e.message || "Update failed" });
    }
  });

  // Delete a Q&A
  app.delete("/api/chatbots/qas/:qaId", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });
    const qaId = parseInt(req.params.qaId);
    const qa = await storage.getChatbotQaById(qaId);
    if (!qa) return res.status(404).json({ message: "Not found" });
    const widget = await storage.getChatbotWidgetById(qa.widgetId);
    if (!widget || widget.userId !== userId) return res.status(403).json({ message: "Forbidden" });
    await storage.deleteChatbotQa(qaId);
    res.json({ ok: true });
  });

  // Bulk include/exclude/delete (e.g. "exclude all sensitive", "include all Pricing")
  app.post("/api/chatbots/:id/qas/bulk", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const id = parseInt(req.params.id);
      const widget = await storage.getChatbotWidgetById(id);
      if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });

      const { action, topic, sensitive } = req.body || {};
      const filter: any = {};
      if (typeof topic === "string" && topic) filter.topic = topic;
      if (typeof sensitive === "boolean") filter.sensitive = sensitive;

      let count = 0;
      if (action === "include") count = await storage.bulkUpdateChatbotQas(widget.id, filter, { included: true });
      else if (action === "exclude") count = await storage.bulkUpdateChatbotQas(widget.id, filter, { included: false });
      else if (action === "delete") count = await storage.bulkDeleteChatbotQas(widget.id, filter);
      else return res.status(400).json({ message: "action must be include | exclude | delete" });

      res.json({ ok: true, affected: count });
    } catch (e: any) {
      res.status(500).json({ message: e.message || "Bulk action failed" });
    }
  });

  // Verify chatbot script is installed on the website
  app.post("/api/chatbots/:id/verify", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const id = parseInt(req.params.id);
      const widget = await storage.getChatbotWidgetById(id);
      if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
      if (!widget.websiteUrl) return res.status(400).json({ verified: false, message: "No website URL set for this chatbot. Add one in Settings first." });

      const target = widget.websiteUrl.startsWith("http") ? widget.websiteUrl : `https://${widget.websiteUrl}`;
      let html = "";
      try {
        html = (await fetchPublicPage(target)).html;
      } catch (fetchErr: any) {
        return res.json(await saveChatbotInstallation(id, widget.websiteUrl, {
          verified: false, code: "UNREACHABLE",
          message: "The website could not be reached. It may be offline or blocking the installation check.",
        }));
      }

      return res.json(await saveChatbotInstallation(id, widget.websiteUrl, verifyWidgetHtml(html, target, widget.apiKey)));
    } catch (e: any) {
      console.error("[chatbot-verify] verification failed");
      res.status(500).json({ verified: false, message: "Installation check unavailable. Please retry." });
    }
  });

  app.patch("/api/chatbots/:id", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      if (!userId) return res.status(401).json({ message: "Not authenticated" });
      const id = parseInt(req.params.id);
      const widget = await storage.getChatbotWidgetById(id);
      if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
      if (Object.prototype.hasOwnProperty.call(req.body || {}, "knowledgeBase")) {
        return res.status(400).json({ message: "Save knowledge through the private knowledge folder to keep the saved file and chatbot in sync." });
      }
      const allowedFields = ["name", "websiteUrl", "widgetTitle", "greeting", "placeholder", "primaryColor", "showBranding", "whiteLabelName", "isActive"];
      const data: any = {};
      for (const field of allowedFields) if (Object.prototype.hasOwnProperty.call(req.body || {}, field)) data[field] = req.body[field];
      const updated = await storage.updateChatbotWidget(id, data);
      res.json(updated);
    } catch (e: any) { res.status(500).json({ message: e.message }); }
  });

  app.delete("/api/chatbots/:id", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });
    const id = parseInt(req.params.id);
    const widget = await storage.getChatbotWidgetById(id);
    if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
    try {
      await deleteKnowledgeFolder(userId, id);
      await storage.deleteChatbotWidget(id);
      res.json({ success: true });
    } catch { res.status(503).json({ message: "Could not finish deleting the chatbot and its private folder. Please retry." }); }
  });

  app.get("/api/chatbots/:id/conversations", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    if (!userId) return res.status(401).json({ message: "Not authenticated" });
    const id = parseInt(req.params.id);
    const widget = await storage.getChatbotWidgetById(id);
    if (!widget || widget.userId !== userId) return res.status(404).json({ message: "Not found" });
    const convos = await storage.getWidgetConversations(id);
    res.json(convos.map(c => ({ ...c, messages: JSON.parse(c.messages) })));
  });

  // Serve the embeddable widget.js script
  app.get("/widget.js", async (req, res) => {
    const { key } = req.query;
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Content-Type", "application/javascript");
    const apiBase = "https://afroaigroup.com";

    let widgetSettings: { color: string; title: string; greeting: string; showBranding: boolean; whiteLabelName: string | null } = {
      color: "#D4A017",
      title: "AI Assistant",
      greeting: "Hi! How can I help you today?",
      showBranding: true,
      whiteLabelName: null,
    };
    if (key && typeof key === "string") {
      try {
        const w = await storage.getChatbotWidgetByApiKey(key);
        if (w) {
          widgetSettings.color = w.primaryColor || "#D4A017";
          widgetSettings.title = w.widgetTitle || "AI Assistant";
          widgetSettings.greeting = w.greeting || "Hi! How can I help you today?";
          widgetSettings.showBranding = w.showBranding !== false;
          widgetSettings.whiteLabelName = w.whiteLabelName || null;
        }
      } catch (_) {}
    }

    const brandingHtml = widgetSettings.showBranding
      ? `<a href="https://afroaigroup.com" target="_blank" style="display:block;text-align:center;padding:6px;font-size:11px;color:#666;text-decoration:none;border-top:1px solid #333;">Powered by <strong style="color:#D4A017;">Afro AI</strong></a>`
      : "";

    const script = `
(function() {
  var key = ${JSON.stringify(typeof key === "string" ? key : "")};
  if (!key) {
    var legacyKey = document.currentScript && document.currentScript.getAttribute("data-key");
    if (legacyKey) {
      var configuredScript = document.createElement("script");
      configuredScript.src = "${apiBase}/widget.js?key=" + encodeURIComponent(legacyKey);
      configuredScript.async = true;
      document.head.appendChild(configuredScript);
    }
    return;
  }
  if (!key) return console.error("Afro AI Widget: missing key");
  var sessionId = sessionStorage.getItem("afroai_sid_" + key);
  if (!sessionId) { sessionId = "s_" + Math.random().toString(36).slice(2) + Date.now(); sessionStorage.setItem("afroai_sid_" + key, sessionId); }
  var history = [];
  var color = "${widgetSettings.color}";
  var title = "${widgetSettings.title}";

  function init() {

  var style = document.createElement("style");
  style.textContent = ".afroai-btn{position:fixed;bottom:24px;right:24px;width:56px;height:56px;border-radius:50%;background:" + color + ";border:none;cursor:pointer;box-shadow:0 4px 20px rgba(0,0,0,0.3);z-index:999999;display:flex;align-items:center;justify-content:center;transition:transform 0.2s}.afroai-btn:hover{transform:scale(1.1)}.afroai-win{position:fixed;bottom:92px;right:24px;width:360px;max-width:calc(100vw - 48px);height:500px;border-radius:16px;background:#1a1a2e;box-shadow:0 8px 40px rgba(0,0,0,0.4);z-index:999999;display:none;flex-direction:column;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}.afroai-win.open{display:flex}.afroai-head{background:" + color + ";padding:14px 16px;display:flex;align-items:center;justify-content:space-between}.afroai-head span{color:#000;font-weight:700;font-size:15px}.afroai-close{background:none;border:none;cursor:pointer;color:#000;font-size:20px;line-height:1}.afroai-msgs{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px}.afroai-msg{max-width:80%;padding:10px 14px;border-radius:12px;font-size:14px;line-height:1.5}.afroai-msg.user{background:" + color + ";color:#000;align-self:flex-end;border-bottom-right-radius:4px}.afroai-msg.bot{background:#2a2a4a;color:#eee;align-self:flex-start;border-bottom-left-radius:4px}.afroai-foot{padding:12px;border-top:1px solid #333;display:flex;gap:8px}.afroai-input{flex:1;background:#2a2a4a;border:1px solid #444;border-radius:8px;padding:10px 12px;color:#eee;font-size:14px;outline:none}.afroai-input:focus{border-color:" + color + "}.afroai-send{background:" + color + ";border:none;border-radius:8px;padding:10px 14px;cursor:pointer;font-weight:700;color:#000;font-size:14px}.afroai-typing{display:flex;gap:4px;padding:8px 14px}.afroai-dot{width:8px;height:8px;border-radius:50%;background:#888;animation:afroai-bounce 1.2s infinite}.afroai-dot:nth-child(2){animation-delay:.2s}.afroai-dot:nth-child(3){animation-delay:.4s}@keyframes afroai-bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-8px)}}";
  document.head.appendChild(style);

  var btn = document.createElement("button");
  btn.className = "afroai-btn";
  btn.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="white"><path d="M12 2C6.477 2 2 6.477 2 12c0 1.89.525 3.66 1.438 5.168L2 22l4.832-1.438A9.96 9.96 0 0012 22c5.523 0 10-4.477 10-10S17.523 2 12 2zm0 18a8 8 0 01-4.076-1.11l-.292-.174-3.023.899.899-3.023-.174-.292A8 8 0 1112 20z"/></svg>';
  document.body.appendChild(btn);

  var win = document.createElement("div");
  win.className = "afroai-win";
  win.innerHTML = '<div class="afroai-head"><span>' + title + '</span><button class="afroai-close">✕</button></div><div class="afroai-msgs" id="afroai-msgs"></div><div class="afroai-foot"><input class="afroai-input" id="afroai-input" placeholder="Type your message..." /><button class="afroai-send" id="afroai-send">Send</button></div>${brandingHtml}';
  document.body.appendChild(win);

  var msgsEl = document.getElementById("afroai-msgs");
  var inputEl = document.getElementById("afroai-input");
  var sendEl = document.getElementById("afroai-send");

  function addMsg(role, text) {
    var div = document.createElement("div");
    div.className = "afroai-msg " + role;
    div.textContent = text;
    msgsEl.appendChild(div);
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  function showTyping() {
    var div = document.createElement("div");
    div.className = "afroai-msg bot afroai-typing";
    div.innerHTML = '<div class="afroai-dot"></div><div class="afroai-dot"></div><div class="afroai-dot"></div>';
    div.id = "afroai-typing";
    msgsEl.appendChild(div);
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  function hideTyping() { var t = document.getElementById("afroai-typing"); if (t) t.remove(); }

  function sendMsg() {
    var msg = inputEl.value.trim();
    if (!msg) return;
    inputEl.value = "";
    addMsg("user", msg);
    showTyping();
    sendEl.disabled = true;
    fetch("${apiBase}/api/v1/widget-chat/" + key, {
      method: "POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({ message: msg, sessionId: sessionId, history: history })
    }).then(function(r) { return r.json(); }).then(function(d) {
      hideTyping();
      history.push({role:"user",content:msg},{role:"assistant",content:d.reply});
      addMsg("bot", d.reply || "Sorry, something went wrong.");
    }).catch(function() {
      hideTyping();
      addMsg("bot", "Connection error. Please try again.");
    }).finally(function() { sendEl.disabled = false; });
  }

  btn.addEventListener("click", function() { win.classList.toggle("open"); if (win.classList.contains("open") && msgsEl.children.length === 0) addMsg("bot", "${widgetSettings.greeting}"); });
  win.querySelector(".afroai-close").addEventListener("click", function() { win.classList.remove("open"); });
  sendEl.addEventListener("click", sendMsg);
  inputEl.addEventListener("keydown", function(e) { if (e.key === "Enter") sendMsg(); });
  } // end init()

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
`;
    res.send(script);
  });

  // ===================== AFRO AI EMAIL API =====================

  const sesClient = new SESClient({
    region: (process.env.AWS_REGION || "us-east-1").toLowerCase(),
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    },
  });

  function generatePublicKey(): string {
    return "afro_live_" + crypto.randomBytes(20).toString("hex");
  }

  function generateSecretKey(): string {
    return "sk_live_" + crypto.randomBytes(32).toString("hex");
  }
  registerIntegrationProjectRoutes(app, isAuthenticated, emailApiSend);

  // List API keys
  app.get("/api/email-api/keys", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const keys = await db.select().from(emailApiKeys).where(dbEq(emailApiKeys.userId, userId)).orderBy(dbDesc(emailApiKeys.createdAt));
    const owner = await storage.getUser(userId);
    // Never return the hash
    res.json(keys.map(k => presentEmailApiKey(k, owner?.email)));
  });

  // Create a new API key
  app.post("/api/email-api/keys", isAuthenticated, integrationHandler(async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const { name, projectId } = req.body;
    const owner = await storage.getUser(userId);
    const project = projectId != null ? await ownedEmailProject(userId,projectId) : await legacyEmailProject(userId);
    res.setHeader("Cache-Control","no-store");
    res.json(await createProjectEmailKey(userId,owner?.email,project.id,name));
  }));

  // Delete an API key
  app.delete("/api/email-api/keys/:id", isAuthenticated, integrationHandler(async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    res.json(await revokeProjectEmailKey(userId,req.params.id));
  }));

  // Toggle API key active status
  app.patch("/api/email-api/keys/:id/toggle", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const [key] = await db.select().from(emailApiKeys).where(dbAnd(dbEq(emailApiKeys.id, parseInt(req.params.id)), dbEq(emailApiKeys.userId, userId)));
    if (!key) return res.status(404).json({ error: "Key not found" });
    const [updated] = await db.update(emailApiKeys).set({ isActive: !key.isActive }).where(dbAnd(
      dbEq(emailApiKeys.id, key.id),
      sql`EXISTS (SELECT 1 FROM email_key_state s WHERE s.key_id=${key.id} AND s.revoked_at IS NULL)`,
    )).returning();
    if (!updated) return res.status(409).json({error:"A revoked key cannot be re-enabled"});
    const owner = await storage.getUser(userId);
    res.json(presentEmailApiKey(updated, owner?.email));
  });

  // List verified domains
  app.get("/api/email-api/domains", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const domains = await db.select().from(emailApiDomains).where(dbEq(emailApiDomains.userId, userId)).orderBy(dbDesc(emailApiDomains.createdAt));
    res.json(domains);
  });

  // Add a domain for verification. Routes through whichever provider is
  // currently active (Resend by default, falls back to SES). Either way we
  // store provider-specific identifiers so /verify and DELETE know who to
  // talk to even after the active provider is later flipped.
  app.post("/api/email-api/domains", isAuthenticated, integrationHandler(async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    let domain: string;
    try { domain = normalizeSendingDomain(req.body?.domain); }
    catch (error) { return res.status(400).json({ error: (error as Error).message }); }
    const project = req.body.projectId != null ? await ownedEmailProject(userId,req.body.projectId) : await legacyEmailProject(userId);

    // Repeated submissions of the same owned domain should not register another
    // upstream identity. Never reuse a different user's provider identity.
    const [ownedDomain] = await db.select().from(emailApiDomains).where(dbAnd(dbEq(emailApiDomains.userId, userId), dbEq(emailApiDomains.domain, domain)));
    if (ownedDomain) {
      await linkEmailProjectDomain(userId,project.id,ownedDomain.id);
      return res.json(ownedDomain);
    }

    const { activeEmailProvider } = await import("./email-provider");
    const provider = activeEmailProvider();

    // Customer domains stay on Resend while only platform mail is self-hosted.
    if (provider === "smtp" && !process.env.RESEND_API_KEY) {
      return res.status(503).json({ code: "EMAIL_PROVIDER_CONFIGURATION", error: "Adding custom sending domains is not available yet. Contact Afro AI support." });
    }
    if (provider === "resend" || provider === "smtp") {
      try {
        const { createResendDomain, formatRecordsForUi } = await import("./resend-domains");
        const region = process.env.RESEND_REGION || "us-east-1";
        const created = await createResendDomain(domain, region);
        const recs = formatRecordsForUi(created.records);
        const row = await storeProjectEmailDomain(userId,project.id,{
          domain,
          status: created.status === "verified" ? "verified" : "pending",
          dkimToken: recs.dkimText,
          spfRecord: recs.spfText,
          dmarcRecord: recs.dmarcText,
          provider: "resend",
          resendDomainId: created.id,
        });
        return res.json(row);
      } catch (e: any) {
        console.error("[EmailAPI] Resend domain create error:", e?.message || e);
        const failure = emailDomainError(e);
        if (failure.code === "EMAIL_DOMAIN_CAPACITY" && isFounderEmail(req.user?.claims?.email)) {
          return res.status(failure.status).json({
            code: failure.code,
            error: "Your founder account has full Afro AI access. The connected Resend team has reached its sending-domain limit. Increase that team's capacity in Resend settings; changing your Afro AI plan will not fix this. Existing verified domains and client data are unchanged.",
            operatorUrl: "https://resend.com/settings/usage",
          });
        }
        return res.status(failure.status).json({ error: failure.error, code: failure.code });
      }
    }

    // SES fallback (legacy / when EMAIL_PROVIDER=ses)
    let dkimToken = "";
    let spfRecord = `v=spf1 include:amazonses.com ~all`;
    let dmarcRecord = `v=DMARC1; p=quarantine; rua=mailto:dmarc@${domain}`;
    try {
      const dkimRes = await sesClient.send(new VerifyDomainDkimCommand({ Domain: domain }));
      dkimToken = (dkimRes.DkimTokens || []).map(t => `${t}._domainkey.${domain} → ${t}.dkim.amazonses.com`).join("\n");
    } catch (e: any) {
      console.error("[EmailAPI] DKIM error:", e.message);
      const failure = emailDomainError(e);
      return res.status(failure.status).json({ error: failure.error, code: failure.code });
    }
    const created = await storeProjectEmailDomain(userId,project.id,{
      domain,
      status: "pending",
      dkimToken,
      spfRecord,
      dmarcRecord,
      provider: "ses",
    });
    res.json(created);
  }));

  // Check domain verification status. Asks whichever provider this row was
  // registered with (provider column), not the currently-active one — so
  // a domain added on Resend keeps being checked on Resend even after a
  // later flip to SES.
  app.post("/api/email-api/domains/:id/verify", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const [domainRecord] = await db.select().from(emailApiDomains).where(dbAnd(dbEq(emailApiDomains.id, parseInt(req.params.id)), dbEq(emailApiDomains.userId, userId)));
    if (!domainRecord) return res.status(404).json({ error: "Domain not found" });

    if (domainRecord.provider === "resend" && domainRecord.resendDomainId) {
      try {
        const { verifyResendDomain, getResendDomain } = await import("./resend-domains");
        // Trigger a re-check, then read back the current status.
        await verifyResendDomain(domainRecord.resendDomainId);
        const fresh = await getResendDomain(domainRecord.resendDomainId);
        const isVerified = fresh.status === "verified";
        await db.update(emailApiDomains).set({
          status: isVerified ? "verified" : "pending",
          verifiedAt: isVerified ? new Date() : null,
        }).where(dbEq(emailApiDomains.id, domainRecord.id));
        return res.json({ status: isVerified ? "verified" : "pending", providerStatus: fresh.status });
      } catch (e: any) {
        return res.status(503).json({ error: "The email provider could not check DNS verification. The domain has not been marked verified. Try again later.", code: "EMAIL_VERIFICATION_UNAVAILABLE" });
      }
    }

    try {
      const verifyRes = await sesClient.send(new GetIdentityVerificationAttributesCommand({ Identities: [domainRecord.domain] }));
      const attr = verifyRes.VerificationAttributes?.[domainRecord.domain];
      const isVerified = attr?.VerificationStatus === "Success";
      await db.update(emailApiDomains).set({
        status: isVerified ? "verified" : "pending",
        verifiedAt: isVerified ? new Date() : null,
      }).where(dbEq(emailApiDomains.id, domainRecord.id));
      res.json({ status: isVerified ? "verified" : "pending" });
    } catch (e: any) {
      res.status(503).json({ error: "The email provider could not check DNS verification. The domain has not been marked verified. Try again later.", code: "EMAIL_VERIFICATION_UNAVAILABLE" });
    }
  });

  // Delete a domain — also remove from the upstream provider so it doesn't
  // linger on Resend's account forever.
  app.delete("/api/email-api/domains/:id", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const [row] = await db.select().from(emailApiDomains).where(dbAnd(dbEq(emailApiDomains.id, parseInt(req.params.id)), dbEq(emailApiDomains.userId, userId)));
    if (!row) return res.status(404).json({error:"Domain not found"});
    const shared = await pool.query(`SELECT 1 FROM email_project_domains d JOIN email_projects p ON p.id=d.project_id
      WHERE d.domain_id=$1 AND NOT p.legacy LIMIT 1`,[row.id]);
    if (shared.rowCount) return res.status(409).json({error:"This domain is used by an email project. Remove its project associations before deleting the provider identity."});
    if (row?.provider === "resend" && row.resendDomainId) {
      try {
        const { deleteResendDomain } = await import("./resend-domains");
        await deleteResendDomain(row.resendDomainId);
      } catch (e: any) {
        // Don't block deletion of our own row if Resend cleanup fails — log only.
        console.warn("[EmailAPI] Resend domain delete failed:", e?.message || e);
      }
    }
    await db.delete(emailApiDomains).where(dbAnd(dbEq(emailApiDomains.id, parseInt(req.params.id)), dbEq(emailApiDomains.userId, userId)));
    res.json({ success: true });
  });

  // Send email (public endpoint — authenticated via API key)
  async function emailApiSend(req:any, res:any, ownerTestKey?:any) {
    res.setHeader("Cache-Control","private, no-store");
    const authHeader = req.headers.authorization || "";
    const token = authHeader.replace("Bearer ", "").replace("Basic ", "");

    if (!token && !ownerTestKey) return res.status(401).json({ error: "No API key provided" });

    // Find key by public key prefix match, then verify secret
    const apiKey = ownerTestKey || await resolveEmailKey(token);

    if (!apiKey || !apiKey.isActive) return res.status(401).json({ error: "Invalid or inactive API key" });
    const quota = await emailKeyAccess(apiKey.id);
    // Resolve the key's actual owner, not a caller-supplied email or plan.
    const emailKeyOwner = await storage.getUser(apiKey.userId);
    if (!emailKeyOwner) return res.status(401).json({ error: "API key owner account not found" });
    // Public keys remain limited: exposing one must never confer founder privileges.
    const founderSecretAccess = (Boolean(ownerTestKey) || token.startsWith("sk_live_")) && isFounderEmail(emailKeyOwner.email);
    // Fast rejection for new over-quota requests. Replays must still reach the
    // reservation ledger so a successful prior request remains retrievable.
    if (!req.headers["idempotency-key"] && !founderSecretAccess && quota.used>=quota.quotaLimit)
      return res.status(429).json({error:"Monthly email limit reached"});

    const { from, to, subject, html, text } = req.body;
    if (!from || !to || !subject || (!html && !text)) {
      return res.status(400).json({ error: "from, to, subject, and html or text are required" });
    }

    // Verify the From-address domain belongs to a domain this user has verified.
    // Extract domain from "Name <user@domain.com>" or plain "user@domain.com".
    const fromAddrMatch = String(from).match(/<([^>]+)>|([^\s<>]+@[^\s<>]+)/);
    const fromAddr = (fromAddrMatch?.[1] || fromAddrMatch?.[2] || "").trim().toLowerCase();
    const fromDomain = fromAddr.split("@")[1];
    if (!fromDomain) {
      return res.status(400).json({ error: "Invalid from address — must be a valid email" });
    }
    const [verifiedDomain] = await db.select().from(emailApiDomains).where(dbAnd(
      dbEq(emailApiDomains.userId, apiKey.userId),
      dbEq(emailApiDomains.domain, fromDomain),
      dbEq(emailApiDomains.status, "verified"),
    ));
    if (!verifiedDomain) {
      return res.status(403).json({
        error: `Domain "${fromDomain}" is not verified on your account. Add and verify it at /email-api before sending.`,
      });
    }

    if (!await emailProjectAllowsDomain(quota.projectId,apiKey.userId,verifiedDomain.id)) {
      return res.status(403).json({error:"This sending domain is not linked to this key's project"});
    }
    // Filter out suppressed recipients (hard bounces and complaints) before hitting SES.
    // Sending to known-bad addresses is the fastest way to wreck your sender reputation.
    const recipientsRaw = Array.isArray(to) ? to : [to];
    if (!recipientsRaw.length || recipientsRaw.length>50 || recipientsRaw.some((r:any)=>typeof r!=="string" || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(r))) {
      return res.status(400).json({error:"Provide between 1 and 50 valid recipient email addresses",code:"EMAIL_RECIPIENTS_INVALID"});
    }
    const allowed: string[] = [];
    const suppressedSkipped: string[] = [];
    for (const r of recipientsRaw) {
      if (await isSuppressed(r)) suppressedSkipped.push(r); else allowed.push(r);
    }
    if (allowed.length === 0) {
      // Log the skip so the user can see it in their dashboard
      await db.insert(emailApiLogs).values({
        userId: apiKey.userId,
        apiKeyId: apiKey.id,
        fromAddress: from,
        toAddress: recipientsRaw.join(", "),
        subject,
        status: "failed",
        error: `All recipients are on the suppression list: ${suppressedSkipped.join(", ")}`,
      });
      return res.status(400).json({ error: "All recipients are on the suppression list", suppressed: suppressedSkipped });
    }

    const suppliedId = req.headers["idempotency-key"];
    if (suppliedId && (typeof suppliedId!=="string" || !/^[a-zA-Z0-9_.:-]{8,128}$/.test(suppliedId))) {
      return res.status(400).json({error:"Idempotency-Key must be 8–128 letters, numbers, dots, colons, underscores or hyphens"});
    }
    const request = await reserveEmailSend({
      userId:apiKey.userId,keyId:apiKey.id,projectId:quota.projectId,quotaKeyId:quota.quotaKeyId,
      idempotencyKey:suppliedId || crypto.randomUUID(),payloadHash:emailPayloadHash({from,to:recipientsRaw,subject,html:html||null,text:text||null}),
      recipientCount:allowed.length,exempt:founderSecretAccess,
    });
    if (request.replayed) {
      if (request.status==="rejected") return res.status(409).json({error:"This request was rejected. Correct the cause and start a new request with a new Idempotency-Key.",code:request.errorCode,requestId:request.id});
      return res.status(request.status==="accepted"?200:202).json({success:true,accepted:request.status==="accepted",
        outcome:request.status==="accepted"?"accepted":"uncertain",messageId:request.messageId,requestId:request.id,replayed:true});
    }
    let messageId: string;
    try {
      const result = await sendProjectEmail({ from, to: allowed, subject, html, text, idempotencyKey:`email-api/${request.id}` });
      messageId = result.messageId;
    } catch (error:any) {
      // Unknown transport outcomes keep their reservation; never retry blindly.
      const uncertain=error.uncertain!==false;
      const code=error.code || "EMAIL_OUTCOME_UNKNOWN";
      await settleEmailSend(request.id,apiKey.userId,uncertain?"uncertain":"rejected",undefined,code).catch(()=>{});
      if (uncertain) return res.status(202).json({success:true,accepted:false,outcome:"uncertain",requestId:request.id,
        message:"Delivery submission is uncertain. Reuse the same Idempotency-Key to check without sending again."});
      return res.status(503).json({error:error.message,code,requestId:request.id});
    }

    try {
      await settleEmailSend(request.id,apiKey.userId,"accepted",messageId);
      // Log & increment counter
      await db.insert(emailApiLogs).values({
        userId: apiKey.userId,
        apiKeyId: apiKey.id,
        fromAddress: from,
        toAddress: allowed.join(", "),
        subject,
        status: "sent",
        messageId,
      });
      await pool.query(`UPDATE email_api_logs l SET status=e.status
        FROM email_provider_events e WHERE l.message_id=e.message_id AND l.message_id=$1 AND l.user_id=$2`,
        [messageId,apiKey.userId]);

      await db.update(emailApiKeys).set({
        emailsSentMonth: sql`COALESCE((SELECT used FROM email_quota_periods WHERE quota_key_id=${quota.quotaKeyId} AND period=date_trunc('month',now() AT TIME ZONE 'UTC')::date),0)`,
        lastUsedAt: new Date(),
      }).where(dbEq(emailApiKeys.id, quota.quotaKeyId));
      if (quota.quotaKeyId!==apiKey.id) await db.update(emailApiKeys).set({lastUsedAt:new Date()}).where(dbEq(emailApiKeys.id,apiKey.id));

      res.json({ success: true, accepted:true,outcome:"accepted",messageId,requestId:request.id,suppressed: suppressedSkipped });
    } catch (e: any) {
      // The provider already accepted this email. A local bookkeeping failure
      // must never be reported as a rejected send or release its allowance.
      console.error("[EmailAPI] Accepted message bookkeeping incomplete",{requestId:request.id});
      res.status(202).json({success:true,accepted:true,outcome:"accepted",messageId,requestId:request.id,
        message:"Provider accepted the message; activity-log synchronization is pending. Do not send it again."});
    }
  }
  const emailSendLimiter=rateLimit({windowMs:60_000,max:60,standardHeaders:true,legacyHeaders:false,
    message:{error:"Email request rate limit reached. No automatic retry was made.",code:"EMAIL_RATE_LIMIT"}});
  app.post("/api/email-api/send",emailSendLimiter,integrationHandler(emailApiSend));

  // ─────────── SES bounce/complaint webhook (SNS notifications) ───────────
  // Configure your SES Configuration Set to publish Bounce, Complaint, and
  // Delivery events to an SNS topic, then point that topic's HTTPS subscription at:
  //   https://afroaigroup.com/api/ses/sns
  // We auto-confirm the subscription handshake and verify every signature.
  // Resend webhooks (Svix-signed). Wire BEFORE the SES route so they don't
  // share the same body parser instance. Raw text needed for HMAC.
  app.post("/api/resend/webhook", express.text({ type: "*/*", limit: "256kb" }), async (req, res) => {
    try {
      const { verifySvix, handleResendEvent } = await import("./resend-webhook");
      const secret = process.env.RESEND_WEBHOOK_SECRET;
      if (!secret) return res.status(503).json({ error: "RESEND_WEBHOOK_SECRET not configured" });
      // express.json (registered globally in server/index.ts) consumes the
      // body before this route's express.text() parser ever runs, so we
      // must pull the raw bytes from the verify-hook buffer it stashed on
      // req.rawBody. Falling back to a JSON.stringify of the parsed body
      // would change byte ordering and break the HMAC.
      const rawBuf = (req as any).rawBody as Buffer | undefined;
      const raw = rawBuf
        ? rawBuf.toString("utf8")
        : (typeof req.body === "string" ? req.body : "");
      if (!raw) return res.status(400).json({ error: "Empty body" });
      const headers = {
        id: String(req.headers["svix-id"] || ""),
        timestamp: String(req.headers["svix-timestamp"] || ""),
        signature: String(req.headers["svix-signature"] || ""),
      };
      if (!headers.id || !headers.timestamp || !headers.signature) {
        return res.status(400).json({ error: "Missing Svix headers" });
      }
      if (!verifySvix(raw, headers, secret)) {
        return res.status(403).json({ error: "Invalid signature" });
      }
      const evt = JSON.parse(raw);
      const result = await handleResendEvent(evt);
      return res.status(200).json(result);
    } catch (e: any) {
      console.error("[resend-webhook] failed:", e?.message || e);
      return res.status(500).json({ error: "Webhook processing failed" });
    }
  });

  app.post("/api/ses/sns", express.text({ type: "*/*", limit: "256kb" }), async (req, res) => {
    try {
      const result = await handleSnsRequest(typeof req.body === "string" ? req.body : "");
      res.status(result.status).json(result.body);
    } catch (e: any) {
      console.error("[ses-webhook] Handler error:", e?.message || e);
      res.status(500).json({ error: "Webhook handler error" });
    }
  });

  // ─────────── Suppression list management ───────────

  // List the current user's suppressed addresses (filtered to those they sent to).
  // We split the comma-separated to_address column into an array and exact-match
  // each entry, so "bob@gmail.com" never matches "rob@gmail.com".
  app.get("/api/email-api/suppressions", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const result: any = await db.execute(dbSql`
      SELECT s.* FROM email_suppressions s
      WHERE EXISTS (
        SELECT 1 FROM email_api_logs l
        WHERE l.user_id = ${userId}
          AND s.email = ANY(
            SELECT trim(lower(addr))
            FROM unnest(string_to_array(l.to_address, ',')) AS addr
          )
      )
      ORDER BY s.created_at DESC
      LIMIT 500
    `);
    res.json(result?.rows ?? result ?? []);
  });

  // Founder-only: list everything
  app.get("/api/admin/email-suppressions", isFounder, async (_req, res) => {
    const rows = await db.select().from(emailSuppressions).orderBy(dbDesc(emailSuppressions.createdAt)).limit(1000);
    res.json(rows);
  });

  // Founder-only: manually add a suppression
  app.post("/api/admin/email-suppressions", isFounder, async (req, res) => {
    const { email, notes } = req.body || {};
    if (!email || typeof email !== "string") return res.status(400).json({ error: "email required" });
    await addSuppression({ email, reason: "manual", source: "manual", notes });
    res.json({ success: true });
  });

  // Founder-only: remove a suppression (use sparingly — only when you know the address is good now)
  app.delete<{ email: string }>("/api/admin/email-suppressions/:email", isFounder, async (req, res) => {
    await removeSuppression(req.params.email);
    res.json({ success: true });
  });

  // Founder-only: reputation snapshot (sent / delivered / bounce rate / complaint rate)
  app.get("/api/admin/email-reputation", isFounder, async (_req, res) => {
    try {
      const stats = await getReputationStats();
      res.json(stats);
    } catch (e: any) {
      res.status(500).json({ error: e?.message || "Failed to compute stats" });
    }
  });

  // Public demo: send a test email from the landing page playground.
  // Rate-limited per IP, per recipient, and globally. Uses EMAIL_API_DEMO_FROM as the verified sender.
  const demoIpCooldown = new Map<string, number>();
  const demoEmailCooldown = new Map<string, number>();
  let demoGlobalCount = { day: new Date().toISOString().slice(0, 10), count: 0 };
  const DEMO_GLOBAL_DAILY_CAP = 200;
  app.post("/api/email-api/demo-send", async (req, res) => {
    try {
      // Use the leftmost X-Forwarded-For only as a soft signal; combine with socket IP.
      const xff = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim();
      const socketIp = req.socket.remoteAddress || "unknown";
      const ipKey = `${xff || ""}|${socketIp}`;
      const now = Date.now();
      const IP_COOLDOWN_MS = 10 * 60 * 1000;        // 1 send per ~IP per 10 min
      const EMAIL_COOLDOWN_MS = 60 * 60 * 1000;     // 1 send per recipient per hour

      const lastIp = demoIpCooldown.get(ipKey) || 0;
      if (now - lastIp < IP_COOLDOWN_MS) {
        const wait = Math.ceil((IP_COOLDOWN_MS - (now - lastIp)) / 1000);
        return res.status(429).json({ error: `Please wait ${wait}s before sending another test email.` });
      }

      const { to } = req.body || {};
      if (!to || typeof to !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 254) {
        return res.status(400).json({ error: "Please provide a valid email address." });
      }
      const toKey = to.toLowerCase();

      const lastEmail = demoEmailCooldown.get(toKey) || 0;
      if (now - lastEmail < EMAIL_COOLDOWN_MS) {
        return res.status(429).json({ error: "A test email was already sent to this address recently. Please try again later." });
      }

      if (await isSuppressed(to)) {
        return res.status(400).json({ error: "This address is on our suppression list (previous bounce or complaint) and cannot receive mail." });
      }

      // Global daily cap (resets each UTC day)
      const today = new Date().toISOString().slice(0, 10);
      if (demoGlobalCount.day !== today) demoGlobalCount = { day: today, count: 0 };
      if (demoGlobalCount.count >= DEMO_GLOBAL_DAILY_CAP) {
        return res.status(429).json({ error: "Daily demo limit reached. Please try again tomorrow." });
      }

      const from = process.env.EMAIL_API_DEMO_FROM;
      if (!from) {
        return res.status(503).json({ error: "Demo sender is not configured yet. Please try again later." });
      }

      const subject = "Hello from Afro AI Email API";
      const html = `
        <div style="font-family: -apple-system, Segoe UI, Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; background:#0b0b0c; color:#fff; border-radius: 12px;">
          <h2 style="color:#f5b400; margin: 0 0 12px;">It works! 🎉</h2>
          <p style="line-height:1.6; color:#e5e5e5;">This test email was sent from the Afro AI Email API landing page playground.</p>
          <p style="line-height:1.6; color:#e5e5e5;">In production, you'd send emails like this from your own domain with one API call:</p>
          <pre style="background:#18181b; border:1px solid #27272a; padding:12px; border-radius:8px; color:#a7f3d0; font-size:12px; overflow:auto;">POST https://api.afroaigroup.com/v1/email/send
Authorization: Bearer YOUR_API_KEY</pre>
          <p style="margin-top:20px;">
            <a href="https://afroaigroup.com/email-api" style="background:#f5b400; color:#000; padding:10px 18px; border-radius:8px; text-decoration:none; font-weight:600;">Start sending free →</a>
          </p>
          <p style="font-size:11px; color:#71717a; margin-top:24px;">Sent by Afro AI Email API · KEYO TECHNOLOGIES</p>
        </div>`;
      const text = "It works! This test email was sent from the Afro AI Email API. Visit https://afroaigroup.com/email-api to start sending.";

      const { sendEmail } = await import("./email-provider");
      await sendEmail({ from, to, subject, html, text });

      demoIpCooldown.set(ipKey, now);
      demoEmailCooldown.set(toKey, now);
      demoGlobalCount.count += 1;
      res.json({ success: true });
    } catch (e: any) {
      console.error("[email-api/demo-send]", e?.message || e);
      res.status(500).json({ error: "We couldn't send the test email right now. Please try again later." });
    }
  });

  // Get email send logs
  app.get("/api/email-api/logs", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const logs = await db.select().from(emailApiLogs).where(dbEq(emailApiLogs.userId, userId)).orderBy(dbDesc(emailApiLogs.sentAt)).limit(100);
    res.json(logs);
  });

  // Get dashboard stats
  app.get("/api/email-api/stats", isAuthenticated, async (req: any, res) => {
    const userId = req.user?.claims?.sub || req.user?.claims?.id;
    const keys = await db.select().from(emailApiKeys).where(dbEq(emailApiKeys.userId, userId));
    const domains = await db.select().from(emailApiDomains).where(dbEq(emailApiDomains.userId, userId));
    const logs = await db.select().from(emailApiLogs).where(dbEq(emailApiLogs.userId, userId));

    const totalSent = logs.filter(l => l.status === "sent").length;
    const totalFailed = logs.filter(l => l.status === "failed").length;
    const totalKeys = keys.length;
    const verifiedDomains = domains.filter(d => d.status === "verified").length;

    const owner = await storage.getUser(userId);
    const { activeEmailProvider } = await import("./email-provider");
    res.json({ totalSent, totalFailed, totalKeys, verifiedDomains, emailsSentThisMonth: keys.reduce((s, k) => s + k.emailsSentMonth, 0), founderAccess:isFounderEmail(owner?.email), emailProvider:activeEmailProvider() });
  });

  // ============================================================
  // TEAM MANAGEMENT (founder-only)
  // ============================================================
  // Separate multer instance — accepts photos AND PDFs (for ID docs).
  const teamUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }, // 5 MB per file
    fileFilter: (_req, file, cb) => {
      const ok = /^(image\/(png|jpe?g|webp)|application\/pdf)$/i.test(file.mimetype);
      ok ? cb(null, true) : cb(new Error("Only JPG, PNG, WEBP photos or PDF documents are allowed"));
    },
  });

  const { TEAM_ROLE_VALUES, TEAM_TIER_VALUES, COUNTRY_CODES, isManagerRole, canViewConfidentialDocs } = await import("@shared/team-constants");
  const { insertTeamMemberSchema } = await import("@shared/schema");

  // List team members (optionally filter by country)
  app.get("/api/admin/team", isFounder, async (req: any, res) => {
    try {
      const country = typeof req.query.country === "string" ? req.query.country.toUpperCase() : undefined;
      const members = await storage.listTeamMembers(country);
      // Strip ID document URL from list view — it's only revealed to authorised viewers via a separate endpoint.
      const sanitized = members.map(m => ({ ...m, idDocumentUrl: m.idDocumentUrl ? "__redacted__" : null }));
      res.json(sanitized);
    } catch (e: any) {
      console.error("[admin/team:list]", e?.message || e);
      res.status(500).json({ error: "Failed to load team" });
    }
  });

  // Search existing clients to add as staff
  app.get("/api/admin/team/search-users", isFounder, async (req: any, res) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      if (q.length < 2) return res.json([]);
      const rows = await storage.searchUsersForTeam(q, 20);
      res.json(rows);
    } catch (e: any) {
      console.error("[admin/team:search]", e?.message || e);
      res.status(500).json({ error: "Search failed" });
    }
  });

  // Create a new team member (with optional photo + ID upload)
  app.post(
    "/api/admin/team",
    isFounder,
    teamUpload.fields([
      { name: "photo", maxCount: 1 },
      { name: "idDocument", maxCount: 1 },
    ]),
    async (req: any, res) => {
      try {
        const founderId = req.user?.claims?.sub || req.user?.claims?.id;
        const body = req.body || {};
        const files = (req.files || {}) as { photo?: Express.Multer.File[]; idDocument?: Express.Multer.File[] };

        // Coerce + validate scalars
        const country = String(body.country || "").toUpperCase();
        if (!COUNTRY_CODES.includes(country as any)) {
          return res.status(400).json({ error: "Pick a valid country" });
        }
        if (!TEAM_ROLE_VALUES.includes(body.role)) {
          return res.status(400).json({ error: "Pick a valid role" });
        }
        const tier = body.tier || "read_only";
        if (!TEAM_TIER_VALUES.includes(tier)) {
          return res.status(400).json({ error: "Pick a valid access tier" });
        }
        if (!body.userId) return res.status(400).json({ error: "Select an existing client" });
        if (!body.name || !body.email) return res.status(400).json({ error: "Name and email are required" });

        // Verify selected user exists
        const targetUser = await storage.getUser(body.userId);
        if (!targetUser) return res.status(404).json({ error: "User not found" });

        // Magic-byte sniff — verify the actual file content matches the claimed type.
        // Defends against MIME-spoofed uploads (e.g. exe renamed to .jpg).
        const sniff = (buf: Buffer): "jpg" | "png" | "webp" | "pdf" | null => {
          if (!buf || buf.length < 12) return null;
          // JPEG: FF D8 FF
          if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
          // PNG: 89 50 4E 47 0D 0A 1A 0A
          if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
          // WEBP: "RIFF" .... "WEBP"
          if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "webp";
          // PDF: "%PDF-"
          if (buf.slice(0, 5).toString() === "%PDF-") return "pdf";
          return null;
        };

        // Upload files to R2 (if configured + provided), with content validation
        let photoUrl: string | null = null;
        let idDocumentUrl: string | null = null;
        if (files.photo?.[0] && isR2Configured()) {
          const f = files.photo[0];
          const kind = sniff(f.buffer);
          if (!kind || kind === "pdf") {
            return res.status(400).json({ error: "Photo must be a real JPG, PNG or WEBP image" });
          }
          photoUrl = await uploadToR2(f.buffer, `team/photos/${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${kind}`, f.mimetype);
        }
        if (files.idDocument?.[0] && isR2Configured()) {
          const f = files.idDocument[0];
          const kind = sniff(f.buffer);
          if (!kind) {
            return res.status(400).json({ error: "ID document must be a real PDF, JPG or PNG" });
          }
          idDocumentUrl = await uploadToR2(f.buffer, `team/ids/${Date.now()}-${crypto.randomBytes(8).toString("hex")}.${kind}`, f.mimetype);
        }

        // Prevent duplicate active membership for the same user in the same country.
        // Belt-and-braces: app-level pre-check + DB-level partial unique index
        // (team_members_unique_active_per_country) catches concurrent races.
        const existing = await storage.listTeamMembers(country);
        if (existing.some(m => m.userId === body.userId && m.status !== "removed")) {
          return res.status(409).json({ error: "This client is already on the team for this country" });
        }

        const data = insertTeamMemberSchema.parse({
          userId: body.userId,
          country,
          role: body.role,
          tier,
          name: String(body.name).trim(),
          email: String(body.email).trim().toLowerCase(),
          phone: body.phone ? String(body.phone).trim() : null,
          address: body.address ? String(body.address).trim() : null,
          city: body.city ? String(body.city).trim() : null,
          notes: body.notes ? String(body.notes).trim() : null,
          photoUrl,
          idDocumentUrl,
          status: "active",
          addedBy: founderId,
        });

        try {
          const member = await storage.createTeamMember(data);
          res.status(201).json({ ...member, idDocumentUrl: member.idDocumentUrl ? "__redacted__" : null });
        } catch (insertErr: any) {
          // Catches DB unique-violation race (Postgres code 23505)
          if (insertErr?.code === "23505") {
            return res.status(409).json({ error: "This client is already on the team for this country" });
          }
          throw insertErr;
        }
      } catch (e: any) {
        console.error("[admin/team:create]", e?.message || e);
        res.status(400).json({ error: e?.message || "Could not save team member" });
      }
    }
  );

  // Update a team member (role / tier / status / personal details)
  app.patch("/api/admin/team/:id", isFounder, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });
      const body = req.body || {};
      const patch: any = {};
      if (body.role !== undefined) {
        if (!TEAM_ROLE_VALUES.includes(body.role)) return res.status(400).json({ error: "Invalid role" });
        patch.role = body.role;
      }
      if (body.tier !== undefined) {
        if (!TEAM_TIER_VALUES.includes(body.tier)) return res.status(400).json({ error: "Invalid tier" });
        patch.tier = body.tier;
      }
      if (body.status !== undefined) {
        if (!["active", "suspended", "removed"].includes(body.status)) return res.status(400).json({ error: "Invalid status" });
        patch.status = body.status;
      }
      ["name", "email", "phone", "address", "city", "notes"].forEach(k => {
        if (body[k] !== undefined) patch[k] = body[k] === null ? null : String(body[k]);
      });

      // If we're activating (or unsuspending) a member, make sure that doesn't create
      // a duplicate active membership for the same user in the same country.
      if (patch.status && patch.status !== "removed") {
        const current = await storage.getTeamMemberById(id);
        if (current) {
          const peers = await storage.listTeamMembers(current.country);
          const conflict = peers.find(m =>
            m.id !== id && m.userId === current.userId && m.status !== "removed"
          );
          if (conflict) {
            return res.status(409).json({ error: "Another active membership already exists for this user in this country" });
          }
        }
      }

      try {
        const updated = await storage.updateTeamMember(id, patch);
        if (!updated) return res.status(404).json({ error: "Team member not found" });
        res.json({ ...updated, idDocumentUrl: updated.idDocumentUrl ? "__redacted__" : null });
      } catch (updErr: any) {
        if (updErr?.code === "23505") {
          return res.status(409).json({ error: "Another active membership already exists for this user in this country" });
        }
        throw updErr;
      }
    } catch (e: any) {
      console.error("[admin/team:update]", e?.message || e);
      res.status(400).json({ error: e?.message || "Update failed" });
    }
  });

  // Delete a team member (and their R2-stored files)
  app.delete("/api/admin/team/:id", isFounder, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });
      const member = await storage.getTeamMemberById(id);
      if (!member) return res.status(404).json({ error: "Not found" });
      // Best-effort cleanup of R2 objects
      if (member.photoUrl) { try { await deleteFromR2(member.photoUrl); } catch {} }
      if (member.idDocumentUrl) { try { await deleteFromR2(member.idDocumentUrl); } catch {} }
      const ok = await storage.deleteTeamMember(id);
      res.json({ success: ok });
    } catch (e: any) {
      console.error("[admin/team:delete]", e?.message || e);
      res.status(500).json({ error: "Delete failed" });
    }
  });

  // Stream the confidential ID document — only for founders + HR (same country as target).
  // Streamed (not URL) so the file never bypasses our auth check, regardless of bucket
  // visibility. Country-scoped for HR users to prevent cross-country snooping.
  app.get("/api/admin/team/:id/id-document", isAuthenticated, async (req: any, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (!Number.isFinite(id)) return res.status(400).json({ error: "Invalid id" });
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const userEmail = (req.user?.claims?.email || "").toLowerCase();

      const member = await storage.getTeamMemberById(id);
      if (!member || !member.idDocumentUrl) return res.status(404).json({ error: "No document on file" });

      // Founder bypass
      const isFounderUser = FOUNDER_EMAILS.includes(userEmail);
      let allowed = isFounderUser;

      if (!allowed) {
        // HR caller — must be active AND in the same country as the target
        const callerMembership = await storage.getTeamMemberByUserId(userId);
        if (
          callerMembership &&
          callerMembership.status === "active" &&
          canViewConfidentialDocs(callerMembership.role) &&
          callerMembership.country === member.country
        ) {
          allowed = true;
        }
      }

      if (!allowed) return res.status(403).json({ error: "You do not have permission to view this document" });

      // Stream the file from R2 through this backend (preserves auth gating, hides URL).
      try {
        const url = new URL(member.idDocumentUrl);
        const bucket = process.env.R2_BUCKET_NAME!;
        const key = url.pathname.replace(`/${bucket}/`, "").replace(/^\//, "");
        const { S3Client, GetObjectCommand } = await import("@aws-sdk/client-s3");
        const accountId = process.env.R2_ACCOUNT_ID!;
        const client = new S3Client({
          endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
          region: "auto",
          credentials: {
            accessKeyId: process.env.R2_ACCESS_KEY_ID!,
            secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
          },
          forcePathStyle: true,
        });
        const obj = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        const contentType = obj.ContentType || "application/octet-stream";
        res.setHeader("Content-Type", contentType);
        res.setHeader("Content-Disposition", `inline; filename="id-${id}"`);
        res.setHeader("Cache-Control", "private, no-store");
        // @ts-ignore — Body is a Node Readable in the Node SDK
        obj.Body.pipe(res);
      } catch (streamErr: any) {
        console.error("[admin/team:id-doc:stream]", streamErr?.message || streamErr);
        res.status(500).json({ error: "Could not load document" });
      }
    } catch (e: any) {
      console.error("[admin/team:id-doc]", e?.message || e);
      res.status(500).json({ error: "Failed to load document" });
    }
  });

  // Returns the calling user's own team-membership (or null if not a team member).
  // Powers the future staff dashboard's gating logic.
  app.get("/api/team/me", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user?.claims?.sub || req.user?.claims?.id;
      const me = await storage.getTeamMemberByUserId(userId);
      if (!me) return res.json(null);
      res.json({
        id: me.id,
        country: me.country,
        role: me.role,
        tier: me.tier,
        name: me.name,
        status: me.status,
        isManager: isManagerRole(me.role),
        canViewConfidentialDocs: canViewConfidentialDocs(me.role),
      });
    } catch (e: any) {
      console.error("[team/me]", e?.message || e);
      res.status(500).json({ error: "Failed" });
    }
  });

  // ========================================================================
  // GitHub OAuth + reviewed project export (legacy HTML push is create-only)
  // One-click flow: user clicks "Connect GitHub" → bounces through GitHub
  // OAuth → token saved encrypted → "Push to GitHub" creates/updates the repo
  // via the GitHub REST API (no shell, no git binary needed).
  // ========================================================================
  const github = await import("./github");
  const githubProjectFiles = await import("./project-files");
  const githubFailure = (res: any, error: unknown) => {
    const failure = github.githubErrorResponse(error);
    return res.status(failure.status).json({ error: failure.error });
  };

  const checkGithubTransferLimit = github.createGithubTransferRateLimiter({
    maxPerWindow: 20,
    windowMs: 60 * 60 * 1000,
  });

  app.get("/api/github/repos", isAuthenticated, async (req: any, res) => {
    try {
      const repos = await github.listUserRepositories(req.user.claims.sub);
      res.json({ repos });
    } catch (error) { githubFailure(res, error); }
  });

  app.get("/api/github/repos/:owner/:repo/branches", isAuthenticated, async (req: any, res) => {
    try {
      const branches = await github.listRepositoryBranches(req.user.claims.sub, req.params.owner, req.params.repo);
      res.json({ branches });
    } catch (error) { githubFailure(res, error); }
  });

  app.post("/api/github/import", isAuthenticated, async (req: any, res) => {
    try {
      const { conversationId, url, branch, subpath, sourceCodeOnly, mode } = req.body || {};
      if (mode !== "merge" && mode !== "replace") return res.status(400).json({ error: "mode must be merge or replace" });
      const userId = req.user.claims.sub;
      if (!checkGithubTransferLimit(userId)) {
        return res.status(429).json({ error: "Too many GitHub import or export requests. Please wait before trying again." });
      }
      await githubProjectFiles.assertProjectFileOwnership(userId, conversationId);
      const result = await github.importGithubProject({
        userId,
        url,
        branch,
        subpath: typeof subpath === "string" && subpath.trim() ? subpath.trim() : undefined,
        sourceCodeOnly: Boolean(sourceCodeOnly),
      });
      let files = await githubProjectFiles.saveProjectFiles(userId, conversationId, result.files, mode);
      if (typeof githubProjectFiles.seedMissingProjectFiles === "function") {
        try {
          const { buildProjectBaselineDocs } = await import("./project-docs");
          const repoName = (result as any)?.repo || (result as any)?.name || undefined;
          const importedPaths = files.map((f: any) => f.path).filter(Boolean);
          const baselineDocs = buildProjectBaselineDocs({
            projectName: repoName,
            projectType: importedPaths.some((p: string) => /(?:^|\/)package\.json$/i.test(p)) ? "fullstack" : "website",
            files: importedPaths,
          });
          files = await githubProjectFiles.seedMissingProjectFiles(userId, conversationId, baselineDocs);
        } catch (docErr) {
          console.warn("[github-import] baseline README/SECURITY seed skipped:", docErr instanceof Error ? docErr.message : docErr);
        }
      }
      res.json({ ...result, files });
    } catch (error) { githubFailure(res, error); }
  });

  app.post("/api/github/export/preview", isAuthenticated, async (req: any, res) => {
    try {
      const { conversationId, repoName, branch, visibility } = req.body || {};
      const userId = req.user.claims.sub;
      if (!checkGithubTransferLimit(userId)) {
        return res.status(429).json({ error: "Too many GitHub import or export requests. Please wait before trying again." });
      }
      const files = await githubProjectFiles.listProjectFiles(userId, conversationId);
      res.json(await github.previewGithubExport({ userId, repoName, branch, visibility, files }));
    } catch (error) { githubFailure(res, error); }
  });

  app.post("/api/github/export", isAuthenticated, async (req: any, res) => {
    try {
      const { conversationId, repoName, branch, visibility, message, expectedSha } = req.body || {};
      const userId = req.user.claims.sub;
      if (!checkGithubTransferLimit(userId)) {
        return res.status(429).json({ error: "Too many GitHub import or export requests. Please wait before trying again." });
      }
      if (typeof branch !== "string") return res.status(400).json({ error: "branch from preview is required" });
      const files = await githubProjectFiles.listProjectFiles(userId, conversationId);
      res.json(await github.exportGithubProject({ userId, repoName, branch, visibility, files, message, expectedSha }));
    } catch (error) { githubFailure(res, error); }
  });

  app.get("/api/github/status", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const row = await github.getUserToken(userId);
      res.json({
        configured: github.isGithubOAuthConfigured(),
        connected: Boolean(row),
        login: row?.githubLogin || null,
        connectedAt: row?.connectedAt || null,
      });
    } catch (e: any) {
      githubFailure(res, e);
    }
  });

  app.get("/api/github/connect", isAuthenticated, async (req: any, res) => {
    if (!github.isGithubOAuthConfigured()) {
      return res.status(503).send("GitHub OAuth not configured");
    }
    const state = crypto.randomBytes(16).toString("hex");
    (req.session as any).githubOAuthState = state;
    (req.session as any).githubOAuthReturnTo = github.safeReturnTo(req.query.returnTo);
    res.redirect(github.buildAuthorizeUrl(req, state));
  });

  app.get("/api/github/callback", isAuthenticated, async (req: any, res) => {
    const returnTo = github.safeReturnTo((req.session as any).githubOAuthReturnTo);
    const sep = returnTo.includes("?") ? "&" : "?";
    try {
      const { code, state } = req.query as { code?: string; state?: string };
      const expected = (req.session as any).githubOAuthState;
      // Defense in depth: even though we sanitized on /connect, re-sanitize here
      // so a tampered session cookie can't produce an open redirect either.
      delete (req.session as any).githubOAuthState;
      delete (req.session as any).githubOAuthReturnTo;
      if (!code || !state || state !== expected) {
        return res.redirect(`${returnTo}${sep}github=error&reason=${encodeURIComponent("Bad state")}`);
      }
      const { accessToken, scopes } = await github.exchangeCodeForToken(code, req);
      await github.saveUserToken(req.user.claims.sub, accessToken, scopes);
      res.redirect(`${returnTo}${sep}github=connected`);
    } catch (e: any) {
      res.redirect(`${returnTo}${sep}github=error&reason=${encodeURIComponent("GitHub authorization failed. Please reconnect.")}`);
    }
  });

  app.post("/api/github/disconnect", isAuthenticated, async (req: any, res) => {
    try {
      await github.deleteUserToken(req.user.claims.sub);
      res.json({ ok: true });
    } catch (e: any) {
      githubFailure(res, e);
    }
  });

  app.post("/api/github/push", isAuthenticated, async (req: any, res) => {
    try {
      const { repoName, htmlContent, title, visibility, commitMessage, publishedUrl } = req.body || {};
      if (!repoName || typeof repoName !== "string") return res.status(400).json({ error: "repoName required" });
      if (!htmlContent || typeof htmlContent !== "string") return res.status(400).json({ error: "htmlContent required" });
      if (visibility !== "public" && visibility !== "private") return res.status(400).json({ error: "visibility must be 'public' or 'private'" });
      if (htmlContent.length > 5_000_000) return res.status(413).json({ error: "App too large to push (>5MB)" });

      const result = await github.pushHtmlToRepo({
        userId: req.user.claims.sub,
        repoName,
        htmlContent,
        title: title === undefined ? "My Afro AI App" : title,
        visibility,
        commitMessage,
        publishedUrl,
      });
      res.json(result);
    } catch (e: any) {
      githubFailure(res, e);
    }
  });

  // Prevent unknown explicit-version routes from falling through to SPA HTML.
  app.use(versionedApiNotFound);
  return httpServer;
}
