import { describe, expect, it } from "vitest";
import { retryServiceAccountCheck, serviceAccountMessage } from "./service-availability";

describe("read-only service account recovery", () => {
  it("retries transient status reads twice, then stops", () => {
    for (const status of [502, 503, 504]) {
      expect(retryServiceAccountCheck(0, { status })).toBe(true);
      expect(retryServiceAccountCheck(1, { status })).toBe(true);
      expect(retryServiceAccountCheck(2, { status })).toBe(false);
    }
    expect(retryServiceAccountCheck(0, new TypeError("Failed to fetch"))).toBe(true);
  });

  it("does not retry authentication, permissions, throttling or arbitrary errors", () => {
    for (const status of [400, 401, 403, 404, 409, 429, 500]) {
      expect(retryServiceAccountCheck(0, { status })).toBe(false);
    }
    expect(retryServiceAccountCheck(0, new Error("Unrecognized failure"))).toBe(false);
  });

  it("does not expose raw backend text or pretend the connection succeeded", () => {
    const message = serviceAccountMessage({ status: 503, message: "HTTP 503: Service actions are unavailable. private backend detail" });
    expect(message).toContain("can't check your services");
    expect(message).toContain("still chat, edit and publish");
    expect(message).not.toMatch(/503|HTTP|private|Inspect saved/);
    expect(serviceAccountMessage({ status: 401 })).toContain("Sign in again");
    expect(serviceAccountMessage({ status: 403 })).toContain("couldn't confirm access");
    expect(serviceAccountMessage({ status: 429 })).toContain("Wait a moment");
  });
});
