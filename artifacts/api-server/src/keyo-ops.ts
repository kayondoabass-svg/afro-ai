// Read-only release and readiness checks for the private KEYO dashboard.
// A failed check is reported as unavailable, never as a pass, fail or zero.
import { resolveTxt } from "node:dns/promises";
import type { Checked, KeyoOps, KeyoReleaseRow } from "../shared/keyo-ops";
import { KEYO_DESKTOP_VERSION } from "../packages/keyo-studio/src/version.mjs";
import { publicJson } from "./keyo-download-analytics";

const REPO = "kayondoabass-svg/keyo-studio";
const MCP_NAME = "com.afroaigroup/afro-ai";

async function checked<T extends object>(run: () => Promise<T>): Promise<Checked<T>> {
  try { return { status: "available", ...await run() }; }
  catch { return { status: "unavailable" }; }
}

function releaseRow(release: any): KeyoReleaseRow {
  return {
    version: String(release.tag_name).replace(/^v/, ""),
    publishedAt: String(release.published_at),
    url: `https://github.com/${REPO}/releases/tag/${encodeURIComponent(release.tag_name)}`,
    assets: release.assets.map((asset: any) => ({
      name: String(asset.name), bytes: Number(asset.size),
      sha256: /^sha256:[a-f0-9]{64}$/.test(asset.digest) ? asset.digest.slice(7) : null,
      url: `https://github.com/${REPO}/releases/download/${encodeURIComponent(release.tag_name)}/${encodeURIComponent(asset.name)}`,
    })),
  };
}

/** Probes only the server named in this service's own environment, never a user-supplied address. */
export async function probeKeyoServer(env: NodeJS.ProcessEnv, request: typeof fetch): Promise<KeyoOps["server"]> {
  const none = { authEnforced: null, tokenAccepted: null, contextLimit: null };
  if (!env.KEYO_SERVE_URL) return { status: "not_configured", ...none };
  try {
    const url = new URL("/health", env.KEYO_SERVE_URL);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) throw new Error("Insecure server address");
    const options = () => ({ signal: AbortSignal.timeout(5000), redirect: "error" as const });
    const anonymous = await request(url, options());
    const result: KeyoOps["server"] = { status: "reachable", ...none, authEnforced: anonymous.status === 401 };
    // Never send the token to a server that answers without one.
    if (result.authEnforced && env.KEYO_SERVE_TOKEN) {
      const authed = await request(url, { ...options(), headers: { Authorization: `Bearer ${env.KEYO_SERVE_TOKEN}` } });
      result.tokenAccepted = authed.status === 200;
      if (result.tokenAccepted) {
        const limit = (await authed.json() as any)?.model?.context_limit;
        result.contextLimit = Number.isInteger(limit) ? limit : null;
      }
    }
    return result;
  } catch { return { status: "unreachable", ...none }; }
}

export function createKeyoOps(deps: { request?: typeof fetch; txt?: typeof resolveTxt; env?: NodeJS.ProcessEnv } = {}) {
  const { request = fetch, txt = resolveTxt, env = process.env } = deps;
  let cached: { until: number; value: KeyoOps } | undefined;
  let pending: Promise<KeyoOps> | undefined;
  async function collect(): Promise<KeyoOps> {
    const [releases, ci, mainVersion, mcp, dns, server] = await Promise.all([
      checked(async () => {
        const list = await publicJson(`https://api.github.com/repos/${REPO}/releases?per_page=10`, request);
        const published = list.filter((r: any) => !r.draft);
        const index = published.findIndex((r: any) => r.tag_name === `v${KEYO_DESKTOP_VERSION}`);
        return {
          current: index >= 0 ? releaseRow(published[index]) : null,
          fallback: index >= 0 && published[index + 1] ? releaseRow(published[index + 1]) : null,
          nextPublished: index > 0,
        };
      }),
      checked(async () => {
        const data = await publicJson(`https://api.github.com/repos/${REPO}/actions/runs?branch=main&per_page=1`, request);
        const run = data.workflow_runs[0];
        if (!run) throw new Error("No runs");
        return { name: String(run.name), conclusion: String(run.conclusion || run.status), sha: String(run.head_sha).slice(0, 7),
          url: `https://github.com/${REPO}/actions/runs/${Number(run.id)}`, updatedAt: String(run.updated_at) };
      }),
      checked(async () => {
        const response = await request(`https://raw.githubusercontent.com/${REPO}/main/src/version.mjs`, { signal: AbortSignal.timeout(10000) });
        const version = response.ok && /KEYO_VERSION = '([0-9a-z.-]+)'/.exec(await response.text())?.[1];
        if (!version) throw new Error("No version");
        return { version };
      }),
      checked(async () => {
        const data = await publicJson(`https://registry.modelcontextprotocol.io/v0/servers?search=${encodeURIComponent(MCP_NAME)}&version=latest`, request);
        const found = data.servers.find((s: any) => s.server.name === MCP_NAME && s._meta?.["io.modelcontextprotocol.registry/official"]?.status === "active");
        return { listed: !!found, version: found ? String(found.server.version) : null };
      }),
      checked(async () => ({ verified: (await txt("afroaigroup.com")).some(parts => parts.join("").startsWith("v=MCPv1;")) })),
      probeKeyoServer(env, request),
    ]);
    return { checkedAt: new Date().toISOString(), currentVersion: KEYO_DESKTOP_VERSION, releases, ci, mainVersion, mcp, dns, server };
  }
  return async (): Promise<KeyoOps> => {
    if (cached && Date.now() < cached.until) return cached.value;
    pending ??= collect().then(value => {
      const failed = [value.releases, value.ci, value.mainVersion, value.mcp, value.dns].some(c => c.status === "unavailable");
      cached = { until: Date.now() + (failed ? 60_000 : 300_000), value };
      return value;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}
export const getKeyoOps = createKeyoOps();
