// ── Sentry must be initialised before anything else imports modules that need
// auto-instrumentation. Safe no-op if SENTRY_DSN is not set.
import { initSentry, requestTracingMiddleware, attachSentryErrorHandler, captureServerError } from "./observability";
initSentry();

import express, { type Request, Response, NextFunction } from "express";
import compression from "compression";
import rateLimit from "express-rate-limit";
import { registerRoutes } from "./routes";
import { serveStatic } from "./static";
import { createServer } from "http";
import { Server as SocketIOServer } from "socket.io";
import { securityHeaders } from "./security";
import { storage } from "./storage";
import passport from "passport";
import { getSession } from "./replit_integrations/auth";
import { cfAuthBridge } from "./replit_integrations/auth/cfBridge";
import { hasShellAccess, isAllowedShellOrigin } from "./shell-security";
import { apiVersioning } from "./api-versioning";
import { hasEndpointPreflight } from "@shared/api-version-policy";
import { pool } from "./db";
import { prepareIntegrationSchema } from "./integration-schema-readiness";
import { isTrustedPlatformOrigin } from "./platform-origins";
import { preparePaymentSchema } from "./payment-schema";
import { prepareAuthBrandingSchema } from "./auth-branding-schema";
import { prepareVerificationMailLog } from "./verification-mail-log";
import { reconcileAuthEntitlements } from "./auth-branding";
import { privateResponseCache } from "./private-response-cache";
import { registerMcpProtocol } from "./mcp/server";
import { registerFounderInboxSocket } from "./mcp/founder-socket";
import { ensureSecretBoxSchema } from "./services/vaultService";
import { disconnectWhenSignedOut } from "./replit_integrations/auth/sessionWatch";
import { registerProjectShellNamespace } from "./services/project-shell";
import { prepareMcpSchema } from "./mcp/schema";
import { cleanupMcpEphemera } from "./mcp/operations";
import { prepareFounderAlerts, startFounderAlertMonitor } from "./founder-alerts";
import { prepareAppSuspensions, startAppSuspensionEmails } from "./app-suspension";
import { prepareProgrammes } from "./programmes/schema";
import { startProgrammeMailWorker } from "./programmes/mail";
import { startProgrammeReconciliation } from "./programmes/billing";
import { founderOverview } from "./founder-oversight";

const app = express();
app.use(privateResponseCache);

// Trust only the configured reverse-proxy hops (Cloudflare + Caddy = 2) rather than
// blindly trusting every X-Forwarded-For hop, so callers cannot spoof IPs for rate limits.
const trustProxyHops = Math.max(1, Number(process.env.TRUST_PROXY_HOPS || 2) || 2);
app.set("trust proxy", trustProxyHops);

// ── www → apex 301 redirect ──────────────────────────────────────────────────
// Mobile browsers, DNS auto-completion, and various CDN canonicalisation rules
// can send a user to `www.afroaigroup.com` instead of the canonical apex
// `afroaigroup.com`. Even though our session cookie is now scoped to the whole
// domain, having two valid hosts causes secondary problems (duplicate cookies
// from older sessions, OAuth callback URL mismatches, SEO duplicate-content
// signals). Force everyone to apex at the very edge of the request pipeline so
// downstream middleware never has to think about it. This runs BEFORE any other
// middleware so we don't waste cycles setting security headers / CORS / etc on
// what's about to be a 301.
app.use((req, res, next) => {
  if (req.hostname === "www.afroaigroup.com") {
    return res.redirect(301, `https://afroaigroup.com${req.originalUrl}`);
  }
  next();
});

const httpServer = createServer(app);

// Assign a correlation ID to every request and echo it back in the X-Trace-ID
// response header. This same ID is attached to any Sentry events captured
// during the request so production errors can be cross-referenced to a single
// user-visible reference. Runs before everything else.
app.use(requestTracingMiddleware);

app.use(compression());
app.use(securityHeaders);
// Must precede generic CORS and the legacy 50 MB JSON parser.
registerMcpProtocol(app, pool);
app.use("/api/mcp", express.json({ limit: "32kb" }));

// CORS — allow the Replit origin, Cloudflare Pages domains, and any custom frontend URL
app.use((req, res, next) => {
  const origin = req.headers.origin || "";
  const isAllowed = isTrustedPlatformOrigin(origin);
  if (isAllowed) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,X-Requested-With,Idempotency-Key");
  }
  // Versioned preflights must reach the version guard; unsupported versions
  // should not appear available merely because this is an OPTIONS request.
  if (req.method === "OPTIONS" && !/^\/api\/v\d+(\/|$)/i.test(req.path) && !hasEndpointPreflight(req.path)) {
    return res.sendStatus(204);
  }
  next();
});
app.use(apiVersioning);

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

app.get("/_health", (_req, res) => {
  res.status(200).send("ok");
});

// ── Friendly holding page while server is still booting ──────────────────────
// Express starts listening on the port BEFORE registerRoutes() finishes (the
// async block below). Any request that lands during that 1-3s window — or
// during a deploy restart — would otherwise hit Express's default
// "Cannot GET /" 404 page. Serve a calm branded page instead.
let routesReady = false;
export function markRoutesReady() { routesReady = true; }

const HOLDING_PAGE = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Afro AI — Updating</title>
<meta http-equiv="refresh" content="4"/>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:linear-gradient(135deg,#0f0a1f 0%,#1a0f2e 100%);color:#fff;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}
  .card{max-width:420px;text-align:center}
  .logo{font-size:32px;font-weight:800;background:linear-gradient(90deg,#a78bfa,#f472b6);-webkit-background-clip:text;-webkit-text-fill-color:transparent;margin-bottom:8px}
  .tag{font-size:13px;color:#a1a1aa;letter-spacing:.3px;margin-bottom:32px}
  .spinner{width:48px;height:48px;border:3px solid rgba(167,139,250,.2);border-top-color:#a78bfa;border-radius:50%;margin:0 auto 24px;animation:s 1s linear infinite}
  @keyframes s{to{transform:rotate(360deg)}}
  h1{font-size:22px;font-weight:600;margin-bottom:12px}
  p{color:#a1a1aa;font-size:15px;line-height:1.5;margin-bottom:24px}
  .hint{font-size:12px;color:#71717a}
</style></head><body><div class="card">
<div class="logo">Afro AI</div>
<div class="tag">Made in Africa, built for everyone</div>
<div class="spinner"></div>
<h1>We're updating, back in a moment</h1>
<p>This usually takes 10–30 seconds. The page will reload by itself.</p>
<div class="hint">Tubaako mu kaseera ntono • Tutarudi punde • Nous revenons bientôt</div>
</div></body></html>`;

app.use((req, res, next) => {
  if (routesReady) return next();
  // Let health checks and static asset probes pass through untouched
  if (req.path === "/_health") return next();
  // For API calls, return JSON so the frontend can show a friendly toast
  if (req.path.startsWith("/api")) {
    return res.status(503).json({ message: "Afro AI is updating, please try again in a few seconds." });
  }
  res.status(503).set("Retry-After", "5").send(HOLDING_PAGE);
});

// Baseline rate limiter across /api/* to absorb floods without affecting normal browsing.
const globalApiLimiter = rateLimit({
  windowMs: 60_000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === "/health",
  message: { message: "Too many requests. Please slow down and try again shortly." },
});
app.use("/api", globalApiLimiter);

const jsonVerify = (req: any, _res: any, buf: Buffer) => {
  req.rawBody = buf;
};
// Keep 50 MB body parsing strictly on routes that legitimately accept large HTML,
// media, or file uploads; default all other routes to 2 MB to limit memory-exhaustion DoS.
const LARGE_BODY_PATHS = [
  "/api/publish",
  "/api/import",
  "/api/files",
  "/api/projects",
  "/api/conversations",
  "/api/chat",
  "/api/generate-image",
  "/api/generate-video",
  "/api/admin/team",
  "/api/knowledge",
  "/api/published-apps",
  "/api/versions",
  "/api/media",
  "/api/attachments",
];
app.use(LARGE_BODY_PATHS, express.json({ limit: "50mb", verify: jsonVerify }));
app.use(LARGE_BODY_PATHS, express.urlencoded({ extended: false, limit: "50mb" }));

app.use(
  express.json({
    limit: "2mb",
    verify: jsonVerify,
  }),
);

app.use(express.urlencoded({ extended: false, limit: "2mb" }));

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });

  console.log(`${formattedTime} [${source}] ${message}`);
}

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      // Bodies may include credentials or checkout URLs. Route templates also
      // avoid logging private tokens embedded in URL parameters.
      const route = typeof req.route?.path === "string" ? req.route.path : "/api";
      const logLine = `${req.method} ${route} ${res.statusCode} in ${duration}ms`;
      log(logLine);
    }
  });

  next();
});

const port = parseInt(process.env.PORT || "5000", 10);
httpServer.listen(
  {
    port,
    host: "0.0.0.0",
    reusePort: true,
  },
  () => {
    log(`serving on port ${port}`);
  },
);

(async () => {
  await prepareIntegrationSchema(pool);
  await prepareFounderAlerts();
  await prepareAppSuspensions();
  await prepareProgrammes();
  log("✓ Integration schema ready");
  await preparePaymentSchema(pool);
  await prepareAuthBrandingSchema(pool);
  await prepareVerificationMailLog();
  await prepareMcpSchema(pool);
  await ensureSecretBoxSchema();
  await registerRoutes(httpServer, app);
  const mcpCleanup = setInterval(() => {
    void cleanupMcpEphemera(pool).catch(() => console.warn("[mcp] Temporary connection cleanup will retry."));
  }, 300_000);
  mcpCleanup.unref();
  httpServer.once("close", () => clearInterval(mcpCleanup));
  markRoutesReady();
  startFounderAlertMonitor(founderOverview);
  startAppSuspensionEmails();
  startProgrammeMailWorker();
  startProgrammeReconciliation();
  log("✓ Routes ready — accepting traffic");
  // Retry expiring, idempotent mirrors after a process/network interruption.
  const reconcileBranding = () => reconcileAuthEntitlements().catch(() => console.error("[auth-branding] Entitlement reconciliation pending"));
  void reconcileBranding();
  setInterval(reconcileBranding, 5 * 60_000).unref();

  // Start daily cleanup job that trims old chatbot conversations per plan retention
  const { startChatbotRetentionJob } = await import("./chatbot-retention");
  startChatbotRetentionJob();
  const { startChatbotAutoScanScheduler } = await import("./chatbot-autoscan-scheduler");
  startChatbotAutoScanScheduler();
  const { startCreditBalanceAlerts } = await import("./credit-balance-alerts");
  startCreditBalanceAlerts();

  // ─── Sandboxed Interactive Shell via Socket.io + node-pty ───────────────────
  // Docker isolation is mandatory. Never run commands on the host.
  //
  // Docker mode (when daemon is available):
  //   docker run --rm -it --name shell-<id>
  //     --memory="256m" --cpus=".5"
  //     --network=none --read-only --tmpfs /home/afro-user --tmpfs /tmp
  //     afro-terminal-box
  //
  // 30-min idle timeout, max 5 concurrent sessions, cleanup on exit.
  // ─────────────────────────────────────────────────────────────────────────────
  const io = new SocketIOServer(httpServer, {
    path: "/shell-ws",
    cors: {
      origin: (origin, callback) => callback(null, isAllowedShellOrigin(origin)),
      credentials: true,
    },
    // CORS response headers alone do not protect WebSocket upgrades.
    allowRequest: (req, callback) => callback(null, isAllowedShellOrigin(req.headers.origin)),
  });

  // Engine.IO requests bypass Express, so replay the same existing Passport +
  // Cloudflare Worker session middleware used by setupAuth(app).
  io.engine.use(getSession());
  io.engine.use(passport.initialize());
  io.engine.use(passport.session());
  io.engine.use(cfAuthBridge());
  registerFounderInboxSocket(io, pool);

  const { randomUUID } = await import("crypto");
  const { execSync, spawn } = await import("child_process");
  const fsMod = await import("fs");
  const pathMod = await import("path");

  // ── Verify Docker shell image on startup (never block port binding) ────────
  const DOCKER_IMAGE = "afro-terminal-box";
  let dockerAvailable = false;

  try {
    execSync("docker info", { timeout: 5000, stdio: "ignore" });
    try {
      execSync(`docker image inspect ${DOCKER_IMAGE}`, { timeout: 5000, stdio: "ignore" });
      dockerAvailable = true;
      log(`[Shell] ✓ Docker image '${DOCKER_IMAGE}' ready`, "shell");
    } catch {
      log(`[Shell] Docker daemon detected — building ${DOCKER_IMAGE} in background...`, "shell");
      const dockerfilePath = pathMod.resolve(process.cwd(), "Dockerfile.shell");
      const buildProc = spawn("docker", ["build", "-t", DOCKER_IMAGE, "-"], {
        cwd: process.cwd(),
        stdio: ["pipe", "ignore", "ignore"],
      });
      fsMod.createReadStream(dockerfilePath).pipe(buildProc.stdin);
      buildProc.on("close", (code) => {
        if (code === 0) {
          dockerAvailable = true;
          log(`[Shell] ✓ Docker image '${DOCKER_IMAGE}' ready`, "shell");
        } else {
          log(`[Shell] DISABLED — background build of '${DOCKER_IMAGE}' exited with code ${code}`, "shell");
        }
      });
      buildProc.on("error", () => {
        log("[Shell] DISABLED — Docker image build failed to start", "shell");
      });
    }
  } catch {
    log("[Shell] DISABLED — Docker daemon unavailable", "shell");
  }

  // Register multi-tenant per-project isolated shell namespace (/project-shell on /shell-ws)
  registerProjectShellNamespace(io, {
    dockerAvailable: () => dockerAvailable,
    dockerImage: DOCKER_IMAGE,
    log,
  });

  let activeSessions = 0;
  const MAX_SESSIONS = 5;
  const SESSION_IDLE_MS = 30 * 60 * 1000;       // 30 minutes idle
  const SESSION_HARD_MAX_MS = 60 * 60 * 1000;   // 60 minutes wall-clock cap

  // ── Hard-fail if SHELL_SECRET is missing or weak ──────────────────────────
  // The shell remains disabled without a strong shared secret.
  const SHELL_SECRET = process.env.SHELL_SECRET || "";
  const SHELL_ENABLED = SHELL_SECRET.length >= 32;
  if (!SHELL_ENABLED) {
    log(
      "[Shell] DISABLED — SHELL_SECRET env var is missing or shorter than 32 chars. " +
      "Set a strong random value (e.g. `openssl rand -hex 32`) to enable the admin shell.",
      "shell"
    );
  } else {
    log("[Shell] Admin shell enabled (founder session + SHELL_SECRET + Docker required)", "shell");
  }

  io.use((socket, next) => {
    if (!dockerAvailable) return next(new Error("Sandbox unavailable"));
    if (!SHELL_ENABLED) return next(new Error("Shell disabled by server config"));
    if (!hasShellAccess(socket.request as any, socket.handshake.auth?.adminKey, SHELL_SECRET, dockerAvailable)) {
      return next(new Error("Access denied"));
    }
    next();
  });

  io.on("connection", (socket) => {
    disconnectWhenSignedOut(socket);
    if (activeSessions >= MAX_SESSIONS) {
      socket.emit("output", "\r\n\x1b[33m[Afro AI Shell] Max concurrent sessions reached. Try again shortly.\x1b[0m\r\n");
      socket.disconnect(true);
      return;
    }

    activeSessions++;
    const sessionId = randomUUID().slice(0, 8);
    const containerName = `afroai-shell-${sessionId}`;
    let ptyProcess: any = null;
    let idleTimer: NodeJS.Timeout | null = null;
    let hardTimer: NodeJS.Timeout | null = null;
    let cleanedUp = false;
    log(`[Shell] Session ${sessionId} started (active=${activeSessions})`, "shell");

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (hardTimer) clearTimeout(hardTimer);
      try { ptyProcess?.kill("SIGKILL"); } catch (_) {}
      // Remove Docker container if it is still running
      try { execSync(`docker rm -f ${containerName}`, { stdio: "ignore", timeout: 5000 }); } catch (_) {}
      activeSessions = Math.max(0, activeSessions - 1);
    };

    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        socket.emit("output", "\r\n\x1b[33m[Session auto-closed: 30 minutes of inactivity]\x1b[0m\r\n");
        cleanup();
        socket.disconnect(true);
      }, SESSION_IDLE_MS);
    };

    // Wall-clock cap: kill any session that runs longer than 60 minutes
    // regardless of activity. Stops runaway loops from hogging the box.
    hardTimer = setTimeout(() => {
      socket.emit("output", "\r\n\x1b[33m[Session auto-closed: 60 minute hard limit reached]\x1b[0m\r\n");
      cleanup();
      socket.disconnect(true);
    }, SESSION_HARD_MAX_MS);

    try {
      const pty = require("node-pty");

      {
        // ── Docker container session ────────────────────────────────────────
        // Each connection gets an isolated alpine container:
        //   --memory="256m"    hard RAM cap
        //   --cpus=".5"        half a CPU core
        //   --network=none     no internet access from inside the box
        //   --read-only        immutable root filesystem
        //   --tmpfs            writable scratch space only in /home and /tmp
        ptyProcess = pty.spawn("docker", [
          "run", "--rm", "-it",
          `--name`, containerName,
          "--memory=256m",
          "--memory-swap=256m",
          "--cpus=.5",
          "--pids-limit=64",
          "--cap-drop=ALL",
          "--security-opt=no-new-privileges:true",
          "--network=none",
          "--read-only",
          "--tmpfs", "/home/afro-user:rw,noexec,nosuid,size=64m",
          "--tmpfs", "/tmp:rw,noexec,nosuid,size=32m",
          DOCKER_IMAGE,
        ], {
          name: "xterm-256color",
          cols: 80,
          rows: 24,
          env: { TERM: "xterm-256color" },
        });

        socket.emit("output", [
          "\r\n\x1b[32m╔══════════════════════════════════════════════╗",
          "║   Afro AI Shell  •  Docker Container         ║",
          `║   Image: ${DOCKER_IMAGE.padEnd(36)}║`,
          "║   RAM: 256 MB  •  CPU: 0.5 cores             ║",
          "║   Network: isolated  •  FS: read-only        ║",
          "║   Auto-closes after 30 min idle              ║",
          "║   Type 'exit' to end session                 ║",
          "╚══════════════════════════════════════════════╝\x1b[0m\r\n\r\n",
        ].join("\r\n"));

      }

      resetIdle();

      ptyProcess.onData((data: string) => socket.emit("output", data));

      socket.on("input", (data: string) => {
        resetIdle();
        try { ptyProcess?.write(data); } catch (_) {}
      });

      socket.on("resize", ({ cols, rows }: { cols: number; rows: number }) => {
        try { ptyProcess?.resize(cols, rows); } catch (_) {}
      });

      socket.on("disconnect", () => cleanup());

      ptyProcess.onExit(() => {
        socket.emit("output", "\r\n\x1b[33m[Shell session ended]\x1b[0m\r\n");
        cleanup();
        socket.disconnect(true);
      });

    } catch (e: any) {
      cleanup();
      socket.emit("output", `\r\n\x1b[31m[Error] Failed to start shell: ${e.message}\x1b[0m\r\n`);
      socket.disconnect(true);
    }
  });


  // Verify Pesapal credentials on startup
  try {
    const { getAuthToken } = await import("./pesapal");
    await getAuthToken();
    console.log("[Pesapal] ✓ Credentials verified successfully");
  } catch (e: any) {
    console.error("[Pesapal] ✗ Credential check failed:", e.message);
  }

  // Run free-plan expiry check on startup and every 6 hours
  const runExpiryCheck = async () => {
    try {
      const count = await storage.suspendExpiredFreeApps();
      if (count > 0) console.log(`[scheduler] Suspended ${count} expired free-plan app(s).`);
    } catch (e) {
      console.error("[scheduler] Expiry check failed:", e);
    }
  };
  runExpiryCheck();
  setInterval(runExpiryCheck, 6 * 60 * 60 * 1000);

  // Automatic monthly founder chat-reviews email digest (idempotent per YYYY-MM)
  try {
    const { startMonthlyChatDigestScheduler } = await import("./chat-analytics-digest");
    startMonthlyChatDigestScheduler();
  } catch (e) {
    console.error("[scheduler] Monthly chat digest failed to start:", e);
  }

  // Warm Afro AI Agent Skills catalog (logs startup warning if 0 skills load)
  try {
    const { warmAgentSkillsCatalog } = await import("./agent-skills");
    warmAgentSkillsCatalog();
  } catch (e) {
    console.error("[agent-skills] Failed to warm skills catalog:", e);
  }

  // Log resolved active AI model IDs once at startup (flags any retired env overrides)
  try {
    const { logResolvedModelRegistry } = await import("./config/models");
    logResolvedModelRegistry();
  } catch (e) {
    console.error("[models] Failed to log model registry:", e);
  }

  // Sentry's Express error handler must come BEFORE our custom one so unhandled
  // exceptions flowing through Express middleware are captured automatically.
  // No-op if Sentry was not initialised (no DSN).
  attachSentryErrorHandler(app);

  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    // Never leak internal error messages (SQL, stack details, upstream URLs) on 5xx responses.
    const message = status >= 500 ? "Internal Server Error" : (err.message || "Request failed");

    console.error(`[ERROR] [TraceID: ${req.traceId}]`, err);

    // Belt-and-braces: even with Sentry's express handler attached, ensure 5xx
    // errors that we know about are reported with our route context.
    if (status >= 500) {
      captureServerError(err, {
        traceId: req.traceId,
        route: `${req.method} ${req.path}`,
        userId: (req as any).user?.id,
      });
    }

    if (res.headersSent) {
      return next(err);
    }

    // Surface the trace ID to the client so support can grep logs / Sentry by it.
    return res.status(status).json({ message, referenceId: req.traceId });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (process.env.AFRO_WORKSPACE_API_ONLY === "1") {
    // The web artifact owns the SPA in workspace development. API routes,
    // authentication, callbacks and sockets retain their original handlers.
  } else if (process.env.NODE_ENV === "production") {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }
})();
