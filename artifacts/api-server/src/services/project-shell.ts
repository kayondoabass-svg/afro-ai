import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { execSync } from "child_process";
import type { Server as SocketIOServer } from "socket.io";
import { getOrInitOwnedProjectVault, getProjectRuntimeSecrets } from "./vaultService";

const WORKSPACES_ROOT = path.resolve(process.env.WORKSPACES_ROOT || "/tmp/afro-workspaces");
const MAX_GLOBAL_PROJECT_SHELLS = 15;
const MAX_USER_PROJECT_SHELLS = 2;
const PROJECT_SHELL_IDLE_MS = 15 * 60 * 1000;
const PROJECT_SHELL_HARD_MAX_MS = 30 * 60 * 1000;

export function sanitizeIdSegment(raw: string | number): string {
  const clean = String(raw).replace(/[^a-zA-Z0-9_-]/g, "");
  if (!clean) throw new Error("Invalid identifier.");
  return clean;
}

export async function getProjectWorkspaceDir(userId: string, projectId: number): Promise<string> {
  const safeUser = sanitizeIdSegment(userId);
  const safeProject = sanitizeIdSegment(projectId);
  const dir = path.resolve(WORKSPACES_ROOT, `u_${safeUser}`, `p_${safeProject}`);
  if (!dir.startsWith(WORKSPACES_ROOT + path.sep)) {
    throw new Error("Invalid workspace path.");
  }
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function resolveInsideWorkspace(workspaceDir: string, targetSubpath = "."): string {
  const resolvedBase = path.resolve(workspaceDir);
  const resolvedTarget = path.resolve(resolvedBase, targetSubpath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error("Invalid path: outside project workspace.");
  }
  return resolvedTarget;
}

/** Build a scrubbed environment file for Docker --env-file so secrets never appear in `ps aux`. */
export function formatDockerEnvFile(secrets: Record<string, string>): string {
  const lines = ["TERM=xterm-256color", "NODE_ENV=development"];
  for (const [key, val] of Object.entries(secrets)) {
    if (!/^[A-Z_][A-Z0-9_]{0,127}$/.test(key)) continue;
    // Strip newlines to keep Docker --env-file strictly one KEY=VALUE per line
    const safeVal = String(val).replace(/[\r\n]/g, "");
    lines.push(`${key}=${safeVal}`);
  }
  return lines.join("\n") + "\n";
}

export function registerProjectShellNamespace(
  io: SocketIOServer,
  opts: { dockerAvailable: () => boolean; dockerImage: string; log: (msg: string, source?: string) => void },
) {
  const ns = io.of("/project-shell");
  let activeTotal = 0;
  const activeByUser = new Map<string, number>();

  ns.use(async (socket, next) => {
    try {
      const req = socket.request as any;
      const userId: string | undefined = req?.user?.claims?.sub || req?.user?.claims?.id;
      if (!userId) return next(new Error("Unauthorized: sign in to open a project shell."));

      const rawProjectId = socket.handshake.auth?.projectId ?? socket.handshake.query?.projectId;
      const projectId = Number(rawProjectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        return next(new Error("Missing or invalid projectId."));
      }

      const project = await getOrInitOwnedProjectVault(projectId, userId);
      if (!project) {
        return next(new Error("Forbidden: you do not own this project."));
      }

      if (activeTotal >= MAX_GLOBAL_PROJECT_SHELLS) {
        return next(new Error("Server shell capacity reached. Please try again shortly."));
      }
      const userCount = activeByUser.get(userId) || 0;
      if (userCount >= MAX_USER_PROJECT_SHELLS) {
        return next(new Error("Maximum concurrent project shells reached for your account (2)."));
      }

      (socket as any).afroUserId = userId;
      (socket as any).afroProjectId = projectId;
      (socket as any).afroProjectName = project.name || `Project #${projectId}`;
      next();
    } catch (err: any) {
      next(new Error("Shell authentication failed."));
    }
  });

  ns.on("connection", async (socket) => {
    const userId: string = (socket as any).afroUserId;
    const projectId: number = (socket as any).afroProjectId;
    const projectName: string = (socket as any).afroProjectName;

    if (!opts.dockerAvailable()) {
      socket.emit(
        "output",
        `\r\n\x1b[33m[Afro AI Project Shell — ${projectName} (#${projectId})]\x1b[0m\r\n` +
        `Isolated Docker container sandbox is unavailable in this environment.\r\n` +
        `Your project vault and secrets remain isolated and encrypted.\r\n` +
        `Per-project shells run inside isolated Docker containers on production.\r\n`,
      );
      socket.emit("status", { status: "unavailable", projectId, projectName });
      socket.disconnect(true);
      return;
    }

    activeTotal++;
    activeByUser.set(userId, (activeByUser.get(userId) || 0) + 1);
    const sessionId = randomUUID().slice(0, 10);
    const containerName = `afroai-proj-${projectId}-${sessionId}`;
    let envFilePath: string | null = null;
    let ptyProcess: any = null;
    let idleTimer: NodeJS.Timeout | null = null;
    let hardTimer: NodeJS.Timeout | null = null;
    let cleanedUp = false;

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (hardTimer) clearTimeout(hardTimer);
      try { ptyProcess?.kill("SIGKILL"); } catch {}
      try { execSync(`docker rm -f ${containerName}`, { stdio: "ignore", timeout: 5000 }); } catch {}
      if (envFilePath) {
        fs.unlink(envFilePath).catch(() => {});
        envFilePath = null;
      }
      activeTotal = Math.max(0, activeTotal - 1);
      const nextCount = Math.max(0, (activeByUser.get(userId) || 1) - 1);
      if (nextCount === 0) activeByUser.delete(userId);
      else activeByUser.set(userId, nextCount);
    };

    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        socket.emit("output", "\r\n\x1b[33m[Project shell closed: 15 minutes of inactivity]\x1b[0m\r\n");
        cleanup();
        socket.disconnect(true);
      }, PROJECT_SHELL_IDLE_MS);
    };

    hardTimer = setTimeout(() => {
      socket.emit("output", "\r\n\x1b[33m[Project shell closed: 30 minute session limit reached]\x1b[0m\r\n");
      cleanup();
      socket.disconnect(true);
    }, PROJECT_SHELL_HARD_MAX_MS);

    try {
      const workspaceDir = await getProjectWorkspaceDir(userId, projectId);
      const projectSecrets = await getProjectRuntimeSecrets(projectId, userId);
      const secretCount = Object.keys(projectSecrets).length;

      envFilePath = path.join("/tmp", `afro-env-${sessionId}.env`);
      await fs.writeFile(envFilePath, formatDockerEnvFile(projectSecrets), { mode: 0o600 });

      const pty = require("node-pty");
      ptyProcess = pty.spawn(
        "docker",
        [
          "run", "--rm", "-it",
          "--name", containerName,
          "--memory=256m",
          "--cpus=.5",
          "--network=none",
          "--read-only",
          "--tmpfs", "/tmp:rw,noexec,nosuid,size=32m",
          "-v", `${workspaceDir}:/home/afro-user/workspace:rw`,
          "-w", "/home/afro-user/workspace",
          "--env-file", envFilePath,
          opts.dockerImage,
        ],
        {
          name: "xterm-256color",
          cols: 80,
          rows: 24,
          // Strictly scrubbed host env for docker CLI invocation — never pass founder secrets
          env: { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", TERM: "xterm-256color" },
        },
      );

      // Remove ephemeral env file shortly after container creation so secrets do not linger on disk
      const toUnlink = envFilePath;
      setTimeout(() => { fs.unlink(toUnlink).catch(() => {}); }, 4000);

      opts.log(`[ProjectShell] Started session ${sessionId} for user=${userId} project=${projectId} secrets=${secretCount}`, "shell");
      socket.emit("status", { status: "connected", projectId, projectName, secretCount });
      socket.emit(
        "output",
        `\r\n\x1b[32m[Afro AI Project Shell]\x1b[0m Project: \x1b[1m${projectName}\x1b[0m (#${projectId})  •  Isolated Docker sandbox  •  ${secretCount} project secret(s) loaded\r\n\r\n`,
      );

      resetIdle();
      ptyProcess.onData((data: string) => {
        socket.emit("output", data);
      });
      ptyProcess.onExit(() => {
        socket.emit("output", "\r\n\x1b[33m[Project shell exited]\x1b[0m\r\n");
        cleanup();
        socket.disconnect(true);
      });
      socket.on("input", (data: string) => {
        if (typeof data !== "string" || data.length > 4096) return;
        resetIdle();
        try { ptyProcess?.write(data); } catch {}
      });
      socket.on("resize", ({ cols, rows }: { cols?: number; rows?: number } = {}) => {
        const c = Math.max(20, Math.min(240, Number(cols) || 80));
        const r = Math.max(5, Math.min(80, Number(rows) || 24));
        try { ptyProcess?.resize(c, r); } catch {}
      });
      socket.on("disconnect", () => {
        cleanup();
      });
    } catch (err: any) {
      opts.log(`[ProjectShell] Failed to start for project=${projectId}: ${err?.message || "unknown"}`, "shell");
      socket.emit("output", "\r\n\x1b[31m[Project shell failed to initialize]\x1b[0m\r\n");
      cleanup();
      socket.disconnect(true);
    }
  });
}
