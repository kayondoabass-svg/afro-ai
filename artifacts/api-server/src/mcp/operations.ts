import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { ProductAccessError } from "../product-policy";
import { redactPrivateCredentials } from "../chat-credential-safety";
import { syncAuthEntitlement } from "../auth-branding";
import { productEntitlements, planProduct } from "./product-services";
import { canonicalJson, digest, McpError, type McpGrant } from "./policy";
import { parseToolInput, toolByName } from "./catalog";
import { encryptProgrammeMail, decryptProgrammeMail } from "../programmes/mail";
import { requireMcpFounder } from "./founder-tools";

export type Operation = {
  id: string; grant_id: string; owner_id: string; tool: string; args: Record<string, any>;
  fingerprint: string; status: string; outcome: Record<string, any> | null; expires_at: Date;
  created_at: Date; approved_at: Date | null;
};
export function operationFingerprint(grant: string, tool: string, args: unknown) { return digest(canonicalJson({grant,tool,args})); }
function storedFounderValue(tool:string,value:Record<string,any>) {
  return tool.startsWith("founder_") ? {sealedFounderValue:encryptProgrammeMail(value)} : value;
}
export function openOperation(row:Operation):Operation {
  const open=(value:Record<string,any>|null)=>value?.sealedFounderValue
    ? decryptProgrammeMail(value.sealedFounderValue) : value;
  return row.tool.startsWith("founder_") ? {...row,args:open(row.args),outcome:open(row.outcome)} : row;
}
export function publicOperation(row: Operation) {
  row=openOperation(row);
  return { id: row.id, tool: row.tool, argsJson: redactPrivateCredentials(JSON.stringify(row.args)),
    impact: toolByName(row.tool).impact(row.args), status: row.status, expiresAt: new Date(row.expires_at).toISOString(),
    ...(row.outcome ? { resultJson: redactPrivateCredentials(JSON.stringify(row.outcome)) } : {}),
    ...(row.outcome?.checkout?.paymentId || row.outcome?.paymentId ? { paymentId: Number(row.outcome.checkout?.paymentId || row.outcome.paymentId) } : {}) };
}
export function agentOperation(row: Operation, origin: string) {
  row=openOperation(row);
  const paymentId = row.outcome?.checkout?.paymentId || row.outcome?.paymentId;
  return { id: row.id, tool: row.tool, status: row.status, impact: toolByName(row.tool).impact(row.args),
    approvalUrl: `${origin}/mcp/action/${row.id}`, expiresAt: row.expires_at,
    // Hosted checkout is opened by the owner. Agent output never includes browser or private credentials.
    ...(row.outcome ? { result: paymentId ? { paymentId, paymentStatus: row.outcome.paymentStatus || "pending", activation: row.outcome.activation || "not_verified" } : row.outcome } : {}) };
}
export async function ownerRateLimit(db: Pool, owner: string) {
  const row = (await db.query(`INSERT INTO mcp_request_buckets(owner_id,minute_start,requests)
    VALUES($1,date_trunc('minute',now()),1)
    ON CONFLICT(owner_id,minute_start) DO UPDATE SET requests=mcp_request_buckets.requests+1
    WHERE mcp_request_buckets.requests<60 RETURNING requests`, [owner])).rows[0];
  if (!row) throw new McpError(429, "This account's MCP request limit was reached. Retry after one minute.", "MCP_RATE_LIMITED");
}
export async function publicRateLimit(db: Pool, identity: string) {
  for(const [key,limit] of [["global",1000],[digest(identity),60]] as const) {
    const row=(await db.query(`INSERT INTO mcp_public_buckets(identity_hash,minute_start,requests)
      VALUES($1,date_trunc('minute',now()),1) ON CONFLICT(identity_hash,minute_start)
      DO UPDATE SET requests=mcp_public_buckets.requests+1 WHERE mcp_public_buckets.requests<$2 RETURNING requests`,[key,limit])).rows[0];
    if(!row)throw new McpError(429,"MCP connection traffic is temporarily limited. Retry in one minute.");
  }
}
export async function freshGrant(db: Pool, id: string, owner?: string): Promise<McpGrant> {
  const g = (await db.query(`SELECT * FROM mcp_grants WHERE id=$1 AND revoked_at IS NULL AND expires_at>now()
    ${owner ? "AND owner_id=$2" : ""}`, owner ? [id,owner] : [id])).rows[0];
  if (!g) throw new McpError(403, "Connection expired or revoked.");
  return g;
}
export async function requestOperation(db: Pool, grant: McpGrant, name: string, raw: unknown, key: string) {
  if (!/^[A-Za-z0-9_-]{16,100}$/.test(key)) throw new McpError(400, "Use a stable unique idempotency key for this action.");
  const tool=toolByName(name), input=parseToolInput(tool,raw);
  await tool.authorize(grant,input);
  const args=tool.prepare ? tool.prepare(input) : input, fingerprint=operationFingerprint(grant.id,name,args);
  const c=await db.connect();
  try {
    await c.query("BEGIN");
    const current=(await c.query("SELECT id FROM mcp_grants WHERE id=$1 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE",[grant.id])).rows[0];
    if(!current)throw new McpError(403,"Connection expired or revoked.");
    const prior=(await c.query("SELECT * FROM mcp_operations WHERE grant_id=$1 AND idempotency_key=$2",[grant.id,key])).rows[0] as Operation|undefined;
    if(prior) {
      if(prior.fingerprint!==fingerprint)throw new McpError(409,"This action identifier belongs to different arguments. Nothing was repeated.");
      await c.query("COMMIT");return openOperation(prior);
    }
    const count=Number((await c.query("SELECT count(*) AS n FROM mcp_operations WHERE grant_id=$1 AND status='pending' AND expires_at>now()",[grant.id])).rows[0].n);
    if(count>=20)throw new McpError(429,"Review existing pending actions before requesting more.");
    const row=(await c.query(`INSERT INTO mcp_operations(id,grant_id,owner_id,idempotency_key,fingerprint,tool,args,expires_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes') RETURNING *`,
      [randomUUID(),grant.id,grant.owner_id,key,fingerprint,name,JSON.stringify(storedFounderValue(name,args))])).rows[0] as Operation;
    await c.query("COMMIT");return openOperation(row);
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
}
async function savedPayment(db:Pool,row:Operation) {
  const id=Number(row.outcome?.checkout?.paymentId||row.outcome?.paymentId);
  return id ? (await db.query("SELECT * FROM payments WHERE id=$1 AND user_id=$2",[id,row.owner_id])).rows[0]
    :(await db.query("SELECT * FROM payments WHERE checkout_key=$1 AND user_id=$2 ORDER BY id DESC LIMIT 1",[row.id,row.owner_id])).rows[0];
}
async function reconcileOperation(db:Pool,row:Operation) {
  if(row.status==="pending"&&new Date(row.expires_at).getTime()<=Date.now()) {
    row=(await db.query("UPDATE mcp_operations SET status='expired',finished_at=now(),args=args-'content' WHERE id=$1 AND status='pending' RETURNING *",[row.id])).rows[0]||row;
  }
  if(row.status==="running"&&row.approved_at&&Date.now()-new Date(row.approved_at).getTime()>120000) {
    row=(await db.query(`UPDATE mcp_operations SET status='unknown',outcome='{"message":"The final outcome is not confirmed. Do not repeat this operation; inspect the owned resource or payment first."}'::jsonb,
      args=args-'content' WHERE id=$1 AND status='running' RETURNING *`,[row.id])).rows[0]||row;
  }
  if(row.tool==="billing_request_checkout"&&["running","unknown","waiting_payment","succeeded","payment_review"].includes(row.status)) {
    const p=await savedPayment(db,row);
    if(p) {
      const review=(await db.query("SELECT 1 FROM payment_reversal_reviews WHERE payment_id=$1 AND state='needs_review'",[p.id])).rowCount;
      let activation=p.status==="completed"&&!review?"active":"not_verified";
      // D1 mirror success, not a redirect or a paid PG row, establishes Auth activation.
      if(activation==="active"&&String(p.plan).startsWith("auth-")) {
        try{await syncAuthEntitlement(row.owner_id);}catch{activation="activation_pending";}
      }
      if(activation==="active") {
        const entitlement=await productEntitlements(row.owner_id,planProduct(p.plan));
        if("expired" in entitlement&&entitlement.expired)activation="expired";
        if("source" in entitlement&&entitlement.source==="free")activation="not_active";
      }
      const uncertain=p.status==="pending"&&["unknown","submitting"].includes(p.submission_state);
      const status=review?"payment_review":uncertain?"unknown":p.status==="completed"&&activation==="active"?"succeeded"
        :p.status==="failed"||p.status==="cancelled"?"failed":"waiting_payment";
      const outcome={...row.outcome,paymentId:p.id,paymentStatus:p.status,activation,
        ...(p.checkout_url&&!row.outcome?.checkout?{checkout:{paymentId:p.id,redirectUrl:p.checkout_url,amount:String(p.amount),currency:p.currency,plan:p.plan,userId:row.owner_id,purchaseDetails:p.purchase_details}}:{})};
      row=(await db.query("UPDATE mcp_operations SET status=$2,outcome=$3 WHERE id=$1 RETURNING *",[row.id,status,JSON.stringify(outcome)])).rows[0];
    }
  }
  return row;
}
export async function readOperation(db:Pool,id:string,owner:string,grantId?:string) {
  const row=(await db.query(`SELECT * FROM mcp_operations WHERE id=$1 AND owner_id=$2 ${grantId?"AND grant_id=$3":""}`,grantId?[id,owner,grantId]:[id,owner])).rows[0] as Operation|undefined;
  if(!row)throw new McpError(404,"Action not found.");
  if(row.tool.startsWith("founder_"))await requireMcpFounder(owner,db);
  return reconcileOperation(db,openOperation(row));
}
export async function decideOperation(db:Pool,owner:string,id:string,approve:boolean,origin:string) {
  const c=await db.connect();
  let row:Operation, grant:McpGrant;
  try {
    await c.query("BEGIN");
    const found=(await c.query("SELECT * FROM mcp_operations WHERE id=$1 AND owner_id=$2 FOR UPDATE",[id,owner])).rows[0] as Operation|undefined;
    if(!found)throw new McpError(404,"Action not found.");
    row=openOperation(found);
    if(row.tool.startsWith("founder_"))await requireMcpFounder(owner,c);
    grant=(await c.query(`SELECT g.* FROM mcp_grants g WHERE id=$1 AND owner_id=$2 AND expires_at>now() AND revoked_at IS NULL
      AND EXISTS(SELECT 1 FROM mcp_authorizations a WHERE a.grant_id=g.id AND a.resource=$3) FOR UPDATE`,
      [row.grant_id,owner,`${origin}/api/mcp`])).rows[0];
    if(!grant)throw new McpError(403,"Connection expired or revoked. Nothing was executed.");
    if(row.status!=="pending"){await c.query("COMMIT");return readOperation(db,id,owner);}
    if(new Date(row.expires_at).getTime()<=Date.now())throw new McpError(410,"Approval expired. Ask your assistant for a new action.");
    if(operationFingerprint(grant.id,row.tool,row.args)!==row.fingerprint)throw new McpError(409,"Action details changed. Nothing was executed.");
    row=openOperation((await c.query("UPDATE mcp_operations SET status=$2,approved_at=CASE WHEN $3 THEN now() ELSE NULL END WHERE id=$1 RETURNING *",[id,approve?"running":"denied",approve])).rows[0]);
    await c.query("COMMIT");
  }catch(error){await c.query("ROLLBACK");throw error;}finally{c.release();}
  if(!approve)return row;
  const tool=toolByName(row.tool);
  try {
    grant=await freshGrant(db,grant.id,owner);
    const input={...row.args};if(tool.prepare)delete input.quote;
    const validated=parseToolInput(tool,input);
    await tool.authorize(grant,validated);
    // Original frozen quote is retained and checked again against current server pricing.
    const outcome=await tool.run(row.args,{grant,origin,operationId:id});
    const createdProduct=row.tool==="auth_create_project"?"auth":row.tool==="chatbot_create"?"chatbots":row.tool==="ussd_create"?"ussd":null;
    if(createdProduct && outcome && typeof outcome==="object" && "id" in outcome) {
      await db.query(`UPDATE mcp_grants SET resources=jsonb_set(resources,ARRAY[$2]::text[],
        (resources->$2)||jsonb_build_array($3::text))
        WHERE id=$1 AND NOT (resources->$2 ? $3)`,[grant.id,createdProduct,String(outcome.id)]);
    }
    const status=row.tool==="billing_request_checkout"?"waiting_payment":"succeeded";
    return (await db.query(`UPDATE mcp_operations SET status=$2,outcome=$3,finished_at=now(),args=args-'content' WHERE id=$1 RETURNING *`,
      [id,status,JSON.stringify(storedFounderValue(row.tool,outcome as Record<string,any>))])).rows[0] as Operation;
  }catch(error) {
    const known=error instanceof McpError||error instanceof ProductAccessError||error instanceof z.ZodError;
    const paymentId=error instanceof ProductAccessError?error.paymentId:undefined;
    const outcome={message:known?redactPrivateCredentials(error.message).slice(0,600):"The final outcome could not be confirmed. Inspect the resource before retrying; this action will not run again automatically.",
      ...(paymentId?{paymentId}:{})};
    return(await db.query("UPDATE mcp_operations SET status=$2,outcome=$3,finished_at=now(),args=args-'content' WHERE id=$1 RETURNING *",[id,known&&!paymentId?"failed":"unknown",JSON.stringify(outcome)])).rows[0] as Operation;
  }
}
export async function linkPayment(db:Pool,owner:string,id:string,paymentId:number) {
  const row=await readOperation(db,id,owner);
  if(row.tool!=="billing_request_checkout"||!row.approved_at)throw new McpError(409,"Approve this purchase first.");
  const p=(await db.query("SELECT * FROM payments WHERE id=$1 AND user_id=$2",[paymentId,owner])).rows[0];
  if(!p||p.plan!==row.args.plan||String(p.amount)!==String(row.args.quote.amount)||p.currency!==row.args.quote.currency||
    (p.checkout_key!==id&&row.outcome?.checkout?.paymentId!==paymentId&&row.outcome?.paymentId!==paymentId)||
    (row.args.projectId&&p.purchase_details?.projectId!==row.args.projectId))throw new McpError(404,"A matching payment for this exact request was not found.");
  await db.query("UPDATE mcp_operations SET status='waiting_payment',outcome=coalesce(outcome,'{}'::jsonb)||$2::jsonb WHERE id=$1",[id,JSON.stringify({paymentId})]);
  return readOperation(db,id,owner);
}
export async function cleanupMcpEphemera(db:Pool) {
  await db.query("DELETE FROM chat_mcp_flows WHERE expires_at<now()");
  await db.query("DELETE FROM mcp_request_buckets WHERE minute_start<now()-interval '1 day'");
  await db.query("DELETE FROM mcp_public_buckets WHERE minute_start<now()-interval '1 day'");
  await db.query("UPDATE mcp_operations SET status='expired',finished_at=now(),args=args-'content' WHERE status='pending' AND expires_at<now()");
  await db.query("DELETE FROM mcp_tokens WHERE expires_at<now()-interval '7 days'");
  await db.query("DELETE FROM mcp_authorizations WHERE grant_id IS NULL AND expires_at<now()-interval '1 day'");
  await db.query(`DELETE FROM mcp_clients c WHERE c.created_at<now()-interval '1 day'
    AND NOT EXISTS(SELECT 1 FROM mcp_grants g WHERE g.client_id=c.id)
    AND NOT EXISTS(SELECT 1 FROM mcp_authorizations a WHERE a.client_id=c.id)`);
}
