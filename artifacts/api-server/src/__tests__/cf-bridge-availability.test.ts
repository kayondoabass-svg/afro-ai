import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyPlatformSession: vi.fn(),
  validDeviceSession: vi.fn(),
  upsertUser: vi.fn(),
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
