import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
export const PRODUCTS = ["auth", "chatbots", "ussd"] as const;
export type Product = typeof PRODUCTS[number];
export const FOUNDER_SCOPES = ["founder:read", "founder:draft", "founder:reply"] as const;
export const SCOPES = [...PRODUCTS.flatMap(p => p === "auth" ? [`${p}:read`, `${p}:write`] : [`${p}:read`, `${p}:write`, `${p}:test`]), ...FOUNDER_SCOPES];
export const resourceSelections = z.object({
  auth: z.array(z.string().min(1).max(100)).max(100),
  chatbots: z.array(z.string().regex(/^[1-9]\d*$/)).max(100),
  ussd: z.array(z.string().regex(/^[1-9]\d*$/)).max(100),
  create: z.array(z.enum(PRODUCTS)).max(3),
}).strict();
export type Selections = z.infer<typeof resourceSelections>;
export type McpGrant = { id: string; owner_id: string; client_id: string; scopes: string[]; resources: Selections; expires_at: Date; revoked_at: Date | null };
export class McpError extends Error {
  constructor(public status: number, message: string, public code = "MCP_REQUEST_DENIED") { super(message); }
}
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export const opaque = () => randomBytes(32).toString("base64url");
export function validRedirect(value: string) {
  try {
    const u = new URL(value);
    return !u.username && !u.password && !u.hash &&
      (u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)));
  } catch { return false; }
}
export function needScope(grant: McpGrant, product: Product, action: "read" | "write" | "test", id?: string, create = false) {
  if (!grant.scopes.includes(`${product}:${action}`)) throw new McpError(403, "Reconnect with the required product permission.", "MCP_INSUFFICIENT_SCOPE");
  if (id && !grant.resources[product].includes(id)) throw new McpError(404, "Resource not found.");
  if (create && !grant.resources.create.includes(product)) throw new McpError(403, "This connection cannot create projects in that product.");
}
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
