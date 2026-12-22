import { describe, expect, it } from "vitest";
import { founderSections } from "../founder-records";

const FORBIDDEN_SECRET_FIELDS = /(secret|password|token|api_key|private_key|access_key|credential|cookie|env)/i;

describe("Founder records secret-protection boundary (Task #204)", () => {
  it("exposes user ID, email, plan, payg_balance, and apps_count without any secret fields", () => {
    const userFields = Object.keys(founderSections.users.fields);
    expect(userFields).toContain("id");
    expect(userFields).toContain("email");
    expect(userFields).toContain("plan");
    expect(userFields).toContain("payg_balance");
    expect(userFields).toContain("apps_count");
    for (const f of userFields) {
      expect(f).not.toMatch(FORBIDDEN_SECRET_FIELDS);
    }
    expect(founderSections.users.source).not.toMatch(/password|secret|token|app_secrets/i);
  });

  it("exposes app owner email/name for website oversight while stripping html_content and excluding secrets", () => {
    const appFields = Object.keys(founderSections.apps.fields);
    expect(appFields).toContain("id");
    expect(appFields).toContain("user_id");
    expect(appFields).toContain("owner_email");
    expect(appFields).toContain("owner_name");
    expect(appFields).toContain("subdomain");
    for (const f of appFields) {
      expect(f).not.toMatch(FORBIDDEN_SECRET_FIELDS);
    }
    expect(founderSections.apps.source).toContain("- 'html_content'");
    expect(founderSections.apps.source).not.toMatch(/app_secrets|password_hash|api_key/i);
  });
});
