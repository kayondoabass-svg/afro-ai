import { jwtVerify, SignJWT } from "jose";

export const PLATFORM_ISSUER = "https://afroaigroup.com/cf-auth";
export const PLATFORM_AUDIENCE = "afro-ai-platform";
export const PLATFORM_PURPOSE = "platform_session";

export async function verifyPlatformSession(token: string, secret: Uint8Array) {
  const { payload } = await jwtVerify(token, secret, {
    algorithms: ["HS256"],
    issuer: PLATFORM_ISSUER,
    audience: PLATFORM_AUDIENCE,
    requiredClaims: ["sub", "exp", "iat", "sid", "kind"],
  });
  if (payload.kind !== PLATFORM_PURPOSE || typeof payload.sid !== "string" || !payload.sid) {
    throw new Error("Invalid session purpose");
  }
  return payload;
}
// Short-lived Worker → Express question, never usable as a session.
const EMAIL_STATUS_AUDIENCE = "afro-ai-email-status";

export function signEmailStatusRequest(email: string, secret: string) {
  return new SignJWT({ email: email.toLowerCase() })
    .setProtectedHeader({ alg: "HS256" }).setIssuer(PLATFORM_ISSUER).setAudience(EMAIL_STATUS_AUDIENCE)
    .setIssuedAt().setExpirationTime("60s").sign(new TextEncoder().encode(secret));
}

const PASSWORD_CHANGE_AUDIENCE = "afro-ai-password-changed";

export function signPasswordChangeRequest(email: string, notify: boolean, secret: string) {
  return new SignJWT({ email: email.toLowerCase(), notify })
    .setProtectedHeader({ alg: "HS256" }).setIssuer(PLATFORM_ISSUER).setAudience(PASSWORD_CHANGE_AUDIENCE)
    .setIssuedAt().setExpirationTime("60s").sign(new TextEncoder().encode(secret));
}

export async function readPasswordChangeRequest(token: string, secret?: string) {
  if (!secret) throw new Error("JWT_SECRET not set");
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
    algorithms: ["HS256"], issuer: PLATFORM_ISSUER, audience: PASSWORD_CHANGE_AUDIENCE, requiredClaims: ["exp", "email"],
  });
  return { email: String(payload.email), notify: payload.notify === true };
}

export async function readEmailStatusRequest(token: string, secret?: string): Promise<string> {
  if (!secret) throw new Error("JWT_SECRET not set");
  const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
    algorithms: ["HS256"], issuer: PLATFORM_ISSUER, audience: EMAIL_STATUS_AUDIENCE, requiredClaims: ["exp", "email"],
  });
  return String(payload.email);
}
