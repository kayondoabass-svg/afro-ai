import net from "net";
import { lookup } from "dns/promises";

export class SsrfBlockedError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

/** True if an IP literal is private, loopback, link-local, ULA, CGNAT, or otherwise non-public. */
export function isPrivateIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const p = ip.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = p;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // loopback
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // link-local + cloud metadata 169.254.169.254
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // multicast / reserved
    return false;
  }
  if (v === 6) {
    const lower = ip.toLowerCase();
    if (lower === "::1" || lower === "::") return true;
    if (lower.startsWith("fe80")) return true; // link-local
    if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA
    if (lower.startsWith("ff")) return true; // multicast
    const m = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (m) return isPrivateIp(m[1]);
    return false;
  }
  return true;
}

/** Resolve a hostname and ensure every resolved address is publicly routable. */
export async function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, "").trim().toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".invalid") ||
    host === "metadata.google.internal"
  ) {
    throw new SsrfBlockedError("Refusing to connect to a private or internal host.");
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new SsrfBlockedError("Refusing to connect to a private or internal IP address.");
    }
    return;
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new SsrfBlockedError("Host could not be resolved.");
  }
  if (!addresses.length) {
    throw new SsrfBlockedError("Host did not resolve to any address.");
  }
  for (const { address } of addresses) {
    if (isPrivateIp(address)) {
      throw new SsrfBlockedError("Refusing to connect to a host that resolves to a private IP address.");
    }
  }
}

export interface AssertPublicUrlOptions {
  allowedPorts?: number[];
}

/** Validate protocol, optional port allowlist, and DNS resolution for a user-supplied URL. */
export async function assertPublicUrl(rawUrl: string, opts: AssertPublicUrlOptions = {}): Promise<URL> {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new SsrfBlockedError("Invalid URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new SsrfBlockedError("Only http and https URLs are allowed.");
  }
  if (u.username || u.password) {
    throw new SsrfBlockedError("Credentials embedded in URLs are not allowed.");
  }
  if (opts.allowedPorts && u.port) {
    const portNum = Number(u.port);
    if (!opts.allowedPorts.includes(portNum)) {
      throw new SsrfBlockedError(`Port ${u.port} is not allowed.`);
    }
  }
  await assertPublicHost(u.hostname);
  return u;
}

export interface SafeFetchOptions extends RequestInit {
  maxRedirects?: number;
  allowedPorts?: number[];
  timeoutMs?: number;
}

/**
 * SSRF-hardened fetch: validates every URL and every redirect Location hop
 * against private/internal/metadata IP ranges before issuing the request.
 */
export async function safeFetchPublic(
  rawUrl: string,
  options: SafeFetchOptions = {},
): Promise<{ response: Response; finalUrl: string }> {
  const { maxRedirects = 5, allowedPorts, timeoutMs = 10000, ...fetchInit } = options;
  let current = rawUrl;
  let resp: Response | null = null;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    await assertPublicUrl(current, { allowedPorts });
    resp = await fetch(current, {
      ...fetchInit,
      redirect: "manual",
      signal: fetchInit.signal ?? AbortSignal.timeout(timeoutMs),
    });

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get("location");
      if (!location) {
        throw new SsrfBlockedError("Redirect response missing Location header.");
      }
      if (hop === maxRedirects) {
        throw new SsrfBlockedError("Too many redirects.");
      }
      current = new URL(location, current).toString();
      continue;
    }
    return { response: resp, finalUrl: current };
  }

  throw new SsrfBlockedError("Fetch failed.");
}

/** Read a Response body as UTF-8 text up to maxBytes to prevent memory exhaustion. */
export async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const cl = Number(res.headers.get("content-length") || 0);
  if (cl > maxBytes) {
    try { await res.body?.cancel(); } catch {}
    throw new Error(`Response exceeded maximum allowed size (${Math.round(maxBytes / 1024)} KB).`);
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Response exceeded maximum allowed size (${Math.round(maxBytes / 1024)} KB).`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}
