// @vitest-environment node
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
const mocks=vi.hoisted(()=>({query:vi.fn()}));
vi.mock("../db",()=>({pool:{query:mocks.query}}));
vi.mock("../mailer",()=>({sendProgrammeEmail:vi.fn()}));
vi.mock("../founder-access",()=>({FOUNDER_EMAILS:["founder@example.invalid"],isFounderEmail:(v:string)=>v==="founder@example.invalid"}));
import { replyInput,replyApproval,replyHistory,saveReplyIn,approveReplyIn } from "../programmes/replies";
import { decryptProgrammeMail,encryptProgrammeMail,resendProgrammeMail } from "../programmes/mail";

const id="d4b44064-f16b-42c6-999c-2405fcf0eef7";
const body={id,revision:0,parentEmailId:8,subject:"Re: Application",text:"Please provide your registration details."};
const now=new Date("2026-12-06T00:00:00Z");
let draft:any, appEmail:string, founder:boolean, parentFound:boolean;
const db={query:mocks.query} as any;
beforeEach(()=>{
  vi.stubEnv("SESSION_SECRET","isolated-reply-test-secret-not-a-real-secret");
  vi.stubEnv("EMAIL_API_DEMO_FROM","support@example.invalid");
  draft=null;appEmail="applicant@example.invalid";founder=true;parentFound=true;
  mocks.query.mockReset();
  mocks.query.mockImplementation(async(sql:string,args:any[])=>{
    if(sql.startsWith("SELECT email,email_verified"))return {rows:[{email:founder?"founder@example.invalid":"other@example.invalid",email_verified:now}]};
    if(sql.startsWith("SELECT a.*"))return {rows:[{id:3,email:appEmail}]};
    if(sql.includes("SELECT id FROM programme_mail_jobs"))return {rows:parentFound?[{id:8}]:[]};
    if(sql.startsWith("SELECT * FROM programme_reply_drafts"))return {rows:draft?[draft]:[]};
    if(sql.startsWith("SELECT d.*,m.state"))return {rows:draft?[draft]:[]};
    if(sql.startsWith("INSERT INTO programme_reply_drafts")){
      draft={id:args[0],programme:args[1],application_id:args[2],parent_email_id:args[3],recipient:args[4],
        subject:args[5],encrypted_body:args[6],actor_id:args[7],revision:(draft?.revision||0)+1,mail_job_id:null,created_at:now,updated_at:now};
      return {rows:[draft]};
    }
    if(sql.startsWith("SELECT id,state FROM programme_mail_jobs"))return {rows:[{id:19,state:"queued"}]};
    return {rows:[{id:1}]};
  });
});
afterEach(()=>vi.unstubAllEnvs());
describe("founder application replies",()=>{
  it("saves encrypted text under the application and exact parent without sending",async()=>{
    const result=await saveReplyIn(db,"business",3,"owner",body);
    expect(result.text).toBe(body.text);expect(result.state).toBe("draft");expect(result.parentEmailId).toBe(8);
    expect(draft.encrypted_body).not.toContain(body.text);
    expect(decryptProgrammeMail(draft.encrypted_body).text).toBe(body.text);
    expect(mocks.query.mock.calls.some(([sql])=>sql.startsWith("INSERT INTO programme_mail_jobs"))).toBe(false);
  });
  it("rejects non-founder reads and writes",async()=>{
    founder=false;
    await expect(saveReplyIn(db,"business",3,"other",body)).rejects.toMatchObject({status:403});
    await expect(replyHistory("business",3,"other",db)).rejects.toMatchObject({status:403});
    await expect(approveReplyIn(db,"business",3,"other",id,1)).rejects.toMatchObject({status:403});
  });
  it("rejects linking an email from a different application",async()=>{
    parentFound=false;
    await expect(saveReplyIn(db,"business",3,"owner",body)).rejects.toMatchObject({status:404});
  });
  it("rejects stale revisions, cross-application IDs and edits after queueing",async()=>{
    await saveReplyIn(db,"business",3,"owner",body);
    await expect(saveReplyIn(db,"business",3,"owner",body)).rejects.toMatchObject({status:409});
    await expect(saveReplyIn(db,"affiliate",3,"owner",{...body,revision:1})).rejects.toMatchObject({status:404});
    draft.mail_job_id=19;
    await expect(saveReplyIn(db,"business",3,"owner",{...body,revision:1})).rejects.toMatchObject({status:409});
  });
  it("requires approval of current content and current recipient and sender",async()=>{
    await saveReplyIn(db,"business",3,"owner",body);
    await expect(approveReplyIn(db,"business",3,"owner",id,2)).rejects.toMatchObject({status:409});
    appEmail="changed@example.invalid";
    await expect(approveReplyIn(db,"business",3,"owner",id,1)).rejects.toMatchObject({status:409});
    appEmail=draft.recipient;
    vi.stubEnv("EMAIL_API_DEMO_FROM","different@example.invalid");
    await expect(approveReplyIn(db,"business",3,"owner",id,1)).rejects.toMatchObject({status:409});
  });
  it("queues only one immutable message when approval is replayed, never reviews the application",async()=>{
    await saveReplyIn(db,"business",3,"owner",body);
    const result=await approveReplyIn(db,"business",3,"owner",id,1);
    expect(result.state).toBe("queued");expect(result.mailJobId).toBe("19");
    draft.mail_job_id=19;draft.state="uncertain";
    expect((await approveReplyIn(db,"business",3,"owner",id,1)).state).toBe("uncertain");
    const queued=mocks.query.mock.calls.filter(([sql])=>sql.startsWith("INSERT INTO programme_mail_jobs"));
    expect(queued).toHaveLength(1);
    expect(queued[0][1][3]).toBe(appEmail);
    expect(decryptProgrammeMail(queued[0][1][5]).text).toBe(body.text);
    expect(mocks.query.mock.calls.some(([sql])=>/UPDATE (partner|affiliate)_applications/.test(sql))).toBe(false);
  });
  it("preserves the body and parent in saved history after a new read",async()=>{
    await saveReplyIn(db,"business",3,"owner",body);
    const history=await replyHistory("business",3,"owner",db);
    expect(history.replies[0]).toMatchObject({text:body.text,parentEmailId:8,recipient:appEmail});
  });
  it("rejects the generic resend path for replies, including uncertain jobs",async()=>{
    mocks.query.mockResolvedValueOnce({rows:[{event_key:`business:3:founder-reply:${id}:hash`,state:"uncertain"}]});
    await expect(resendProgrammeMail(19,"owner")).rejects.toThrow("cannot be resent");
  });
  it("rejects header injection, recipient spoofing and missing explicit approval",()=>{
    expect(()=>replyInput.parse({...body,subject:"Subject\r\nBcc: bad@example.invalid"})).toThrow();
    expect(()=>replyInput.parse({...body,to:"bad@example.invalid"})).toThrow();
    expect(()=>replyApproval.parse({revision:1})).toThrow();
    expect(()=>replyApproval.parse({revision:1,confirmation:"approve"})).toThrow();
  });
});

it.skipIf(!process.env.DATABASE_URL || !!process.env.CI)("persists draft versions and one queued reply in isolated PostgreSQL tables",async()=>{
  const {Pool}=await import("pg");
  const {prepareProgrammes}=await import("../programmes/schema");
  const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1,connectionTimeoutMillis:10000});
  const client=await pool.connect();
  try{
    await client.query(`CREATE TEMP TABLE users(id varchar PRIMARY KEY,email varchar,email_verified timestamp);
      CREATE TEMP TABLE payments(id serial PRIMARY KEY,status varchar);
      INSERT INTO users VALUES('owner','founder@example.invalid',now());`);
    await prepareProgrammes({query:(sql:string)=>client.query(sql.replace(/CREATE TABLE IF NOT EXISTS /g,"CREATE TEMP TABLE IF NOT EXISTS "))} as any);
    await client.query(`INSERT INTO partner_applications(id,company_name,contact_name,email,country,country_name)
      VALUES(3,'Synthetic business','Synthetic applicant','applicant@example.invalid','UG','Uganda')`);
    await client.query("BEGIN");
    const saved=await saveReplyIn(client,"business",3,"owner",{...body,parentEmailId:null});
    await client.query("COMMIT");
    expect(saved.revision).toBe(1);
    await client.query("BEGIN");
    const queued=await approveReplyIn(client,"business",3,"owner",id,1);
    await client.query("COMMIT");
    expect(queued.state).toBe("queued");
    await client.query("BEGIN");
    expect((await approveReplyIn(client,"business",3,"owner",id,1)).mailJobId).toBe(queued.mailJobId);
    await client.query("COMMIT");
    expect(Number((await client.query("SELECT count(*) FROM programme_mail_jobs")).rows[0].count)).toBe(1);
    const history=await replyHistory("business",3,"owner",client);
    expect(history.replies[0]).toMatchObject({state:"queued",text:body.text,mailJobId:queued.mailJobId});
    expect((await client.query("SELECT status FROM partner_applications WHERE id=3")).rows[0].status).toBe("pending");
  }finally{
    await client.query("ROLLBACK");
    await client.query("DISCARD TEMP");
    client.release();await pool.end();
  }
});
