import { z } from "zod";
import { pool } from "../db";
import { isFounderEmail } from "../founder-access";
import { application, event, hash, ProgrammeError, transaction, type Db, type Programme } from "./core";
import { decryptProgrammeMail, encryptProgrammeMail, queueMail } from "./mail";

export const replyInput = z.object({
  id: z.string().uuid(),
  revision: z.number().int().min(0),
  parentEmailId: z.number().int().positive().nullable(),
  subject: z.string().trim().min(1).max(200).refine(v => !/[\r\n]/.test(v)),
  text: z.string().trim().min(1).max(10000),
}).strict();
export const replyApproval = z.object({
  revision: z.number().int().positive(), confirmation: z.literal("SEND"),
}).strict();

async function founder(db: Db, actor: string) {
  const row = (await db.query("SELECT email,email_verified FROM users WHERE id=$1", [actor])).rows[0];
  if (!row?.email_verified || !isFounderEmail(row.email))
    throw new ProgrammeError(403, "Verified founder access is required.");
}
async function parentEmail(db: Db, p: Programme, id: number, emailId: number | null) {
  if (emailId === null) return;
  const row = (await db.query(`SELECT id FROM programme_mail_jobs
    WHERE id=$1 AND programme=$2 AND application_id=$3`, [emailId, p, id])).rows[0];
  if (!row) throw new ProgrammeError(404, "The selected email does not belong to this application.");
}
function publicReply(row: any) {
  return { id: row.id, revision: row.revision, parentEmailId: row.parent_email_id === null ? null : Number(row.parent_email_id),
    recipient: row.recipient, subject: row.subject, text: decryptProgrammeMail(row.encrypted_body).text as string,
    state: row.state || (row.mail_job_id ? "queued" : "draft"),
    mailJobId: row.mail_job_id === null ? null : String(row.mail_job_id),
    createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString() };
}
export async function replyHistory(p: Programme, id: number, actor: string, db: Db = pool) {
  await founder(db, actor);
  const app = await application(db, p, id);
  const rows = (await db.query(`SELECT d.*,m.state FROM programme_reply_drafts d
    LEFT JOIN programme_mail_jobs m ON m.id=d.mail_job_id
    WHERE d.programme=$1 AND d.application_id=$2 ORDER BY d.created_at DESC LIMIT 100`, [p, id])).rows;
  return { recipient: app.email, sender: process.env.EMAIL_API_DEMO_FROM || "noreply@afroaigroup.com",
    replies: rows.map(publicReply) };
}
export async function saveReply(p: Programme, id: number, actor: string, raw: unknown) {
  const input = replyInput.parse(raw);
  return transaction(db => saveReplyIn(db, p, id, actor, input));
}
export async function saveReplyIn(db: Db, p: Programme, id: number, actor: string, input: z.infer<typeof replyInput>) {
  await founder(db, actor);
  const app = await application(db, p, id);
  await parentEmail(db, p, id, input.parentEmailId);
  const recipient = z.string().email().parse(app.email);
  // Serialize create/update/approve for one application, including duplicate requests.
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`programme-replies:${p}:${id}`]);
  const old = (await db.query("SELECT * FROM programme_reply_drafts WHERE id=$1 FOR UPDATE", [input.id])).rows[0];
  if (old && (old.programme !== p || old.application_id !== id)) throw new ProgrammeError(404, "Draft not found.");
  if (old?.mail_job_id) throw new ProgrammeError(409, "This reply is already queued or attempted. Review its saved outcome.");
  if ((old?.revision ?? 0) !== input.revision) throw new ProgrammeError(409, "This draft changed. Reload its saved version before editing.");
  const row = (await db.query(`INSERT INTO programme_reply_drafts
    (id,programme,application_id,parent_email_id,recipient,subject,encrypted_body,actor_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT(id) DO UPDATE SET parent_email_id=excluded.parent_email_id,recipient=excluded.recipient,
      subject=excluded.subject,encrypted_body=excluded.encrypted_body,actor_id=excluded.actor_id,
      revision=programme_reply_drafts.revision+1,updated_at=now() RETURNING *`,
    [input.id,p,id,input.parentEmailId,recipient,input.subject,encryptProgrammeMail({
      text:input.text,sender:process.env.EMAIL_API_DEMO_FROM || "noreply@afroaigroup.com",
    }),actor])).rows[0];
  await event(db, p, id, actor, "reply_draft_saved", { replyId: input.id, revision: row.revision });
  return publicReply({...row,state:"draft"});
}
export async function approveReply(p: Programme, id: number, actor: string, draftId: string, raw: unknown) {
  const approval = replyApproval.parse(raw);
  z.string().uuid().parse(draftId);
  return transaction(db => approveReplyIn(db, p, id, actor, draftId, approval.revision));
}
export async function approveReplyIn(db: Db, p: Programme, id: number, actor: string, draftId: string, revision: number) {
  await founder(db, actor);
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`programme-replies:${p}:${id}`]);
  const row = (await db.query(`SELECT d.*,m.state FROM programme_reply_drafts d
    LEFT JOIN programme_mail_jobs m ON m.id=d.mail_job_id
    WHERE d.id=$1 AND d.programme=$2 AND d.application_id=$3 FOR UPDATE OF d`, [draftId,p,id])).rows[0];
  if (!row) throw new ProgrammeError(404, "Draft not found.");
  if (row.revision !== revision) throw new ProgrammeError(409, "This draft changed. Review the current message before sending.");
  if (row.mail_job_id) return publicReply(row); // Lost response/double click: return the same job.
  const app = await application(db, p, id);
  if (app.email !== row.recipient) throw new ProgrammeError(409, "The applicant email changed. Save and review the draft again.");
  const payload = decryptProgrammeMail(row.encrypted_body);
  if (payload.sender !== (process.env.EMAIL_API_DEMO_FROM || "noreply@afroaigroup.com"))
    throw new ProgrammeError(409, "The platform sender changed. Save and review this reply again.");
  await parentEmail(db, p, id, row.parent_email_id === null ? null : Number(row.parent_email_id));
  await queueMail(db, p, id, `founder-reply:${draftId}`, row.recipient, row.subject,
    payload.text, "/programme-portal", payload.sender);
  const job = (await db.query("SELECT id,state FROM programme_mail_jobs WHERE event_key=$1",
    [`${p}:${id}:founder-reply:${draftId}:${hash(row.recipient)}`])).rows[0];
  await db.query("UPDATE programme_reply_drafts SET mail_job_id=$2,updated_at=now() WHERE id=$1", [draftId,job.id]);
  await event(db, p, id, actor, "reply_send_approved", { replyId:draftId, revision, mailJobId:String(job.id) });
  return publicReply({...row,mail_job_id:job.id,state:job.state,updated_at:new Date()});
}
