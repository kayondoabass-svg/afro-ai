import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetFounderProgrammeReplies, useSaveFounderProgrammeReply, useApproveFounderProgrammeReply,
  type ProgrammeReply,
} from "@workspace/api-client-react";
import { useAuth } from "@/hooks/use-auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import type { Programme } from "./programme-types";

const labels: Record<string,string> = { draft:"Saved draft", queued:"Queued", sending:"Sending",
  sent:"Accepted by sender", uncertain:"Needs reconciliation" };

/** Founder-only, explicit sending. Email body is always rendered as text, never HTML. */
export default function FounderReply({ programme, applicationId, emails }: {
  programme: Programme; applicationId: number; emails: Record<string,unknown>[];
}) {
  const { user } = useAuth();
  const owner = user?.id || "";
  const qc = useQueryClient();
  const key = ["founder-replies",owner,programme,applicationId];
  const history = useGetFounderProgrammeReplies(programme, applicationId, {query:{
    queryKey:key, enabled:!!owner && (user as any)?.isFounder === true,
    staleTime:0, gcTime:0, refetchInterval:15000, retry:false,
  }});
  const save = useSaveFounderProgrammeReply();
  const send = useApproveFounderProgrammeReply();
  const [editing,setEditing] = useState(false);
  const [draft,setDraft] = useState<ProgrammeReply|null>(null);
  const [draftId,setDraftId] = useState("");
  const [subject,setSubject] = useState("");
  const [text,setText] = useState("");
  const [parent,setParent] = useState("");
  const [error,setError] = useState("");
  const [review,setReview] = useState(false);
  const dirty = !!draft && (draft.subject!==subject.trim() || draft.text!==text.trim() || String(draft.parentEmailId??"")!==parent);
  const busy = save.isPending || send.isPending;
  const editable = !draft?.mailJobId;
  const fail = (e:unknown) => {
    const detail = e && typeof e==="object" && "data" in e ? (e as any).data : null;
    setError(detail?.message || detail?.error || "The request could not be confirmed. Refresh the history before trying again.");
  };
  const refresh = () => {
    void qc.invalidateQueries({queryKey:key});
    void qc.invalidateQueries({queryKey:[`/api/founder/programmes/${programme}/${applicationId}`]});
  };
  const openDraft = (item?:ProgrammeReply, emailId?:string) => {
    if (editing && (text.trim() || subject.trim()) && (!draft || dirty) &&
      !window.confirm("Discard the unsaved changes? Saved drafts remain in email history.")) return;
    setDraft(item||null); setDraftId(item?.id||crypto.randomUUID());
    setSubject(item?.subject||`Re: Your ${programme==="business"?"business partner":"affiliate"} application`);
    setText(item?.text||""); setParent(String(item?.parentEmailId??emailId??""));
    setEditing(true); setError(""); setReview(false);
  };
  const saveDraft = async () => {
    setError("");
    try {
      const result=await save.mutateAsync({programme,id:applicationId,data:{
        id:draftId,revision:draft?.revision||0,parentEmailId:parent?Number(parent):null,subject:subject.trim(),text:text.trim(),
      }});
      setDraft(result); setSubject(result.subject); setText(result.text);
      refresh();
    } catch(e) {fail(e);}
  };
  const approve = async () => {
    if (!draft || dirty || !editable) return;
    setError("");
    try {
      const result=await send.mutateAsync({programme,id:applicationId,replyId:draft.id,
        data:{revision:draft.revision,confirmation:"SEND"}});
      setDraft(result); setReview(false); refresh();
    } catch(e) {setReview(false); fail(e); refresh();}
  };
  return <Card id="founder-reply"><CardHeader><CardTitle className="text-base">Reply & email history</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-xs text-muted-foreground">Write to this applicant without changing their approval status.
        Replies use Afro AI's existing sender, not your personal Gmail. Incoming Gmail replies are not imported.</p>
      {history.isLoading ? <p role="status">Loading email history…</p> : history.isError ? <div role="alert">
        Email history is unavailable. <Button variant="outline" size="sm" onClick={()=>history.refetch()}>Retry</Button>
      </div> : <>
        <Button type="button" variant="outline" onClick={()=>openDraft()} disabled={busy}>Write reply</Button>
        {editing && <div className="space-y-3 rounded-lg border p-3">
          <p className="break-words text-xs"><strong>From:</strong> {history.data?.sender}<br/><strong>To:</strong> {history.data?.recipient}</p>
          <label className="block text-sm">Related email
            <select aria-label="Related email" className="mt-1 w-full rounded-md border bg-background p-2 text-sm" value={parent}
              disabled={!editable||busy} onChange={e=>{setParent(e.target.value);setReview(false);}}>
              <option value="">Application conversation</option>
              {emails.map(e=><option key={String(e.id)} value={String(e.id)}>#{String(e.id)} · {String(e.subject)}</option>)}
            </select>
          </label>
          <label className="block text-sm">Subject<Input value={subject} maxLength={200} disabled={!editable||busy}
            onChange={e=>{setSubject(e.target.value);setReview(false);}} /></label>
          <label className="block text-sm">Your reply<Textarea rows={6} maxLength={10000} value={text} disabled={!editable||busy}
            onChange={e=>{setText(e.target.value);setReview(false);}} placeholder="Type your reply to this applicant…" /></label>
          <p role="status" className="text-xs text-muted-foreground">{draft ? dirty ? "Unsaved changes. Save again before review." : labels[draft.state] : "Not saved or sent yet."}</p>
          {editable && <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy||!subject.trim()||!text.trim()} onClick={saveDraft}>
              {save.isPending?"Saving…":"Save draft"}</Button>
            <Button type="button" disabled={busy||!draft||dirty} onClick={()=>setReview(true)}>Review & send</Button>
          </div>}
          {draft?.state==="uncertain" && <p role="alert" className="text-sm text-amber-600 dark:text-amber-400">
            The sender outcome is uncertain. This message will not retry automatically. Check existing provider records before composing another reply.
          </p>}
        </div>}
        <div className="space-y-3" aria-label="Saved reply history">
          {!history.data?.replies.length && <p className="text-sm text-muted-foreground">No saved replies yet. Existing email events remain below.</p>}
          {history.data?.replies.map(item=><article key={item.id} className="rounded-lg border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="break-words">{item.subject}</strong><span className="text-xs">{labels[item.state]||item.state}</span>
            </div>
            <p className="mt-1 break-words text-xs text-muted-foreground">To {item.recipient} · {new Date(item.updatedAt).toLocaleString()}
              {item.parentEmailId ? ` · Related email #${item.parentEmailId}`:" · Application conversation"}</p>
            <p className="mt-2 whitespace-pre-wrap break-words">{item.text}</p>
            {item.state==="draft" && <Button type="button" size="sm" variant="outline" className="mt-2" disabled={busy} onClick={()=>openDraft(item)}>Continue draft</Button>}
          </article>)}
        </div>
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Dialog open={review} onOpenChange={value=>{if(!busy)setReview(value);}}>
        <DialogContent><DialogHeader><DialogTitle>Approve this email reply</DialogTitle>
          <DialogDescription>This only queues the displayed reply. It does not approve or reject the application.</DialogDescription></DialogHeader>
          <div className="max-h-[55vh] overflow-auto space-y-3 break-words text-sm">
            <p><strong>From:</strong> {history.data?.sender}<br/><strong>To:</strong> {draft?.recipient}</p>
            <p><strong>Subject:</strong> {draft?.subject}</p><p className="whitespace-pre-wrap">{draft?.text}</p>
            <p className="text-xs text-muted-foreground">The standard Afro AI email header, footer and programme dashboard link are added.
              This links to the selected email in Afro AI's history; it does not guarantee Gmail conversation threading.
              Sender acceptance is not proof of delivery.</p>
          </div>
          <DialogFooter><Button variant="outline" disabled={busy} onClick={()=>setReview(false)}>Keep editing</Button>
            <Button disabled={busy||dirty||!editable} onClick={approve}>{send.isPending?"Submitting…":"Approve & send"}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </CardContent></Card>;
}
