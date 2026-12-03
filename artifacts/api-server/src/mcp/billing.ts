import { pool } from "../db";
import { storage } from "../storage";
import { purchaseDetails } from "@shared/purchase-details";
import { getCurrencyForCountry, convertUsdToLocal } from "@shared/currencies";
import { registerIpnUrl } from "../pesapal";
import { recoverableCheckout } from "../payment-recovery";
import { checkoutResponse } from "../payment-checkout";
import { ownedAuthProject } from "../auth-branding";
import { isFounderEmail } from "../founder-access";
import { PRODUCT_PRICES, planProduct } from "./product-services";
import { McpError, canonicalJson } from "./policy";
const CURRENCIES = new Set(["USD","KES","UGX","TZS","RWF","ZMW","GHS","ZAR","NGN","EGP","XAF","XOF","GBP","EUR"]);
const ipns = new Map<string, Promise<string>>();
export type McpQuote = { plan: string; usd: number; amount: string; currency: string; period: string; automaticRenewal: false };
export function quotePackage(plan: string, countryCode?: string): McpQuote {
  if (!Object.hasOwn(PRODUCT_PRICES, plan)) throw new McpError(400, "Unknown package.");
  const usd = PRODUCT_PRICES[plan];
  const local = countryCode ? getCurrencyForCountry(countryCode) : null;
  const currency = local && CURRENCIES.has(local.code) ? local.code : "USD";
  const amount = local && CURRENCIES.has(local.code) ? Math.round(convertUsdToLocal(usd, countryCode!)) : usd;
  if (!Number.isFinite(amount) || amount <= 0) throw new McpError(503, "A valid price is unavailable.");
  return { plan, usd, amount: amount.toString(), currency, period: "30 days", automaticRenewal: false };
}
export function offers(product: string, countryCode?: string) {
  return Object.keys(PRODUCT_PRICES).filter(p => planProduct(p) === product).map(p => quotePackage(p, countryCode));
}
/** Same saved-before-dispatch Pesapal recovery path as dashboard purchases; no new wallet/settlement. */
export async function approvedCheckout(owner: string, origin: string, operationId: string,
  args: { plan: string; countryCode?: string; projectId?: string; quote: McpQuote }) {
  if (canonicalJson(args.quote) !== canonicalJson(quotePackage(args.plan, args.countryCode)))
    throw new McpError(409, "Price changed. Ask for a fresh quote and approve it before paying.", "PRICE_CHANGED");
  const user = await storage.getUser(owner);
  if (!user?.email) throw new McpError(400, "Add and verify your email in your Afro AI account before checkout.");
  if (isFounderEmail(user.email)) throw new McpError(409, "The founder already has product access. No payment order was created.");
  let details = purchaseDetails(args.plan);
  if (planProduct(args.plan) === "auth") {
    if (!args.projectId) throw new McpError(400, "Choose your Auth project.");
    const project = await ownedAuthProject(owner, args.projectId);
    details = { ...details!, projectId: String(project.id), projectName: String(project.name) };
  }
  if (!ipns.has(origin)) {
    const promise = registerIpnUrl(`${origin}/api/pesapal/ipn`).catch(error => { ipns.delete(origin); throw error; });
    ipns.set(origin, promise);
  }
  const ipn = await ipns.get(origin)!;
  const { payment, order } = await recoverableCheckout(pool, {
    userId: owner, plan: args.plan, amount: args.quote.amount, currency: args.quote.currency, purchaseDetails: details,
  }, {
    currency: args.quote.currency, amount: Number(args.quote.amount), description: `${details!.packageName} — 30 days`,
    callback_url: `${origin}/api/pesapal/callback?embedded=1`, notification_id: ipn,
    billing_address: { email_address: user.email, country_code: args.countryCode },
  }, operationId);
  return { checkout: checkoutResponse(payment, order) };
}
