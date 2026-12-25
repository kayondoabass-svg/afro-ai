import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import VerifyEmailPage, { verificationRedirect } from "@/pages/verify-email";

const mocks = vi.hoisted(() => ({ user: { email: "test@example.com", emailVerified: null } as any, logout: vi.fn() }));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: mocks.user, logout: mocks.logout }) }));
beforeEach(() => {
  window.history.replaceState({}, "", "/verify-email");
  mocks.user = { email: "test@example.com", emailVerified: null };
});
it("forwards old email links to the backend without dropping or corrupting the token", () => {
  expect(verificationRedirect("?token=abc%2Bdef%2Fghi")).toBe("/api/auth/verify-email?token=abc%2Bdef%2Fghi");
  expect(verificationRedirect("?status=ok")).toBeNull();
});
it("shows a required verification screen, not an account bypass", async () => {
  render(<VerifyEmailPage />);
  expect(await screen.findByText("Verify your email first")).toBeInTheDocument();
  expect(screen.queryByText("Open my account")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Sign out"));
  expect(mocks.logout).toHaveBeenCalled();
});
it("resends only on a click and disables repeated sends", async () => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) } as Response);
  render(<VerifyEmailPage />);
  const sends = () => fetchMock.mock.calls.filter(call => call[0] === "/api/auth/send-verification");
  expect(sends()).toHaveLength(0);
  fireEvent.click(screen.getByTestId("button-resend-verify"));
  await waitFor(() => expect(screen.getByTestId("button-resend-verify")).toHaveTextContent("Resend in 60s"));
  expect(await screen.findByText(/email service accepted the request/i)).toBeInTheDocument();
  expect(screen.queryByText(/verification email sent/i)).not.toBeInTheDocument();
  expect(screen.getByTestId("button-resend-verify")).toBeDisabled();
  expect(sends()).toHaveLength(1);
  fetchMock.mockRestore();
});

it.each([
  ["bounced", /sent the email back/i],
  ["none", /No verification email has been sent yet/i],
])("says what really happened to the email: %s", async (state, wording) => {
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, status: 200, json: async () => ({ email: "test@example.com", state, retryAfterSec: 0 }) } as Response);
  render(<VerifyEmailPage />);
  expect(await screen.findByText(wording)).toBeInTheDocument();
  expect(screen.getByText("test@example.com")).toBeInTheDocument();
  fetchMock.mockRestore();
});
it("shows a sign-in recovery action when the visitor has no session", () => {
  mocks.user = null;
  render(<VerifyEmailPage />);
  expect(screen.getByText("Sign in to request a new link")).toBeInTheDocument();
});
it("asks a signed-out visitor to sign in, then returns to the same link", () => {
  mocks.user = null;
  window.history.replaceState({}, "", "/verify-email?status=signin&link=abc");
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, search: "?status=signin&link=abc", pathname: "/verify-email", assign });
  render(<VerifyEmailPage />);
  fireEvent.click(screen.getByTestId("button-signin-confirm"));
  expect(sessionStorage.getItem("after_login_redirect")).toBe("/verify-email?token=abc");
  expect(assign).toHaveBeenCalledWith("/login");
  vi.unstubAllGlobals();
});

it("does not send a confirmed person back to the link after Google or GitHub sign-in", () => {
  sessionStorage.setItem("after_login_redirect", "/verify-email?token=abc");
  vi.stubGlobal("location", { ...window.location, search: "?token=abc", pathname: "/verify-email", replace: vi.fn() });
  render(<VerifyEmailPage />);
  expect(sessionStorage.getItem("after_login_redirect")).toBeNull();
  vi.unstubAllGlobals();
});
