import { isSuppressed } from "./ses-webhook";
import { sendEmail } from "./email-provider";
import { platformEmailHeader } from "../shared/email-branding";
import { creditAmount } from "../shared/credit-alerts";
import type { PurchaseDetails } from "../shared/purchase-details";

const FROM = process.env.EMAIL_API_DEMO_FROM || "noreply@afroaigroup.com";
const PLATFORM = "Afro AI";
const BRAND_COLOR = "#f5b400";

function shell(title: string, bodyHtml: string, bodyText: string) {
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0b0b0c;font-family:-apple-system,Segoe UI,Roboto,sans-serif;">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px;color:#fff;">
    ${platformEmailHeader}
    <div style="background:#18181b;border:1px solid #27272a;border-radius:14px;padding:28px;">
      <h2 style="margin:0 0 16px;color:#fff;font-size:20px;">${title}</h2>
      <div style="line-height:1.65;color:#e5e5e5;font-size:15px;">${bodyHtml}</div>
    </div>
    <p style="text-align:center;font-size:12px;color:#71717a;margin-top:18px;">Sent by ${PLATFORM} · KEYO TECHNOLOGIES · <a href="https://afroaigroup.com" style="color:${BRAND_COLOR};text-decoration:none;">afroaigroup.com</a></p>
  </div></body></html>`;
  const text = `${PLATFORM}\n\n${title}\n\n${bodyText}\n\n— Afro AI · KEYO TECHNOLOGIES · https://afroaigroup.com`;
  return { html, text };
}

export type MailSendResult =
  | { status: "accepted"; provider: string; messageId: string }
  | { status: "suppressed" | "rejected" | "uncertain"; reason: string };

async function sendDetailed(
  to: string,
  subject: string,
  html: string,
  text: string,
  idempotencyKey?: string,
): Promise<MailSendResult> {
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { status: "rejected", reason: "INVALID_RECIPIENT" };
  if (!FROM) {
    console.warn("[mailer] EMAIL_API_DEMO_FROM not set — skipping send");
    return { status: "rejected", reason: "SENDER_NOT_CONFIGURED" };
  }
  try {
    // Honor the suppression list — never email an address that hard-bounced or complained.
    if (await isSuppressed(to)) {
      console.warn("[mailer] Skipped suppressed recipient");
      return { status: "suppressed", reason: "SUPPRESSED_RECIPIENT" };
    }
    const sent = await sendEmail({ from: FROM, to, subject, html, text, idempotencyKey });
    return { status: "accepted", provider: sent.provider, messageId: sent.messageId };
  } catch (error: any) {
    // Provider errors can contain message bodies, links or authentication tokens.
    const reason = /^[A-Z_]{1,60}$/.test(error?.code || "") ? error.code : "SEND_FAILED";
    console.error("[mailer] Message send failed", { reason });
    return { status: error?.uncertain === false ? "rejected" : "uncertain", reason };
  }
}

async function send(to: string, subject: string, html: string, text: string): Promise<boolean> {
  if ((await sendDetailed(to, subject, html, text)).status !== "accepted") return false;
  console.log("[mailer] Message sent");
  return true;
}

// ─────────── Templates ───────────

export async function sendKeyoStudioInviteEmail(to: string): Promise<MailSendResult> {
  const url = "https://afroaigroup.com/admin-command/keyo-studio";
  const intro = "You've been given view access to the private KEYO Studio dashboard. Sign in to Afro AI with this email address, then open it.";
  const note = "If you weren't expecting this, you can ignore it.";
  const wrapped = shell("Your KEYO Studio invitation",
    `<p>${intro}</p><p><a href="${url}" style="color:${BRAND_COLOR}">Open KEYO Studio dashboard</a></p><p>${note}</p>`,
    `${intro}\n\n${url}\n\n${note}`);
  return sendDetailed(to, "Your KEYO Studio invitation", wrapped.html, wrapped.text);
}

/** Programme mail accepts plain text and a trusted internal action path only. */
export async function sendProgrammeEmail(to: string, opts: { subject: string; text: string; actionPath: string; expectedFrom?: string }): Promise<boolean> {
  // Queued founder replies must not silently change sender after approval/restart.
  if (opts.expectedFrom && opts.expectedFrom !== FROM) return false;
  if (!/^\/(?:programme-portal|founder)(?:[/?#]|$)/.test(opts.actionPath)) return false;
  const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const url = `https://afroaigroup.com${opts.actionPath}`;
  const wrapped = shell(escape(opts.subject),
    `<p>${escape(opts.text).replace(/\n/g, "<br>")}</p><p><a href="${escape(url)}" style="color:${BRAND_COLOR}">Open your programme dashboard</a></p>`,
    `${opts.text}\n\nOpen dashboard: ${url}`);
  return send(to, opts.subject, wrapped.html, wrapped.text);
}

export async function sendReceiptEmail(to: string, opts: {
  customerName: string; plan: string; amount: string; currency: string; method: string; confirmationCode: string; merchantRef: string; date: string;
  userId?: string; paymentId?: number; purchaseDetails?: PurchaseDetails | null; fulfilmentStatus?: string;
}): Promise<boolean> {
  const label = opts.purchaseDetails?.packageName || opts.plan;
  const subject = `Receipt — ${label} · ${opts.currency} ${opts.amount}`;
  const escape = (value: string) => value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
  const row = (k: string, v: string) => `<tr><td style="padding:8px 0;color:#a1a1aa;font-size:13px;">${escape(k)}</td><td style="padding:8px 0;color:#fff;font-size:13px;text-align:right;font-family:ui-monospace,monospace;">${escape(v)}</td></tr>`;
  const outcome = opts.purchaseDetails?.category === "domain"
    ? opts.fulfilmentStatus === "active" ? "Your domain payment is confirmed and registration is active."
      : `Your domain payment is confirmed. Registration is ${opts.fulfilmentStatus || "pending verification"}. Do not pay again; check My Domains or contact support.`
    : "Your subscription / credits are now active.";
  const html = `
    <p>Hi ${escape(opts.customerName || "there")},</p>
    <p>Thanks for your payment to ${PLATFORM}. ${escape(outcome)} Here's your receipt:</p>
    <table style="width:100%;border-collapse:collapse;margin:18px 0;border-top:1px solid #27272a;">
      ${row("Package", label)}
      ${opts.userId ? row("User ID", opts.userId) : ""}
      ${opts.paymentId ? row("Payment ID", String(opts.paymentId)) : ""}
      ${opts.purchaseDetails ? row("Billing", opts.purchaseDetails.billingPeriod) : ""}
      ${opts.purchaseDetails?.registrationYears ? row("Registration years", String(opts.purchaseDetails.registrationYears)) : ""}
      ${opts.purchaseDetails?.credits ? row("Credits", String(opts.purchaseDetails.credits)) : ""}
      ${row("Amount", `${opts.currency} ${opts.amount}`)}
      ${row("Payment method", opts.method || "—")}
      ${row("Confirmation code", opts.confirmationCode || "—")}
      ${row("Reference", opts.merchantRef)}
      ${row("Date", opts.date)}
    </table>
    <p style="margin-top:18px;"><a href="https://afroaigroup.com/billing" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">View in your account →</a></p>`;
  const text = `Receipt for ${label}\n${outcome}\nUser ID: ${opts.userId || "—"}\nPayment ID: ${opts.paymentId || "—"}\nBilling: ${opts.purchaseDetails?.billingPeriod || "—"}\nAmount: ${opts.currency} ${opts.amount}\nMethod: ${opts.method}\nConfirmation: ${opts.confirmationCode}\nRef: ${opts.merchantRef}\nDate: ${opts.date}\n\nView in your account: https://afroaigroup.com/billing`;
  const wrapped = shell("Payment received ✓", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendPaymentCongratsEmail(to: string, opts: {
  customerName: string; plan: string; amount: string; currency: string;
}): Promise<boolean> {
  const name = opts.customerName || "valued customer";
  const subject = `Your ${opts.plan} plan is now active`;
  const html = `
    <p>Dear ${name},</p>
    <p>We are pleased to confirm that your payment has been received successfully and your <strong>${opts.plan}</strong> plan is now active.</p>
    <table style="width:100%;border-collapse:collapse;margin:18px 0;border-top:1px solid #27272a;">
      <tr><td style="padding:8px 0;color:#a1a1aa;font-size:13px;">Plan</td><td style="padding:8px 0;color:#fff;font-size:13px;text-align:right;">${opts.plan}</td></tr>
      <tr><td style="padding:8px 0;color:#a1a1aa;font-size:13px;border-top:1px solid #27272a;">Amount paid</td><td style="padding:8px 0;color:#fff;font-size:13px;text-align:right;border-top:1px solid #27272a;">${opts.currency} ${opts.amount}</td></tr>
    </table>
    <p>You now have full access to every feature included in your plan. We encourage you to sign in to your account to get started right away.</p>
    <p style="margin-top:18px;"><a href="https://afroaigroup.com/dashboard" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Go to your dashboard →</a></p>
    <p style="margin-top:18px;">Thank you for choosing ${PLATFORM}. We look forward to supporting your work.</p>
    <p>Kind regards,<br/>The ${PLATFORM} Team</p>`;
  const text = `Dear ${name},\n\nWe are pleased to confirm that your payment has been received and your ${opts.plan} plan is now active.\n\nPlan: ${opts.plan}\nAmount paid: ${opts.currency} ${opts.amount}\n\nSign in to your dashboard: https://afroaigroup.com/dashboard\n\nThank you for choosing ${PLATFORM}.\n\nKind regards,\nThe ${PLATFORM} Team`;
  const wrapped = shell("Payment confirmed", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendAffiliateApprovedEmail(to: string, opts: {
  name: string; referralCode: string; referralLink: string; portalUrl: string;
}): Promise<boolean> {
  const name = opts.name || "there";
  const subject = "You're approved — welcome to the Afro AI Affiliate Program";
  const html = `
    <p>Hi ${name},</p>
    <p>Great news — your application to the <strong>Afro AI Affiliate Program</strong> has been <strong>approved</strong>! You now earn <strong>10% commission</strong> every time someone you refer becomes a paying customer.</p>
    <p style="margin:18px 0 6px;color:#a1a1aa;font-size:13px;">Your unique referral link</p>
    <p style="background:#0b0b0c;border:1px solid #27272a;border-radius:8px;padding:14px;font-family:ui-monospace,monospace;font-size:13px;color:${BRAND_COLOR};word-break:break-all;">${opts.referralLink}</p>
    <p style="margin:6px 0 18px;font-size:13px;color:#a1a1aa;">Referral code: <strong style="color:#fff;font-family:ui-monospace,monospace;">${opts.referralCode}</strong></p>
    <p>Share your link anywhere — social media, WhatsApp, your website. Anyone who signs up and pays through it earns you commission automatically.</p>
    <p style="margin-top:18px;"><a href="${opts.portalUrl}" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Open your affiliate dashboard →</a></p>
    <p style="font-size:13px;color:#a1a1aa;margin-top:18px;">Bookmark that dashboard link — it's your private page to track clicks, referrals and earnings. Keep it to yourself.</p>
    <p style="margin-top:18px;">Welcome aboard,<br/>The ${PLATFORM} Team</p>`;
  const text = `Hi ${name},\n\nYour application to the Afro AI Affiliate Program has been approved! You earn 10% commission on every paying customer you refer.\n\nYour referral link: ${opts.referralLink}\nReferral code: ${opts.referralCode}\n\nTrack your clicks, referrals and earnings on your private dashboard:\n${opts.portalUrl}\n\n(Bookmark that link and keep it private.)\n\nWelcome aboard,\nThe ${PLATFORM} Team`;
  const wrapped = shell("Affiliate application approved ✓", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendPaymentNudgeEmail(to: string, opts: {
  customerName: string; plan: string; amount: string; currency: string;
}): Promise<boolean> {
  const name = opts.customerName || "valued customer";
  const subject = `Completing your ${opts.plan} subscription`;
  const html = `
    <p>Dear ${name},</p>
    <p>We noticed that your recent attempt to subscribe to the <strong>${opts.plan}</strong> plan (${opts.currency} ${opts.amount}) was not completed.</p>
    <p>If you experienced any difficulty, the most common causes and their quick resolutions are listed below:</p>
    <ul style="padding-left:18px;margin:14px 0;color:#d4d4d8;">
      <li style="margin-bottom:8px;"><strong>Insufficient balance</strong> — please ensure your Mobile Money or card account holds sufficient funds.</li>
      <li style="margin-bottom:8px;"><strong>Incorrect PIN</strong> — re-enter your Mobile Money PIN carefully when prompted.</li>
      <li style="margin-bottom:8px;"><strong>Network timeout</strong> — allow a brief moment and try again on a stable connection.</li>
    </ul>
    <p>You may resume your subscription at any time using the button below. Your selection has been saved for your convenience.</p>
    <p style="margin-top:18px;"><a href="https://afroaigroup.com/billing" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Complete your payment →</a></p>
    <p style="margin-top:18px;">Should you require any assistance, please reply to this email and our team will be glad to help.</p>
    <p>Kind regards,<br/>The ${PLATFORM} Team</p>`;
  const text = `Dear ${name},\n\nWe noticed that your recent attempt to subscribe to the ${opts.plan} plan (${opts.currency} ${opts.amount}) was not completed.\n\nCommon causes and resolutions:\n- Insufficient balance: ensure your account holds sufficient funds.\n- Incorrect PIN: re-enter your Mobile Money PIN carefully.\n- Network timeout: try again on a stable connection.\n\nComplete your payment: https://afroaigroup.com/billing\n\nShould you require assistance, simply reply to this email.\n\nKind regards,\nThe ${PLATFORM} Team`;
  const wrapped = shell("Complete your subscription", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendAppPublishedEmail(to: string, opts: { title: string; url: string; isUpdate: boolean; appId?: number }): Promise<boolean> {
  const manageUrl = `https://afroaigroup.com/deployments${Number.isSafeInteger(opts.appId) && opts.appId! > 0 ? `?appId=${opts.appId}` : ""}`;
  const verb = opts.isUpdate ? "Updated" : "Published";
  const subject = `${verb}: ${opts.title} is live`;
  const html = `
    <p>Your app <strong>${opts.title}</strong> is live and ready to share.</p>
    <p style="background:#0b0b0c;border:1px solid #27272a;border-radius:8px;padding:14px;font-family:ui-monospace,monospace;font-size:13px;color:${BRAND_COLOR};word-break:break-all;">${opts.url}</p>
    <p style="margin-top:18px;">
      <a href="${opts.url}" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;margin-right:8px;">Visit live app →</a>
      <a href="${manageUrl}" style="display:inline-block;padding:10px 0;color:${BRAND_COLOR};text-decoration:none;font-weight:500;">Manage apps</a>
    </p>
    <p style="font-size:13px;color:#a1a1aa;margin-top:18px;">Tip: connect a custom domain from your dashboard to use your own URL instead.</p>`;
  const text = `Your app "${opts.title}" is live at ${opts.url}\n\nManage your apps: ${manageUrl}`;
  const wrapped = shell(`${verb} ${opts.isUpdate ? "" : "✨"}`, html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendLowBalanceEmail(to: string, opts: { balanceCents: number; remainingGenerations?: number; currency?: string }): Promise<boolean> {
  const balance = creditAmount(opts.balanceCents, opts.currency);
  const subject = "Your Afro AI credits are running low";
  const html = `
    <p>Your Pay-As-You-Go credit is running low.</p>
    <p style="background:#0b0b0c;border:1px solid #27272a;border-radius:8px;padding:14px;text-align:center;">
      <span style="font-size:28px;font-weight:700;color:${BRAND_COLOR};">${balance.label}</span><br>
      <span style="color:#a1a1aa;font-size:13px;">${balance.approximate ? "Approximate local value. " : ""}US$${(opts.balanceCents / 100).toFixed(2)} in available prepaid credits</span>
    </p>
    <p>This reminder is triggered at US$5 or less, regardless of your payment currency. Top up to avoid interruptions. Different generation types use different amounts of credit. If you have already topped up, you can ignore this reminder.</p>
    <p style="margin-top:18px;"><a href="https://afroaigroup.com/pricing" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Buy more credits →</a></p>`;
  const text = `Your available prepaid credit is ${balance.label}${balance.approximate ? " (approximate local value)" : ""}, equivalent to US$${(opts.balanceCents / 100).toFixed(2)}. This reminder triggers at US$5 or less, regardless of payment currency. Generation costs vary. Top up at https://afroaigroup.com/pricing`;
  const wrapped = shell("Credits running low ⚠️", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendDepletedEmail(to: string): Promise<boolean> {
  const subject = "Your AI credits are used up";
  const html = `
    <p>Your Pay-As-You-Go balance has reached <strong>$0.00</strong>. AI generations are now paused on your account.</p>
    <p>Top up in 30 seconds to keep building:</p>
    <p style="margin-top:18px;"><a href="https://afroaigroup.com/pricing" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Add credits →</a></p>
    <p style="font-size:13px;color:#a1a1aa;margin-top:18px;">Or upgrade to a monthly plan for predictable pricing — no top-ups needed.</p>`;
  const text = `Your Afro AI credits are used up. Top up at https://afroaigroup.com/pricing`;
  const wrapped = shell("Out of credits", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendQuotaReachedEmail(to: string, opts: {
  name?: string;
  kind: "chat" | "image" | "audio" | "video";
  used: number;
  limit: number;
  plan: string;
  resetHours: number;
}): Promise<boolean> {
  const kindLabel: Record<string, string> = {
    chat: "messages", image: "image generations", audio: "voice messages", video: "video clips",
  };
  const label = kindLabel[opts.kind] || opts.kind;
  const subject = `You've reached today's Afro AI ${label} limit`;
  const html = `
    <p>Hi ${opts.name || "there"},</p>
    <p>You've used all <strong>${opts.limit}</strong> daily ${label} on your <strong>${opts.plan}</strong> plan today. Your project is saved — pick up exactly where you left off.</p>
    <p style="margin:24px 0;text-align:center;">
      <a href="https://afroaigroup.com/pricing" style="background:${BRAND_COLOR};color:#000;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;margin:4px;">Upgrade plan →</a>
      <a href="https://afroaigroup.com/pricing#payg" style="background:#27272a;color:#fff;border:1px solid #3f3f46;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;margin:4px;">Buy credits</a>
    </p>
    <p style="font-size:13px;color:#a1a1aa;">Or wait — your free limit resets in about <strong>${opts.resetHours} hour${opts.resetHours === 1 ? "" : "s"}</strong> (midnight UTC).</p>
    <p style="font-size:12px;color:#71717a;margin-top:18px;">You'll only get this email once per day, even if you hit the limit again.</p>`;
  const text = `Hi ${opts.name || "there"},\n\nYou've used your ${opts.limit} daily ${label} on Afro AI today (${opts.plan} plan).\n\nUpgrade or buy credits: https://afroaigroup.com/pricing\nOr wait — resets in ~${opts.resetHours} hour(s).`;
  const wrapped = shell("Daily limit reached", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendChatbotLimitEmail(to: string, opts: { plan: string; limit: number }): Promise<boolean> {
  const subject = "Your chatbot has hit its monthly reply limit";
  const html = `
    <p>Your Afro AI chatbot has reached its monthly reply quota of <strong>${opts.limit.toLocaleString()}</strong> messages on the <strong>${opts.plan}</strong> plan.</p>
    <p>It will continue to load on your visitors' sites, but it can't reply to new questions until you upgrade or the next billing cycle starts.</p>
    <p style="margin-top:18px;"><a href="https://afroaigroup.com/chatbot-api" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Upgrade chatbot plan →</a></p>`;
  const text = `Your chatbot hit its ${opts.limit.toLocaleString()}-reply monthly limit (${opts.plan}). Upgrade at https://afroaigroup.com/chatbot-api`;
  const wrapped = shell("Chatbot limit reached", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendPasswordChangedEmail(to: string): Promise<boolean> {
  const subject = "Your Afro AI password was changed";
  const link = "https://afroaigroup.com/forgot-password";
  const html = `<p>The password for your Afro AI account was just changed. Other devices were signed out and connected AI apps were disconnected.</p>
    <p>If this was you, there is nothing to do.</p>
    <p>If it wasn't, <a href="${link}">reset your password now</a> and check the security of your email account.</p>`;
  const text = `Your Afro AI password was just changed. Other devices were signed out and connected AI apps were disconnected. If this wasn't you, reset it now: ${link}`;
  const wrapped = shell("Password changed", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendPasswordResetEmail(to: string, opts: { name: string; resetUrl: string }): Promise<boolean> {
  const subject = "Reset your Afro AI password";
  const html = `
    <p>Hi ${opts.name || "there"},</p>
    <p>We got a request to reset the password on your Afro AI account. Tap the button below to set a new one. The link works for the next <strong>60 minutes</strong> and can only be used once.</p>
    <p style="margin:24px 0;text-align:center;"><a href="${opts.resetUrl}" style="background:${BRAND_COLOR};color:#000;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">Reset my password →</a></p>
    <p style="font-size:13px;color:#a1a1aa;">If the button doesn't work, copy this link into your browser:<br/><span style="word-break:break-all;color:${BRAND_COLOR};">${opts.resetUrl}</span></p>
    <p style="font-size:13px;color:#a1a1aa;margin-top:18px;">Didn't ask to reset your password? You can safely ignore this email — your account stays the same.</p>`;
  const text = `Hi ${opts.name || "there"},\n\nReset your Afro AI password using this link (works for 60 minutes):\n${opts.resetUrl}\n\nIf you didn't ask for this, just ignore the email.`;
  const wrapped = shell("Reset your password", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendSetPasswordEmail(to: string, opts: { name: string; resetUrl: string }): Promise<boolean> {
  const subject = "Set your Afro AI password";
  const html = `
    <p>Hi ${opts.name || "there"},</p>
    <p>We've upgraded the way you sign in to Afro AI. Your existing account is still here — just choose a password to keep using it. Tap the button below to set one. The link works for the next <strong>60 minutes</strong> and can only be used once.</p>
    <p style="margin:24px 0;text-align:center;"><a href="${opts.resetUrl}" style="background:${BRAND_COLOR};color:#000;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">Set my password →</a></p>
    <p style="font-size:13px;color:#a1a1aa;">If the button doesn't work, copy this link into your browser:<br/><span style="word-break:break-all;color:${BRAND_COLOR};">${opts.resetUrl}</span></p>
    <p style="font-size:13px;color:#a1a1aa;margin-top:18px;">If you don't recognise this account, you can safely ignore this email.</p>`;
  const text = `Hi ${opts.name || "there"},\n\nSet your Afro AI password using this one-time link (works for 60 minutes):\n${opts.resetUrl}\n\nIf you don't recognise this account, just ignore the email.`;
  const wrapped = shell("Set your password", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export async function sendEmailVerification(
  to: string,
  opts: { name: string; verifyUrl: string; idempotencyKey?: string },
): Promise<MailSendResult> {
  const escape = (value: string) =>
    value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
  const name = escape(opts.name || "there");
  const verifyUrl = escape(opts.verifyUrl);
  const subject = "Confirm your email to finish setting up Afro AI";
  const html = `
    <p>Hi ${name},</p>
    <p>Welcome to Afro AI! To finish setting up your account, please confirm this is your email address. Just tap the button below — the link works for the next <strong>24 hours</strong>.</p>
    <p style="margin:24px 0;text-align:center;"><a href="${verifyUrl}" style="background:${BRAND_COLOR};color:#000;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">Confirm my email →</a></p>
    <p style="font-size:13px;color:#a1a1aa;">If the button doesn't work, copy this link into your browser:<br/><span style="word-break:break-all;color:${BRAND_COLOR};">${verifyUrl}</span></p>
    <p style="font-size:13px;color:#a1a1aa;margin-top:18px;">If you didn't sign up for Afro AI, you can safely ignore this email — no account will be activated.</p>`;
  const text = `Hi ${opts.name || "there"},\n\nConfirm your Afro AI email using this link (works for 24 hours):\n${opts.verifyUrl}\n\nIf you didn't sign up, just ignore this email.`;
  const wrapped = shell("Confirm your email", html, text);
  const result = await sendDetailed(to, subject, wrapped.html, wrapped.text, opts.idempotencyKey);
  if (result.status === "accepted") {
    console.info("[mailer] Verification email accepted by provider", {
      provider: result.provider,
      messageId: result.messageId,
    });
  }
  return result;
}

export async function sendWelcomeEmail(to: string, name: string): Promise<boolean> {
  const subject = "Welcome to Afro AI 🎉";
  const html = `
    <p>Hi ${name || "there"},</p>
    <p>Welcome to Afro AI — you're all set up. Here's what you can do right now:</p>
    <ul style="line-height:1.9;color:#e5e5e5;padding-left:20px;">
      <li><strong>Build apps</strong> — describe what you want, no code needed</li>
      <li><strong>Add a chatbot</strong> to any website in 60 seconds</li>
      <li><strong>Send emails</strong> via our API</li>
      <li><strong>Audit your domain</strong> for spam-folder issues</li>
    </ul>
    <p style="margin-top:18px;"><a href="https://afroaigroup.com/dashboard" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Open dashboard →</a></p>`;
  const text = `Welcome to Afro AI! Open your dashboard at https://afroaigroup.com/dashboard`;
  const wrapped = shell("Welcome to Afro AI", html, text);
  return send(to, subject, wrapped.html, wrapped.text);
}

export interface MonthlyChatAnalyticsDigestData {
  month: string;
  totalEvents: number;
  activeUsers: number;
  feedback: { up: number; down: number };
  rates: {
    errorRate: number;
    quotaBlockRate: number;
    versionSaveRate: number;
    positiveFeedbackRate: number;
  };
  kbMisses: Array<{ prompt: string; conversationId: number; ts: string }>;
  downVoteReasons: Array<{ reason: string; conversationId: number; ts: string }>;
}

export async function sendMonthlyChatAnalyticsReport(
  to: string,
  summary: MonthlyChatAnalyticsDigestData,
): Promise<boolean> {
  const esc = (s: string) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const totalFeedback = summary.feedback.up + summary.feedback.down;
  const subject = `Afro AI Monthly Chat Reviews — ${summary.month} (${summary.feedback.up} liked · ${summary.feedback.down} disliked)`;

  const row = (k: string, v: string) =>
    `<tr><td style="padding:8px 0;color:#a1a1aa;font-size:13px;border-bottom:1px solid #27272a;">${esc(k)}</td><td style="padding:8px 0;color:#fff;font-size:13px;text-align:right;font-family:ui-monospace,monospace;border-bottom:1px solid #27272a;">${esc(v)}</td></tr>`;

  const reasonsHtml =
    summary.downVoteReasons.length > 0
      ? `<h3 style="margin:20px 0 8px;color:#fff;font-size:15px;">Recent Dislike Reasons</h3><ul style="padding-left:18px;color:#e5e5e5;font-size:13px;line-height:1.7;">${summary.downVoteReasons
          .slice(0, 10)
          .map((r) => `<li><strong>#${r.conversationId}:</strong> ${esc(r.reason)}</li>`)
          .join("")}</ul>`
      : `<p style="color:#a1a1aa;font-size:13px;margin-top:16px;">No dislike comments recorded for ${esc(summary.month)}.</p>`;

  const missesHtml =
    summary.kbMisses.length > 0
      ? `<h3 style="margin:20px 0 8px;color:#fff;font-size:15px;">Top Unanswered / KB Miss Questions</h3><ul style="padding-left:18px;color:#e5e5e5;font-size:13px;line-height:1.7;">${summary.kbMisses
          .slice(0, 10)
          .map((m) => `<li>${esc(m.prompt)}</li>`)
          .join("")}</ul>`
      : "";

  const html = `
    <p>Here is your monthly Afro AI chat quality and customer review summary for <strong>${esc(summary.month)}</strong>:</p>
    <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #27272a;">
      ${row("Liked reviews (Thumbs Up)", String(summary.feedback.up))}
      ${row("Disliked reviews (Thumbs Down)", String(summary.feedback.down))}
      ${row("Positive review rate", totalFeedback > 0 ? pct(summary.rates.positiveFeedbackRate) : "No reviews yet")}
      ${row("Active chat users", String(summary.activeUsers))}
      ${row("Total chat events", String(summary.totalEvents))}
      ${row("Version save rate", pct(summary.rates.versionSaveRate))}
      ${row("Error rate", pct(summary.rates.errorRate))}
      ${row("KB misses recorded", String(summary.kbMisses.length))}
    </table>
    ${reasonsHtml}
    ${missesHtml}
    <p style="margin-top:22px;"><a href="https://afroaigroup.com/founder/chat-reviews" style="background:${BRAND_COLOR};color:#000;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Open Founder Chat Reviews →</a></p>`;

  const textLines = [
    `Monthly Afro AI Chat Reviews — ${summary.month}`,
    `Liked: ${summary.feedback.up} | Disliked: ${summary.feedback.down} | Positive: ${totalFeedback > 0 ? pct(summary.rates.positiveFeedbackRate) : "N/A"}`,
    `Active chat users: ${summary.activeUsers} | Total events: ${summary.totalEvents} | Error rate: ${pct(summary.rates.errorRate)}`,
    ...(summary.downVoteReasons.length > 0
      ? ["", "Recent Dislike Reasons:", ...summary.downVoteReasons.slice(0, 10).map((r) => `- (#${r.conversationId}) ${r.reason}`)]
      : []),
    ...(summary.kbMisses.length > 0
      ? ["", "Top KB Misses:", ...summary.kbMisses.slice(0, 10).map((m) => `- ${m.prompt}`)]
      : []),
    "",
    "Open Founder Chat Reviews: https://afroaigroup.com/founder/chat-reviews",
  ];

  const wrapped = shell(`Monthly Chat Reviews (${esc(summary.month)})`, html, textLines.join("\n"));
  return send(to, subject, wrapped.html, wrapped.text);
}
