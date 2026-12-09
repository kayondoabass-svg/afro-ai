import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Terminal as TerminalIcon, Wifi, WifiOff, RefreshCw, Shield, Play, Square, Trash2 } from "lucide-react";

type ShellStatus = "disconnected" | "connecting" | "connected" | "unavailable" | "error";

interface ConsoleLogEntry {
  channel: "run" | "shell";
  type: "stdout" | "stderr" | "system";
  data: string;
  timestamp?: string;
  exitCode?: number | null;
}

export function ProjectShellPanel({ projectId, projectName }: { projectId: number; projectName?: string }) {
  const [status, setStatus] = useState<ShellStatus>("disconnected");
  const [logs, setLogs] = useState<ConsoleLogEntry[]>([]);
  const [filter, setFilter] = useState<"all" | "run" | "shell">("all");
  const [preset, setPreset] = useState<string>("run_js");
  const [running, setRunning] = useState(false);
  const [command, setCommand] = useState("");
  const [secretCount, setSecretCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionNonce, setSessionNonce] = useState(0);
  const socketRef = useRef<any>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!Number.isInteger(projectId) || projectId <= 0) return;
    let active = true;
    setLogs([]);
    setRunning(false);
    setErrorMsg(null);
    setSecretCount(null);
    setStatus("connecting");

    (async () => {
      try {
        const { io } = await import("socket.io-client");
        if (!active) return;

        const socket = io("/project-shell", {
          path: "/shell-ws",
          withCredentials: true,
          auth: { projectId },
          transports: ["websocket"],
          reconnection: false,
        });
        socketRef.current = socket;

        socket.on("connect", () => {
          if (!active) return;
          setStatus("connected");
        });

        socket.on("history", (payload: { logs?: ConsoleLogEntry[] }) => {
          if (!active || !Array.isArray(payload?.logs)) return;
          setLogs(payload.logs);
        });

        socket.on("log", (entry: ConsoleLogEntry) => {
          if (!active || !entry) return;
          setLogs((prev) => (prev.length >= 500 ? [...prev.slice(-499), entry] : [...prev, entry]));
        });

        socket.on("run_status", (payload: { running?: boolean }) => {
          if (!active) return;
          setRunning(Boolean(payload?.running));
        });

        socket.on("cleared", () => {
          if (!active) return;
          setLogs([]);
        });

        socket.on("secrets_updated", () => {
          if (!active) return;
          // Automatically reconnect to load fresh decrypted secrets into a clean container
          setTimeout(() => {
            if (active) setSessionNonce((n) => n + 1);
          }, 500);
        });

        socket.on("status", (payload: { status?: ShellStatus; secretCount?: number }) => {
          if (!active) return;
          if (payload?.status) setStatus(payload.status);
          if (typeof payload?.secretCount === "number") setSecretCount(payload.secretCount);
        });

        socket.on("connect_error", (err: Error) => {
          if (!active) return;
          setStatus("error");
          setErrorMsg(err.message || "Could not connect to project console.");
        });

        socket.on("disconnect", () => {
          if (!active) return;
          setRunning(false);
          setStatus((prev) => (prev === "unavailable" || prev === "error" ? prev : "disconnected"));
        });
      } catch (err: any) {
        if (!active) return;
        setStatus("error");
        setErrorMsg(err?.message || "Failed to initialize console client.");
      }
    })();

    return () => {
      active = false;
      try { socketRef.current?.disconnect(); } catch {}
      socketRef.current = null;
    };
  }, [projectId, sessionNonce]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs, filter]);

  const handleRunCommand = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socketRef.current || status !== "connected" || !command.trim()) return;
    socketRef.current.emit("input", `${command}\n`);
    setCommand("");
  };

  const handleRunPreset = () => {
    if (!socketRef.current || status !== "connected") return;
    socketRef.current.emit("run_code", { preset });
  };

  const handleStopRun = () => {
    if (!socketRef.current) return;
    socketRef.current.emit("stop_run");
  };

  const handleClear = () => {
    if (socketRef.current && status === "connected") {
      socketRef.current.emit("clear_logs");
    } else {
      setLogs([]);
    }
  };

  const visibleLogs = logs.filter((entry) => (filter === "all" ? true : entry.channel === filter));

  return (
    <div className="space-y-3" data-testid={`project-shell-panel-${projectId}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <TerminalIcon className="w-4 h-4 text-emerald-500" />
          <span className="text-sm font-medium">{projectName || `Project #${projectId}`} Console</span>
          <Badge variant={status === "connected" ? "default" : "secondary"} className="text-[11px] gap-1">
            {status === "connected" ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {status}
          </Badge>
          {secretCount !== null && (
            <Badge variant="outline" className="text-[11px] font-mono">
              {secretCount} secret{secretCount === 1 ? "" : "s"} injected
            </Badge>
          )}
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => setSessionNonce((n) => n + 1)}
          data-testid="button-reconnect-project-shell"
        >
          <RefreshCw className="w-3.5 h-3.5 mr-1" /> Reconnect
        </Button>
      </div>

      <p className="text-xs text-muted-foreground flex items-center gap-1.5">
        <Shield className="w-3.5 h-3.5 text-emerald-500 flex-shrink-0" />
        Hardened per-project container (non-root, --cap-drop=ALL, 64 PID cap, 256 MB RAM, isolated network) with only this project's files and encrypted secrets.
      </p>

      {errorMsg && (
        <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-md p-2.5">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-col h-96 rounded-lg border bg-zinc-950 text-zinc-100 overflow-hidden font-mono text-xs">
        {/* Toolbar: Run Presets + Channel Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-zinc-900 border-b border-zinc-800">
          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={preset}
              onChange={(e) => setPreset(e.target.value)}
              className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-xs text-zinc-100"
              data-testid="select-console-preset"
            >
              <option value="run_js">node index.js</option>
              <option value="npm_start">npm start</option>
              <option value="npm_test">npm test</option>
              <option value="npm_build">npm run build</option>
            </select>

            {!running ? (
              <Button
                type="button"
                size="sm"
                className="h-7 px-2.5 text-xs gap-1 bg-emerald-600 hover:bg-emerald-500 text-white"
                onClick={handleRunPreset}
                disabled={status !== "connected"}
                data-testid="button-console-run"
              >
                <Play className="w-3 h-3" /> Run
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                className="h-7 px-2.5 text-xs gap-1"
                onClick={handleStopRun}
                data-testid="button-console-stop"
              >
                <Square className="w-3 h-3" /> Stop
              </Button>
            )}

            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-zinc-300 hover:text-white gap-1"
              onClick={handleClear}
              data-testid="button-console-clear"
            >
              <Trash2 className="w-3 h-3" /> Clear
            </Button>
          </div>

          <div className="flex items-center gap-1 bg-zinc-950 p-0.5 rounded border border-zinc-800">
            {(["all", "run", "shell"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-2 py-0.5 rounded text-[11px] capitalize ${
                  filter === tab ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-zinc-200"
                }`}
                data-testid={`tab-console-filter-${tab}`}
              >
                {tab === "run" ? "Run Output" : tab}
              </button>
            ))}
          </div>
        </div>

        {/* Logs & Terminal Stream */}
        <div className="flex-1 p-3 overflow-y-auto whitespace-pre-wrap leading-relaxed">
          {visibleLogs.length === 0 ? (
            <span className="text-zinc-500">
              {status === "connecting"
                ? "Connecting to isolated project container..."
                : 'Click "Run" to execute a preset or type a shell command below.'}
            </span>
          ) : (
            visibleLogs.map((entry, idx) => {
              let colorClass = "text-zinc-200";
              if (entry.type === "stderr") colorClass = "text-red-400";
              else if (entry.type === "system") colorClass = "text-amber-300";
              else if (entry.channel === "shell") colorClass = "text-sky-300";
              return (
                <span key={idx} className={colorClass}>
                  {entry.data}
                </span>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        {/* Interactive Shell Command Bar */}
        <form onSubmit={handleRunCommand} className="flex items-center border-t border-zinc-800 bg-zinc-900">
          <span className="px-3 py-2 text-emerald-400 select-none">$</span>
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            disabled={status !== "connected"}
            placeholder={status === "connected" ? "Type shell command (e.g., ls -la, node -v)..." : "Shell not connected"}
            className="flex-1 bg-transparent py-2 pr-3 text-zinc-100 focus:outline-none disabled:opacity-50"
            data-testid="input-project-shell-command"
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            className="rounded-none h-full px-4"
            disabled={status !== "connected" || !command.trim()}
            data-testid="button-run-project-shell-command"
          >
            Send
          </Button>
        </form>
      </div>
    </div>
  );
}
