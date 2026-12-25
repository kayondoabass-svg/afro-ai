import type { Express } from "express";
import { authStorage } from "./storage";
import { isAuthenticated, isSignedIn, isFounder, FOUNDER_EMAIL } from "./replitAuth";
import { db } from "../../db";
import { users } from "@shared/models/auth";
import { eq, sql } from "drizzle-orm";
import { revokeConnectedApps } from "./connectedApps";
import { sendPasswordChangedEmail } from "../../mailer";
import { readEmailStatusRequest, readPasswordChangeRequest } from "@shared/platform-session";
import { sendVerificationEmailFor, verifyEmailToken, VerificationSendError } from "./verification";
import { latestAttempt, recentAttempts } from "../../verification-mail-log";

const SEND_PROBLEMS: Record<string, string> = {
  suppressed: "Emails to this address bounced or were reported, so we can't send to it. Check the spelling, or contact support.",
  rejected: "The email service refused this message. Please contact support.",
  uncertain: "We couldn't confirm the email was submitted. Check your inbox, then try again in a minute.",
};
const retryAfter = (createdAt?: Date) =>
  createdAt ? Math.max(0, Math.ceil(60 - (Date.now() - createdAt.getTime()) / 1000)) : 0;
import { registerDeviceSessionRoutes } from "./deviceSessions";

const ALLOWED_LANGS = new Set(["en", "sw", "ar", "zu", "hi", "es", "fr", "lg", "yo", "ha", "tw", "pt", "zh", "gu", "ta"]);

function getOrigin(req: any): string {
  const proto = (req.headers["x-forwarded-proto"] as string)?.split(",")[0] || req.protocol || "https";
  const host = (req.headers["x-forwarded-host"] as string)?.split(",")[0] || req.headers.host;
  return `${proto}://${host}`;
}

export function registerAuthRoutes(app: Express): void {
  registerDeviceSessionRoutes(app);
  app.get("/api/auth/user", isSignedIn, async (req: any, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const userId = req.user.claims.sub;
      const user = await authStorage.getUser(userId);
      if (user) {
        res.json({ ...user, isFounder: user.email === FOUNDER_EMAIL });
      } else {
        res.json(null);
      }
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  // The sign-in Worker asks before linking Google/GitHub to a password account:
  // only this database knows whether that address was ever confirmed.
  app.post("/api/internal/email-confirmed", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    let email: string;
    try {
      email = await readEmailStatusRequest(String(req.headers.authorization || "").replace(/^Bearer /, ""), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ message: "Unauthorized" });
    }
    try {
      const rows = await db.select({ confirmed: users.emailVerified }).from(users)
        .where(sql`lower(${users.email}) = ${email}`);
      res.json({ confirmed: rows.some(row => Boolean(row.confirmed)) });
    } catch {
      res.status(503).json({ message: "Unable to check this account." });
    }
  });

  // Sent by the sign-in Worker around a password reset. Before the change it
  // only disconnects AI apps; afterwards (notify) it also tells the owner.
  app.post("/api/internal/password-changed", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    let change: { email: string; notify: boolean };
    try {
      change = await readPasswordChangeRequest(String(req.headers.authorization || "").replace(/^Bearer /, ""), process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({ message: "Unauthorized" });
    }
    try {
      await revokeConnectedApps(change.email);
    } catch (error: any) {
      console.error("[password-changed] could not disconnect apps:", error?.message);
      return res.status(503).json({ message: "Unable to disconnect connected apps." });
    }
    if (change.notify) await sendPasswordChangedEmail(change.email).catch(() => false);
    res.json({ ok: true });
  });

  // ===== Email verification =====
  // Resend a verification email to the logged-in user (rate-limited to one email/min by token reuse window).
  app.post("/api/auth/send-verification", isSignedIn, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const user = await authStorage.getUser(userId);
      if (!user || !user.email) return res.status(400).json({ error: "No email on file" });
      if (user.emailVerified) return res.json({ ok: true, alreadyVerified: true });
      const name = user.firstName || user.email.split("@")[0];
      const status = await sendVerificationEmailFor(userId, user.email, name, getOrigin(req));
      if (status === "throttled") {
        const wait = retryAfter((await latestAttempt(userId, user.email))?.created_at) || 60;
        res.setHeader("Retry-After", String(wait));
        return res.status(429).json({ error: "Please wait before requesting another verification email.", retryAfterSec: wait });
      }
      // This confirms provider acceptance only. Inbox placement is not known here.
      res.json({ ok: true, delivery: "accepted" });
    } catch (e: any) {
      console.warn("[email-verify] Resend request did not complete.");
      const problem = e instanceof VerificationSendError ? e.status : undefined;
      res.status(503).json({ state: problem, error: (problem && SEND_PROBLEMS[problem])
        || "We couldn't submit the verification email right now. Please try again shortly." });
    }
  });

  // What really happened to the signed-in person's latest verification email.
  app.get("/api/auth/verification-status", isSignedIn, async (req: any, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const userId = req.user.claims.sub;
      const user = await authStorage.getUser(userId);
      if (!user?.email) return res.status(400).json({ error: "No email on file" });
      const attempt = user.emailVerified ? null : await latestAttempt(userId, user.email);
      res.json({
        email: user.email,
        verified: !!user.emailVerified,
        state: attempt?.status || "none",
        retryAfterSec: retryAfter(attempt?.created_at),
      });
    } catch {
      res.status(503).json({ error: "Email status is temporarily unavailable." });
    }
  });

  app.get("/api/founder/verification-emails", isAuthenticated, isFounder, async (req: any, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      res.json({ attempts: await recentAttempts(String(req.query.search || "")) });
    } catch {
      res.status(503).json({ message: "Verification email history is unavailable." });
    }
  });

  // Verify the token. GET so the email link works without JS.
  app.get("/api/auth/verify-email", async (req: any, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      const token = String(req.query.token || "");
      if (req.authUnavailable) return res.redirect("/verify-email?status=error");
      const status = await verifyEmailToken(token, req.isAuthenticated?.() ? req.user?.claims?.sub : undefined);
      // "link", not "token": the page must not bounce straight back here.
      if (status === "signin") return res.redirect(`/verify-email?status=signin&link=${encodeURIComponent(token)}`);
      res.redirect(`/verify-email?status=${status}`);
    } catch (e: any) {
      console.error("[verify-email] error:", e?.message);
      res.redirect("/verify-email?status=error");
    }
  });

  // Persist UI language choice to the user profile so it survives device changes
  app.patch("/api/auth/user/language", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.claims.sub;
      const { language } = req.body || {};
      if (!language || typeof language !== "string" || !ALLOWED_LANGS.has(language)) {
        return res.status(400).json({ error: "Invalid language code" });
      }
      await db.update(users).set({ preferredLanguage: language, updatedAt: new Date() }).where(eq(users.id, userId));
      res.json({ ok: true, language });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });
}
