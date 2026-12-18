import { describe, it, expect, vi } from "vitest";
import { authOpenApi, enhancePublicHtml, publicAuthMarkup, registerPublicAuthDocs, SECURITY_TXT_BODY } from "../public-auth-docs";

const shell = '<html><head><title>Old title</title><meta name="description" content="Old"><link rel="canonical" href="https://old.example"><script type="application/ld+json">{"name":"Old"}</script></head><body><div id="root"></div><script src="/app.js"></script></body></html>';
describe("public authentication discovery", () => {
  it.each(["/docs/auth", "/afro-auth"])("serves useful crawlable content without JavaScript at %s", path => {
    const html = enhancePublicHtml(shell, path);
    expect(html).toContain("Google and GitHub with PKCE");
    expect(html).toContain('href="/openapi.json"');
    expect(html).toContain("signup does not return a token");
    expect(html).toContain('src="/app.js"');
    expect(html).not.toContain('"name":"Old"');
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    const ld = JSON.parse(html.match(/application\/ld\+json">([\s\S]+?)<\/script>/)![1]);
    expect(ld.url).toBe(`https://afroaigroup.com${path}`);
  });
  it("does not prerender private account data", () => {
    expect(publicAuthMarkup("/dashboard/auth")).toBeNull();
    expect(enhancePublicHtml(shell, "/dashboard/auth")).toContain('<div id="root"></div>');
  });
  it("escapes canonical paths", () => {
    const html = enhancePublicHtml(shell, '/"><script>alert(1)</script>');
    expect(html).not.toContain("<script>alert");
  });
  it("explains setup, honest delivery evidence, safe troubleshooting and non-breaking key replacement", () => {
    const body = publicAuthMarkup("/docs/auth")!.body;
    for (const text of [
      "Three different verification checks",
      "publish the provided TXT record",
      "one-time secret only in your backend",
      "A signup 503 can leave a saved unverified account",
      "generic resend or recovery 200 response is not proof",
      "Test your integration before launch",
      "Replacement does not automatically revoke",
    ]) expect(body).toContain(text);
  });
  it("documents each live session operation and separates user tokens from server keys", () => {
    const api = authOpenApi();
    expect(api.openapi).toBe("3.1.0");
    expect(api.paths["/cf-auth/t/{slug}/signup"].post.security).toEqual([]);
    expect(api.paths["/cf-auth/t/{slug}/sessions/{id}"].delete.security).toEqual([{ userToken: [] }]);
    expect(api.paths["/cf-auth/v1/sessions/verify"].post.security).toEqual([{ secretKey: [] }]);
    expect(api.paths["/cf-auth/t/{slug}/signup"].post.requestBody.content["application/json"].schema.properties.password.minLength).toBe(12);
    expect(api.paths["/cf-auth/github/start"].get.parameters.map((p: any) => p.name)).toContain("code_challenge");
  });
  it("registers RFC 9116 security.txt routes at /.well-known/security.txt and /security.txt", () => {
    const handlers = new Map<string, (req: any, res: any) => void>();
    const fakeApp = { get: (path: string, fn: any) => handlers.set(path, fn) } as any;
    registerPublicAuthDocs(fakeApp);
    for (const path of ["/.well-known/security.txt", "/security.txt"]) {
      const handler = handlers.get(path);
      expect(handler).toBeTypeOf("function");
      const send = vi.fn();
      const type = vi.fn(() => ({ send }));
      handler!({}, { type });
      expect(type).toHaveBeenCalledWith("text/plain; charset=utf-8");
      expect(send).toHaveBeenCalledWith(SECURITY_TXT_BODY);
    }
    expect(SECURITY_TXT_BODY).toContain("Contact: mailto:Support@afroaigroup.com");
    expect(SECURITY_TXT_BODY).toContain("Canonical: https://afroaigroup.com/.well-known/security.txt");
    expect(SECURITY_TXT_BODY).toContain("Expires:");
  });
});