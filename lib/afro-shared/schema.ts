export * from "./models/auth";
export * from "./models/chat";

import { pgTable, serial, bigserial, check, text, timestamp, varchar, boolean, integer, numeric, jsonb, uniqueIndex, index, customType, uuid, date, primaryKey } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { users } from "./models/auth";
import type { PurchaseDetails } from "./purchase-details";

const mediaBytes = customType<{ data: Buffer }>({ dataType: () => "bytea" });
// Private platform management only; never exported with the public runner.
export const keyoStudioInvites = pgTable("keyo_studio_invites", {
  email: text("email").primaryKey(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const keyoStudioPresence = pgTable("keyo_studio_presence", {
  userId: text("user_id").primaryKey(),
  email: text("email").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
export const mediaJobs = pgTable("media_jobs", {
  id: varchar("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  prompt: text("prompt").notNull(),
  duration: integer("duration"),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  status: text("status").notNull().default("queued"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  leaseToken: text("lease_token"),
  error: text("error"),
  plan: text("plan").notNull(),
  costCents: integer("cost_cents").notNull(),
  usageLogId: integer("usage_log_id"),
  assetKey: text("asset_key"),
  assetBytes: mediaBytes("asset_bytes"),
  mimeType: text("mime_type"),
  aspectRatio: varchar("aspect_ratio", { length: 16 }).default("1:1"),
  parentJobId: varchar("parent_job_id"),
  altText: text("alt_text"),
  brandDomain: text("brand_domain"),
  modelUsed: varchar("model_used", { length: 80 }),
}, (t) => [
  uniqueIndex("media_jobs_user_idempotency").on(t.userId, t.idempotencyKey),
  index("media_jobs_queue").on(t.status, t.createdAt),
  index("media_jobs_parent_idx").on(t.parentJobId),
]);

export const uiCards = pgTable("ui_cards", {
  id: varchar("id", { length: 64 }).primaryKey(),
  userId: varchar("user_id", { length: 128 }).notNull(),
  conversationId: integer("conversation_id").notNull(),
  kind: varchar("kind", { length: 32 }).notNull(),
  status: varchar("status", { length: 24 }).notNull(),
  mediaJobId: varchar("media_job_id", { length: 64 }),
  payload: jsonb("payload").notNull(),
  error: text("error"),
  idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  index("ui_cards_conv_idx").on(t.userId, t.conversationId, t.createdAt),
  uniqueIndex("ui_cards_idem_uq").on(t.userId, t.idempotencyKey),
]);

export const projects = pgTable("projects", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  description: text("description"),
  type: text("type").notNull().default("website"),
  status: text("status").notNull().default("draft"),
  encryptedDek: text("encrypted_dek"),
  dekIv: varchar("dek_iv", { length: 64 }),
  dekAuthTag: varchar("dek_auth_tag", { length: 64 }),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// Internal resource mappings: no client-write schema. Owner identity comes from the session.
export const projectInfrastructure = pgTable("project_infrastructure", {
  projectId: integer("project_id").primaryKey().references(() => projects.id, { onDelete: "restrict" }),
  userId: varchar("user_id").notNull().references(() => users.id),
  databaseName: text("database_name").notNull().unique(),
  databaseId: text("database_id").unique(),
  createAttempted: boolean("create_attempted").notNull().default(false),
  state: text("state").notNull(),
  migrationsApplied: integer("migrations_applied").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  updatedAt: timestamp("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, table => [
  index("project_infrastructure_owner").on(table.userId),
  check("project_infrastructure_state_check", sql`${table.state} IN ('provisioning','ready','failed','deleting','deleted')`),
]);

export const projectInfrastructureEvents = pgTable("project_infrastructure_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  projectId: integer("project_id").notNull(),
  userId: varchar("user_id").notNull(),
  action: text("action").notNull(),
  createdAt: timestamp("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, table => [index("project_infrastructure_events_owner_time").on(table.userId, table.createdAt)]);

export const insertProjectSchema = createInsertSchema(projects).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type Project = typeof projects.$inferSelect;
export type InsertProject = z.infer<typeof insertProjectSchema>;

export const publishedApps = pgTable("published_apps", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  subdomain: varchar("subdomain").notNull().unique(),
  htmlContent: text("html_content").notNull(),
  htmlR2Key: text("html_r2_key"),
  title: text("title").notNull(),
  cloudflareDnsRecordId: varchar("cloudflare_dns_record_id"),
  customDomain: varchar("custom_domain").unique(),
  customDomainVerified: boolean("custom_domain_verified").notNull().default(false),
  appStatus: varchar("app_status").notNull().default("active"),
  suspendedAt: timestamp("suspended_at"),
  suspendReason: text("suspend_reason"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertPublishedAppSchema = createInsertSchema(publishedApps).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});

export type PublishedApp = typeof publishedApps.$inferSelect;
export type InsertPublishedApp = z.infer<typeof insertPublishedAppSchema>;

export const publishedAppVersions = pgTable("published_app_versions", {
  id: serial("id").primaryKey(),
  publishedAppId: integer("published_app_id").notNull().references(() => publishedApps.id, { onDelete: "cascade" }),
  htmlContent: text("html_content").notNull(),
  htmlR2Key: text("html_r2_key"),
  title: text("title").notNull(),
  versionNumber: integer("version_number").notNull().default(1),
  snapshotReason: varchar("snapshot_reason").notNull().default("publish"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export type PublishedAppVersion = typeof publishedAppVersions.$inferSelect;

export const appFeedback = pgTable("app_feedback", {
  id: serial("id").primaryKey(),
  publishedAppId: integer("published_app_id").notNull().references(() => publishedApps.id, { onDelete: "cascade" }),
  visitorName: varchar("visitor_name", { length: 80 }).notNull().default("Anonymous"),
  message: text("message").notNull(),
  elementSelector: text("element_selector"),
  pageUrl: text("page_url"),
  resolved: boolean("resolved").notNull().default(false),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertAppFeedbackSchema = createInsertSchema(appFeedback).omit({
  id: true,
  resolved: true,
  createdAt: true,
}).extend({
  visitorName: z.string().trim().min(1).max(80).default("Anonymous"),
  message: z.string().trim().min(2, "Please write a bit more").max(2000),
});

export type AppFeedback = typeof appFeedback.$inferSelect;
export type InsertAppFeedback = z.infer<typeof insertAppFeedbackSchema>;

export const referrals = pgTable("referrals", {
  id: serial("id").primaryKey(),
  referrerId: varchar("referrer_id").notNull().references(() => users.id),
  referredId: varchar("referred_id").notNull().references(() => users.id),
  status: varchar("status").notNull().default("signed_up"),
  commissionAmount: integer("commission_amount").notNull().default(0),
  paidPlan: varchar("paid_plan"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertReferralSchema = createInsertSchema(referrals).omit({
  id: true,
  createdAt: true,
});

export type Referral = typeof referrals.$inferSelect;
export type InsertReferral = z.infer<typeof insertReferralSchema>;

export const payments = pgTable("payments", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  plan: varchar("plan").notNull(),
  amount: numeric("amount").notNull(),
  currency: varchar("currency").notNull().default("USD"),
  pesapalTrackingId: varchar("pesapal_tracking_id"),
  merchantReference: varchar("merchant_reference").notNull(),
  paymentMethod: varchar("payment_method"),
  confirmationCode: varchar("confirmation_code"),
  purchaseDetails: jsonb("purchase_details").$type<PurchaseDetails>(),
  completedAt: timestamp("completed_at"),
  status: varchar("status").notNull().default("pending"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertPaymentSchema = createInsertSchema(payments).omit({
  id: true,
  createdAt: true,
});

export type Payment = typeof payments.$inferSelect;
export type InsertPayment = z.infer<typeof insertPaymentSchema>;

export const forms = pgTable("forms", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  description: text("description"),
  fields: jsonb("fields").notNull().default([]),
  submitButtonText: text("submit_button_text").notNull().default("Submit"),
  successMessage: text("success_message").notNull().default("Thank you! Your submission has been received."),
  notificationEmail: text("notification_email"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertFormSchema = createInsertSchema(forms).omit({ id: true, createdAt: true, updatedAt: true });
export type Form = typeof forms.$inferSelect;
export type InsertForm = z.infer<typeof insertFormSchema>;

export const formSubmissions = pgTable("form_submissions", {
  id: serial("id").primaryKey(),
  formId: integer("form_id").notNull().references(() => forms.id),
  data: jsonb("data").notNull().default({}),
  submitterIp: varchar("submitter_ip"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertFormSubmissionSchema = createInsertSchema(formSubmissions).omit({ id: true, createdAt: true });
export type FormSubmission = typeof formSubmissions.$inferSelect;
export type InsertFormSubmission = z.infer<typeof insertFormSubmissionSchema>;

export const usageLogs = pgTable("usage_logs", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  conversationId: integer("conversation_id"),
  model: varchar("model").notNull(),
  tokensUsed: integer("tokens_used").notNull().default(0),
  kind: varchar("kind", { length: 16 }).notNull().default("chat"),
  costCents: integer("cost_cents").notNull().default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertUsageLogSchema = createInsertSchema(usageLogs).omit({
  id: true,
  createdAt: true,
});

export type UsageLog = typeof usageLogs.$inferSelect;
export type InsertUsageLog = z.infer<typeof insertUsageLogSchema>;

// ============ BLOG / CMS ============
export const blogPosts = pgTable("blog_posts", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  slug: varchar("slug").notNull(),
  content: text("content").notNull().default(""),
  excerpt: text("excerpt"),
  coverImage: text("cover_image"),
  status: varchar("status").notNull().default("draft"),
  publishedAt: timestamp("published_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertBlogPostSchema = createInsertSchema(blogPosts).omit({ id: true, createdAt: true, updatedAt: true });
export type BlogPost = typeof blogPosts.$inferSelect;
export type InsertBlogPost = z.infer<typeof insertBlogPostSchema>;

// ============ EMAIL MARKETING ============
export const emailSubscribers = pgTable("email_subscribers", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  email: varchar("email").notNull(),
  name: text("name"),
  status: varchar("status").notNull().default("active"),
  tags: text("tags").array(),
  subscribedAt: timestamp("subscribed_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertEmailSubscriberSchema = createInsertSchema(emailSubscribers).omit({ id: true, subscribedAt: true });
export type EmailSubscriber = typeof emailSubscribers.$inferSelect;
export type InsertEmailSubscriber = z.infer<typeof insertEmailSubscriberSchema>;

export const emailCampaigns = pgTable("email_campaigns", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  subject: text("subject").notNull(),
  htmlContent: text("html_content").notNull().default(""),
  status: varchar("status").notNull().default("draft"),
  recipientCount: integer("recipient_count").notNull().default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  sentAt: timestamp("sent_at"),
});

export const insertEmailCampaignSchema = createInsertSchema(emailCampaigns).omit({ id: true, createdAt: true });
export type EmailCampaign = typeof emailCampaigns.$inferSelect;
export type InsertEmailCampaign = z.infer<typeof insertEmailCampaignSchema>;

// ============ ANALYTICS ============
export const appViews = pgTable("app_views", {
  id: serial("id").primaryKey(),
  publishedAppId: integer("published_app_id").notNull().references(() => publishedApps.id, { onDelete: "cascade" }),
  viewDate: text("view_date").notNull(),
  views: integer("views").notNull().default(1),
});
export type AppView = typeof appViews.$inferSelect;

// ============ MARKETPLACE ============
export const marketplaceListings = pgTable("marketplace_listings", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  title: text("title").notNull(),
  description: text("description"),
  category: varchar("category").notNull().default("website"),
  htmlContent: text("html_content").notNull(),
  thumbnailUrl: text("thumbnail_url"),
  tags: text("tags").array(),
  price: integer("price").notNull().default(0),
  downloads: integer("downloads").notNull().default(0),
  status: varchar("status").notNull().default("active"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertMarketplaceListingSchema = createInsertSchema(marketplaceListings).omit({ id: true, createdAt: true });
export type MarketplaceListing = typeof marketplaceListings.$inferSelect;
export type InsertMarketplaceListing = z.infer<typeof insertMarketplaceListingSchema>;

// ============ COLLABORATION ============
export const projectCollaborators = pgTable("project_collaborators", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  inviteEmail: varchar("invite_email").notNull(),
  userId: varchar("user_id").references(() => users.id),
  role: varchar("role").notNull().default("viewer"),
  status: varchar("status").notNull().default("pending"),
  invitedAt: timestamp("invited_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertProjectCollaboratorSchema = createInsertSchema(projectCollaborators).omit({ id: true, invitedAt: true });
export type ProjectCollaborator = typeof projectCollaborators.$inferSelect;
export type InsertProjectCollaborator = z.infer<typeof insertProjectCollaboratorSchema>;

// ============ DOMAIN ORDERS ============
export const domainOrders = pgTable("domain_orders", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  domainName: text("domain_name").notNull(),
  status: varchar("status").notNull().default("pending_payment"), // pending_payment, active, expired, failed
  pricePaid: integer("price_paid_cents").notNull().default(0),
  costPrice: integer("cost_price_cents").notNull().default(0),
  years: integer("years").notNull().default(1),
  expiryDate: text("expiry_date"),
  nameservers: text("nameservers").array(),
  contactFirstName: text("contact_first_name"),
  contactLastName: text("contact_last_name"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  contactAddress: text("contact_address"),
  contactCity: text("contact_city"),
  contactState: text("contact_state"),
  contactZip: text("contact_zip"),
  contactCountry: text("contact_country").default("UG"),
  namecomOrderId: text("namecom_order_id"),
  pesapalOrderId: text("pesapal_order_id"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertDomainOrderSchema = createInsertSchema(domainOrders).omit({ id: true, createdAt: true });
export const externalDomains = pgTable("external_domains", {
  id: uuid("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  domainName: text("domain_name").notNull(),
  registrar: text("registrar"),
  verificationToken: text("verification_token").notNull(),
  verifiedAt: timestamp("verified_at"),
  createdAt: timestamp("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
}, table => [uniqueIndex("external_domains_user_domain").on(table.userId, table.domainName)]);
export type DomainOrder = typeof domainOrders.$inferSelect;
export type InsertDomainOrder = z.infer<typeof insertDomainOrderSchema>;

export const affiliateApplications = pgTable("affiliate_applications", {
  id: serial("id").primaryKey(),
  fullName: text("full_name").notNull(),
  email: varchar("email").notNull().unique(),
  phone: varchar("phone"),
  country: varchar("country"),
  promotionMethod: text("promotion_method"),
  socialMedia: text("social_media"),
  referralCode: varchar("referral_code").notNull().unique(),
  status: varchar("status").notNull().default("pending"),
  // Self-service portal access — affiliates have no platform login, so an
  // unguessable token (emailed on approval) gates their stats page.
  portalToken: varchar("portal_token").unique(),
  // Running counters kept on the row for a fast founder list (mirrors the
  // partner program's totalCustomers / totalEarnedCents / totalPaidCents).
  clicks: integer("clicks").notNull().default(0),
  referralCount: integer("referral_count").notNull().default(0),
  convertedCount: integer("converted_count").notNull().default(0),
  totalEarnedCents: integer("total_earned_cents").notNull().default(0),
  totalPaidCents: integer("total_paid_cents").notNull().default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertAffiliateApplicationSchema = createInsertSchema(affiliateApplications).omit({
  id: true,
  createdAt: true,
  clicks: true,
  referralCount: true,
  convertedCount: true,
  totalEarnedCents: true,
  totalPaidCents: true,
});
export type AffiliateApplication = typeof affiliateApplications.$inferSelect;
export type InsertAffiliateApplication = z.infer<typeof insertAffiliateApplicationSchema>;

// A user who signed up through an affiliate's ?ref= link. One row per
// referred user (unique), created at first signup attribution.
export const affiliateReferrals = pgTable("affiliate_referrals", {
  id: serial("id").primaryKey(),
  affiliateId: integer("affiliate_id").notNull().references(() => affiliateApplications.id, { onDelete: "cascade" }),
  referredUserId: varchar("referred_user_id").notNull().references(() => users.id, { onDelete: "cascade" }).unique(),
  referredEmail: varchar("referred_email"),
  status: varchar("status").notNull().default("signed_up"), // signed_up | converted
  firstPaidAt: timestamp("first_paid_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertAffiliateReferralSchema = createInsertSchema(affiliateReferrals).omit({ id: true, createdAt: true, firstPaidAt: true });
export type AffiliateReferral = typeof affiliateReferrals.$inferSelect;
export type InsertAffiliateReferral = z.infer<typeof insertAffiliateReferralSchema>;

// One commission record per completed payment made by a referred user.
export const affiliateCommissions = pgTable("affiliate_commissions", {
  id: serial("id").primaryKey(),
  affiliateId: integer("affiliate_id").notNull().references(() => affiliateApplications.id, { onDelete: "cascade" }),
  referralId: integer("referral_id").references(() => affiliateReferrals.id, { onDelete: "set null" }),
  userId: varchar("user_id").references(() => users.id),
  baseAmountCents: integer("base_amount_cents").notNull(),
  amountCents: integer("amount_cents").notNull(),
  commissionPercent: integer("commission_percent").notNull().default(10),
  currency: varchar("currency").notNull().default("USD"),
  description: text("description"),
  periodMonth: varchar("period_month").notNull(), // YYYY-MM
  status: varchar("status").notNull().default("pending"), // pending | paid
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const insertAffiliateCommissionSchema = createInsertSchema(affiliateCommissions).omit({ id: true, createdAt: true });
export type AffiliateCommission = typeof affiliateCommissions.$inferSelect;
export type InsertAffiliateCommission = z.infer<typeof insertAffiliateCommissionSchema>;

// ============ API INTEGRATIONS ============
export const apiIntegrations = pgTable("api_integrations", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
  name: varchar("name").notNull(),
  baseUrl: text("base_url").notNull(),
  method: varchar("method").notNull().default("GET"),
  headers: text("headers"), // JSON string
  authType: varchar("auth_type").notNull().default("none"), // none | apikey | bearer | basic | oauth2 | awssigv4 | digest | hmac | customtoken
  authKey: text("auth_key"),   // header name for api key / HMAC header / OAuth2 scope
  authValue: text("auth_value"), // secret / token / user:pass
  authConfig: text("auth_config"), // JSON for extended auth (OAuth2, AWS, HMAC config)
  description: text("description"),
  lastTestedAt: timestamp("last_tested_at"),
  lastTestStatus: integer("last_test_status"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertApiIntegrationSchema = createInsertSchema(apiIntegrations).omit({ id: true, createdAt: true, lastTestedAt: true, lastTestStatus: true });
export type ApiIntegration = typeof apiIntegrations.$inferSelect;
export type InsertApiIntegration = z.infer<typeof insertApiIntegrationSchema>;

// ============ WEBHOOKS ============
export const webhooks = pgTable("webhooks", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  publishedAppId: integer("published_app_id").references(() => publishedApps.id, { onDelete: "cascade" }),
  name: varchar("name").notNull(),
  url: text("url").notNull(),
  events: text("events").array().notNull().default(sql`'{}'::text[]`),
  secret: varchar("secret"),
  isActive: boolean("is_active").notNull().default(true),
  lastTriggeredAt: timestamp("last_triggered_at"),
  lastStatus: integer("last_status"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertWebhookSchema = createInsertSchema(webhooks).omit({ id: true, createdAt: true, lastTriggeredAt: true, lastStatus: true });
export type Webhook = typeof webhooks.$inferSelect;
export type InsertWebhook = z.infer<typeof insertWebhookSchema>;

// ============ APP SEO ============
export const appSeo = pgTable("app_seo", {
  id: serial("id").primaryKey(),
  publishedAppId: integer("published_app_id").notNull().unique().references(() => publishedApps.id, { onDelete: "cascade" }),
  seoTitle: text("seo_title"),
  seoDescription: text("seo_description"),
  seoKeywords: text("seo_keywords"),
  ogImage: text("og_image"),
  ogTitle: text("og_title"),
  robots: varchar("robots").notNull().default("index, follow"),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertAppSeoSchema = createInsertSchema(appSeo).omit({ id: true, updatedAt: true });
export type AppSeo = typeof appSeo.$inferSelect;
export type InsertAppSeo = z.infer<typeof insertAppSeoSchema>;

// ============ CHATBOT WIDGETS ============
export const chatbotWidgets = pgTable("chatbot_widgets", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  websiteUrl: text("website_url"),
  apiKey: varchar("api_key", { length: 64 }).notNull().unique(),
  knowledgeBase: text("knowledge_base"),
  primaryColor: varchar("primary_color", { length: 20 }).notNull().default("#D4A017"),
  greeting: text("greeting").notNull().default("Hi! How can I help you today?"),
  widgetTitle: text("widget_title").notNull().default("AI Assistant"),
  placeholder: text("placeholder").notNull().default("Type your question..."),
  isActive: boolean("is_active").notNull().default(true),
  showBranding: boolean("show_branding").notNull().default(true),
  whiteLabelName: text("white_label_name"),
  conversationCount: integer("conversation_count").notNull().default(0),
  // Auto-scan scheduling. "off" | "daily" | "weekly". Cron picks up rows where
  // scanFrequency != 'off' AND nextScanAt <= NOW().
  scanFrequency: varchar("scan_frequency", { length: 16 }).notNull().default("off"),
  nextScanAt: timestamp("next_scan_at"),
  lastScanAt: timestamp("last_scan_at"),
  lastScanStats: text("last_scan_stats"), // JSON blob: { pagesScanned, qasInserted, qasSensitive, durationMs }
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const chatbotSiteSettings = pgTable("chatbot_site_settings", {
  widgetId: integer("widget_id").primaryKey().references(() => chatbotWidgets.id, { onDelete: "cascade" }),
  enforcement: text("enforcement").notNull().default("required"),
  installationVerified: boolean("installation_verified"),
  installationCode: text("installation_code"),
  installationMessage: text("installation_message"),
  installationUrl: text("installation_url"),
  installationCheckedAt: timestamp("installation_checked_at", { withTimezone: true }),
  testSucceeded: boolean("test_succeeded"),
  testUrl: text("test_url"),
  testCheckedAt: timestamp("test_checked_at", { withTimezone: true }),
}, table => [check("chatbot_site_settings_enforcement_check", sql`${table.enforcement} IN ('legacy','required')`)]);

export const chatbotVerifiedDomains = pgTable("chatbot_verified_domains", {
  id: uuid("id").primaryKey(),
  widgetId: integer("widget_id").notNull().references(() => chatbotWidgets.id, { onDelete: "cascade" }),
  hostname: text("hostname").notNull(),
  token: text("token").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
}, table => [uniqueIndex("chatbot_verified_domains_widget_id_hostname_key").on(table.widgetId, table.hostname)]);

export const insertChatbotWidgetSchema = createInsertSchema(chatbotWidgets).omit({ id: true, apiKey: true, conversationCount: true, createdAt: true });
export type ChatbotWidget = typeof chatbotWidgets.$inferSelect;
export type InsertChatbotWidget = z.infer<typeof insertChatbotWidgetSchema>;

export const widgetConversations = pgTable("widget_conversations", {
  id: serial("id").primaryKey(),
  widgetId: integer("widget_id").notNull().references(() => chatbotWidgets.id, { onDelete: "cascade" }),
  sessionId: varchar("session_id", { length: 128 }).notNull(),
  messages: text("messages").notNull().default("[]"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export type WidgetConversation = typeof widgetConversations.$inferSelect;

// ============ CHATBOT AUTO-SCAN: Q&A KNOWLEDGE & PAGES ============
export const chatbotQas = pgTable("chatbot_qas", {
  id: serial("id").primaryKey(),
  widgetId: integer("widget_id").notNull().references(() => chatbotWidgets.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  topic: varchar("topic", { length: 100 }).notNull().default("General"),
  sourceUrl: text("source_url"),
  sourceHash: varchar("source_hash", { length: 64 }),
  sensitive: boolean("sensitive").notNull().default(false),
  sensitiveReason: text("sensitive_reason"),
  included: boolean("included").notNull().default(true),
  // Semantic-retrieval embedding for this Q&A. Computed lazily (self-healing) at
  // widget-chat time so the auto-scan path stays fast. Null until first embed.
  embedding: jsonb("embedding").$type<number[]>(),
  embeddingModel: varchar("embedding_model", { length: 64 }),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (t) => [
  index("chatbot_qas_widget_idx").on(t.widgetId),
]);
export const insertChatbotQaSchema = createInsertSchema(chatbotQas).omit({
  id: true, embedding: true, embeddingModel: true, createdAt: true, updatedAt: true,
});
export type ChatbotQa = typeof chatbotQas.$inferSelect;
export type InsertChatbotQa = z.infer<typeof insertChatbotQaSchema>;

export const chatbotScannedPages = pgTable("chatbot_scanned_pages", {
  id: serial("id").primaryKey(),
  widgetId: integer("widget_id").notNull().references(() => chatbotWidgets.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  contentHash: varchar("content_hash", { length: 64 }).notNull(),
  scannedAt: timestamp("scanned_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export type ChatbotScannedPage = typeof chatbotScannedPages.$inferSelect;

// ============ USER FILES (uploaded images/videos) ============
export const userFiles = pgTable("user_files", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  filename: text("filename").notNull(),
  originalName: text("original_name").notNull(),
  mimetype: text("mimetype").notNull(),
  size: integer("size").notNull().default(0),
  url: text("url").notNull(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertUserFileSchema = createInsertSchema(userFiles).omit({ id: true, createdAt: true });
export type UserFile = typeof userFiles.$inferSelect;
export type InsertUserFile = z.infer<typeof insertUserFileSchema>;

// ============ ZIP EXPORTS (download history) ============
export const zipExports = pgTable("zip_exports", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  projectName: text("project_name").notNull(),
  conversationId: integer("conversation_id"),
  fileCount: integer("file_count").notNull().default(1),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertZipExportSchema = createInsertSchema(zipExports).omit({ id: true, createdAt: true });
export type ZipExport = typeof zipExports.$inferSelect;
export type InsertZipExport = z.infer<typeof insertZipExportSchema>;

// ============ USSD SUBSCRIPTIONS ============
export const ussdSubscriptions = pgTable("ussd_subscriptions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  plan: varchar("plan").notNull(),
  status: varchar("status").notNull().default("active"),
  activatedAt: timestamp("activated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertUssdSubscriptionSchema = createInsertSchema(ussdSubscriptions).omit({ id: true, createdAt: true });
export type UssdSubscription = typeof ussdSubscriptions.$inferSelect;
export type InsertUssdSubscription = z.infer<typeof insertUssdSubscriptionSchema>;

// ============ USSD APPS (actual gateway apps per subscriber) ============
export const ussdApps = pgTable("ussd_apps", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  name: varchar("name").notNull(),
  description: text("description"),
  knowledgeBase: text("knowledge_base"),
  apiKey: varchar("api_key").notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  sessionsUsed: integer("sessions_used").notNull().default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertUssdAppSchema = createInsertSchema(ussdApps).omit({ id: true, createdAt: true, sessionsUsed: true });
export type UssdApp = typeof ussdApps.$inferSelect;
export type InsertUssdApp = z.infer<typeof insertUssdAppSchema>;

// ============ APP SECRETS ============
export const appSecrets = pgTable("app_secrets", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  appId: integer("app_id").references(() => publishedApps.id, { onDelete: "cascade" }),
  projectId: integer("project_id").references(() => projects.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  value: text("value").notNull(),
  encryptedValue: text("encrypted_value"),
  iv: varchar("iv", { length: 64 }),
  authTag: varchar("auth_tag", { length: 64 }),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertAppSecretSchema = createInsertSchema(appSecrets).omit({ id: true, createdAt: true });
export type AppSecret = typeof appSecrets.$inferSelect;
export type InsertAppSecret = z.infer<typeof insertAppSecretSchema>;

// ============ ACTIVITY LOGS ============
export const appInstallations = pgTable("app_installations", {
  installationHash: varchar("installation_hash", { length: 64 }).primaryKey(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const activityLogs = pgTable("activity_logs", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  eventType: varchar("event_type").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  appId: integer("app_id"),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertActivityLogSchema = createInsertSchema(activityLogs).omit({ id: true, createdAt: true });
export type ActivityLog = typeof activityLogs.$inferSelect;
export type InsertActivityLog = z.infer<typeof insertActivityLogSchema>;

// ============ CHATBOT SUBSCRIPTIONS ============
export const chatbotSubscriptions = pgTable("chatbot_subscriptions", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  plan: varchar("plan").notNull(), // starter | business | agency
  status: varchar("status").notNull().default("active"), // active | cancelled
  repliesUsed: integer("replies_used").notNull().default(0),
  repliesLimit: integer("replies_limit").notNull().default(1000),
  botsLimit: integer("bots_limit").notNull().default(1), // -1 = unlimited
  activatedAt: timestamp("activated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  periodStartsAt: timestamp("period_starts_at").default(sql`CURRENT_TIMESTAMP`).notNull(), // current 30-day billing period start
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertChatbotSubscriptionSchema = createInsertSchema(chatbotSubscriptions).omit({ id: true, createdAt: true });
export type ChatbotSubscription = typeof chatbotSubscriptions.$inferSelect;
export type InsertChatbotSubscription = z.infer<typeof insertChatbotSubscriptionSchema>;

// ===================== AFRO AI EMAIL API =====================

export const emailApiKeys = pgTable("email_api_keys", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  publicKey: text("public_key").notNull().unique(), // afro_live_...
  secretKeyHash: text("secret_key_hash").notNull(), // bcrypt hash of sk_live_...
  secretKeyPreview: text("secret_key_preview").notNull(), // last 4 chars for display
  plan: varchar("plan").notNull().default("starter"), // starter | pro | enterprise
  emailsSentMonth: integer("emails_sent_month").notNull().default(0),
  monthlyLimit: integer("monthly_limit").notNull().default(3000),
  isActive: boolean("is_active").notNull().default(true),
  lastUsedAt: timestamp("last_used_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertEmailApiKeySchema = createInsertSchema(emailApiKeys).omit({ id: true, createdAt: true, emailsSentMonth: true, lastUsedAt: true });
export type EmailApiKey = typeof emailApiKeys.$inferSelect;
export type InsertEmailApiKey = z.infer<typeof insertEmailApiKeySchema>;

export const emailApiDomains = pgTable("email_api_domains", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  domain: text("domain").notNull(),
  status: varchar("status").notNull().default("pending"), // pending | verified | failed
  dkimToken: text("dkim_token"),
  spfRecord: text("spf_record"),
  dmarcRecord: text("dmarc_record"),
  verifiedAt: timestamp("verified_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  // Which email provider this domain was verified through. New rows default
  // to whichever provider is active when they're created. Older rows are SES.
  provider: varchar("provider").notNull().default("ses"), // ses | resend
  // Resend's domain UUID — needed to poll verification status and delete.
  resendDomainId: text("resend_domain_id"),
});
export const insertEmailApiDomainSchema = createInsertSchema(emailApiDomains).omit({ id: true, createdAt: true, verifiedAt: true, dkimToken: true, spfRecord: true, dmarcRecord: true });
export type EmailApiDomain = typeof emailApiDomains.$inferSelect;
export type InsertEmailApiDomain = z.infer<typeof insertEmailApiDomainSchema>;

export const emailApiLogs = pgTable("email_api_logs", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  apiKeyId: integer("api_key_id").references(() => emailApiKeys.id),
  fromAddress: text("from_address").notNull(),
  toAddress: text("to_address").notNull(),
  subject: text("subject").notNull(),
  status: varchar("status").notNull().default("sent"), // sent | failed | delivered | bounced | complained
  messageId: text("message_id"),
  error: text("error"),
  deliveredAt: timestamp("delivered_at"),
  bouncedAt: timestamp("bounced_at"),
  bounceType: varchar("bounce_type"), // Permanent | Transient | Undetermined
  bounceSubType: varchar("bounce_sub_type"),
  complainedAt: timestamp("complained_at"),
  complaintFeedbackType: varchar("complaint_feedback_type"),
  sentAt: timestamp("sent_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertEmailApiLogSchema = createInsertSchema(emailApiLogs).omit({ id: true, sentAt: true });
export type EmailApiLog = typeof emailApiLogs.$inferSelect;
export type InsertEmailApiLog = z.infer<typeof insertEmailApiLogSchema>;

export const integrationProjectMigrations = pgTable("integration_project_migrations", {
  name: text("name").primaryKey(),
  appliedAt: timestamp("applied_at", {withTimezone:true}).notNull().defaultNow(),
});
export const emailProjects = pgTable("email_projects", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  name: text("name").notNull(),
  legacy: boolean("legacy").notNull().default(false),
  createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow(),
}, table => [uniqueIndex("email_projects_one_legacy").on(table.userId).where(sql`${table.legacy}`)]);
export const emailProjectDomains = pgTable("email_project_domains", {
  id: serial("id").primaryKey(),
  projectId: integer("project_id").notNull().references(() => emailProjects.id),
  domainId: integer("domain_id").notNull().references(() => emailApiDomains.id, {onDelete:"cascade"}),
}, table => [uniqueIndex("email_project_domains_project_id_domain_id_key").on(table.projectId,table.domainId)]);
export const emailKeyState = pgTable("email_key_state", {
  keyId: integer("key_id").primaryKey().references(() => emailApiKeys.id, {onDelete:"cascade"}),
  projectId: integer("project_id").notNull().references(() => emailProjects.id),
  quotaKeyId: integer("quota_key_id").notNull().references(() => emailApiKeys.id),
  secretFingerprint: text("secret_fingerprint"),
  replacesKeyId: integer("replaces_key_id").references(() => emailApiKeys.id),
  revokedAt: timestamp("revoked_at", {withTimezone:true}),
});
export const emailQuotaPeriods = pgTable("email_quota_periods",{
  quotaKeyId:integer("quota_key_id").notNull().references(()=>emailApiKeys.id),
  period:date("period").notNull(),
  used:integer("used").notNull().default(0),
},t=>[primaryKey({columns:[t.quotaKeyId,t.period]}),check("email_quota_periods_used_check",sql`${t.used}>=0`)]);
export const emailSendRequests = pgTable("email_send_requests",{
  id:uuid("id").primaryKey(),
  userId:varchar("user_id").notNull().references(()=>users.id),
  keyId:integer("key_id").notNull().references(()=>emailApiKeys.id),
  projectId:integer("project_id").notNull().references(()=>emailProjects.id),
  quotaKeyId:integer("quota_key_id").notNull().references(()=>emailApiKeys.id),
  period:date("period").notNull(),
  idempotencyHash:text("idempotency_hash").notNull(),
  payloadHash:text("payload_hash").notNull(),
  recipientCount:integer("recipient_count").notNull(),
  status:text("status").notNull(),
  messageId:text("message_id"),
  errorCode:text("error_code"),
  createdAt:timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
  updatedAt:timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex("email_send_requests_user_id_key_id_idempotency_hash_key").on(t.userId,t.keyId,t.idempotencyHash),
  index("email_send_requests_owner").on(t.userId,t.projectId,t.createdAt),
  check("email_send_requests_recipient_count_check",sql`${t.recipientCount}>0`),
  check("email_send_requests_status_check",sql`${t.status} IN ('pending','accepted','rejected','uncertain')`)]);
export const emailProviderEvents = pgTable("email_provider_events",{
  messageId:text("message_id").primaryKey(),
  status:text("status").notNull(),
  occurredAt:timestamp("occurred_at",{withTimezone:true}).notNull(),
});
export const chatbotApiPolicy = pgTable("chatbot_api_policy", {
  widgetId: integer("widget_id").primaryKey().references(() => chatbotWidgets.id, {onDelete:"cascade"}),
  enforcement: text("enforcement").notNull(),
}, table => [check("chatbot_api_policy_enforcement_check",sql`${table.enforcement} IN ('legacy','required')`)]);
export const chatbotApiCredentials = pgTable("chatbot_api_credentials", {
  id: varchar("id", {length:32}).primaryKey(),
  widgetId: integer("widget_id").notNull().references(() => chatbotWidgets.id, {onDelete:"cascade"}),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  secretHash: text("secret_hash").notNull(),
  replacesKeyId: varchar("replaces_key_id", {length:32}).references((): any => chatbotApiCredentials.id),
  createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", {withTimezone:true}),
  revokedAt: timestamp("revoked_at", {withTimezone:true}),
}, table => [index("chatbot_api_credentials_widget").on(table.widgetId)]);

// Permanent suppression list — never email these recipients again.
// Populated automatically from SES bounce/complaint webhooks (and optionally by hand).
export const emailSuppressions = pgTable("email_suppressions", {
  id: serial("id").primaryKey(),
  email: varchar("email", { length: 320 }).notNull().unique(),
  reason: varchar("reason").notNull(), // hard_bounce | complaint | manual
  bounceType: varchar("bounce_type"),
  bounceSubType: varchar("bounce_sub_type"),
  complaintFeedbackType: varchar("complaint_feedback_type"),
  source: varchar("source").notNull().default("ses"), // ses | manual
  diagnosticCode: text("diagnostic_code"),
  notes: text("notes"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertEmailSuppressionSchema = createInsertSchema(emailSuppressions).omit({ id: true, createdAt: true });
export type EmailSuppression = typeof emailSuppressions.$inferSelect;
export type InsertEmailSuppression = z.infer<typeof insertEmailSuppressionSchema>;

// ============ TEAM MEMBERS (Founder admin/staff with roles) ============
// A team member is an existing client (user) promoted to a staff role for a
// specific country. The country is the primary scope: each African country
// has its own team. The role + tier together determine access.
export const teamMembers = pgTable("team_members", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  country: varchar("country", { length: 2 }).notNull(), // ISO-2 (UG, KE, NG, ...)
  role: varchar("role").notNull(), // see TEAM_ROLES in shared/team-constants.ts
  tier: varchar("tier").notNull().default("read_only"), // read_only | editor | full_admin
  name: text("name").notNull(),
  email: varchar("email").notNull(),
  phone: varchar("phone"),
  address: text("address"),
  city: varchar("city"),
  photoUrl: text("photo_url"),
  // ID document — sensitive. Served only via permission-gated endpoint.
  idDocumentUrl: text("id_document_url"),
  status: varchar("status").notNull().default("active"), // active | suspended | removed
  addedBy: varchar("added_by").notNull().references(() => users.id),
  notes: text("notes"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => ({
  // Atomic guarantee: at most one non-removed membership per (user, country).
  // Prevents duplicate active/suspended rows even under concurrent inserts
  // or PATCH→active transitions.
  uniqueActiveMembership: uniqueIndex("team_members_unique_active_per_country")
    .on(table.userId, table.country)
    .where(sql`status <> 'removed'`),
}));

export const insertTeamMemberSchema = createInsertSchema(teamMembers).omit({
  id: true,
  createdAt: true,
  updatedAt: true,
});
export type TeamMember = typeof teamMembers.$inferSelect;
export type InsertTeamMember = z.infer<typeof insertTeamMemberSchema>;

// ============ COUNTRY/RESELLER PARTNER PROGRAM ============
// Inspired by Zoho's authorized partner program: licensed local companies
// resell Afro AI in their country, earn recurring commissions, route leads.

export const partnerApplications = pgTable("partner_applications", {
  id: serial("id").primaryKey(),
  companyName: text("company_name").notNull(),
  contactName: text("contact_name").notNull(),
  email: varchar("email").notNull(),
  phone: varchar("phone"),
  country: varchar("country").notNull(), // ISO country code (UG, KE, NG)
  countryName: varchar("country_name").notNull(),
  city: varchar("city"),
  website: text("website"),
  currentCustomers: integer("current_customers").default(0),
  teamSize: integer("team_size").default(1),
  yearsInBusiness: integer("years_in_business").default(0),
  servicesOffered: text("services_offered"),
  whyPartner: text("why_partner"),
  desiredTier: varchar("desired_tier").notNull().default("authorized"), // authorized | premium | premier
  status: varchar("status").notNull().default("pending"), // pending | approved | rejected
  reviewNotes: text("review_notes"),
  reviewedBy: varchar("reviewed_by").references(() => users.id),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertPartnerApplicationSchema = createInsertSchema(partnerApplications).omit({ id: true, createdAt: true, reviewedAt: true, reviewedBy: true });
export type PartnerApplication = typeof partnerApplications.$inferSelect;
export type InsertPartnerApplication = z.infer<typeof insertPartnerApplicationSchema>;

export const partners = pgTable("partners", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").references(() => users.id), // optional link to user account
  applicationId: integer("application_id").references(() => partnerApplications.id),
  slug: varchar("slug").notNull().unique(), // e.g. "othware-ug" — used in ?ref=
  companyName: text("company_name").notNull(),
  country: varchar("country").notNull(),
  countryName: varchar("country_name").notNull(),
  city: varchar("city"),
  contactName: text("contact_name").notNull(),
  contactEmail: varchar("contact_email").notNull(),
  contactPhone: varchar("contact_phone"),
  website: text("website"),
  logoUrl: text("logo_url"),
  description: text("description"),
  services: text("services").array(),
  tier: varchar("tier").notNull().default("authorized"), // authorized | premium | premier
  commissionPercent: integer("commission_percent").notNull().default(20), // 20 | 30 | 40
  exclusiveCountry: boolean("exclusive_country").notNull().default(false),
  status: varchar("status").notNull().default("active"), // active | suspended | terminated
  approvedAt: timestamp("approved_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  publicListed: boolean("public_listed").notNull().default(true),
  totalCustomers: integer("total_customers").notNull().default(0),
  totalEarnedCents: integer("total_earned_cents").notNull().default(0),
  totalPaidCents: integer("total_paid_cents").notNull().default(0),
});
export const insertPartnerSchema = createInsertSchema(partners).omit({ id: true, approvedAt: true, totalCustomers: true, totalEarnedCents: true, totalPaidCents: true });
export type Partner = typeof partners.$inferSelect;
export type InsertPartner = z.infer<typeof insertPartnerSchema>;

// Attribution: tracks which user was referred by which partner
export const partnerCustomers = pgTable("partner_customers", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partners.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id, { onDelete: "cascade" }).unique(),
  attributedAt: timestamp("attributed_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  firstPaidAt: timestamp("first_paid_at"),
  lifetimeValueCents: integer("lifetime_value_cents").notNull().default(0),
});
export const insertPartnerCustomerSchema = createInsertSchema(partnerCustomers).omit({ id: true, attributedAt: true, firstPaidAt: true, lifetimeValueCents: true });
export type PartnerCustomer = typeof partnerCustomers.$inferSelect;
export type InsertPartnerCustomer = z.infer<typeof insertPartnerCustomerSchema>;

export const partnerCommissions = pgTable("partner_commissions", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partners.id, { onDelete: "cascade" }),
  partnerCustomerId: integer("partner_customer_id").references(() => partnerCustomers.id, { onDelete: "set null" }),
  userId: varchar("user_id").references(() => users.id, { onDelete: "set null" }),
  amountCents: integer("amount_cents").notNull(),
  baseAmountCents: integer("base_amount_cents").notNull(),
  commissionPercent: integer("commission_percent").notNull(),
  currency: varchar("currency").notNull().default("USD"),
  description: text("description"),
  periodMonth: varchar("period_month").notNull(), // YYYY-MM
  status: varchar("status").notNull().default("pending"), // pending | approved | paid | reversed
  payoutId: integer("payout_id"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertPartnerCommissionSchema = createInsertSchema(partnerCommissions).omit({ id: true, createdAt: true, payoutId: true });
export type PartnerCommission = typeof partnerCommissions.$inferSelect;
export type InsertPartnerCommission = z.infer<typeof insertPartnerCommissionSchema>;

export const partnerLeads = pgTable("partner_leads", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").references(() => partners.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  email: varchar("email").notNull(),
  phone: varchar("phone"),
  company: text("company"),
  country: varchar("country"),
  message: text("message"),
  source: varchar("source").default("contact_form"), // contact_form | partner_directory | geo_routing
  status: varchar("status").notNull().default("new"), // new | contacted | qualified | converted | lost
  notes: text("notes"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertPartnerLeadSchema = createInsertSchema(partnerLeads).omit({ id: true, createdAt: true });
export type PartnerLead = typeof partnerLeads.$inferSelect;
export type InsertPartnerLead = z.infer<typeof insertPartnerLeadSchema>;

export const partnerPayouts = pgTable("partner_payouts", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partners.id, { onDelete: "cascade" }),
  amountCents: integer("amount_cents").notNull(),
  currency: varchar("currency").notNull().default("USD"),
  method: varchar("method").notNull().default("bank"), // bank | mobile_money | pesapal
  reference: text("reference"),
  status: varchar("status").notNull().default("pending"), // pending | processing | paid | failed
  notes: text("notes"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertPartnerPayoutSchema = createInsertSchema(partnerPayouts).omit({ id: true, createdAt: true, paidAt: true });
export type PartnerPayout = typeof partnerPayouts.$inferSelect;
export type InsertPartnerPayout = z.infer<typeof insertPartnerPayoutSchema>;

export const partnerCertifications = pgTable("partner_certifications", {
  id: serial("id").primaryKey(),
  partnerId: integer("partner_id").notNull().references(() => partners.id, { onDelete: "cascade" }),
  staffName: text("staff_name").notNull(),
  staffEmail: varchar("staff_email").notNull(),
  certificationName: varchar("certification_name").notNull(), // sales | technical | implementation
  score: integer("score").notNull().default(0),
  passed: boolean("passed").notNull().default(false),
  certificateUrl: text("certificate_url"),
  passedAt: timestamp("passed_at"),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export const insertPartnerCertificationSchema = createInsertSchema(partnerCertifications).omit({ id: true, createdAt: true, passedAt: true });
export type PartnerCertification = typeof partnerCertifications.$inferSelect;
export type InsertPartnerCertification = z.infer<typeof insertPartnerCertificationSchema>;

// GitHub OAuth — one connected GitHub account per Afro AI user, used by the
// "Push to GitHub" feature in the AI chat. accessToken is stored AES-256-GCM
// encrypted (see server/github.ts).
export const userGithubTokens = pgTable("user_github_tokens", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  githubLogin: varchar("github_login").notNull(),
  githubUserId: varchar("github_user_id").notNull(),
  accessTokenEnc: text("access_token_enc").notNull(),
  scopes: text("scopes").notNull(),
  connectedAt: timestamp("connected_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
});
export type UserGithubToken = typeof userGithubTokens.$inferSelect;

// ============ KNOWLEDGE BASE (semantic RAG over user-supplied content) ============
// A user-supplied source (pasted text, fetched URL, or uploaded text file). The
// raw extracted text is kept on `content` so the document can be re-chunked/
// re-embedded without re-fetching. Embeddings live on knowledgeChunks.
export const knowledgeDocuments = pgTable("knowledge_documents", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => users.id),
  scope: varchar("scope", { length: 24 }).notNull().default("user"), // user | platform_public | internal
  approved: boolean("approved").notNull().default(true),
  title: text("title").notNull(),
  sourceType: varchar("source_type", { length: 16 }).notNull().default("text"), // text | url | file
  sourceRef: text("source_ref"), // url or original filename
  content: text("content"), // raw extracted text (source of truth for re-indexing)
  contentHash: varchar("content_hash", { length: 64 }), // SHA-256 of raw text to skip unchanged re-embeds
  status: varchar("status", { length: 16 }).notNull().default("processing"), // processing | ready | error
  error: text("error"),
  chunkCount: integer("chunk_count").notNull().default(0),
  charCount: integer("char_count").notNull().default(0),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: timestamp("updated_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (t) => [
  index("knowledge_documents_user_idx").on(t.userId),
  index("knowledge_documents_scope_idx").on(t.scope, t.approved, t.status),
  check("knowledge_documents_scope_check", sql`${t.scope} IN ('user', 'platform_public', 'internal')`),
]);
// Omit scope, approved, and contentHash so clients can never spoof platform_public uploads.
export const insertKnowledgeDocumentSchema = createInsertSchema(knowledgeDocuments).omit({
  id: true, scope: true, approved: true, contentHash: true,
  status: true, error: true, chunkCount: true, charCount: true, createdAt: true, updatedAt: true,
});
export type KnowledgeDocument = typeof knowledgeDocuments.$inferSelect;
export type InsertKnowledgeDocument = z.infer<typeof insertKnowledgeDocumentSchema>;

export const knowledgeChunks = pgTable("knowledge_chunks", {
  id: serial("id").primaryKey(),
  documentId: integer("document_id").notNull().references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
  userId: varchar("user_id").notNull().references(() => users.id),
  chunkIndex: integer("chunk_index").notNull().default(0),
  content: text("content").notNull(),
  embedding: jsonb("embedding").$type<number[]>(),
  embeddingModel: varchar("embedding_model", { length: 64 }),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (t) => [
  index("knowledge_chunks_user_idx").on(t.userId),
  index("knowledge_chunks_user_model_idx").on(t.userId, t.embeddingModel),
  index("knowledge_chunks_doc_idx").on(t.documentId),
  uniqueIndex("knowledge_chunks_doc_chunk_idx").on(t.documentId, t.chunkIndex),
]);
export type KnowledgeChunk = typeof knowledgeChunks.$inferSelect;
export type InsertKnowledgeChunk = typeof knowledgeChunks.$inferInsert;

export const chatAnalyticsEvents = pgTable("chat_analytics_events", {
  id: serial("id").primaryKey(),
  userId: text("user_id").notNull(),
  conversationId: integer("conversation_id").notNull(),
  mode: text("mode").notNull(), // "builder" | "founder"
  kind: text("kind").notNull(),
  model: text("model"),
  detail: text("detail"),
  promptExcerpt: text("prompt_excerpt"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (t) => ({
  createdAtIdx: index("chat_analytics_events_created_at_idx").on(t.createdAt),
  kindIdx: index("chat_analytics_events_kind_idx").on(t.kind),
}));
export type ChatAnalyticsEvent = typeof chatAnalyticsEvents.$inferSelect;
export type InsertChatAnalyticsEvent = typeof chatAnalyticsEvents.$inferInsert;
