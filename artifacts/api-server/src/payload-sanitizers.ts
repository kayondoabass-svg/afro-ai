export const MASKED_SECRET = "••••••••";

const SENSITIVE_AUTH_CONFIG_KEYS = ["clientSecret", "secret", "secretKey"] as const;

export function pickEmailCampaignUpdate(body: Record<string, any>) {
  const out: Record<string, any> = {};
  if (typeof body?.name === "string") out.name = body.name;
  if (typeof body?.subject === "string") out.subject = body.subject;
  if (typeof body?.htmlContent === "string") out.htmlContent = body.htmlContent;
  return out;
}

export function pickApiIntegrationFields(body: Record<string, any>) {
  const out: Record<string, any> = {};
  if (body?.projectId !== undefined) out.projectId = body.projectId === null || body.projectId === "" ? null : Number(body.projectId);
  if (typeof body?.name === "string") out.name = body.name;
  if (typeof body?.baseUrl === "string") out.baseUrl = body.baseUrl.trim();
  if (typeof body?.method === "string") out.method = body.method.toUpperCase();
  if (body?.headers !== undefined) out.headers = body.headers === null ? null : String(body.headers);
  if (typeof body?.authType === "string") out.authType = body.authType;
  if (body?.authKey !== undefined) out.authKey = body.authKey === null ? null : String(body.authKey);
  if (body?.authValue !== undefined) out.authValue = body.authValue === null ? null : String(body.authValue);
  if (body?.authConfig !== undefined) {
    out.authConfig = body.authConfig === null
      ? null
      : typeof body.authConfig === "string"
        ? body.authConfig
        : JSON.stringify(body.authConfig);
  }
  if (body?.description !== undefined) out.description = body.description === null ? null : String(body.description);
  return out;
}

export function mergePreservedIntegrationSecrets(
  incoming: Record<string, any>,
  existing: { authValue?: string | null; authConfig?: string | null },
) {
  const merged = { ...incoming };
  if (merged.authValue === MASKED_SECRET) {
    merged.authValue = existing.authValue ?? null;
  }
  if (typeof merged.authConfig === "string" && existing.authConfig) {
    try {
      const nextCfg = JSON.parse(merged.authConfig);
      const prevCfg = JSON.parse(existing.authConfig);
      if (nextCfg && typeof nextCfg === "object" && prevCfg && typeof prevCfg === "object") {
        for (const key of SENSITIVE_AUTH_CONFIG_KEYS) {
          if (nextCfg[key] === MASKED_SECRET && prevCfg[key] !== undefined) {
            nextCfg[key] = prevCfg[key];
          }
        }
        merged.authConfig = JSON.stringify(nextCfg);
      }
    } catch {
      // Leave as-is if invalid JSON
    }
  }
  return merged;
}

export function maskApiIntegration<T extends { authValue?: string | null; authConfig?: string | null }>(item: T): T {
  let maskedConfig = item.authConfig ?? null;
  if (maskedConfig) {
    try {
      const parsed = JSON.parse(maskedConfig);
      if (parsed && typeof parsed === "object") {
        for (const key of SENSITIVE_AUTH_CONFIG_KEYS) {
          if (typeof parsed[key] === "string" && parsed[key].length > 0) {
            parsed[key] = MASKED_SECRET;
          }
        }
        maskedConfig = JSON.stringify(parsed);
      }
    } catch {
      // Leave unparseable string unchanged
    }
  }
  return {
    ...item,
    authValue: item.authValue ? MASKED_SECRET : item.authValue,
    authConfig: maskedConfig,
  };
}

export function pickWebhookFields(body: Record<string, any>) {
  const out: Record<string, any> = {};
  if (body?.publishedAppId !== undefined) {
    out.publishedAppId = body.publishedAppId === null || body.publishedAppId === "" ? null : Number(body.publishedAppId);
  }
  if (typeof body?.name === "string") out.name = body.name;
  if (typeof body?.url === "string") out.url = body.url.trim();
  if (Array.isArray(body?.events)) out.events = body.events.map((e: any) => String(e));
  if (body?.secret !== undefined) out.secret = body.secret === null || body.secret === "" ? null : String(body.secret);
  if (typeof body?.isActive === "boolean") out.isActive = body.isActive;
  return out;
}

export function mergePreservedWebhookSecret(
  incoming: Record<string, any>,
  existing: { secret?: string | null },
) {
  const merged = { ...incoming };
  if (merged.secret === MASKED_SECRET) {
    merged.secret = existing.secret ?? null;
  }
  return merged;
}

export function maskWebhook<T extends { secret?: string | null }>(hook: T): T {
  return {
    ...hook,
    secret: hook.secret ? MASKED_SECRET : hook.secret,
  };
}
