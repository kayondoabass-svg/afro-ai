import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { io } from "socket.io-client";
import {
  useGetProductChatConnection, useConnectProductChat, useDisconnectProductChat, useGetMcpManagement,
  useRequestFounderMcpAction, useDecideMcpOperation, useGetFounderProgrammeReplies,
  getGetProductChatConnectionQueryKey, type McpOperation, type ProgrammeReply,
} from "@workspace/api-client-react";
import { AlertTriangle, Link2, Link2Off, MailX, RefreshCw, ShieldCheck, Radio } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import FounderReply from "@/components/programmes/FounderReply";
import type { Programme, ProgrammeDetail, Workspace } from "@/components/programmes/programme-types";
import { apiErrorMessage, isExpired, managementKey, ownerKey, prettyJson, statusInfo, useMcpOwnerReset } from "@/lib/mcp";

export const FOUNDER_SCOPES = ["founder:read", "founder:draft", "founder:reply"] as const;
export const MCP_RETURN_EVENT = "afro-ai:mcp-connection";
const POLL = 15000;
const FOUNDER_TOOLS = new Set(["founder_reply_send", "founder_reply_save"]);

export type LiveStatus = "connected" | "reconnecting" | "polling";

/** Builds the exact send args strictly from saved history; nothing here is user-editable. */
export function buildSendArgs(programme: Programme, applicationId: number, reply: ProgrammeReply, sender: string) {
  return { programme, applicationId, replyId: reply.id, revision: reply.revision, recipient: reply.recipient,
    subject: reply.subject, text: reply.text, sender };
}

export function hasFounderReplyScope(scopes: string[] | undefined) {
  return !!scopes?.includes("founder:reply");
}

/** Opens a centered blank popup synchronously so browsers treat it as user-initiated. */
export function openCenteredPopup(): Window | null {
  const w = 520, h = 720;
  const left = Math.max(0, (window.screenX || 0) + (window.outerWidth - w) / 2);
  const top = Math.max(0, (window.screenY || 0) + (window.outerHeight - h) / 2);
  try { return window.open("about:blank", "afro-founder-mcp", `popup=yes,width=${w},height=${h},left=${left},top=${top}`); }
  catch { return null; }
}

function useFounderInboxSocket(owner: string, onChange: () => void): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>("polling");
  const cb = useRef(onChange); cb.current = onChange;
  useEffect(() => {
    if (!owner) return;
    const socket = io("/founder-inbox", { path: "/shell-ws", withCredentials: true, transports: ["websocket", "polling"] });
    socket.on("connect", () => { setStatus("connected"); cb.current(); });
    socket.on("disconnect", () => setStatus("reconnecting"));
    socket.on("connect_error", () => setStatus("polling"));
    socket.io.on("reconnect_attempt", () => setStatus("reconnecting"));
    socket.on("founder:inbox:changed", () => cb.current());
    return () => { socket.removeAllListeners(); socket.io.removeAllListeners(); socket.disconnect(); };
  }, [owner]);
  return status;
}

export default function FounderMcp({ mode = false, onModeChange }: { mode?: boolean; onModeChange?: (active: boolean) => void } = {}) {
  const { user } = useAuth();
  const owner = ownerKey(user);
  const isFounder = (user as { isFounder?: boolean } | null)?.isFounder === true;
  useMcpOwnerReset(owner);
  const qc = useQueryClient();
  const sensitive = { enabled: !!owner && isFounder, staleTime: 0, gcTime: 0, refetchInterval: POLL, retry: false } as const;
  const connKey = [...getGetProductChatConnectionQueryKey(), { owner, founder: true }];
  const conn = useGetProductChatConnection({ query: { queryKey: connKey, ...sensitive } });
  const mgmt = useGetMcpManagement({ query: { queryKey: managementKey(owner), ...sensitive } });
  const connect = useConnectProductChat();
  const disconnect = useDisconnectProductChat();
  const request = useRequestFounderMcpAction();
  const decide = useDecideMcpOperation();
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const popupRef = useRef<Window | null>(null);

  const [programme, setProgramme] = useState<Programme>("affiliate");
  const [appId, setAppId] = useState<number | null>(null);
  const [replyId, setReplyId] = useState("");

  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: connKey });
    void qc.invalidateQueries({ queryKey: managementKey(owner) });
    void qc.invalidateQueries({ predicate: q => {
      const k = q.queryKey[0];
      return k === "founder-replies" || (typeof k === "string" && k.startsWith("/api/founder/programmes"));
    } });
  };
  const refreshRef = useRef(refreshAll); refreshRef.current = refreshAll;
  const live = useFounderInboxSocket(isFounder ? owner : "", () => refreshRef.current());

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !popupRef.current || e.source !== popupRef.current) return;
      const d = e.data as { type?: string; status?: string } | null;
      if (!d || d.type !== MCP_RETURN_EVENT) return;
      setMsg(d.status === "connected" ? "Connection updated. Checking granted permissions." : "Connection cancelled. No access was added.");
      popupRef.current = null;
      refreshRef.current();
    };
    window.addEventListener("message", onMessage);
    const watch = window.setInterval(() => {
      if (popupRef.current && popupRef.current.closed) { popupRef.current = null; setMsg("Window closed. Refreshed the connection state."); refreshRef.current(); }
    }, 1000);
    return () => { window.removeEventListener("message", onMessage); window.clearInterval(watch); };
  }, []);

  const startConnect = async () => {
    setErr(""); setMsg("");
    const standalone =
      typeof window !== "undefined" && (
        window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
        (navigator as { standalone?: boolean }).standalone === true
      );
    const popup = standalone ? null : openCenteredPopup();
    popupRef.current = popup;
    try {
      const { redirectUrl } = await connect.mutateAsync({ data: { founder: true } });
      const url = new URL(redirectUrl, window.location.origin);
      if (url.origin !== window.location.origin) throw new Error("Unexpected consent address");
      if (popup && !popup.closed) { popup.location.href = url.toString(); setMsg("Finish choosing permissions in the opened window."); }
      else { window.location.assign(url.toString()); }
    } catch (e) {
      popup?.close(); popupRef.current = null;
      setErr(apiErrorMessage(e, "Could not start the founder connection."));
    }
  };

  const revoke = async () => {
    if (!window.confirm("Revoke founder assistant access? Pending actions stay listed until they expire.")) return;
    setErr("");
    try { await disconnect.mutateAsync(); setMsg("Access revoked."); refreshAll(); }
    catch (e) { setErr(apiErrorMessage(e, "Could not revoke access.")); }
  };

  const list = useQuery<{ items: Workspace[] }>({
    queryKey: [`/api/founder/programmes?programme=${programme}&page=1`, { owner }],
    queryFn: async () => {
      const r = await fetch(`/api/founder/programmes?programme=${programme}&page=1`, { credentials: "include" });
      if (!r.ok) throw new Error(`Programme list failed (${r.status})`);
      return r.json();
    },
    ...sensitive,
  });
  const detail = useQuery<ProgrammeDetail>({
    queryKey: [`/api/founder/programmes/${programme}/${appId}`, { owner }],
    enabled: sensitive.enabled && appId !== null, gcTime: 0, staleTime: 0, refetchInterval: POLL, retry: false,
  });
  const history = useGetFounderProgrammeReplies(programme, appId ?? 0, { query: {
    queryKey: ["founder-replies", owner, programme, appId ?? 0], ...sensitive, enabled: sensitive.enabled && appId !== null,
  } });
  const drafts = (history.data?.replies ?? []).filter(r => r.state === "draft");
  const chosen = drafts.find(r => r.id === replyId);
  const emails = useMemo(() => (Array.isArray(detail.data?.emails) ? detail.data!.emails : []), [detail.data]);

  const connected = conn.data?.connected === true;
  const canReply = connected && hasFounderReplyScope(conn.data?.scopes);
  const needsReconnect = connected && !FOUNDER_SCOPES.some(s => conn.data?.scopes.includes(s));

  const eligible = connected && FOUNDER_SCOPES.some(s => conn.data?.scopes.includes(s));
  const modeCb = useRef(onModeChange); modeCb.current = onModeChange;
  useEffect(() => { if (!eligible && mode) modeCb.current?.(false); }, [eligible, mode]);

  const prepareSend = async () => {
    if (!chosen || appId === null || !history.data) return;
    setErr("");
    const args = buildSendArgs(programme, appId, chosen, history.data.sender);
    try {
      await request.mutateAsync({ data: { tool: "founder_reply_send", argsJson: JSON.stringify(args),
        idempotencyKey: `send_${chosen.id}_${chosen.revision}` } });
      setMsg("Send request prepared. Review it below before anything is sent.");
      setReplyId(""); refreshAll();
    } catch (e) { setErr(apiErrorMessage(e, "Could not prepare this send.")); }
  };

  const onDecide = async (op: McpOperation, approve: boolean) => {
    setErr("");
    try {
      const result=await decide.mutateAsync({ id: op.id, data: { approve } });
      setMsg(!approve ? "Denied. Nothing was sent." : result.status==="succeeded"
        ? "Action completed. A queued email is not proof of delivery."
        : `Action status: ${statusInfo(result.status).label}. Check the saved result before retrying.`);
      refreshAll();
    }
    catch (e) { setErr(apiErrorMessage(e, "Decision not saved.")); refreshAll(); }
  };

  if (!isFounder) return null;
  const ops = (mgmt.data?.operations ?? []).filter(o => FOUNDER_TOOLS.has(o.tool) || o.tool.startsWith("founder_"));
  const pending = ops.filter(o => o.status === "pending");
  const recent = ops.filter(o => o.status !== "pending").slice(0, 6);
  const liveLabel = { connected: "Live", reconnecting: "Reconnecting", polling: "Polling every 15s" }[live];

  return (
    <section className="min-w-0 max-w-2xl mx-auto space-y-4 py-2 break-words" data-testid="founder-mcp">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-[10px] leading-normal uppercase tracking-[0.22em] text-primary font-semibold">Founder assistant access</p>
          <h3 className="font-serif text-lg font-semibold">Programme replies through MCP</h3>
        </div>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="status-founder-live">
          <Radio className={`h-3.5 w-3.5 ${live === "connected" ? "text-emerald-600" : live === "reconnecting" ? "text-amber-600 animate-pulse" : ""}`} />{liveLabel}
        </span>
      </div>

      <Card><CardContent className="p-4 space-y-3">
        {conn.isLoading ? <Skeleton className="h-14" /> : conn.isError ? <div role="alert" className="flex items-center justify-between gap-2 text-sm">
          <span className="text-destructive">{apiErrorMessage(conn.error, "Connection status unavailable.")}</span>
          <Button size="sm" variant="outline" onClick={() => conn.refetch()} data-testid="button-retry-connection"><RefreshCw className="h-3.5 w-3.5 mr-1" />Retry</Button>
        </div> : <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={connected ? "default" : "outline"} data-testid="status-founder-connection">{connected ? "Connected" : "Not connected"}</Badge>
            {connected && conn.data?.scopes.map(s => <code key={s} className="rounded bg-muted px-1.5 py-0.5 text-[11px]">{s}</code>)}
          </div>
          {needsReconnect && <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="text-reconnect-needed">This connection was granted without founder permissions. Reconnect and tick them explicitly; access is never upgraded automatically.</p>}
          <ul className="grid gap-1 text-xs text-muted-foreground">
            <li><strong className="text-foreground">Read applications:</strong> applicant name, email and status, plus email history for the selected application only. Contains personal data. Never your whole Gmail.</li>
            <li><strong className="text-foreground">Draft replies:</strong> draft changes, each approved by you.</li>
            <li><strong className="text-foreground">Send approved replies:</strong> exact reviewed sends. Cannot approve or reject applications.</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="h-auto min-h-10 w-full whitespace-normal justify-center sm:w-auto" onClick={startConnect} disabled={connect.isPending} data-testid="button-founder-connect">
              <Link2 className="h-3.5 w-3.5 mr-1" />{connected ? "Reconnect and choose permissions" : "Connect founder access"}</Button>
            {connected && <Button size="sm" variant="outline" onClick={revoke} disabled={disconnect.isPending} data-testid="button-founder-revoke">
              <Link2Off className="h-3.5 w-3.5 mr-1" />Revoke</Button>}
          </div>
        </>}
        {onModeChange && <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1 shrink-0" checked={mode && eligible} disabled={!eligible} onChange={e => onModeChange(e.target.checked)} data-testid="toggle-founder-mcp-mode" />
          <span className="min-w-0">Ask the command chat to use founder services<span className="block text-xs text-muted-foreground">{eligible ? "Chat messages can propose reviewed actions. Attachments and surgery are off while this is on." : "Needs an active connection with founder permissions."}</span></span>
        </label>}
        <p className="flex items-start gap-2 rounded-md border border-dashed p-2 text-xs text-muted-foreground" data-testid="text-gmail-not-connected">
          <MailX className="h-3.5 w-3.5 mt-0.5 shrink-0" />Personal Gmail import is not connected. It needs a separate authorization that is not available yet.</p>
      </CardContent></Card>

      {(msg || err) && <p role={err ? "alert" : "status"} className={`text-sm ${err ? "text-destructive" : "text-muted-foreground"}`} data-testid="text-founder-mcp-message">{err || msg}</p>}

      <Card><CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary" />Waiting for your decision</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          {mgmt.isLoading ? <Skeleton className="h-20" /> : mgmt.isError ? <div role="alert" className="flex items-center justify-between text-sm">
            <span className="text-destructive">Pending actions unavailable.</span><Button size="sm" variant="outline" onClick={() => mgmt.refetch()}>Retry</Button></div>
          : pending.length === 0 ? <p className="text-sm text-muted-foreground">Nothing waiting. Prepared sends appear here and never run until you approve them.</p>
          : pending.map(op => <article key={op.id} className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-2" data-testid={`card-founder-op-${op.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2"><code className="text-xs font-semibold">{op.tool}</code>
                <span className="text-[11px] text-muted-foreground">Expires {new Date(op.expiresAt).toLocaleString()}</span></div>
              {op.impact && <p className="text-xs">{op.impact}</p>}
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 font-mono text-[11px]" data-testid={`text-op-args-${op.id}`}>{prettyJson(op.argsJson)}</pre>
              <p className="text-[11px] text-muted-foreground">{op.tool==="founder_reply_send"
                ? "Approving queues exactly this saved reply to this recipient. Standard Afro AI branding and the programme link are added. Sender acceptance is not proof of delivery."
                : "Approving saves the displayed draft only. It does not send an email."} It does not change the application status.</p>
              <div className="flex gap-2">
                <Button size="sm" disabled={decide.isPending||isExpired(op.expiresAt)} onClick={() => onDecide(op, true)} data-testid={`button-approve-op-${op.id}`}>Approve</Button>
                <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => onDecide(op, false)} data-testid={`button-deny-op-${op.id}`}>Deny</Button>
              </div>
            </article>)}
          {recent.length > 0 && <div className="divide-y text-xs">{recent.map(op => <div key={op.id} className="flex justify-between gap-2 py-1.5">
            <code className="truncate">{op.tool}</code><span className="text-muted-foreground">{statusInfo(op.status).label}</span></div>)}</div>}
        </CardContent></Card>

      <Card><CardHeader className="pb-2"><CardTitle className="text-base">Prepare a reviewed send</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-[auto_1fr]">
            <div className="flex gap-1">{(["affiliate", "business"] as Programme[]).map(p => <Button key={p} size="sm" variant={programme === p ? "default" : "outline"}
              onClick={() => { setProgramme(p); setAppId(null); setReplyId(""); }} data-testid={`button-programme-${p}`}>{p === "affiliate" ? "Affiliate" : "Business"}</Button>)}</div>
            {list.isLoading ? <Skeleton className="h-9" /> : list.isError ? <Button size="sm" variant="outline" onClick={() => list.refetch()}>Applications unavailable. Retry</Button> :
              <select aria-label="Application" className="w-full min-w-0 rounded-md border bg-background p-2 text-sm" value={appId ?? ""} data-testid="select-founder-application"
                onChange={e => { setAppId(e.target.value ? Number(e.target.value) : null); setReplyId(""); }}>
                <option value="">Select an application</option>
                {(list.data?.items ?? []).map(w => <option key={w.applicationId} value={w.applicationId}>#{w.applicationId} · {w.displayName} · {w.status}</option>)}
              </select>}
          </div>
          {appId !== null && <>
            {history.isLoading ? <Skeleton className="h-9" /> : <label className="block text-sm">Saved draft
              <select aria-label="Saved draft" className="mt-1 w-full rounded-md border bg-background p-2 text-sm" value={replyId} onChange={e => setReplyId(e.target.value)} data-testid="select-founder-draft">
                <option value="">{drafts.length ? "Select a saved draft" : "No saved drafts. Save one below first."}</option>
                {drafts.map(d => <option key={d.id} value={d.id}>{d.subject} · rev {d.revision}</option>)}
              </select></label>}
            {chosen && history.data && <div className="rounded-md border p-2 text-xs break-words space-y-1" data-testid="preview-founder-send">
              <p><strong>From:</strong> {history.data.sender}</p><p><strong>To:</strong> {chosen.recipient} <span className="text-muted-foreground">(from history, not editable)</span></p>
              <p><strong>Subject:</strong> {chosen.subject}</p><p className="whitespace-pre-wrap">{chosen.text}</p></div>}
            {!canReply && <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" />Requires founder:reply consent. Connect or reconnect above.</p>}
            <Button size="sm" disabled={!chosen || !canReply || request.isPending} onClick={prepareSend} data-testid="button-prepare-send">
              {request.isPending ? "Preparing" : "Prepare send for review"}</Button>
            <FounderReply key={`${programme}:${appId}`} programme={programme} applicationId={appId} emails={emails} />
          </>}
        </CardContent></Card>
    </section>
  );
}
