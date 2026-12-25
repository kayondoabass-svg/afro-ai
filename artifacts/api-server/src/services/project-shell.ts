import { disconnectWhenSignedOut } from "../replit_integrations/auth/sessionWatch";
import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { execSync, spawn, type ChildProcess } from "child_process";
import type { Server as SocketIOServer, Socket } from "socket.io";
import { pool } from "../db";
import { listProjectFiles } from "../project-files";
import { getOrInitOwnedProjectVault, getProjectRuntimeSecrets } from "./vaultService";

const WORKSPACES_ROOT = path.resolve(process.env.WORKSPACES_ROOT || "/tmp/afro-workspaces");
const MAX_GLOBAL_PROJECT_SHELLS = 15;
const MAX_USER_PROJECT_SHELLS = 2;
const PROJECT_SHELL_IDLE_MS = 15 * 60 * 1000;
const PROJECT_SHELL_HARD_MAX_MS = 30 * 60 * 1000;
const MAX_LOG_ENTRIES = 500;
const MAX_SYNC_FILES = 150;
const MAX_SYNC_FILE_BYTES = 512 * 1024;

export interface ConsoleLogEntry {
  channel: "run" | "shell";
  type: "stdout" | "stderr" | "system";
  data: string;
  timestamp: string;
  exitCode?: number | null;
}

export const RUN_PRESETS: Record<string, string[]> = {
  run_js: ["node", "index.js"],
  npm_start: ["npm", "start"],
  npm_test: ["npm", "test"],
  npm_build: ["npm", "run", "build"],
};

const recentLogs = new Map<string, ConsoleLogEntry[]>();
const activeSocketsByProject = new Map<number, Set<Socket>>();

function logKey(userId: string, projectId: number): string {
  return `${userId}:${projectId}`;
}

export function appendConsoleLog(
  userId: string,
  projectId: number,
  entry: Omit<ConsoleLogEntry, "timestamp">,
): ConsoleLogEntry {
  const key = logKey(userId, projectId);
  const list = recentLogs.get(key) || [];
  const full: ConsoleLogEntry = {
    ...entry,
    timestamp: new Date().toISOString(),
  };
  list.push(full);
  if (list.length > MAX_LOG_ENTRIES) {
    list.splice(0, list.length - MAX_LOG_ENTRIES);
  }
  recentLogs.set(key, list);
  return full;
}

export function getConsoleHistory(userId: string, projectId: number): ConsoleLogEntry[] {
  return recentLogs.get(logKey(userId, projectId)) || [];
}

export function clearConsoleHistory(userId: string, projectId: number): void {
  recentLogs.delete(logKey(userId, projectId));
}

/** Notify active shells for a project when its Secret Box changes so they reconnect with fresh env vars. */
export function notifyProjectSecretsChanged(projectId: number): void {
  const sockets = activeSocketsByProject.get(projectId);
  if (!sockets || sockets.size === 0) return;
  for (const sock of sockets) {
    try {
      sock.emit("log", {
        channel: "shell",
        type: "system",
        data: "\n[Secret Box updated — reconnecting container to load fresh encrypted secrets...]\n",
        timestamp: new Date().toISOString(),
      });
      sock.emit("secrets_updated", { projectId });
      sock.disconnect(true);
    } catch {}
  }
}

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
  const lines = ["TERM=xterm-256color", "NODE_ENV=development", "HOME=/home/afro-user/workspace"];
  for (const [key, val] of Object.entries(secrets)) {
    if (!/^[A-Z_][A-Z0-9_]{0,127}$/.test(key)) continue;
    const safeVal = String(val).replace(/[\r\n]/g, "");
    lines.push(`${key}=${safeVal}`);
  }
  return lines.join("\n") + "\n";
}

/**
 * Hardened Docker container arguments for per-project tenant sandboxes.
 * Even if a user or prompt injection runs `rm -rf /` or a fork bomb, the host VPS
 * and all other tenants remain completely untouched.
 */
export function buildHardenedDockerArgs(opts: {
  containerName: string;
  workspaceDir: string;
  envFilePath: string;
  dockerImage: string;
}): string[] {
  return [
    "run", "--rm", "-it",
    "--name", opts.containerName,
    "--memory=256m",
    "--memory-swap=256m",
    "--cpus=.5",
    "--pids-limit=64",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    "--network=none",
    "--read-only",
    "--add-host=metadata.google.internal:127.0.0.1",
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=32m",
    "-v", `${opts.workspaceDir}:/home/afro-user/workspace:rw`,
    "-w", "/home/afro-user/workspace",
    "--env-file", opts.envFilePath,
    opts.dockerImage,
  ];
}

/** Materialize the owner's saved text project files safely inside their isolated workspace directory. */
async function syncProjectFilesToWorkspace(userId: string, projectId: number, workspaceDir: string): Promise<number> {
  let written = 0;
  try {
    const convRes = await pool.query<{ id: number }>(
      `SELECT id FROM conversations WHERE project_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 1`,
      [projectId, userId],
    );
    const conversationId = convRes.rows[0]?.id;
    if (!conversationId) return 0;

    const files = await listProjectFiles(userId, conversationId);
    for (const file of files.slice(0, MAX_SYNC_FILES)) {
      if (!file?.path || file.encoding || file.language === "binary" || typeof file.content !== "string") continue;
      if (Buffer.byteLength(file.content, "utf8") > MAX_SYNC_FILE_BYTES) continue;
      try {
        const dest = resolveInsideWorkspace(workspaceDir, file.path);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.writeFile(dest, file.content, "utf8");
        written++;
      } catch {
        // Skip any file whose path fails strict workspace containment
      }
    }
  } catch {
    // Non-fatal: empty workspace still opens cleanly
  }
  return written;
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
    } catch {
      next(new Error("Shell authentication failed."));
    }
  });

  ns.on("connection", async (socket) => {
    disconnectWhenSignedOut(socket);
    const userId: string = (socket as any).afroUserId;
    const projectId: number = (socket as any).afroProjectId;
    const projectName: string = (socket as any).afroProjectName;

    // Replay recent console logs for this project immediately
    socket.emit("history", { logs: getConsoleHistory(userId, projectId) });

    if (!opts.dockerAvailable()) {
      const msg =
        `[Afro AI Project Console — ${projectName} (#${projectId})]\n` +
        `Isolated Docker container sandbox is unavailable in this dev environment.\n` +
        `Host execution is blocked by design so tenant commands can never touch the host server.\n` +
        `Per-project containers (--cap-drop=ALL, --pids-limit=64, --network=none, --read-only) run live on production.\n`;
      socket.emit("output", msg);
      socket.emit("log", { channel: "shell", type: "system", data: msg, timestamp: new Date().toISOString() });
      socket.emit("status", { status: "unavailable", projectId, projectName });
      socket.disconnect(true);
      return;
    }

    activeTotal++;
    activeByUser.set(userId, (activeByUser.get(userId) || 0) + 1);
    let projSet = activeSocketsByProject.get(projectId);
    if (!projSet) {
      projSet = new Set();
      activeSocketsByProject.set(projectId, projSet);
    }
    projSet.add(socket);

    const sessionId = randomUUID().slice(0, 10);
    const containerName = `afroai-proj-${projectId}-${sessionId}`;
    let envFilePath: string | null = null;
    let ptyProcess: any = null;
    let activeRunProc: ChildProcess | null = null;
    let idleTimer: NodeJS.Timeout | null = null;
    let hardTimer: NodeJS.Timeout | null = null;
    let cleanedUp = false;

    const emitLog = (entry: Omit<ConsoleLogEntry, "timestamp">) => {
      const full = appendConsoleLog(userId, projectId, entry);
      socket.emit("log", full);
      return full;
    };

    const stopActiveRun = () => {
      if (!activeRunProc) return false;
      try { activeRunProc.kill("SIGTERM"); } catch {}
      activeRunProc = null;
      try {
        execSync(`docker exec ${containerName} pkill -f "node|npm" || true`, { stdio: "ignore", timeout: 3000 });
      } catch {}
      socket.emit("run_status", { running: false });
      return true;
    };

    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (hardTimer) clearTimeout(hardTimer);
      stopActiveRun();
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
      const set = activeSocketsByProject.get(projectId);
      if (set) {
        set.delete(socket);
        if (set.size === 0) activeSocketsByProject.delete(projectId);
      }
    };

    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        emitLog({ channel: "shell", type: "system", data: "\n[Project shell closed: 15 minutes of inactivity]\n" });
        cleanup();
        socket.disconnect(true);
      }, PROJECT_SHELL_IDLE_MS);
    };

    hardTimer = setTimeout(() => {
      emitLog({ channel: "shell", type: "system", data: "\n[Project shell closed: 30 minute session limit reached]\n" });
      cleanup();
      socket.disconnect(true);
    }, PROJECT_SHELL_HARD_MAX_MS);

    try {
      const workspaceDir = await getProjectWorkspaceDir(userId, projectId);
      const syncedFiles = await syncProjectFilesToWorkspace(userId, projectId, workspaceDir);
      const projectSecrets = await getProjectRuntimeSecrets(projectId, userId);
      const secretCount = Object.keys(projectSecrets).length;

      envFilePath = path.join("/tmp", `afro-env-${sessionId}.env`);
      await fs.writeFile(envFilePath, formatDockerEnvFile(projectSecrets), { mode: 0o600 });

      const pty = require("node-pty");
      const dockerArgs = buildHardenedDockerArgs({
        containerName,
        workspaceDir,
        envFilePath,
        dockerImage: opts.dockerImage,
      });

      ptyProcess = pty.spawn("docker", dockerArgs, {
        name: "xterm-256color",
        cols: 80,
        rows: 24,
        env: { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", TERM: "xterm-256color" },
      });

      const toUnlink = envFilePath;
      setTimeout(() => { fs.unlink(toUnlink).catch(() => {}); }, 4000);

      opts.log(
        `[ProjectShell] Started hardened session ${sessionId} user=${userId} project=${projectId} files=${syncedFiles} secrets=${secretCount}`,
        "shell",
      );
      socket.emit("status", { status: "connected", projectId, projectName, secretCount, syncedFiles });
      emitLog({
        channel: "shell",
        type: "system",
        data: `[Connected to hardened container for ${projectName} (#${projectId}) • ${syncedFiles} file(s) synced • ${secretCount} secret(s) injected • 256MB RAM / 0.5 CPU / 64 PIDs / --cap-drop=ALL]\n`,
      });

      resetIdle();

      ptyProcess.onData((data: string) => {
        const clean = String(data).replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
        socket.emit("output", data);
        if (clean) emitLog({ channel: "shell", type: "stdout", data: clean });
      });

      ptyProcess.onExit(() => {
        emitLog({ channel: "shell", type: "system", data: "\n[Project shell exited]\n" });
        cleanup();
        socket.disconnect(true);
      });

      socket.on("input", (data: string) => {
        if (typeof data !== "string" || data.length > 4096) return;
        resetIdle();
        try { ptyProcess?.write(data); } catch {}
      });

      socket.on("run_code", (payload: { preset?: string } = {}) => {
        const presetKey = typeof payload?.preset === "string" ? payload.preset : "run_js";
        const cmd = RUN_PRESETS[presetKey] || RUN_PRESETS.run_js;
        resetIdle();
        stopActiveRun();

        emitLog({ channel: "run", type: "system", data: `\n▶ Running: ${cmd.join(" ")}\n` });
        socket.emit("run_status", { running: true, preset: presetKey });

        const proc = spawn("docker", ["exec", "-w", "/home/afro-user/workspace", containerName, ...cmd], {
          env: { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin" },
        });
        activeRunProc = proc;

        proc.stdout?.on("data", (chunk: Buffer) => {
          emitLog({ channel: "run", type: "stdout", data: chunk.toString("utf8") });
        });
        proc.stderr?.on("data", (chunk: Buffer) => {
          emitLog({ channel: "run", type: "stderr", data: chunk.toString("utf8") });
        });
        proc.on("close", (code: number | null) => {
          if (activeRunProc === proc) activeRunProc = null;
          emitLog({
            channel: "run",
            type: "system",
            data: `\n■ Exited with code ${code ?? "unknown"}\n`,
            exitCode: code,
          });
          socket.emit("run_status", { running: false, exitCode: code });
        });
        proc.on("error", () => {
          if (activeRunProc === proc) activeRunProc = null;
          emitLog({ channel: "run", type: "stderr", data: "\n[Failed to start preset inside container]\n" });
          socket.emit("run_status", { running: false, exitCode: -1 });
        });
      });

      socket.on("stop_run", () => {
        resetIdle();
        if (stopActiveRun()) {
          emitLog({ channel: "run", type: "system", data: "\n■ Run stopped by user.\n" });
        }
      });

      socket.on("clear_logs", () => {
        clearConsoleHistory(userId, projectId);
        socket.emit("cleared");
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
      emitLog({ channel: "shell", type: "stderr", data: "\n[Project shell failed to initialize]\n" });
      cleanup();
      socket.disconnect(true);
    }
  });
}
