/** Explicit, metadata-only projections. Never expose source, tokens, hashes or message bodies. */
export type RecordSection = { label: string; source: string; fields: Record<string,string>; status?: string };
const base = (table: string) => `SELECT to_jsonb(t) j FROM ${table} t`;
const text = (key: string) => `j->>'${key}'`;
export const publicationLinkSql = `SELECT DISTINCT c.project_id FROM messages m
  JOIN conversations c ON c.id=m.conversation_id JOIN projects p ON p.id=c.project_id AND p.user_id=c.user_id
  WHERE m.role='workbench-publication' AND c.user_id=a.user_id
  AND substring(m.content from '"publishedAppId"[[:space:]]*:[[:space:]]*([0-9]+)')=a.id::text
  AND substring(m.content from '"projectId"[[:space:]]*:[[:space:]]*([0-9]+)')=c.project_id::text`;
function section(label: string, table: string, keys: string[], status?: string): RecordSection {
  return {label, source:base(table), fields:Object.fromEntries(keys.map(k=>[k,text(k)])),status};
}
// Only explicit metadata enters founder reports. In particular, do not select
// OAuth metadata wholesale, tokens, operation arguments, results or chat text.
const chatGrantSql = `EXISTS(SELECT 1 FROM chat_mcp_bindings b WHERE b.grant_id=g.id AND b.owner_id=g.owner_id)
  OR EXISTS(SELECT 1 FROM chat_mcp_turns t WHERE t.grant_id=g.id AND t.owner_id=g.owner_id)`;
const ownerSql = `'user_id',g.owner_id,'owner_name',coalesce(nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),'Customer'),
  'owner_email',u.email`;
const actionProductSql = `CASE
  WHEN o.tool LIKE 'auth\\_%' ESCAPE '\\' OR o.args->>'plan' LIKE 'auth-%' THEN 'auth'
  WHEN o.tool LIKE 'chatbot%' OR o.args->>'plan' LIKE 'chatbot%' THEN 'chatbots'
  WHEN o.tool LIKE 'ussd%' OR o.args->>'plan' LIKE 'ussd-%' THEN 'ussd'
  ELSE 'other' END`;
const actionStatusSql = `CASE
  WHEN o.status='pending' AND o.expires_at<=now() THEN 'expired'
  WHEN o.status='running' AND o.approved_at<now()-interval '2 minutes' THEN 'unknown'
  ELSE o.status END`;
const actionSourceSql = `CASE WHEN EXISTS(SELECT 1 FROM chat_mcp_turns t WHERE
  t.grant_id=o.grant_id AND t.owner_id=o.owner_id AND left(o.idempotency_key,32)=replace(t.id::text,'-',''))
  THEN 'Afro AI chat' ELSE 'External or unlinked client' END`;
const selectedResourcesSql = ["auth","chatbots","ussd"].map(product =>
  `'${product}: ' || coalesce((SELECT string_agg(v, ', ') FROM jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(g.resources->'${product}')='array' THEN g.resources->'${product}' ELSE '[]'::jsonb END) v),'none')`).join(", ");

export const founderMcpChecks = [
  {id:"mcp-paid-access",label:"Paid; access needs checking",section:"mcp-payments",statusFilter:"activation_unconfirmed"},
  {id:"mcp-uncertain",label:"Uncertain actions",section:"mcp-actions",statusFilter:"unknown"},
  {id:"mcp-payment-review",label:"Payments needing review",section:"mcp-payments",statusFilter:"payment_review"},
  {id:"mcp-pending",label:"Waiting for owner approval",section:"mcp-actions",statusFilter:"pending"},
  {id:"mcp-connected",label:"Active assistant connections",section:"mcp-connections",statusFilter:"active"},
] as const;
export const founderSections: Record<string,RecordSection> = {
  "mcp-connections":{
    label:"MCP assistant connections",source:`SELECT jsonb_build_object(
      'id',g.id,${ownerSql},'client_name',left(coalesce(c.metadata->>'client_name','AI assistant'),80),
      'source',CASE WHEN ${chatGrantSql} THEN 'Afro AI chat' ELSE 'External or unlinked client' END,
      'status',CASE WHEN g.revoked_at IS NOT NULL THEN 'revoked' WHEN g.expires_at<=now() THEN 'expired' ELSE 'active' END,
      'permissions',array_to_string(g.scopes,', '),'selected_resources',concat_ws('; ',${selectedResourcesSql}),
      'creation_permissions',CASE WHEN jsonb_typeof(g.resources->'create')='array' THEN
        (SELECT string_agg(v,', ') FROM jsonb_array_elements_text(g.resources->'create') v) ELSE NULL END,
      'created_at',g.created_at,'expires_at',g.expires_at,'revoked_at',g.revoked_at) j
      FROM mcp_grants g JOIN mcp_clients c ON c.id=g.client_id JOIN users u ON u.id=g.owner_id`,
    fields:Object.fromEntries(["id","owner_name","owner_email","user_id","client_name","source","status","permissions",
      "selected_resources","creation_permissions","created_at","expires_at","revoked_at"].map(k=>[k,text(k)])),status:"status",
  },
  "mcp-actions":{
    label:"MCP action history",source:`SELECT jsonb_build_object(
      'id',o.id,${ownerSql},'grant_id',g.id,'source',${actionSourceSql},'product',${actionProductSql},
      'action_name',initcap(replace(o.tool,'_',' ')),'status',${actionStatusSql},
      'approval',CASE WHEN o.status='denied' THEN 'Declined by owner' WHEN o.approved_at IS NOT NULL THEN 'Approved by owner'
        WHEN o.status='pending' AND o.expires_at>now() THEN 'Awaiting owner' WHEN o.status='expired' OR o.expires_at<=now() THEN 'Request ended' ELSE 'Not recorded' END,
      'created_at',o.created_at,'approved_at',o.approved_at,'finished_at',o.finished_at) j
      FROM mcp_operations o JOIN mcp_grants g ON g.id=o.grant_id AND g.owner_id=o.owner_id JOIN users u ON u.id=g.owner_id`,
    fields:Object.fromEntries(["id","owner_name","owner_email","user_id","grant_id","source","product","action_name","status","approval",
      "created_at","approved_at","finished_at"].map(k=>[k,text(k)])),status:"status",
  },
  "mcp-payments":{
    label:"MCP payment and access observations",source:`SELECT jsonb_build_object(
      'id',o.id,'action_id',o.id,'payment_id',p.id,${ownerSql},'product',${actionProductSql},
      'plan',p.plan,'amount',p.amount::text,'currency',p.currency,'payment_status',p.status,
      'activation',CASE WHEN p.status<>'completed' THEN 'Payment not verified'
        WHEN o.outcome->>'activation'='active' AND o.outcome->>'paymentStatus'='completed' THEN 'Last reported active'
        WHEN o.outcome->>'activation' IN ('expired','not_active') THEN 'Last reported expired or inactive'
        WHEN o.outcome->>'activation'='activation_pending' THEN 'Last reported activation pending'
        ELSE 'Activation not confirmed in saved action' END,
      'status',CASE WHEN EXISTS(SELECT 1 FROM payment_reversal_reviews r WHERE r.payment_id=p.id AND r.state='needs_review') THEN 'payment_review'
        WHEN p.status='completed' AND o.outcome->>'activation' IN ('expired','not_active') THEN 'access_ended'
        WHEN p.status='completed' AND o.outcome->>'activation'='active' AND o.outcome->>'paymentStatus'='completed' THEN 'active'
        WHEN p.status='completed' THEN 'activation_unconfirmed'
        WHEN p.status IN ('failed','cancelled') THEN 'failed' ELSE 'payment_pending' END,
      'created_at',p.created_at) j
      FROM mcp_operations o JOIN mcp_grants g ON g.id=o.grant_id AND g.owner_id=o.owner_id
      JOIN users u ON u.id=g.owner_id
      JOIN payments p ON p.user_id=o.owner_id AND (
        p.id::text=coalesce(o.outcome->>'paymentId',o.outcome#>>'{checkout,paymentId}') OR
        (coalesce(o.outcome->>'paymentId',o.outcome#>>'{checkout,paymentId}') IS NULL AND p.checkout_key=o.id::text))
      WHERE o.tool='billing_request_checkout' AND p.plan ~ '^(auth|chatbots?|ussd)-'`,
    fields:Object.fromEntries(["id","action_id","payment_id","owner_name","owner_email","user_id","product","plan","amount","currency",
      "payment_status","activation","status","created_at"].map(k=>[k,text(k)])),status:"status",
  },
  "auth-branding-audit":section("Auth branding audit","auth_branding_audit",["id","actor_id","owner_id","project_id","action","metadata","created_at"],"action"),
  users:{
    label:"Users",
    source:`SELECT jsonb_build_object(
      'id',u.id,'email',u.email,'first_name',u.first_name,'last_name',u.last_name,
      'plan',u.plan,'payg_balance',coalesce(u.payg_balance,0),
      'apps_count',(SELECT count(*)::int FROM published_apps a WHERE a.user_id=u.id),
      'email_verified',u.email_verified,'created_at',u.created_at) j FROM users u`,
    fields:Object.fromEntries(["id","email","first_name","last_name","plan","payg_balance","apps_count","email_verified","created_at"].map(k=>[k,text(k)])),
    status:"plan",
  },
  projects:section("Projects","projects",["id","user_id","name","type","status","created_at"],"status"),
  apps:{label:"Published apps",source:`SELECT to_jsonb(a) - 'html_content' || jsonb_build_object(
    'owner_email',u.email,
    'owner_name',coalesce(nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),'Customer'),
    'project_ids',(SELECT string_agg(project_id::text,', ') FROM (${publicationLinkSql}) links)) j
    FROM published_apps a LEFT JOIN users u ON u.id=a.user_id`,
    fields:Object.fromEntries(["id","user_id","owner_email","owner_name","project_ids","title","subdomain","custom_domain","custom_domain_verified","app_status","suspend_reason","suspended_at","created_at","updated_at"].map(k=>[k,text(k)])),status:"app_status"},
  audit:section("Founder action history","founder_action_audit",["id","actor_id","action","target","created_at"]),
  domains:section("Domain orders","domain_orders",["id","user_id","domain_name","status","expiry_date","created_at"],"status"),
  chatbots:{
    label:"Chatbots",source:`SELECT to_jsonb(w) || jsonb_build_object(
      'ownership',CASE WHEN EXISTS(SELECT 1 FROM chatbot_verified_domains d WHERE d.widget_id=w.id AND d.verified_at IS NOT NULL) THEN 'verified' ELSE 'unverified' END,
      'installation',s.installation_verified,'installation_checked_at',s.installation_checked_at,
      'visitor_test',s.test_succeeded,'visitor_test_checked_at',s.test_checked_at,
      'enforcement',p.enforcement,'active_credentials',(SELECT count(*) FROM chatbot_api_credentials c WHERE c.widget_id=w.id AND c.revoked_at IS NULL),
      'status',CASE WHEN w.is_active THEN 'enabled' ELSE 'disabled' END) j
      FROM chatbot_widgets w LEFT JOIN chatbot_site_settings s ON s.widget_id=w.id LEFT JOIN chatbot_api_policy p ON p.widget_id=w.id`,
    fields:Object.fromEntries(["id","user_id","name","website_url","status","ownership","installation","installation_checked_at","visitor_test","visitor_test_checked_at","enforcement","active_credentials","conversation_count"].map(k=>[k,text(k)])),status:"status",
  },
  "email-projects":section("Email projects","email_projects",["id","user_id","name","legacy","created_at"]),
  "email-domains":{
    label:"Email sending domains",source:`SELECT to_jsonb(d) || jsonb_build_object('project_ids',
      (SELECT string_agg(g.project_id::text,', ') FROM email_project_domains g JOIN email_projects p ON p.id=g.project_id WHERE g.domain_id=d.id AND p.user_id=d.user_id)) j FROM email_api_domains d`,
    fields:Object.fromEntries(["id","user_id","project_ids","domain","status","provider","created_at"].map(k=>[k,text(k)])),status:"status",
  },
  "email-keys":{
    label:"Email key metadata",source:`SELECT to_jsonb(k) || jsonb_build_object('project_id',s.project_id,'quota_key_id',s.quota_key_id,
      'status',CASE WHEN s.revoked_at IS NOT NULL THEN 'revoked' WHEN EXISTS(SELECT 1 FROM email_key_state r WHERE r.replaces_key_id=k.id) THEN 'replaced' WHEN k.is_active THEN 'active' ELSE 'inactive' END,
      'revoked_at',s.revoked_at) j FROM email_api_keys k LEFT JOIN email_key_state s ON s.key_id=k.id`,
    fields:Object.fromEntries(["id","user_id","project_id","name","status","quota_key_id","emails_sent_month","revoked_at","created_at"].map(k=>[k,text(k)])),status:"status",
  },
  "email-logs":{
    label:"Email delivery activity",source:`SELECT to_jsonb(l) || jsonb_build_object('project_id',s.project_id) j
      FROM email_api_logs l LEFT JOIN email_key_state s ON s.key_id=l.api_key_id`,
    fields:Object.fromEntries(["id","user_id","project_id","api_key_id","status","bounce_type","sent_at","delivered_at"].map(k=>[k,text(k)])),status:"status",
  },
  ussd:section("USSD subscriptions","ussd_subscriptions",["id","user_id","plan","status","created_at"],"status"),
  marketplace:section("Marketplace","marketplace_listings",["id","user_id","title","category","downloads","created_at"]),
  blog:section("Blog","blog_posts",["id","title","slug","status","created_at"],"status"),
  subscribers:section("Email subscribers","email_subscribers",["id","user_id","email","status","subscribed_at"],"status"),
  files:section("Uploaded files","user_files",["id","user_id","filename","mimetype","size","created_at"]),
  forms:section("Forms","forms",["id","user_id","name","is_active","created_at"],"is_active"),
  webhooks:section("Webhooks","webhooks",["id","user_id","name","is_active","created_at"],"is_active"),
  payments:section("Payments","payments",["id","user_id","plan","amount","currency","status","payment_method","created_at"],"status"),
  "ai-usage":section("AI usage (recorded customer charges)","usage_logs",["id","user_id","conversation_id","kind","model","tokens_used","cost_cents","created_at"],"kind"),
  reservations:{label:"AI reservations",source:`SELECT jsonb_build_object(
    'id',m.content::jsonb->>'id','user_id',c.user_id,'project_id',c.project_id,'conversation_id',c.id,
    'status',m.content::jsonb->>'status','reserved_cents',m.content::jsonb->>'reservedCents',
    'used_tokens',m.content::jsonb->>'usedTokens','created_at',m.created_at) j
    FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.role='workbench-budget'`,
    fields:Object.fromEntries(["id","user_id","project_id","conversation_id","status","reserved_cents","used_tokens","created_at"].map(k=>[k,text(k)])),status:"status"},
};

export function projection(config: RecordSection): string {
  return Object.entries(config.fields).map(([key,expr])=>`${expr} AS "${key}"`).join(", ");
}
export function recordFilters(config: RecordSection, input: Record<string,unknown>) {
  const params: string[]=[];
  const bind=(value:string)=>{params.push(value);return `$${params.length}`;};
  const where:string[]=[];
  if(typeof input.q==="string" && input.q.trim()) {
    const p=bind(`%${input.q.trim().slice(0,160).replace(/[\\%_]/g,"\\$&")}%`);
    where.push(`(${Object.values(config.fields).map(expr=>`${expr} ILIKE ${p} ESCAPE '\\'`).join(" OR ")})`);
  }
  if(typeof input.status==="string" && input.status && config.status)
    where.push(`${config.fields[config.status]}=${bind(input.status.slice(0,80))}`);
  if(typeof input.owner==="string" && input.owner) {
    const owner=bind(input.owner.trim().slice(0,160));
    const field=config.fields.user_id || config.fields.actor_id || config.fields.id;
    where.push(`(${field}=${owner} OR ${field}=(SELECT id FROM users WHERE lower(email)=lower(${owner}) LIMIT 1))`);
  }
  if(typeof input.id==="string" && input.id)
    where.push(`${config.fields.id}=${bind(input.id.slice(0,160))}`);
  return {params,where:where.length?`WHERE ${where.join(" AND ")}`:""};
}
