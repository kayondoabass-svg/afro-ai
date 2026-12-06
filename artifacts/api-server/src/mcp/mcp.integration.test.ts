// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID, createHash } from "node:crypto";
import { Pool } from "pg";
import express from "express";
import { createServer, type Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { founderSections, projection } from "../founder-records";
const state=vi.hoisted(()=>({db:null as any,providerFailure:false,aiCalls:0,orders:0,mirrorFailure:false,tenants:new Map<string,any>()}));
const camel=(r:Record<string,any>|undefined)=>r&&Object.fromEntries(Object.entries(r).map(([k,v])=>[k.replace(/_([a-z])/g,(_,c:string)=>c.toUpperCase()),v]));
vi.mock("../db",()=>({pool:{query:(...a:any[])=>state.db.query(...a),connect:()=>state.db.connect()}}));
vi.mock("../replit_integrations/quota",()=>({COST_CENTS:{chat:2},DAILY_REQUEST_LIMITS:{chat:{starter:100,pro:1000,business:3000,payg:10000}}}));
vi.mock("../storage",()=>({storage:{
  getUser:async(id:string)=>camel((await state.db.query("SELECT * FROM users WHERE id=$1",[id])).rows[0]),
  getChatbotWidgetsByUser:async(owner:string)=>(await state.db.query("SELECT * FROM chatbot_widgets WHERE user_id=$1",[owner])).rows.map(camel),
  getChatbotWidgetById:async(id:number)=>camel((await state.db.query("SELECT * FROM chatbot_widgets WHERE id=$1",[id])).rows[0]),
  getUssdAppsByUser:async(owner:string)=>(await state.db.query("SELECT * FROM ussd_apps WHERE user_id=$1",[owner])).rows.map(camel),
  getUssdApp:async(id:number)=>camel((await state.db.query("SELECT * FROM ussd_apps WHERE id=$1",[id])).rows[0]),
  getChatbotSubscription:async(owner:string)=>camel((await state.db.query("SELECT * FROM chatbot_subscriptions WHERE user_id=$1",[owner])).rows[0]),
  getUssdSubscription:async(owner:string)=>camel((await state.db.query("SELECT * FROM ussd_subscriptions WHERE user_id=$1",[owner])).rows[0]),
}}));
vi.mock("../founder-auth-records",()=>({authQuery:async(sql:string,args:any[])=>{
  if(sql.includes("FROM tenant_domains"))return [];
  if(sql.includes("FROM api_keys"))return [{n:0}];
  if(sql.includes("FROM tenants"))return [...state.tenants.values()].filter(t=>/WHERE id=\?/.test(sql)?t.id===args[0]&&t.owner_user_id===args[1]:t.owner_user_id===args[0]);
  throw new Error("Unmocked Auth D1 operation");
}}));
vi.mock("../auth-branding",()=>({
  ownedAuthProject:async(owner:string,id:string)=>{
    const p=state.tenants.get(id);if(!p||p.owner_user_id!==owner)throw new Error("Not found");return p;
  },
  resolveAuthEntitlement:async(owner:string,c=state.db)=>{
    const e=(await c.query("SELECT * FROM auth_branding_subscriptions WHERE user_id=$1 AND expires_at>now()",[owner])).rows[0];
    return e?{plan:e.plan,source:"payment",expiresAt:e.expires_at}:{plan:"free",source:"free",expiresAt:null};
  },
  syncAuthEntitlement:async()=>{if(state.mirrorFailure)throw new Error("Isolated D1 mirror failure");},
}));
vi.mock("../chatbot-knowledge-files",()=>({
  listKnowledgeFiles:async()=>[],writeKnowledgeFile:async()=>{throw new Error("Not used in this test");},
  createWidgetWithPrivateKnowledge:async(data:any)=>{
    const r=(await state.db.query("INSERT INTO chatbot_widgets(user_id,name,api_key,is_active) VALUES($1,$2,$3,true) RETURNING *",[data.userId,data.name,data.apiKey])).rows[0];
    return camel(r);
  },
}));
vi.mock("../ai-chat-provider",()=>({aiChatComplete:async()=>{
  state.aiCalls++;return {text:"A safe simulated answer.",model:"isolated-test",usage:{}};
}}));
vi.mock("../pesapal",()=>({
  registerIpnUrl:async()=>"isolated-ipn",
  submitOrder:async(order:any)=>{
    state.orders++;if(state.providerFailure)throw new Error("Unknown isolated provider outcome");
    return {redirect_url:"https://pay.pesapal.com/iframe/PesapalIframe3/Index?OrderTrackingId=isolated",
      order_tracking_id:randomUUID(),merchant_reference:order.id};
  },
  getTransactionStatus:async()=>{throw new Error("No live provider requests are allowed");},
  isPaymentComplete:(s:any)=>s.status_code===1,isPaymentFailed:(s:any)=>s.status_code===2,
}));
import { prepareMcpSchema } from "./schema";
import { registerMcpManagement, registerMcpProtocol } from "./server";
import { MCP_TOOLS } from "./catalog";
import { SCOPES as ALL_SCOPES, digest } from "./policy";
import * as founderIdentity from "../founder-access";
import { replyHistory, saveReply } from "../programmes/replies";
const SCOPES=ALL_SCOPES.filter(s=>!s.startsWith("founder:"));
import { McpOAuth } from "./oauth";
import { decideOperation, ownerRateLimit, readOperation, cleanupMcpEphemera } from "./operations";
import { PRODUCT_RUNTIME_SCHEMA } from "../product-runtime-schema";
import { settlePayment } from "../payment-settlement";
import { registerProductChat, productChatGrant, withProductMcp, beginProductTurn, completeProductTurn, productOperationKey, sealVerifier, openVerifier } from "./internal-chat";
import { runProductChat } from "./internal-chat-runner";
// Never mistake the global unit-test DATABASE_URL placeholder for a real database.
const databaseUrl=process.env.MCP_TEST_DATABASE_URL;
const suite=databaseUrl?describe:describe.skip;
suite("MCP real HTTP SDK, isolated PostgreSQL, mocked external providers",()=>{
  const schema=`mcp_test_${randomUUID().replaceAll("-","")}`;
  let db:Pool,admin:Pool,http:Server,origin:string;
  const clients:Client[]=[];
  const selections={auth:["tnt_owner"],chatbots:["1"],ussd:["1"],create:["auth","chatbots","ussd"]};
  beforeAll(async()=>{
    vi.stubEnv("SESSION_SECRET","isolated-test-session-secret-not-a-live-credential");
    admin=new Pool({connectionString:databaseUrl,max:1});await admin.query(`CREATE SCHEMA ${schema}`);
    db=new Pool({connectionString:databaseUrl,max:12,options:`-c search_path=${schema}`});state.db=db;
    await db.query(`
      CREATE TABLE users(id VARCHAR PRIMARY KEY,email TEXT,first_name TEXT,last_name TEXT,email_verified TIMESTAMP DEFAULT now(),plan TEXT DEFAULT 'starter',
        payg_balance INTEGER DEFAULT 100,payg_spent INTEGER DEFAULT 0,payg_limit INTEGER DEFAULT 100,updated_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE conversations(id SERIAL PRIMARY KEY,user_id VARCHAR REFERENCES users(id) ON DELETE CASCADE);
      CREATE TABLE messages(id SERIAL PRIMARY KEY,conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,role TEXT,content TEXT);
      CREATE TABLE payments(id SERIAL PRIMARY KEY,user_id VARCHAR,plan TEXT,amount NUMERIC,currency TEXT,status TEXT,
        merchant_reference TEXT UNIQUE,pesapal_tracking_id TEXT,purchase_details JSONB,created_at TIMESTAMPTZ DEFAULT now(),
        completed_at TIMESTAMPTZ,payment_method TEXT,confirmation_code TEXT);
      CREATE TABLE ussd_subscriptions(id SERIAL PRIMARY KEY,user_id VARCHAR UNIQUE,plan TEXT,status TEXT,
        activated_at TIMESTAMPTZ DEFAULT now(),expires_at TIMESTAMPTZ,created_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE chatbot_subscriptions(id SERIAL PRIMARY KEY,user_id VARCHAR UNIQUE,plan TEXT,status TEXT,replies_used INTEGER DEFAULT 0,
        replies_limit INTEGER DEFAULT 1000,bots_limit INTEGER DEFAULT 1,activated_at TIMESTAMPTZ DEFAULT now(),
        period_starts_at TIMESTAMPTZ DEFAULT now(),expires_at TIMESTAMPTZ,created_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE auth_branding_subscriptions(user_id VARCHAR PRIMARY KEY,plan TEXT,source TEXT,expires_at TIMESTAMPTZ,
        payment_id INTEGER,updated_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE chatbot_widgets(id SERIAL PRIMARY KEY,user_id VARCHAR,name TEXT,api_key TEXT,is_active BOOLEAN DEFAULT true,
        knowledge_base TEXT,website_url TEXT,greeting TEXT,primary_color TEXT);
      CREATE TABLE ussd_apps(id SERIAL PRIMARY KEY,user_id VARCHAR,name TEXT,description TEXT,api_key TEXT,
        knowledge_base TEXT,is_active BOOLEAN DEFAULT true);
      CREATE TABLE usage_logs(id SERIAL PRIMARY KEY,user_id VARCHAR,kind TEXT,model TEXT,tokens_used INTEGER,cost_cents INTEGER,
        created_at TIMESTAMPTZ DEFAULT now());
    `);
    await db.query(PRODUCT_RUNTIME_SCHEMA);await prepareMcpSchema(db);
  });
  async function startTestServer() {
    const app=express();registerMcpProtocol(app,db,()=>origin);
    app.use("/api/mcp",express.json({limit:"32kb"}));app.use(express.json());
    registerMcpManagement(app,((req:any,res:any,next:any)=>{
      const owner=req.get("x-test-owner");
      if(!["owner","other"].includes(owner)){res.sendStatus(401);return;}
      req.user={claims:{sub:owner}};next();
    }),db,()=>origin);
    registerProductChat(app,((req:any,res:any,next:any)=>{
      const owner=req.get("x-test-owner");
      if(!["owner","other"].includes(owner)){res.sendStatus(401);return;}
      req.user={claims:{sub:owner}};next();
    }),db,async id=>{
      const row=(await db.query("SELECT user_id FROM conversations WHERE id=$1",[id])).rows[0];
      return row?{userId:row.user_id}:undefined;
    },()=>origin);
    http=createServer(app);await new Promise<void>(r=>http.listen(0,"127.0.0.1",r));
    origin=`http://127.0.0.1:${(http.address() as any).port}`;
  }
  afterAll(async()=>{
    vi.unstubAllEnvs();
    for(const c of clients)await c.close().catch(()=>{});
    if(http)await new Promise<void>(r=>http.close(()=>r()));
    await db?.end();if(admin){await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await admin.end();}
  });
  beforeEach(async()=>{
    for(const c of clients.splice(0))await c.close().catch(()=>{});
    if(http)await new Promise<void>(r=>http.close(()=>r()));
    // SQL truncation does not reset the SDK's per-IP OAuth rate-limit stores.
    // Isolate HTTP middleware between cases instead of weakening production limits.
    await startTestServer();
    await db.query("TRUNCATE mcp_clients,users,payments,ussd_subscriptions,chatbot_subscriptions,auth_branding_subscriptions,chatbot_widgets,ussd_apps,usage_logs,product_ai_operations,ussd_session_usage,payment_reversal_reviews,mcp_public_buckets RESTART IDENTITY CASCADE");
    await db.query("INSERT INTO users(id,email) VALUES('owner','owner@example.invalid'),('other','other@example.invalid')");
    await db.query("INSERT INTO conversations(user_id) VALUES('owner'),('other')");
    await db.query("INSERT INTO ussd_subscriptions(user_id,plan,status,expires_at) VALUES('owner','starter','active',now()+interval '30 days')");
    await db.query("INSERT INTO chatbot_subscriptions(user_id,plan,status,expires_at) VALUES('owner','starter','active',now()+interval '30 days')");
    await db.query(`INSERT INTO ussd_apps(user_id,name,api_key,knowledge_base) VALUES('owner','Owned menu','private-ussd-canary','Test knowledge'),('other','Other menu','foreign-secret','Private other data');
      INSERT INTO chatbot_widgets(user_id,name,api_key,knowledge_base) VALUES('owner','Owned chatbot','private-chatbot-canary','Test knowledge'),('other','Other chatbot','foreign-chatbot-secret','Private other data')`);
    state.tenants.clear();state.tenants.set("tnt_owner",{id:"tnt_owner",name:"Owned Auth",slug:"owned-auth",owner_user_id:"owner",plan:"free",setup_required:1,updated_at:1});
    state.tenants.set("tnt_other",{id:"tnt_other",name:"Other Auth",slug:"other-auth",owner_user_id:"other",plan:"free",setup_required:1,updated_at:1});
    state.aiCalls=0;state.orders=0;state.providerFailure=false;state.mirrorFailure=false;
  });
  async function browser(path:string,owner="owner",body?:unknown,method=body?"POST":"GET") {
    return fetch(`${origin}${path}`,{method,headers:{"x-test-owner":owner,Origin:origin,...(body?{"Content-Type":"application/json"}:{})},
      ...(body?{body:JSON.stringify(body)}:{})});
  }
  async function connect(scopes=SCOPES,resources=selections) {
    const callback=`${origin}/test/callback`,verifier="a".repeat(64);
    const reg=await fetch(`${origin}/register`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      client_name:"Isolated SDK client",redirect_uris:[callback],token_endpoint_auth_method:"none",grant_types:["authorization_code","refresh_token"],response_types:["code"]})});
    expect(reg.status).toBe(201);const client=await reg.json() as any;
    const params=new URLSearchParams({client_id:client.client_id,response_type:"code",code_challenge_method:"S256",
      code_challenge:createHash("sha256").update(verifier).digest("base64url"),redirect_uri:callback,
      scope:scopes.join(" "),resource:`${origin}/api/mcp`,state:"isolated-state"});
    const auth=await fetch(`${origin}/authorize?${params}`,{redirect:"manual"});
    expect(auth.status).toBe(302);
    const requestId=new URL(auth.headers.get("location")!).searchParams.get("request")!;
    const decision=await browser(`/api/mcp/authorizations/${requestId}`,"owner",{approve:true,scopes,resources});
    expect(decision.status).toBe(200);
    const result=await decision.json() as any,code=new URL(result.redirectUrl).searchParams.get("code")!;
    const tokenForm=new URLSearchParams({grant_type:"authorization_code",client_id:client.client_id,code,code_verifier:verifier,redirect_uri:callback,resource:`${origin}/api/mcp`});
    const response=await fetch(`${origin}/token`,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:tokenForm});
    expect(response.status).toBe(200);
    const tokens=await response.json() as any;
    const sdk=new Client({name:"isolated-test",version:"1.0.0"});
    await sdk.connect(new StreamableHTTPClientTransport(new URL(`${origin}/api/mcp`),{requestInit:{headers:{Authorization:`Bearer ${tokens.access_token}`}}}));
    clients.push(sdk);
    const grant=(await db.query("SELECT g.* FROM mcp_grants g WHERE client_id=$1",[client.client_id])).rows[0];
    return {sdk,tokens,client,grant,code,callback,tokenForm};
  }
  async function call(sdk:Client,name:string,args:Record<string,unknown>={}) {
    const result=await sdk.callTool({name,arguments:args});const text=(result.content as any[])[0]?.text;
    let value:any;try{value=JSON.parse(text);}catch{value={message:text};}
    return {error:!!result.isError,value};
  }
  async function prepareNative(scopes: string[]=["chatbots:read","chatbots:write"], resources: any={auth:[],chatbots:["1"],ussd:[],create:["chatbots"]}) {
    const start=await browser("/api/chat/products/connection","owner",{conversationId:1});
    expect(start.status).toBe(200);
    const url=(await start.json() as any).redirectUrl;
    expect(new URL(url).origin).toBe(origin);
    const authorized=await fetch(url,{redirect:"manual"});
    const request=new URL(authorized.headers.get("location")!).searchParams.get("request");
    const decision=await browser(`/api/mcp/authorizations/${request}`,"owner",{approve:true,scopes,resources});
    expect(decision.status).toBe(200);
    return (await decision.json() as any).redirectUrl as string;
  }
  async function nativeConnect(scopes?:string[],resources?:any) {
    const callback=await prepareNative(scopes,resources);
    const response=await fetch(callback,{headers:{"x-test-owner":"owner"},redirect:"manual"});
    expect(response.status).toBe(303);
    const returned = new URL(response.headers.get("location")!, origin);
    expect(returned.pathname).toBe("/mcp/return");
    expect(returned.searchParams.get("result")).toBe("connected");
    expect(returned.searchParams.get("returnTo")).toBe("/chat?conversationId=1");
    return productChatGrant(db,"owner",origin);
  }
  it("uses verification dates for service connections and rejects access when verification is absent",async()=>{
    const { tokens } = await connect();
    const oauth = new McpOAuth(db, origin);
    expect((await oauth.grant(tokens.access_token)).owner_id).toBe("owner");
    const grant = await nativeConnect();
    expect(grant.owner_id).toBe("owner");
    expect((await browser("/api/chat/products/connection")).status).toBe(200);
    await db.query("UPDATE users SET email_verified=NULL WHERE id='owner'");
    await expect(oauth.grant(tokens.access_token)).rejects.toThrow("expired or revoked");
    await expect(productChatGrant(db,"owner",origin)).rejects.toThrow("Connect");
  });
  it("requires explicit first-party consent, binds its owner and stores no reusable bearer credentials",async()=>{
    expect((await (await browser("/api/chat/products/connection")).json() as any).connected).toBe(false);
    const external=await connect();
    await expect(productChatGrant(db,"owner",origin)).rejects.toThrow("Connect");
    const callback=await prepareNative();
    expect((await fetch(callback,{headers:{"x-test-owner":"other"},redirect:"manual"})).status).toBe(403);
    expect((await fetch(callback,{headers:{"x-test-owner":"owner"},redirect:"manual"})).status).toBe(303);
    expect((await fetch(callback,{headers:{"x-test-owner":"owner"},redirect:"manual"})).status).toBe(403);
    const grant=await productChatGrant(db,"owner",origin);
    expect(grant.id).not.toBe(external.grant.id);
    expect(grant.resources.chatbots).toEqual(["1"]);
    expect((await db.query("SELECT count(*)::int n FROM mcp_tokens WHERE grant_id=$1",[grant.id])).rows[0].n).toBe(0);
    const status=await (await browser("/api/chat/products/connection")).json() as any;
    expect(status.connected).toBe(true);
    expect(Object.keys(JSON.parse(status.snapshotJson))).toEqual(["chatbots"]);
    expect(JSON.stringify(status)).not.toMatch(/private-chatbot-canary|foreign-chatbot-secret|refresh_token|access_token/);
  });
  it("rejects cross-site consent changes and foreign conversations, including card recovery",async()=>{
    expect((await browser("/api/chat/products/connection","owner",{conversationId:2})).status).toBe(404);
    expect((await browser("/api/conversations/1/product-actions","other")).status).toBe(404);
    expect((await fetch(`${origin}/api/chat/products/connection`,{method:"POST",headers:{"Content-Type":"application/json","x-test-owner":"owner",Origin:"https://foreign.invalid"},body:"{}"})).status).toBe(403);
    expect((await fetch(`${origin}/api/conversations/1/product-actions`)).status).toBe(401);
  });
  it("encrypts pending PKCE secrets with owner/client binding and fails closed on tampering",async()=>{
    const sealed=sealVerifier("test-pkce-value","owner:client");
    expect(sealed).not.toContain("test-pkce-value");
    expect(openVerifier(sealed,"owner:client")).toBe("test-pkce-value");
    expect(()=>openVerifier(sealed,"other:client")).toThrow();
    const callback=await prepareNative();
    await db.query("UPDATE chat_mcp_flows SET verifier=$1",[sealVerifier("changed-verifier","wrong-aad")]);
    expect((await fetch(callback,{headers:{"x-test-owner":"owner"},redirect:"manual"})).status).toBe(503);
    expect((await db.query("SELECT count(*)::int n FROM chat_mcp_bindings")).rows[0].n).toBe(0);
  });
  it("does not complete cancelled or superseded consent, and preserves external connections",async()=>{
    const external=await connect();
    const callback=await prepareNative();
    expect((await browser("/api/chat/products/connection","owner",undefined,"DELETE")).status).toBe(204);
    expect((await fetch(callback,{headers:{"x-test-owner":"owner"},redirect:"manual"})).status).toBe(403);
    expect((await call(external.sdk,"chatbot_list")).error).toBe(false);
    const first=await nativeConnect();
    const second=await nativeConnect();
    expect(second.id).not.toBe(first.id);
    expect((await db.query("SELECT revoked_at FROM mcp_grants WHERE id=$1",[first.id])).rows[0].revoked_at).not.toBeNull();
    expect((await browser("/api/chat/products/connection","owner",undefined,"DELETE")).status).toBe(204);
    await expect(productChatGrant(db,"owner",origin)).rejects.toThrow("Connect");
    expect((await call(external.sdk,"chatbot_list")).error).toBe(false);
  });
  it("uses the real SDK catalogue internally, with selected resources and per-call revocation",async()=>{
    const grant=await nativeConnect();
    await withProductMcp(db,"owner",origin,async sdk=>{
      const tools=(await sdk.listTools()).tools.map(t=>t.name);
      expect(tools).toContain("chatbot_list");expect(tools).not.toContain("ussd_list");
      const result=await call(sdk,"chatbot_list");
      expect(result.error).toBe(false);
      expect(JSON.stringify(result.value)).toContain("Owned chatbot");
      expect(JSON.stringify(result.value)).not.toMatch(/Other chatbot|private-chatbot-canary|foreign-chatbot-secret/);
      await db.query("UPDATE mcp_grants SET revoked_at=now() WHERE id=$1",[grant.id]);
      expect((await call(sdk,"chatbot_list")).error).toBe(true);
    });
    expect(state.aiCalls).toBe(0);
    expect((await db.query("SELECT count(*)::int n FROM mcp_tokens WHERE grant_id=$1",[grant.id])).rows[0].n).toBe(0);
  });
  it("claims one turn under races and rejects changed content, account and conversation reuse",async()=>{
    await nativeConnect();const id=randomUUID();
    const runs=await Promise.all(Array.from({length:8},()=>beginProductTurn(db,"owner",1,origin,id,"Create a bot","English")));
    expect(runs.filter(r=>r.fresh)).toHaveLength(1);
    await expect(beginProductTurn(db,"owner",1,origin,id,"Different","English")).rejects.toThrow("different content");
    await expect(beginProductTurn(db,"other",2,origin,id,"Create a bot","English")).rejects.toThrow("not found");
    await completeProductTurn(db,runs[0].turn,"Review the saved action.");
    const replay=await beginProductTurn(db,"owner",1,origin,id,"Create a bot","English");
    expect(replay.fresh).toBe(false);expect(replay.turn.reply).toBe("Review the saved action.");
    expect((await db.query("SELECT count(*)::int n FROM messages WHERE conversation_id=1")).rows[0].n).toBe(1);
    expect(productOperationKey(id,"test",{b:2,a:1})).toBe(productOperationKey(id,"test",{a:1,b:2}));
  });
  it("executes a bounded, metered chat-to-MCP proposal and only the owner's approval creates a resource",async()=>{
    const grant=await nativeConnect();
    const {turn}=await beginProductTurn(db,"owner",1,origin,randomUUID(),"Create a chatbot called Reviewed bot","English");
    const before=vi.fn(async(_input:number,output:number)=>output),after=vi.fn(async()=>{});
    const model=vi.fn(async(options:any)=>{
      expect(options.noAmbiguousRetry).toBe(true);
      expect(options.tools.some((t:any)=>t.function.name==="chatbot_create")).toBe(true);
      expect(JSON.stringify(options.tools)).not.toContain("idempotencyKey");
      return {text:"",model:"isolated-runner",provider:"openai" as const,promptTokens:50,completionTokens:20,
        toolCalls:[{id:"proposal-one",type:"function",function:{name:"chatbot_create",arguments:JSON.stringify({name:"Reviewed bot"})}}]};
    });
    const result=await runProductChat({db,owner:"owner",origin,turn,request:"Create a chatbot called Reviewed bot",history:[],tier:"starter",
      signal:new AbortController().signal,language:"English",beforeCall:before,afterCall:after},model);
    expect(result.text).toContain("review");expect(model).toHaveBeenCalledTimes(1);
    expect(before).toHaveBeenCalledTimes(1);expect(after).toHaveBeenCalledWith(70,false);
    expect((await db.query("SELECT count(*)::int n FROM chatbot_widgets WHERE user_id='owner'")).rows[0].n).toBe(1);
    const operation=(await db.query("SELECT * FROM mcp_operations WHERE grant_id=$1",[grant.id])).rows[0];
    expect(operation.status).toBe("pending");
    await completeProductTurn(db,turn,result.text);
    const cards=await (await browser("/api/conversations/1/product-actions")).json() as any;
    expect(cards.operations.map((o:any)=>o.id)).toContain(operation.id);
    expect(cards.turns[0].status).toBe("completed");
    expect((await browser("/api/conversations/1/product-actions","other")).status).toBe(404);
    expect((await browser(`/api/mcp/operations/${operation.id}`,"other",{approve:true})).status).toBe(404);
    expect((await browser(`/api/mcp/operations/${operation.id}`,"owner",{approve:true})).status).toBe(200);
    expect((await db.query("SELECT count(*)::int n FROM chatbot_widgets WHERE user_id='owner'")).rows[0].n).toBe(2);
  });
  it("recovers old interrupted turns as unknown instead of silently dispatching again",async()=>{
    await nativeConnect();
    const {turn}=await beginProductTurn(db,"owner",1,origin,randomUUID(),"Check my bot","English");
    await db.query("UPDATE chat_mcp_turns SET attempted=true,created_at=now()-interval '4 minutes' WHERE id=$1",[turn.id]);
    const cards=await (await browser("/api/conversations/1/product-actions")).json() as any;
    expect(cards.turns[0].status).toBe("unknown");
    const resumed=await beginProductTurn(db,"owner",1,origin,turn.id,"Check my bot","English");
    expect(resumed.fresh).toBe(false);expect(resumed.turn.status).toBe("unknown");expect(state.aiCalls).toBe(0);
    expect((await browser("/api/conversations/1/product-actions")).status).toBe(200);
  });
  it("recovers this connection's action references for plain-language follow-ups without another action",async()=>{
    const grant=await nativeConnect();
    const shared=await withProductMcp(db,"owner",origin,async sdk=>(await call(sdk,"chatbot_create",{name:"Previous request",idempotencyKey:randomUUID()})).value);
    const {sdk:external}=await connect();
    const foreignConnection=(await call(external,"chatbot_create",{name:"External request",idempotencyKey:randomUUID()})).value;
    const {turn}=await beginProductTurn(db,"owner",1,origin,randomUUID(),"Did that request finish?","English");
    const model=vi.fn(async(options:any)=>{
      const system=options.messages[0].content;
      expect(system).toContain(shared.id);expect(system).not.toContain(foreignConnection.id);
      if(!options.messages.some((m:any)=>m.role==="tool"))return {text:"",model:"isolated-followup",provider:"openai" as const,
        promptTokens:50,completionTokens:20,toolCalls:[{id:"check-saved",type:"function",function:{
          name:"operation_get",arguments:JSON.stringify({operationId:shared.id})}}]};
      expect(options.messages.at(-1).content).toContain('"status":"pending"');
      return {text:"Your previous request is still waiting for approval.",model:"isolated-followup",provider:"openai" as const,promptTokens:50,completionTokens:20};
    });
    const result=await runProductChat({db,owner:"owner",origin,turn,request:"Did that request finish?",history:[],tier:"starter",
      signal:new AbortController().signal,language:"English",beforeCall:async(_input,output)=>output,afterCall:async()=>{}},model);
    expect(result.text).toContain("waiting for approval");expect(model).toHaveBeenCalledTimes(2);
    expect((await db.query("SELECT count(*)::int n FROM mcp_operations WHERE grant_id=$1",[grant.id])).rows[0].n).toBe(1);
    expect(state.orders).toBe(0);expect(state.aiCalls).toBe(0);
  });
  it("connects native Auth reads and USSD simulation/paid-test approval without bypassing the wallet",async()=>{
    await nativeConnect(SCOPES,selections);
    await withProductMcp(db,"owner",origin,async sdk=>{
      const auth=await call(sdk,"auth_list_projects");
      expect(auth.error).toBe(false);expect(JSON.stringify(auth.value)).toContain("Owned Auth");
      expect(JSON.stringify(auth.value)).not.toContain("Other Auth");
      const simulation=await call(sdk,"ussd_simulate",{appId:1,text:""});
      expect(simulation.value).toMatchObject({aiCalled:false,walletCharged:false,telecomContacted:false});
      const setup=await call(sdk,"ussd_get_setup",{appId:1});
      const operation=(await call(sdk,"ussd_test_ai",{appId:1,expectedRevision:setup.value.revision,message:"Hello",idempotencyKey:randomUUID()})).value;
      expect(state.aiCalls).toBe(0);
      expect((await db.query("SELECT payg_balance FROM users WHERE id='owner'")).rows[0].payg_balance).toBe(100);
      await Promise.all([decideOperation(db,"owner",operation.id,true,origin),decideOperation(db,"owner",operation.id,true,origin)]);
      expect(state.aiCalls).toBe(1);
      expect((await db.query("SELECT payg_balance FROM users WHERE id='owner'")).rows[0].payg_balance).toBe(98);
    });
  });
  for(const plan of ["auth-builder","chatbot-business","ussd-growth"])it(`recovers native ${plan} checkout cards through verified fixture settlement, with one saved order`,async()=>{
    await nativeConnect(SCOPES,selections);
    const {turn}=await beginProductTurn(db,"owner",1,origin,randomUUID(),`Upgrade ${plan}`,"English");
    let operation:any;
    await withProductMcp(db,"owner",origin,async sdk=>{
      const args={plan,...(plan.startsWith("auth-")?{projectId:"tnt_owner"}:{})};
      operation=(await call(sdk,"billing_request_checkout",{...args,idempotencyKey:productOperationKey(turn.id,"billing_request_checkout",args)})).value;
    });
    await completeProductTurn(db,turn,"Review the package price before opening checkout.");
    expect(state.orders).toBe(0);
    await decideOperation(db,"owner",operation.id,true,origin);
    expect(state.orders).toBe(1);
    const before=await (await browser("/api/conversations/1/product-actions")).json() as any;
    expect(before.operations[0].status).toBe("waiting_payment");
    const payment=(await db.query("SELECT * FROM payments")).rows[0];
    const verified={status_code:1,merchant_reference:payment.merchant_reference,amount:Number(payment.amount),currency:payment.currency};
    await settlePayment(db,payment.merchant_reference,payment.pesapal_tracking_id,verified,()=>false);
    await settlePayment(db,payment.merchant_reference,payment.pesapal_tracking_id,verified,()=>false);
    const after=await (await browser("/api/conversations/1/product-actions")).json() as any;
    expect(after.operations[0].status).toBe("succeeded");
    expect((await db.query("SELECT count(*)::int n FROM payments")).rows[0].n).toBe(1);
    await decideOperation(db,"owner",operation.id,true,origin);expect(state.orders).toBe(1);
  });
  it("discovers OAuth and requires MCP bearer authentication, never browser cookies",async()=>{
    const meta=await fetch(`${origin}/.well-known/oauth-protected-resource/api/mcp`);
    expect((await meta.json() as any).resource).toBe(`${origin}/api/mcp`);
    const r=await fetch(`${origin}/api/mcp`,{headers:{Cookie:"afroai_session=not-a-valid-MCP-token"}});
    expect(r.status).toBe(401);expect(r.headers.get("www-authenticate")).toContain("resource_metadata=");
    const authorization=await fetch(`${origin}/.well-known/oauth-authorization-server`);
    expect((await authorization.json() as any).revocation_endpoint_auth_methods_supported).toEqual(["none"]);
  });
  it("negotiates the real SDK, lists only the three product tools and keeps private values out",async()=>{
    const {sdk,tokens}=await connect();const list=await sdk.listTools();
    expect(list.tools.map(t=>t.name)).toContain("ussd_simulate");
    expect(list.tools.every(t=>!/email_|domain_buy|publish_website/.test(t.name))).toBe(true);
    for(const [name,args] of [["auth_get_project",{projectId:"tnt_owner"}],["chatbot_get_setup",{chatbotId:1}],["ussd_get_setup",{appId:1}]] as const){
      const r=await call(sdk,name,args);expect(r.error).toBe(false);
      expect(/private-.*-canary|Test knowledge|Other Auth/.test(JSON.stringify(r.value))).toBe(false);
    }
    const stored=JSON.stringify((await db.query("SELECT * FROM mcp_tokens")).rows);
    expect(stored.includes(tokens.access_token)||stored.includes(tokens.refresh_token)).toBe(false);
  });
  it("denies cross-owner resource IDs before creating an approval",async()=>{
    const {sdk}=await connect();
    expect((await call(sdk,"chatbot_get_setup",{chatbotId:2})).error).toBe(true);
    expect((await call(sdk,"auth_get_project",{projectId:"tnt_other"})).error).toBe(true);
    expect((await call(sdk,"ussd_update",{appId:2,name:"Hacked",expectedRevision:"a".repeat(64),idempotencyKey:randomUUID()})).error).toBe(true);
    expect(Number((await db.query("SELECT count(*) AS n FROM mcp_operations")).rows[0].n)).toBe(0);
  });
  it("runs deterministic simulation with zero AI, wallet or live-session effects",async()=>{
    const {sdk}=await connect();const r=await call(sdk,"ussd_simulate",{appId:1,text:""});
    expect(r.value).toMatchObject({simulation:true,walletCharged:false,telecomContacted:false,aiCalled:false});
    expect(state.aiCalls).toBe(0);
    expect((await db.query("SELECT payg_balance FROM users WHERE id='owner'")).rows[0].payg_balance).toBe(100);
    expect(Number((await db.query("SELECT count(*) n FROM ussd_session_usage")).rows[0].n)).toBe(0);
  });
  it("requires exact owner approval once, then deducts the existing wallet only once",async()=>{
    const {sdk}=await connect();
    const setup=await call(sdk,"ussd_get_setup",{appId:1}),key=randomUUID();
    const args={appId:1,expectedRevision:setup.value.revision,message:"What can you do?",idempotencyKey:key};
    const op=(await call(sdk,"ussd_test_ai",args)).value;
    expect(op.status).toBe("pending");expect(state.aiCalls).toBe(0);
    expect((await browser(`/api/mcp/operations/${op.id}`,"other",{approve:true})).status).toBe(404);
    const approvals=await Promise.all([browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true}),browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true})]);
    expect(approvals.every(r=>r.status===200)).toBe(true);expect(state.aiCalls).toBe(1);
    expect((await db.query("SELECT payg_balance FROM users WHERE id='owner'")).rows[0].payg_balance).toBe(98);
    expect((await call(sdk,"ussd_test_ai",args)).value.id).toBe(op.id);expect(state.aiCalls).toBe(1);
    expect((await call(sdk,"ussd_test_ai",{...args,message:"Different"})).error).toBe(true);
  });
  it("binds configuration revisions and refuses changed arguments before provider work",async()=>{
    const {sdk}=await connect();
    const setup=(await call(sdk,"ussd_get_setup",{appId:1})).value;
    const op=(await call(sdk,"ussd_test_ai",{appId:1,expectedRevision:setup.revision,message:"Hi",idempotencyKey:randomUUID()})).value;
    await db.query("UPDATE ussd_apps SET name='Changed' WHERE id=1");
    const r=await browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true});
    expect((await r.json() as any).status).toBe("failed");expect(state.aiCalls).toBe(0);
  });
  it("does not let an agent approve itself or submit arbitrary credentials",async()=>{
    const {sdk}=await connect();
    const bad=await sdk.callTool({name:"chatbot_create",arguments:{name:"Test",approved:true,idempotencyKey:randomUUID()}});
    expect(bad.isError).toBe(true);
    const secret=await call(sdk,"chatbot_create",{name:"sk_live_"+"a".repeat(45),idempotencyKey:randomUUID()});
    expect(secret.error).toBe(true);expect(Number((await db.query("SELECT count(*) n FROM mcp_operations")).rows[0].n)).toBe(0);
  });
  it("redacts SDK-generated validation errors before any application tool callback",async()=>{
    const {sdk}=await connect(),privateValue="sk_live_"+"c".repeat(45);
    const result=await sdk.callTool({name:"ussd_simulate",arguments:{appId:1,text:privateValue}});
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result).includes(privateValue)).toBe(false);
    const fieldResult=await sdk.callTool({name:"chatbot_create",arguments:{name:"Test",[privateValue]:"ignored",idempotencyKey:randomUUID()}});
    expect(fieldResult.isError).toBe(true);expect(JSON.stringify(fieldResult).includes(privateValue)).toBe(false);
  });
  it("hides ungranted product tools and refuses cross-site browser approval",async()=>{
    const {sdk}=await connect(["chatbots:read"],{auth:[],chatbots:["1"],ussd:[],create:[]});
    const names=(await sdk.listTools()).tools.map(t=>t.name);
    expect(names).toContain("chatbot_get_setup");expect(names).not.toContain("chatbot_create");expect(names).not.toContain("ussd_get_setup");
    const response=await fetch(`${origin}/api/mcp/operations/${randomUUID()}`,{method:"POST",
      headers:{"x-test-owner":"owner",Origin:"https://attacker.invalid","Content-Type":"application/json"},body:JSON.stringify({approve:true})});
    expect(response.status).toBe(403);
  });
  it("shares only an individually approved new project with its requesting connection",async()=>{
    const {sdk}=await connect();
    const op=(await call(sdk,"chatbot_create",{name:"New owned bot",idempotencyKey:randomUUID()})).value;
    const approved=await browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true});
    const row=await approved.json() as any;expect(row.status).toBe("succeeded");
    const id=JSON.parse(row.resultJson).id;
    expect((await call(sdk,"chatbot_get_setup",{chatbotId:Number(id)})).error).toBe(false);
    expect((await call(sdk,"chatbot_get_setup",{chatbotId:2})).error).toBe(true);
  });
  it("rejects a replayed OAuth code and a wrong resource audience",async()=>{
    const {tokens,tokenForm}=await connect();
    const replay=await fetch(`${origin}/token`,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:tokenForm});
    expect(replay.status).toBe(400);
    await expect(new McpOAuth(db,"https://other.example").grant(tokens.access_token)).rejects.toBeDefined();
  });
  it("rotates refresh tokens and revokes the whole connection when an old token is reused",async()=>{
    const {client,tokens,sdk}=await connect();
    const form=new URLSearchParams({grant_type:"refresh_token",client_id:client.client_id,refresh_token:tokens.refresh_token,resource:`${origin}/api/mcp`});
    const rotate=await fetch(`${origin}/token`,{method:"POST",body:form});expect(rotate.status).toBe(200);
    const reuse=await fetch(`${origin}/token`,{method:"POST",body:form});expect(reuse.status).toBe(400);
    await expect(new McpOAuth(db,origin).grant(tokens.access_token)).rejects.toBeDefined();
  });
  it("revokes existing tokens and unexecuted approvals immediately",async()=>{
    const {sdk,tokens,grant}=await connect();
    const op=(await call(sdk,"chatbot_create",{name:"Not created",idempotencyKey:randomUUID()})).value;
    const r=await browser(`/api/mcp/connections/${grant.id}`,"owner",undefined,"DELETE");expect(r.status).toBe(204);
    await expect(new McpOAuth(db,origin).grant(tokens.access_token)).rejects.toBeDefined();
    expect((await browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true})).status).toBe(403);
  });
  it("supports the advertised OAuth revocation method for public clients",async()=>{
    const {tokens,client}=await connect();
    const response=await fetch(`${origin}/revoke`,{method:"POST",body:new URLSearchParams({
      client_id:client.client_id,token:tokens.refresh_token,token_type_hint:"refresh_token",
    })});
    expect(response.status).toBe(200);
    await expect(new McpOAuth(db,origin).grant(tokens.access_token)).rejects.toBeDefined();
  });
  it("rejects stale approvals, foreign action reads and oversized MCP payloads",async()=>{
    const {sdk,tokens}=await connect();
    const op=(await call(sdk,"chatbot_create",{name:"Expired",idempotencyKey:randomUUID()})).value;
    expect((await browser(`/api/mcp/operations/${op.id}`,"other")).status).toBe(404);
    await db.query("UPDATE mcp_operations SET expires_at=now()-interval '1 second' WHERE id=$1",[op.id]);
    expect((await browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true})).status).toBe(410);
    const large=await fetch(`${origin}/api/mcp`,{method:"POST",headers:{Authorization:`Bearer ${tokens.access_token}`,"Content-Type":"application/json"},body:JSON.stringify({text:"a".repeat(34000)})});
    expect(large.status).toBe(413);
  });
  it("uses atomic account rate buckets under concurrent requests and cleans expired buckets",async()=>{
    await Promise.all(Array.from({length:60},()=>ownerRateLimit(db,"owner")));
    await expect(ownerRateLimit(db,"owner")).rejects.toMatchObject({status:429});
    await db.query("UPDATE mcp_request_buckets SET minute_start=now()-interval '2 days'");
    await cleanupMcpEphemera(db);
    expect(Number((await db.query("SELECT count(*) n FROM mcp_request_buckets")).rows[0].n)).toBe(0);
  });
  for(const plan of ["auth-builder","chatbot-business","ussd-growth"])it(`uses existing Pesapal checkout and verified one-time settlement for ${plan}`,async()=>{
    const {sdk}=await connect();
    const op=(await call(sdk,"billing_request_checkout",{plan,...(plan.startsWith("auth-")?{projectId:"tnt_owner"}:{}),idempotencyKey:randomUUID()})).value;
    expect(state.orders).toBe(0);
    const approved=await browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true});
    const row=await approved.json() as any;expect(row.status).toBe("waiting_payment");expect(state.orders).toBe(1);
    const payment=(await db.query("SELECT * FROM payments")).rows[0];
    const verified={status_code:1,merchant_reference:payment.merchant_reference,amount:Number(payment.amount),currency:payment.currency};
    await expect(settlePayment(db,payment.merchant_reference,payment.pesapal_tracking_id,{...verified,amount:0.01},()=>false)).rejects.toBeDefined();
    expect((await readOperation(db,op.id,"owner")).status).toBe("waiting_payment");
    await settlePayment(db,payment.merchant_reference,payment.pesapal_tracking_id,verified,()=>false);
    await settlePayment(db,payment.merchant_reference,payment.pesapal_tracking_id,verified,()=>false);
    expect((await readOperation(db,op.id,"owner")).status).toBe("succeeded");
    expect(Number((await db.query("SELECT count(*) n FROM payments")).rows[0].n)).toBe(1);
    await browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true});expect(state.orders).toBe(1);
  });
  it("founder MCP reports read existing records without side effects or credential exposure",async()=>{
    const grant=await nativeConnect();
    const turn=randomUUID();
    await beginProductTurn(db,"owner",1,origin,turn,"Make a chatbot","English");
    const native=(await withProductMcp(db,"owner",origin,sdk=>call(sdk,"chatbot_create",{
      name:"Native test",idempotencyKey:`${turn.replaceAll("-","")}_founder_fixture`}))).value;
    const {sdk,grant:external}=await connect();
    const ext=(await call(sdk,"chatbot_create",{name:"External test",idempotencyKey:randomUUID()})).value;
    await db.query("UPDATE mcp_operations SET status='running',approved_at=now()-interval '3 minutes' WHERE id=$1",[ext.id]);
    await db.query("UPDATE mcp_clients SET metadata=metadata||'{\"client_secret\":\"CREDENTIAL_CANARY\"}'::jsonb");
    const before=await db.query("SELECT id,status FROM mcp_operations ORDER BY id");
    const c=await db.connect();
    try{
      await c.query("BEGIN READ ONLY");
      const connections=(await c.query(`SELECT ${projection(founderSections["mcp-connections"])} FROM (${founderSections["mcp-connections"].source}) records`)).rows;
      expect(connections.find(r=>r.id===grant.id)).toMatchObject({source:"Afro AI chat",owner_email:"owner@example.invalid",status:"active"});
      expect(connections.find(r=>r.id===external.id)).toMatchObject({source:"External or unlinked client"});
      const actions=(await c.query(`SELECT ${projection(founderSections["mcp-actions"])} FROM (${founderSections["mcp-actions"].source}) records`)).rows;
      expect(actions.find(r=>r.id===native.id)).toMatchObject({source:"Afro AI chat",status:"pending",approval:"Awaiting owner",product:"chatbots"});
      expect(actions.find(r=>r.id===ext.id)).toMatchObject({source:"External or unlinked client",status:"unknown",approval:"Approved by owner"});
      expect(JSON.stringify({connections,actions})).not.toMatch(/CREDENTIAL_CANARY|private-ussd-canary|private-bot-canary|idempotency_key|fingerprint|request_hash|client_secret/);
      await c.query("ROLLBACK");
    }finally{c.release();}
    expect((await db.query("SELECT id,status FROM mcp_operations ORDER BY id")).rows).toEqual(before.rows);
    expect(state.orders).toBe(0);expect(state.aiCalls).toBe(0);
  });
  it("founder payment reporting separates verified money, activation, expiry and reversals without reconciling",async()=>{
    const {sdk}=await connect();
    const action=(await call(sdk,"billing_request_checkout",{plan:"auth-builder",projectId:"tnt_owner",idempotencyKey:randomUUID()})).value;
    const payment=(await db.query(`INSERT INTO payments(user_id,plan,amount,currency,status,checkout_key)
      VALUES('owner','auth-builder',5,'USD','completed',$1) RETURNING id`,[action.id])).rows[0];
    const report=async()=>{
      const c=await db.connect();try{await c.query("BEGIN READ ONLY");
        const rows=(await c.query(`SELECT ${projection(founderSections["mcp-payments"])} FROM (${founderSections["mcp-payments"].source}) records`)).rows;
        await c.query("ROLLBACK");return rows;
      }finally{c.release();}
    };
    state.mirrorFailure=true;
    await db.query("UPDATE mcp_operations SET status='waiting_payment',outcome=$2 WHERE id=$1",
      [action.id,JSON.stringify({paymentId:payment.id,paymentStatus:"completed",activation:"activation_pending",private:"HIDDEN_OUTCOME"})]);
    expect((await report())[0]).toMatchObject({status:"activation_unconfirmed",payment_status:"completed",currency:"USD",amount:"5",product:"auth"});
    await db.query("UPDATE mcp_operations SET outcome=jsonb_set(outcome,'{activation}','\"active\"') WHERE id=$1",[action.id]);
    expect((await report())[0].status).toBe("active");
    await db.query("UPDATE mcp_operations SET outcome=jsonb_set(outcome,'{activation}','\"expired\"') WHERE id=$1",[action.id]);
    expect((await report())[0].status).toBe("access_ended");
    await db.query("INSERT INTO payment_reversal_reviews(payment_id,user_id,provider_status) VALUES($1,'owner',3)",[payment.id]);
    const rows=await report();expect(rows[0].status).toBe("payment_review");
    expect(JSON.stringify(rows)).not.toContain("HIDDEN_OUTCOME");
    await db.query("UPDATE payments SET user_id='other' WHERE id=$1",[payment.id]);
    expect(await report()).toEqual([]);
    expect(state.orders).toBe(0);expect(state.aiCalls).toBe(0);
  });
  it("never reports Auth activated while the entitlement mirror is unavailable",async()=>{
    const {sdk}=await connect();
    const op=(await call(sdk,"billing_request_checkout",{plan:"auth-builder",projectId:"tnt_owner",idempotencyKey:randomUUID()})).value;
    await browser(`/api/mcp/operations/${op.id}`,"owner",{approve:true});
    const p=(await db.query("SELECT * FROM payments")).rows[0];
    await settlePayment(db,p.merchant_reference,p.pesapal_tracking_id,{status_code:1,merchant_reference:p.merchant_reference,amount:Number(p.amount),currency:p.currency},()=>false);
    state.mirrorFailure=true;
    const pending=await readOperation(db,op.id,"owner");
    expect(pending.status).toBe("waiting_payment");expect(pending.outcome?.activation).toBe("activation_pending");
  });
  it("requires founder consent, encrypts reviewed replies and queues one exact approved send",async()=>{
    const empty={auth:[],chatbots:[],ussd:[],create:[]};
    expect((await browser("/api/chat/products/connection","owner",{founder:true})).status).toBe(403);
    vi.spyOn(founderIdentity,"isFounderEmail").mockImplementation(email=>email==="owner@example.invalid");
    await db.query(`
      CREATE TABLE IF NOT EXISTS affiliate_applications(id integer PRIMARY KEY,full_name text,email text,status text);
      CREATE TABLE IF NOT EXISTS programme_applications(programme text,application_id integer,owner_user_id varchar);
      CREATE TABLE IF NOT EXISTS programme_events(id bigserial PRIMARY KEY,programme text,application_id integer,actor_id varchar,action text,detail jsonb,created_at timestamptz DEFAULT now());
      CREATE TABLE IF NOT EXISTS programme_mail_jobs(id bigserial PRIMARY KEY,programme text,application_id integer,
        event_key text UNIQUE,recipient text,subject text,encrypted_payload text,state text DEFAULT 'queued',created_at timestamptz DEFAULT now());
      CREATE TABLE IF NOT EXISTS programme_reply_drafts(id uuid PRIMARY KEY,programme text,application_id integer,
        parent_email_id bigint,recipient text,subject text,encrypted_body text,revision integer DEFAULT 1,actor_id varchar,
        mail_job_id bigint UNIQUE,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
      INSERT INTO affiliate_applications VALUES(7,'Example applicant','applicant@example.invalid','pending');
    `);
    const {sdk,grant}=await connect(["founder:read","founder:draft","founder:reply"],empty);
    const names=(await sdk.listTools()).tools.map(t=>t.name);
    expect(names).toContain("founder_reply_send");
    expect(names).not.toContain("auth_list_projects");
    const draft=await saveReply("affiliate",7,"owner",{id:randomUUID(),revision:0,parentEmailId:null,
      subject:"Registration follow up",text:"Please confirm these registration details."});
    const history=await replyHistory("affiliate",7,"owner");
    const input={programme:"affiliate",applicationId:7,replyId:draft.id,revision:draft.revision,
      recipient:draft.recipient,subject:draft.subject,text:draft.text,sender:history.sender,idempotencyKey:randomUUID()};
    const start=await browser("/api/chat/products/connection","owner",{founder:true});
    expect(start.status).toBe(200);
    const authResponse=await fetch((await start.json() as any).redirectUrl,{redirect:"manual"});
    const authorizationId=new URL(authResponse.headers.get("location")!).searchParams.get("request");
    const consent=await browser(`/api/mcp/authorizations/${authorizationId}`,"owner",
      {approve:true,scopes:["founder:read","founder:reply"],resources:empty});
    expect(consent.status).toBe(200);
    const callback=await fetch((await consent.json() as any).redirectUrl,
      {headers:{"x-test-owner":"owner"},redirect:"manual"});
    expect(callback.status).toBe(303);
    expect(new URL(callback.headers.get("location")!,origin).searchParams.get("returnTo")).toBe("/admin-command");
    const {idempotencyKey,...nativeArgs}=input;
    const nativeRequest=await browser("/api/founder/mcp/actions","owner",
      {tool:"founder_reply_send",argsJson:JSON.stringify(nativeArgs),idempotencyKey});
    expect(nativeRequest.status).toBe(200);
    expect((await nativeRequest.json() as any).status).toBe("pending");
    const requested=await call(sdk,"founder_reply_send",input);
    expect(requested.error).toBe(false);
    expect(Number((await db.query("SELECT count(*) n FROM programme_mail_jobs")).rows[0].n)).toBe(0);
    const stored=(await db.query("SELECT args FROM mcp_operations WHERE id=$1",[requested.value.id])).rows[0];
    expect(JSON.stringify(stored)).not.toContain(draft.text);
    expect(JSON.stringify(stored)).not.toContain(draft.recipient);
    expect((await browser(`/api/mcp/operations/${requested.value.id}`,"other",{approve:true})).status).toBe(404);
    const approved=await browser(`/api/mcp/operations/${requested.value.id}`,"owner",{approve:true});
    expect((await approved.json() as any).status).toBe("succeeded");
    await browser(`/api/mcp/operations/${requested.value.id}`,"owner",{approve:true});
    expect(Number((await db.query("SELECT count(*) n FROM programme_mail_jobs")).rows[0].n)).toBe(1);
    expect((await db.query("SELECT status FROM affiliate_applications WHERE id=7")).rows[0].status).toBe("pending");
    const storedResult=(await db.query("SELECT outcome FROM mcp_operations WHERE id=$1",[requested.value.id])).rows[0];
    expect(JSON.stringify(storedResult)).not.toContain(draft.text);
    const changed=await call(sdk,"founder_reply_send",{...input,idempotencyKey:randomUUID(),text:"An unreviewed replacement"});
    const changedDecision=await browser(`/api/mcp/operations/${changed.value.id}`,"owner",{approve:true});
    expect((await changedDecision.json() as any).status).toBe("failed");
    expect(Number((await db.query("SELECT count(*) n FROM programme_mail_jobs")).rows[0].n)).toBe(1);
    await db.query("UPDATE mcp_grants SET revoked_at=now() WHERE id=$1",[grant.id]);
    await expect(sdk.listTools()).rejects.toThrow();
  });
  it("preserves unknown provider orders and blocks another checkout with a different action key",async()=>{
    const {sdk}=await connect();state.providerFailure=true;
    const first=(await call(sdk,"billing_request_checkout",{plan:"ussd-starter",idempotencyKey:randomUUID()})).value;
    const decision=await browser(`/api/mcp/operations/${first.id}`,"owner",{approve:true});
    expect((await decision.json() as any).status).toBe("unknown");
    expect((await readOperation(db,first.id,"owner")).status).toBe("unknown");
    const next=(await call(sdk,"billing_request_checkout",{plan:"ussd-growth",idempotencyKey:randomUUID()})).value;
    await browser(`/api/mcp/operations/${next.id}`,"owner",{approve:true});
    expect(state.orders).toBe(1);
    expect(Number((await db.query("SELECT count(*) n FROM payments")).rows[0].n)).toBe(1);
  });
});
