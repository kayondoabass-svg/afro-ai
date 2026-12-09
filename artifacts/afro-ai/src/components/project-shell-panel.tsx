import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Terminal as TerminalIcon, Wifi, WifiOff, RefreshCw, Shield } from "lucide-react";

type ShellStatus = "disconnected" | "connecting" | "connected" | "unavailable" | "error";

export function ProjectShellPanel({ projectId, projectName }: { projectId: number; projectName?: string }) {
  const [status, setStatus] = useState<ShellStatus>("disconnected");
  const [output, setOutput] = useState("");
  const [command, setCommand] = useState("");
  const [secretCount, setSecretCount] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [sessionNonce, setSessionNonce] = useState(0);
  const socketRef = useRef<any>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!Number.isInteger(projectId) || projectId <= 0) return;
    let active = true;
    setOutput("");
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

        socket.on("status", (payload: { status?: ShellStatus; secretCount?: number }) => {
          if (!active) return;
          if (payload?.status) setStatus(payload.status);
          if (typeof payload?.secretCount === "number") setSecretCount(payload.secretCount);
        });

        socket.on("output", (chunk: string) => {
          if (!active) return;
          // Strip basic ANSI escape codes for clean readable pre output
          const clean = String(chunk).replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
          setOutput((prev) => (prev.length > 40_000 ? prev.slice(-30_000) + clean : prev + clean));
        });

        socket.on("connect_error", (err: Error) => {
          if (!active) return;
          setStatus("error");
          setErrorMsg(err.message || "Could not connect to project shell.");
        });

        socket.on("disconnect", () => {
          if (!active) return;
          setStatus((prev) => (prev === "unavailable" || prev === "error" ? prev : "disconnected"));
        });
      } catch (err: any) {
        if (!active) return;
        setStatus("error");
        setErrorMsg(err?.message || "Failed to initialize shell client.");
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
  }, [output]);

  const handleRun = (e: React.FormEvent) => {
    e.preventDefault();
    if (!socketRef.current || status !== "connected" || !command.trim()) return;
    socketRef.current.emit("input", `${command}\n`);
    setCommand("");
  };

  return (
    <div className="space-y-3" data-testid={`project-shell-panel-${projectId}`}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <TerminalIcon className="w-4 h-4 text-emerald-500" />
          <span className="text-sm font-medium">
            {projectName || `Project #${projectId}`} Shell
          </span>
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
        Isolated per-project container with only this project's workspace folder and decrypted secrets—never shared with other users or host credentials.
      </p>

      {errorMsg && (
        <div className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-md p-2.5">
          {errorMsg}
        </div>
      )}

      <div className="flex flex-col h-72 rounded-lg border bg-zinc-950 text-zinc-100 overflow-hidden font-mono text-xs">
        <pre className="flex-1 p-3 overflow-y-auto whitespace-pre-wrap leading-relaxed">
          {output || (status === "connecting" ? "Connecting to isolated project container..." : "Ready.")}
          <div ref={bottomRef} />
        </pre>
        <form onSubmit={handleRun} className="flex items-center border-t border-zinc-800 bg-zinc-900">
          <span className="px-3 py-2 text-emerald-400 select-none">$</span>
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            disabled={status !== "connected"}
            placeholder={status === "connected" ? "Enter command for this project..." : "Shell not connected"}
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
            Run
          </Button>
        </form>
      </div>
    </div>
  );
}
