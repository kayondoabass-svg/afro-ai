// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createKeyoOps, probeKeyoServer } from "../keyo-ops";

describe("KEYO readiness checks", () => {
  it("reports failed checks as unavailable, not as results", async () => {
    const ops = await createKeyoOps({ request: vi.fn().mockRejectedValue(new Error("offline")) as any,
      txt: (async () => { throw new Error("dns"); }) as any, env: {} })();
    for (const key of ["releases", "ci", "mainVersion", "mcp", "dns"] as const) expect(ops[key]).toEqual({ status: "unavailable" });
    expect(ops.server.status).toBe("not_configured");
  });
  it("checks that the server refuses anonymous calls before sending its token", async () => {
    const env = { KEYO_SERVE_URL: "https://keyo.example.test", KEYO_SERVE_TOKEN: "t".repeat(32) };
    const secured = vi.fn(async (_url: any, init: any) => init.headers
      ? new Response(JSON.stringify({ model: { context_limit: 1024 } }), { status: 200 }) : new Response("", { status: 401 }));
    expect(await probeKeyoServer(env, secured as any)).toEqual({ status: "reachable", authEnforced: true, tokenAccepted: true, contextLimit: 1024 });
    const open = vi.fn(async () => new Response("{}", { status: 200 }));
    expect((await probeKeyoServer(env, open as any)).authEnforced).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
    const insecure = vi.fn();
    expect((await probeKeyoServer({ ...env, KEYO_SERVE_URL: "http://keyo.example.test" }, insecure as any)).status).toBe("unreachable");
    expect(insecure).not.toHaveBeenCalled();
  });
});
