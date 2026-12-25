// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const query = vi.hoisted(() => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { clear() {} } });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { clear() {} } });
  return vi.fn();
});
vi.mock("../d1", () => ({ d1Query: query }));
import { disconnectWhenSignedOut, watchSession } from "../replit_integrations/auth/sessionWatch";

beforeEach(() => { vi.useFakeTimers(); query.mockReset(); query.mockResolvedValue({ results: [{ id: "s" }] }); });
afterEach(() => { vi.useRealTimers(); });

it("closes an open terminal soon after its session is revoked, and only once", async () => {
  const disconnect = vi.fn();
  disconnectWhenSignedOut({ request: { user: { sid: "s" } }, disconnect, on: vi.fn() });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(disconnect).not.toHaveBeenCalled();
  query.mockResolvedValue({ results: [] });
  await vi.advanceTimersByTimeAsync(30_000);
  expect(disconnect).toHaveBeenCalledTimes(1);
});
it("rides out a brief outage but not a lasting one", async () => {
  const ended = vi.fn();
  watchSession("s", ended);
  query.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(ended).not.toHaveBeenCalled();
  query.mockRejectedValue(new Error("down"));
  await vi.advanceTimersByTimeAsync(30_000);
  expect(ended).toHaveBeenCalledTimes(1);
});
it("stops checking once the connection closes", async () => {
  watchSession("s", vi.fn())();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(query).not.toHaveBeenCalled();
});
