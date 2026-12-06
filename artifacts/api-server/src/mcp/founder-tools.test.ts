// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks=vi.hoisted(()=>({query:vi.fn()}));
vi.mock("../db",()=>({pool:{query:mocks.query}}));
vi.mock("../founder-access",()=>({isFounderEmail:(email:unknown)=>email==="founder@example.invalid"}));
vi.mock("../programmes/replies",async()=>{
  const {z}=await import("zod");
  return {replyHistory:vi.fn(),saveReply:vi.fn(),approveReply:vi.fn(),
    replyInput:z.object({id:z.string().uuid(),revision:z.number().int(),parentEmailId:z.number().nullable(),
      subject:z.string(),text:z.string()}).strict()};
});
vi.mock("./product-services",()=>({noCredentials:(s:string)=>{if(s.includes("sk_live_"))throw new Error("Private credential");}}));
import { assertReviewedReply, FOUNDER_TOOLS, requireMcpFounder } from "./founder-tools";
import { SCOPES } from "./policy";
const saved={id:"ce1ff856-05b0-4dfc-bb1d-b57be74eb0f8",revision:3,recipient:"applicant@example.invalid",
  subject:"Application follow up",text:"Please confirm your company details.",state:"draft"};
const args={programme:"business" as const,applicationId:7,replyId:saved.id,revision:saved.revision,
  recipient:saved.recipient,subject:saved.subject,text:saved.text,sender:"support@example.invalid"};
const history={sender:args.sender,replies:[saved]} as any;
beforeEach(()=>mocks.query.mockReset());
describe("founder MCP safety",()=>{
  it("keeps founder scopes separate from product scopes",()=>{
    expect(SCOPES).toEqual(expect.arrayContaining(["founder:read","founder:draft","founder:reply"]));
    for(const tool of FOUNDER_TOOLS)expect(tool.available({scopes:["auth:write","chatbots:read"]} as any)).toBe(false);
  });
  it("requires current verified founder identity, not a client role",async()=>{
    mocks.query.mockResolvedValue({rows:[{email:"founder@example.invalid",email_verified:new Date()}]});
    await expect(requireMcpFounder("owner")).resolves.toBeUndefined();
    mocks.query.mockResolvedValue({rows:[{email:"other@example.invalid",email_verified:new Date()}]});
    await expect(requireMcpFounder("owner")).rejects.toMatchObject({status:403});
    mocks.query.mockResolvedValue({rows:[{email:"founder@example.invalid",email_verified:null}]});
    await expect(requireMcpFounder("owner")).rejects.toMatchObject({status:403});
  });
  it("does not trust inherited or missing founder permissions",async()=>{
    const send=FOUNDER_TOOLS.find(t=>t.name==="founder_reply_send")!;
    await expect(send.authorize({owner_id:"owner",scopes:["founder:read"]} as any,args)).rejects.toMatchObject({status:403});
    mocks.query.mockResolvedValue({rows:[{email:"founder@example.invalid",email_verified:new Date()}]});
    await expect(send.authorize({owner_id:"owner",scopes:["founder:reply"]} as any,args)).resolves.toBeUndefined();
    mocks.query.mockResolvedValue({rows:[]});
    await expect(send.authorize({owner_id:"owner",scopes:["founder:reply"]} as any,args)).rejects.toMatchObject({status:403});
  });
  it.each(["revision","recipient","subject","text","sender"] as const)("rejects a changed reviewed %s",field=>{
    expect(()=>assertReviewedReply({...args,[field]:field==="revision"?4:"changed"},history)).toThrow(/changed/);
  });
  it("rejects a removed draft and accepts only the exact saved version",()=>{
    expect(assertReviewedReply(args,history)).toBe(saved);
    expect(()=>assertReviewedReply(args,{...history,replies:[]})).toThrow(/changed/);
  });
  it("requires approval for draft saves and sending, never for read-only history",()=>{
    for(const t of FOUNDER_TOOLS)expect(t.approval).toBe(!["founder_applications_list","founder_email_history"].includes(t.name));
  });
  it("strictly rejects shell/recipient override fields on draft writes",()=>{
    const t=FOUNDER_TOOLS.find(t=>t.name==="founder_reply_save")!;
    expect(t.schema.safeParse({programme:"business",applicationId:1,id:saved.id,revision:0,parentEmailId:null,
      subject:"Test",text:"Reply",recipient:"other@example.invalid"}).success).toBe(false);
  });
});
