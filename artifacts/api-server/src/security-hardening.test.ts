import { describe, it, expect } from "vitest";
import { isPrivateIp, assertPublicUrl, readBoundedText, SsrfBlockedError } from "./ssrf-guard";
import {
  MASKED_SECRET,
  pickEmailCampaignUpdate,
  pickApiIntegrationFields,
  mergePreservedIntegrationSecrets,
  maskApiIntegration,
  pickWebhookFields,
  mergePreservedWebhookSecret,
  maskWebhook,
} from "./payload-sanitizers";

describe("ssrf-guard", () => {
  it("identifies private, loopback, metadata, CGNAT, and IPv6 local addresses", () => {
    for (const ip of [
      "127.0.0.1",
      "10.0.0.1",
      "172.16.5.4",
      "192.168.1.10",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fe80::1",
      "fc00::1",
      "fd12::1",
      "::ffff:127.0.0.1",
      "::ffff:169.254.169.254",
    ]) {
      expect(isPrivateIp(ip)).toBe(true);
    }

    for (const ip of ["8.8.8.8", "1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"]) {
      expect(isPrivateIp(ip)).toBe(false);
    }
  });

  it("blocks internal hostnames, private IP literals, non-http schemes, credentials, and disallowed ports", async () => {
    const blocked = [
      "http://169.254.169.254/metadata/v1/",
      "http://127.0.0.1:5000/api/health",
      "http://localhost/admin",
      "http://db.internal/status",
      "http://printer.local/",
      "http://[::1]:5000/",
      "file:///etc/passwd",
      "ftp://8.8.8.8/file",
      "https://user:pass@1.1.1.1/",
    ];
    for (const url of blocked) {
      await expect(assertPublicUrl(url)).rejects.toBeInstanceOf(SsrfBlockedError);
    }

    await expect(assertPublicUrl("https://1.1.1.1:8443/path", { allowedPorts: [80, 443] })).rejects.toBeInstanceOf(SsrfBlockedError);
    const ok = await assertPublicUrl("https://1.1.1.1/path", { allowedPorts: [80, 443] });
    expect(ok.hostname).toBe("1.1.1.1");
  });

  it("enforces maxBytes in readBoundedText", async () => {
    const small = new Response("hello world", { headers: { "content-length": "11" } });
    expect(await readBoundedText(small, 64)).toBe("hello world");

    const tooBigHeader = new Response("x".repeat(100), { headers: { "content-length": "100" } });
    await expect(readBoundedText(tooBigHeader, 50)).rejects.toThrow(/exceeded maximum/);

    const tooBigStream = new Response("x".repeat(100));
    await expect(readBoundedText(tooBigStream, 50)).rejects.toThrow(/exceeded maximum/);
  });
});

describe("payload-sanitizers", () => {
  it("strips protected fields from email campaign updates", () => {
    const patch = pickEmailCampaignUpdate({
      id: 999,
      userId: "victim-user",
      status: "sent",
      recipientCount: 5000,
      name: "Launch",
      subject: "Hello",
      htmlContent: "<p>Hi</p>",
    });
    expect(patch).toEqual({ name: "Launch", subject: "Hello", htmlContent: "<p>Hi</p>" });
  });

  it("strips protected fields and masks/preserves API integration secrets", () => {
    const fields = pickApiIntegrationFields({
      id: 42,
      userId: "attacker",
      lastTestStatus: 200,
      name: "Payments",
      baseUrl: " https://api.example.com/v1 ",
      method: "post",
      authType: "oauth2",
      authValue: "top-secret-token",
      authConfig: JSON.stringify({ tokenUrl: "https://auth.example.com/token", clientId: "cid", clientSecret: "csec" }),
    });
    expect(fields.userId).toBeUndefined();
    expect(fields.id).toBeUndefined();
    expect(fields.lastTestStatus).toBeUndefined();
    expect(fields.baseUrl).toBe("https://api.example.com/v1");
    expect(fields.method).toBe("POST");

    const masked = maskApiIntegration({
      authValue: "top-secret-token",
      authConfig: JSON.stringify({ tokenUrl: "https://auth.example.com/token", clientId: "cid", clientSecret: "csec" }),
    });
    expect(masked.authValue).toBe(MASKED_SECRET);
    expect(JSON.parse(masked.authConfig!)).toEqual({
      tokenUrl: "https://auth.example.com/token",
      clientId: "cid",
      clientSecret: MASKED_SECRET,
    });

    const preserved = mergePreservedIntegrationSecrets(
      {
        authValue: MASKED_SECRET,
        authConfig: JSON.stringify({ tokenUrl: "https://auth.example.com/token", clientId: "cid2", clientSecret: MASKED_SECRET }),
      },
      {
        authValue: "top-secret-token",
        authConfig: JSON.stringify({ tokenUrl: "https://auth.example.com/token", clientId: "cid", clientSecret: "csec" }),
      },
    );
    expect(preserved.authValue).toBe("top-secret-token");
    expect(JSON.parse(preserved.authConfig)).toEqual({
      tokenUrl: "https://auth.example.com/token",
      clientId: "cid2",
      clientSecret: "csec",
    });
  });

  it("strips protected fields and masks/preserves webhook secrets", () => {
    const fields = pickWebhookFields({
      id: 7,
      userId: "other-user",
      lastStatus: 200,
      name: "Order hook",
      url: " https://hooks.example.com/afro ",
      events: ["app.published"],
      secret: "whsec_12345",
      isActive: true,
    });
    expect(fields.userId).toBeUndefined();
    expect(fields.lastStatus).toBeUndefined();
    expect(fields.url).toBe("https://hooks.example.com/afro");

    expect(maskWebhook({ secret: "whsec_12345" }).secret).toBe(MASKED_SECRET);
    expect(maskWebhook({ secret: null }).secret).toBeNull();

    const preserved = mergePreservedWebhookSecret({ secret: MASKED_SECRET }, { secret: "whsec_12345" });
    expect(preserved.secret).toBe("whsec_12345");
    const rotated = mergePreservedWebhookSecret({ secret: "whsec_new" }, { secret: "whsec_12345" });
    expect(rotated.secret).toBe("whsec_new");
  });
});
