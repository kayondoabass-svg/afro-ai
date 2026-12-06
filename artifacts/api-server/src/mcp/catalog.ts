import { z } from "zod";
import { parseTenantOrigins } from "@shared/tenant-origins";
import { authQuery } from "../founder-auth-records";
import { digest, needScope, McpError, type McpGrant, type Product } from "./policy";
import { addAuthDomain, createAuthProject, createProduct, knowledgeMetadata, noCredentials, ownedProduct,
  presentProduct, productEntitlements, saveChatbotKnowledge, selectedProducts, testProductAi,
  updateAuthProject, updateProduct, verifyAuthDomain, planProduct } from "./product-services";
import { offers, quotePackage, approvedCheckout } from "./billing";
import { FOUNDER_TOOLS } from "./founder-tools";

export type ToolContext = { grant: McpGrant; origin: string; operationId: string };
export type ToolSpec = {
  name: string; description: string; schema: z.AnyZodObject; approval: boolean;
  available: (g: McpGrant) => boolean;
  authorize: (g: McpGrant, args: any) => void | Promise<void>;
  impact: (args: any) => string;
  prepare?: (args: any) => any;
  run: (args: any, ctx: ToolContext) => Promise<unknown>;
};
const text = (max: number) => z.string().trim().min(1).max(max).superRefine((s, ctx) => {
  try { noCredentials(s); } catch { ctx.addIssue({ code: "custom", message: "Use the secure dashboard for credentials, never an agent tool." }); }
});
const uuid = z.string().uuid();
const revision = z.string().regex(/^[a-f0-9]{64}$/);
const projectId = z.string().min(1).max(100);
const numberId = z.number().int().positive();
const website = z.string().url().max(2048).refine(s => {
  try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash; } catch { return false; }
}, "Use a public HTTPS website URL without credentials, query parameters or fragments.");
function definition(product: Product, action: "read" | "write" | "test", config: Omit<ToolSpec, "available" | "authorize"> & {
  idField?: string; create?: boolean; check?: ToolSpec["authorize"];
}): ToolSpec {
  return { ...config, available: g => g.scopes.includes(`${product}:${action}`),
    authorize: async (g, args) => {
      const id = config.idField ? String(args[config.idField]) : undefined;
      needScope(g, product, action, id, config.create);
      if (id) await ownedProduct(g.owner_id, product, id);
      await config.check?.(g, args);
    } };
}
const free = () => "No charge. No AI request or external customer communication.";
const write = () => "Changes only this selected product configuration. No charge and no provider inference.";
const createImpact = () => "Creates this one project under your existing package allowance and shares it with the requesting connection. Other future projects are not shared. No charge or AI request.";
const TOOLS: ToolSpec[] = [
  ...FOUNDER_TOOLS,
  definition("auth","read",{name:"auth_list_projects",description:"List only Auth projects explicitly shared with this connection.",schema:z.object({}).strict(),approval:false,impact:free,
    run:async(_,c)=>({projects:await selectedProducts(c.grant,"auth"),entitlement:await productEntitlements(c.grant.owner_id,"auth")})}),
  definition("auth","read",{name:"auth_get_project",description:"Read an owned Auth project's origins, verified domain status, revision and setup requirements; never private keys or end-user records.",schema:z.object({projectId}).strict(),idField:"projectId",approval:false,impact:free,
    run:async(a,c)=>({...presentProduct("auth",await ownedProduct(c.grant.owner_id,"auth",a.projectId)),
      domains:await authQuery("SELECT id,domain,verified_at FROM tenant_domains WHERE tenant_id=?",[a.projectId]),
      secureDashboardUrl:`${c.origin}/dashboard/auth/${encodeURIComponent(a.projectId)}`})}),
  definition("auth","write",{name:"auth_create_project",description:"Request owner approval to create an Auth project under the existing package allowance. No key is returned.",schema:z.object({name:text(80)}).strict(),create:true,approval:true,impact:createImpact,
    run:(a,c)=>createAuthProject(c.grant.owner_id,a.name)}),
  definition("auth","write",{name:"auth_update_project",description:"Request exact owner-approved name/origin changes. Production origins need existing website ownership proof; stale revisions are rejected.",schema:z.object({projectId,expectedRevision:revision,name:text(80).optional(),allowedOrigins:z.array(z.string().max(2048)).max(10).optional()}).strict(),idField:"projectId",approval:true,impact:write,
    run:(a,c)=>updateAuthProject(c.grant.owner_id,a.projectId,a)}),
  definition("auth","write",{name:"auth_add_domain",description:"Request owner approval for website ownership setup. Returns a public DNS TXT instruction, not an API credential.",schema:z.object({projectId,domain:text(253)}).strict(),idField:"projectId",approval:true,impact:write,
    run:(a,c)=>addAuthDomain(c.grant.owner_id,a.projectId,a.domain)}),
  definition("auth","write",{name:"auth_verify_domain",description:"Request owner approval to check the exact project's DNS TXT proof. A failed lookup never verifies a website.",schema:z.object({projectId,domainId:projectId}).strict(),idField:"projectId",approval:true,impact:free,
    run:(a,c)=>verifyAuthDomain(c.grant.owner_id,a.projectId,a.domainId)}),
  definition("auth","read",{name:"auth_get_integration_guide",description:"Get safe setup links and API endpoints for the selected Auth project. Keys must be saved server-side through the secure dashboard, never in agent chat.",schema:z.object({projectId}).strict(),idField:"projectId",approval:false,impact:free,
    run:async(a,c)=>{
      const p=await ownedProduct(c.grant.owner_id,"auth",a.projectId);
      return {projectId:a.projectId,signupUrl:`${c.origin}/cf-auth/t/${encodeURIComponent(String(p.slug))}/signup`,
        loginUrl:`${c.origin}/cf-auth/t/${encodeURIComponent(String(p.slug))}/login`,verificationUrl:`${c.origin}/cf-auth/v1/sessions/verify`,
        dashboardUrl:`${c.origin}/dashboard/auth/${encodeURIComponent(a.projectId)}`,
        steps:["Verify website ownership in Auth Setup.","Add only your verified website's exact allowed origin.","Create/copy the private key yourself in the secure dashboard and save it in that application's server-side secrets.","Never put the private key in browser code, URLs, logs, chat or MCP arguments.","Confirm signup, email verification and session verification in your own application before enabling customer access."],
        capabilities:"Customer end-user login is separate from this MCP connection. Key creation/rotation and paid branding remain in the secure project dashboard."};
    }}),
  definition("auth","read",{name:"auth_check_readiness",description:"Check selected Auth project ownership, verified website, allowed origins and active-key count without exposing keys or running end-user signup.",schema:z.object({projectId}).strict(),idField:"projectId",approval:false,impact:free,
    run:async(a,c)=>{
      const p=await ownedProduct(c.grant.owner_id,"auth",a.projectId);
      const domains=await authQuery("SELECT domain FROM tenant_domains WHERE tenant_id=? AND verified_at IS NOT NULL",[a.projectId]);
      const keys=await authQuery("SELECT count(*) AS n FROM api_keys WHERE tenant_id=? AND revoked_at IS NULL",[a.projectId]);
      const origins=parseTenantOrigins(String(p.allowed_origins || ""));
      const verifiedOrigins=origins.every(o=>{try{const host=new URL(o).hostname;return ["localhost","127.0.0.1"].includes(host)||domains.some(d=>host===d.domain||host.endsWith(`.${d.domain}`));}catch{return false;}});
      const checks={websiteVerified:domains.length>0,allowedOriginsConfigured:origins.length>0,originsMatchVerifiedWebsites:verifiedOrigins,activeServerKeyConfigured:Number(keys[0]?.n)>0};
      return {projectId:a.projectId,checks,readyForCustomerTesting:Object.values(checks).every(Boolean),legacySetup:!p.setup_required,
        note:"Configuration readiness is not evidence of an end-to-end customer signup test. Validate signup, confirmation and session verification in the actual customer app."};
    }}),
];
for (const product of ["chatbots","ussd"] as const) {
  const prefix=product==="chatbots"?"chatbot":"ussd", idField=product==="chatbots"?"chatbotId":"appId";
  const idShape={ [idField]:numberId };
  TOOLS.push(
    definition(product,"read",{name:`${prefix}_list`,description:`List only ${product} explicitly shared with this connection and the current package entitlement.`,schema:z.object({}).strict(),approval:false,impact:free,
      run:async(_,c)=>({resources:await selectedProducts(c.grant,product),entitlement:await productEntitlements(c.grant.owner_id,product)})}),
    definition(product,"read",{name:`${prefix}_get_setup`,description:"Read safe configuration and revision. Private API keys and knowledge contents are never returned.",schema:z.object(idShape).strict(),idField,approval:false,impact:free,
      run:async(a,c)=>({...presentProduct(product,await ownedProduct(c.grant.owner_id,product,String(a[idField]))),
        dashboardUrl:`${c.origin}/${product==="chatbots"?"chatbots":"ussd/apps"}`,
        ...(product==="chatbots"?await knowledgeMetadata(c.grant.owner_id,String(a[idField])):{activation:"A simulator test does not verify live telecom service. Configure and verify the gateway in the USSD dashboard."})})}),
    definition(product,"write",{name:`${prefix}_create`,description:`Request approval to create a ${prefix} under existing package limits. USSD apps start inactive; keys are never returned.`,schema:z.object({name:text(80),...(product==="chatbots"?{websiteUrl:website.optional()}:{description:text(2000).optional()})}).strict(),create:true,approval:true,impact:createImpact,
      run:(a,c)=>createProduct(c.grant.owner_id,product,a)}),
    definition(product,"write",{name:`${prefix}_update`,description:"Request owner approval for exact, revision-checked configuration changes. Does not alter private credentials, knowledge or paid branding.",schema:z.object({...idShape,expectedRevision:revision,name:text(80).optional(),isActive:z.boolean().optional(),
      ...(product==="chatbots"?{websiteUrl:website.optional(),greeting:text(500).optional(),primaryColor:z.string().regex(/^#[0-9a-f]{6}$/i).optional()}:{description:text(2000).optional()})}).strict(),idField,approval:true,impact:write,
      run:(a,c)=>updateProduct(c.grant.owner_id,product,String(a[idField]),a)}),
    definition(product,"test",{name:`${prefix}_test_ai`,description:"Request explicit owner approval for one bounded AI test using platform inference and existing product metering. No outbound telecom call or customer message.",schema:z.object({...idShape,expectedRevision:revision,message:text(1000)}).strict(),idField,approval:true,
      impact:()=>product==="ussd"?"One simulated AI reply: up to US$0.02 from the existing credit wallet (founder exempt), plus existing daily budget. No telecom call. No automatic retry.":"One bounded AI test consumes one available chatbot reply or the existing legacy daily allowance. No telecom call or automatic retry.",
      run:async(a,c)=>{
        const row=await ownedProduct(c.grant.owner_id,product,String(a[idField]));
        if(presentProduct(product,row).revision!==a.expectedRevision)throw new McpError(409,"Configuration changed; read it again before approving a paid test.");
        return testProductAi(c.grant.owner_id,product,String(a[idField]),a.message,c.operationId);
      }}),
  );
}
TOOLS.push(
  definition("chatbots","write",{name:"chatbot_save_knowledge",description:"Request owner approval to save and publish approved text in the selected chatbot's private knowledge folder. File version is mandatory; use null only for a new file. No remote URL crawling.",schema:z.object({chatbotId:numberId,content:text(8000),version:z.number().int().positive().nullable()}).strict(),idField:"chatbotId",approval:true,impact:write,
    run:(a,c)=>saveChatbotKnowledge(c.grant.owner_id,String(a.chatbotId),a.content,a.version)}),
  definition("chatbots","read",{name:"chatbot_get_installation",description:"Get the secure installation handoff. Legacy embed identifiers may also be private API credentials, so they are never exposed through MCP.",schema:z.object({chatbotId:numberId}).strict(),idField:"chatbotId",approval:false,impact:free,
    run:async(a,c)=>({chatbotId:a.chatbotId,dashboardUrl:`${c.origin}/chatbots`,instructions:"Open the selected chatbot's Installation and API Credentials sections. Copy the website embed yourself. Keep private server API credentials out of browser code and agent chat. Existing embeds are not changed."})}),
  definition("ussd","read",{name:"ussd_simulate",description:"Simulate the deterministic USSD menu without AI, wallet charges, telecom calls or session allowance consumption.",schema:z.object({appId:numberId,text:z.enum(["","1","2","3"])}).strict(),idField:"appId",approval:false,impact:free,
    run:async(a,c)=>{
      const app=await ownedProduct(c.grant.owner_id,"ussd",String(a.appId));
      const reply=a.text===""?`CON Welcome to ${app.name}\n1. Ask AI a Question\n2. About this Service\n3. Contact Support`
        :a.text==="1"?"CON Type your question (a separate approved AI test is required for a generated answer)."
        :a.text==="2"?`END ${String(app.description||app.name).slice(0,155)}`:"END For support, visit afroaigroup.com or email support@afroaigroup.com";
      return {reply,simulation:true,aiCalled:false,walletCharged:false,sessionAllowanceConsumed:false,telecomContacted:false};
    }}),
  {name:"billing_get_offers",description:"Read existing server-priced, 30-day product packages in a supported local currency. No checkout or charge is created.",schema:z.object({product:z.enum(["auth","chatbots","ussd"]),countryCode:z.string().regex(/^[A-Z]{2}$/).optional()}).strict(),approval:false,
    available:g=>g.scopes.some(s=>s.endsWith(":read")),authorize:(g,a)=>needScope(g,a.product,"read"),impact:free,
    run:async(a,c)=>({offers:offers(a.product,a.countryCode),entitlement:await productEntitlements(c.grant.owner_id,a.product),
      walletFundingUrl:`${c.origin}/dashboard`,automaticRenewal:false,paymentProvider:"Pesapal",note:"Purchases use the existing saved-order checkout and verified backend settlement. An agent cannot mark a payment completed."})},
  {name:"billing_request_checkout",description:"Ask the owner to review a server-priced Auth, chatbot or USSD purchase. Only approval in the signed-in dashboard creates hosted Pesapal checkout; no automatic payment or recurring debit.",schema:z.object({plan:text(50),countryCode:z.string().regex(/^[A-Z]{2}$/).optional(),projectId:projectId.optional()}).strict(),approval:true,
    available:g=>g.scopes.some(s=>s.endsWith(":write")),authorize:async(g,a)=>{
      const p=planProduct(a.plan); needScope(g,p,"write",p==="auth"?a.projectId:undefined);
      if(p==="auth"&&!a.projectId)throw new McpError(400,"Choose your Auth project.");
      if(!g.resources[p].length&&!g.resources.create.includes(p))throw new McpError(403,"Choose this product's resources or creation permission when connecting.");
      quotePackage(a.plan,a.countryCode);
    },
    prepare:a=>({...a,quote:quotePackage(a.plan,a.countryCode)}),
    impact:a=>`One hosted Pesapal checkout for ${a.quote?.amount ?? quotePackage(a.plan,a.countryCode).amount} ${a.quote?.currency ?? quotePackage(a.plan,a.countryCode).currency}, covering 30 days. No automatic renewal. Payment and activation must be verified by the existing backend.`,
    run:(a,c)=>approvedCheckout(c.grant.owner_id,c.origin,c.operationId,a)},
);
export const MCP_TOOLS = TOOLS;
export function toolByName(name:string) {
  const tool=TOOLS.find(t=>t.name===name);
  if(!tool)throw new McpError(404,"Tool not found.");
  return tool;
}
export function parseToolInput(tool:ToolSpec, raw:unknown) {
  const args=tool.schema.parse(raw);
  // Covers less obvious fields such as origins and descriptions, too.
  noCredentials(JSON.stringify(args));
  return args;
}
