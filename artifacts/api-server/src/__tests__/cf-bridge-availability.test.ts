import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyPlatformSession: vi.fn(),
  validDeviceSession: vi.fn(),
  upsertUser: vi.fn(),
  confirmProvenEmail: vi.fn(),
  ensureFirstVerification: vi.fn(),
}));

vi.mock("@shared/platform-session", () => ({
  verifyPlatformSession: mocks.verifyPlatformSession,
}));
vi.mock("../replit_integrations/auth/deviceSessions", () => ({
  validDeviceSession: mocks.validDeviceSession,
}));
vi.mock("../replit_integrations/auth/storage", () => ({
  authStorage: { upsertUser: mocks.upsertUser, getUser: vi.fn() },
}));

vi.mock("../replit_integrations/auth/verification", () => ({
  confirmProvenEmail: mocks.confirmProvenEmail,
  ensureFirstVerification: mocks.ensureFirstVerification,
}));

import { cfAuthBridge } from "../replit_integrations/auth/cfBridge";
import { isSignedIn, isAuthenticated } from "../replit_integrations/auth/replitAuth";

describe("cfAuthBridge session verification vs upstream outage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = "test-secret";
  });

  it("fails closed with 503 (not 401) when JWT is valid but D1 session lookup is unavailable", async () => {
    mocks.verifyPlatformSession.mockResolvedValue({ sub: "user-1", sid: "sess-1", email: "a@example.com" });
    mocks.validDeviceSession.mockRejectedValue(new Error("D1 timeout"));

    const req: any = {
      headers: { cookie: "afroai_session=valid.jwt.token" },
      isAuthenticated: () => false,
    };
    const next = vi.fn();
    await cfAuthBridge()(req, {} as any, next);

    expect(next).toHaveBeenCalledTimes(1);
    expect(req.isAuthenticated()).toBe(false);
    expect(req.authUnavailable).toBe(true);

    const makeRes = () => {
      const res: any = { status: vi.fn(), json: vi.fn() };
      res.status.mockReturnValue(res);
      return res;
    };

    const res1 = makeRes();
    await isSignedIn(req, res1, vi.fn());
    expect(res1.status).toHaveBeenCalledWith(503);

    const res2 = makeRes();
    await isAuthenticated(req, res2, vi.fn());
    expect(res2.status).toHaveBeenCalledWith(503);
  });

  it("still returns 401 when the device session is genuinely revoked", async () => {
    mocks.verifyPlatformSession.mockResolvedValue({ sub: "user-1", sid: "sess-revoked" });
    mocks.validDeviceSession.mockResolvedValue(false);

    const req: any = {
      headers: { cookie: "afroai_session=valid.jwt.token" },
      isAuthenticated: () => false,
    };
    await cfAuthBridge()(req, {} as any, vi.fn());

    expect(req.isAuthenticated()).toBe(false);
    expect(req.authUnavailable).toBeUndefined();

    const res: any = { status: vi.fn(), json: vi.fn() };
    res.status.mockReturnValue(res);
    await isSignedIn(req, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(401);
  });
});

describe("cfAuthBridge email proof from the sign-in service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = "test-secret";
    mocks.validDeviceSession.mockResolvedValue(true);
    mocks.upsertUser.mockResolvedValue({ id: "app-1", email: "a@example.com", emailVerified: null });
    mocks.confirmProvenEmail.mockResolvedValue(true);
  });
  const visit = async (claims: object) => {
    mocks.verifyPlatformSession.mockResolvedValue({ sub: "user-1", sid: "s", email: "a@example.com", ...claims });
    await cfAuthBridge()({ headers: { cookie: "afroai_session=x" }, isAuthenticated: () => false } as any, {} as any, vi.fn());
  };

  it("confirms the account when the proven address matches, without sending mail", async () => {
    await visit({ proven_email: "A@example.com" });
    expect(mocks.confirmProvenEmail).toHaveBeenCalledWith("app-1", "a@example.com");
    expect(mocks.ensureFirstVerification).not.toHaveBeenCalled();
  });

  it.each([{}, { proven_email: "other@example.com" }])("still requires confirmation without a matching proof %j", async claims => {
    await visit(claims);
    expect(mocks.confirmProvenEmail).not.toHaveBeenCalled();
    expect(mocks.ensureFirstVerification).toHaveBeenCalled();
  });
});
