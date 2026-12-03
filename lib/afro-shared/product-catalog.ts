import { AUTH_PACKAGES } from "./auth-packages";
/** Existing dashboard tariffs, also used by MCP quotes. USD is the base currency. */
export const PRODUCT_PRICES: Record<string, number> = {
  "chatbot-starter": 19, "chatbot-business": 49, "chatbot-agency": 99,
  "ussd-starter": 29, "ussd-growth": 79, "ussd-enterprise": 199,
  ...Object.fromEntries(AUTH_PACKAGES.filter(p => p.usd > 0).map(p => [`auth-${p.key}`, p.usd])),
};
