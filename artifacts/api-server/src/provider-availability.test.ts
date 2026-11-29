// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyProviderFailure, enterBoundedProvider, recordBoundedProviderFailure, recordBoundedProviderSuccess, boundedProviderSnapshot } from "./provider-availability";
afterEach(() => { recordBoundedProviderSuccess("gemini"); recordBoundedProviderSuccess("openai"); vi.useRealTimers(); });
describe("bounded provider availability without automatic paid retries", () => {
  it.each([
    [{ status: 429, code: "insufficient_quota" }, "billing"],
    [{ status: 429, code: "RESOURCE_EXHAUSTED" }, "quota"],
    [{ status: 401 }, "authentication"],
    [{ status: 403 }, "authentication"],
    [{ message: "Request timed out" }, "timeout"],
    [{ code: "INVALID_MODEL_OUTPUT" }, "invalid-output"],
  ])("classifies provider failures without retaining raw errors", (error, reason) => {
    expect(classifyProviderFailure(error)).toBe(reason);
  });
  it("backs off one provider without blocking a different one", () => {
    const error = recordBoundedProviderFailure("gemini", { status: 429, message: "private provider detail" });
    expect(() => enterBoundedProvider("gemini")).toThrow("Template Builder remains available");
    expect(() => enterBoundedProvider("openai")).not.toThrow();
    expect(JSON.stringify(boundedProviderSnapshot())).not.toContain("private provider detail");
    expect(error.message).not.toContain("private provider detail");
  });
  it("allows one explicit recovery request after the pause", () => {
    vi.useFakeTimers();
    recordBoundedProviderFailure("gemini", { status: 429 });
    vi.advanceTimersByTime(61_000);
    expect(() => enterBoundedProvider("gemini")).not.toThrow();
    expect(() => enterBoundedProvider("gemini")).toThrow();
    recordBoundedProviderSuccess("gemini");
    expect(() => enterBoundedProvider("gemini")).not.toThrow();
  });
  it("does not globally pause a provider for one invalid client request", () => {
    expect(recordBoundedProviderFailure("gemini", { status: 400 }).status).toBe(400);
    expect(() => enterBoundedProvider("gemini")).not.toThrow();
  });
});
