/** In-memory backoff for explicitly budget-bounded generation, never a provider health probe. */
type Failure = "billing" | "authentication" | "quota" | "timeout" | "invalid-output" | "unavailable";
type Entry = { until: number; reason: Failure; probing: boolean };
const blocked = new Map<string, Entry>();
export function classifyProviderFailure(error: any): Failure {
  const status = Number(error?.status || error?.response?.status);
  const code = `${error?.code || error?.error?.code || ""}`.toLowerCase();
  const message = `${error?.message || ""}`.toLowerCase();
  if (status === 402 || /credit_balance|insufficient_quota|billing/.test(code)) return "billing";
  if (status === 401 || status === 403 || code.includes("invalid_api_key")) return "authentication";
  if (status === 429 || /quota|resource_exhausted/.test(code)) return "quota";
  if (/timeout|timed out|etimedout/.test(`${code} ${message}`)) return "timeout";
  if (code === "invalid_model_output") return "invalid-output";
  return "unavailable";
}
function safeError(reason: Failure, retryAfterSeconds: number, status = 503) {
  return Object.assign(new Error(`Custom AI generation is temporarily paused (${reason}). Template Builder remains available without model credit. Retry deliberately after the pause.`), {
    status, code: `AI_PROVIDER_${reason.toUpperCase().replace("-", "_")}`, reason, retryAfterSeconds,
  });
}
export function enterBoundedProvider(provider: string) {
  const entry = blocked.get(provider);
  if (!entry) return;
  const now = Date.now();
  if (entry.until > now) throw safeError(entry.reason, Math.ceil((entry.until - now) / 1000), 429);
  // One explicit retry probes recovery. Other callers remain blocked during it.
  entry.until = now + 60_000; entry.probing = true;
}
export function recordBoundedProviderFailure(provider: string, error: any) {
  if (Number(error?.status) === 400) return Object.assign(new Error("The AI request was rejected. Review its inputs or use Template Builder."), { status: 400, code: "AI_REQUEST_INVALID" });
  const reason = classifyProviderFailure(error);
  const seconds = reason === "billing" || reason === "authentication" ? 300 : reason === "quota" ? 60 : 15;
  blocked.set(provider, { until: Date.now() + seconds * 1000, reason, probing: false });
  const status = Number(error?.status || error?.response?.status);
  return safeError(reason, seconds, status === 402 ? 429 : [401, 403, 404, 429].includes(status) ? status : 503);
}
export function recordBoundedProviderSuccess(provider: string) { blocked.delete(provider); }
export function boundedProviderSnapshot() {
  return ["gemini", "openai"].map(provider => {
    const entry = blocked.get(provider);
    return { provider, state: entry && entry.until > Date.now() ? entry.probing ? "recovery-request" : "paused" : "not-blocked",
      reason: entry?.reason ?? null, retryAfterSeconds: entry ? Math.max(0, Math.ceil((entry.until - Date.now()) / 1000)) : 0 };
  });
}
