import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  renderSafeInlineMarkdown,
  ReplyFeedbackButtons,
  resolveProjectRequest,
  sanitizeHref,
} from "./chat-markdown-inline";

afterEach(() => vi.unstubAllGlobals());

describe("chat-markdown-inline", () => {
  it("sanitizes safe links and blocks javascript: and data: URIs", () => {
    expect(sanitizeHref("https://afroaigroup.com/docs")).toBe("https://afroaigroup.com/docs");
    expect(sanitizeHref("/dashboard/auth")).toBe("/dashboard/auth");
    expect(sanitizeHref("//evil.test/phish")).toBeNull();
    expect(sanitizeHref("javascript:alert(1)")).toBeNull();
    expect(sanitizeHref("data:text/html,<script>alert(1)</script>")).toBeNull();
  });

  it("renders clickable markdown links, raw https URLs, bold, italic, and code safely", () => {
    render(
      <div>
        {renderSafeInlineMarkdown(
          "Check [Afro AI Docs](https://afroaigroup.com/docs) or https://github.com/octocat/hello-world, run `npm test`, and avoid [bad](javascript:alert(1)).",
        )}
      </div>,
    );
    const docsLink = screen.getByRole("link", { name: "Afro AI Docs" });
    expect(docsLink).toHaveAttribute("href", "https://afroaigroup.com/docs");
    expect(docsLink).toHaveAttribute("target", "_blank");
    const rawLink = screen.getByRole("link", { name: "https://github.com/octocat/hello-world" });
    expect(rawLink).toHaveAttribute("href", "https://github.com/octocat/hello-world");
    expect(screen.getByText("npm test").tagName).toBe("CODE");
    expect(screen.queryByRole("link", { name: "bad" })).not.toBeInTheDocument();
  });

  it("routes general repo questions cleanly when projectMode is on with no file open, and blocks explicit single-file edits", () => {
    expect(resolveProjectRequest(true, undefined, "can you read its readme files so that you know")).toEqual({
      allowed: true,
      projectMode: false,
    });
    expect(resolveProjectRequest(true, undefined, "Please edit this file to fix the button")).toMatchObject({
      allowed: false,
      projectMode: true,
    });
    expect(resolveProjectRequest(true, "src/App.tsx", "Edit this file")).toEqual({
      allowed: true,
      projectMode: true,
      selectedFilePath: "src/App.tsx",
    });
  });

  it("submits thumbs up and thumbs down feedback with optional reason", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    render(<ReplyFeedbackButtons conversationId={42} messageId={7} />);
    fireEvent.click(screen.getByRole("button", { name: "Not helpful reply" }));
    fireEvent.change(screen.getByLabelText("Feedback reason"), { target: { value: "Missed README" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      "/api/conversations/42/feedback",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ rating: "down", messageId: 7, reason: "Missed README" }),
      }),
    ));
    expect(await screen.findByText("Thanks for the feedback.")).toBeInTheDocument();
  });
});
