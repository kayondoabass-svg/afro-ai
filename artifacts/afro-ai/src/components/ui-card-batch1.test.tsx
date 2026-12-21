// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  hardenGameHtml,
  isStandaloneGameRequest,
  parseCsvRows,
  sanitizeCsvText,
} from "@shared/ui-card";
import { InlineMediaTurn } from "./inline-media-turn";
import { extractCraftedImagePrompt } from "./chat-inline-batch-b";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Task #201 Batch 1 & security guardrails", () => {
  it("parses quoted CSV commas cleanly and neutralizes spreadsheet formula prefixes", () => {
    const raw = 'City,Revenue,Note\n"Kampala, Uganda",=SUM(A1:A5),+100\n"Nairobi, Kenya",500,-cmd';
    const rows = parseCsvRows(raw);
    expect(rows[1][0]).toBe("Kampala, Uganda");
    const sanitized = sanitizeCsvText(raw);
    expect(sanitized).toContain('"Kampala, Uganda"');
    expect(sanitized).toContain("'=SUM(A1:A5)");
    expect(sanitized).toContain("'+100");
    expect(sanitized).toContain("'-cmd");
  });

  it("distinguishes standalone games from website-embedded game requests and injects strict CSP", () => {
    expect(isStandaloneGameRequest("Build me a snake game")).toBe(true);
    expect(isStandaloneGameRequest("Add a game to my website")).toBe(false);
    expect(isStandaloneGameRequest("Add a quiz game on my landing page")).toBe(false);
    const hardened = hardenGameHtml("<html><head><title>Snake</title></head><body><canvas></canvas></body></html>");
    expect(hardened).toContain("Content-Security-Policy");
    expect(hardened).toContain("default-src 'none'");
  });

  it("unifies the assistant's crafted blockquote prompt with InlineImageCard", () => {
    const assistantText = "Sure! Here is your scene:\n**Prompt:**\n> A bright East African Christmas classroom with BrightBoard interactive display";
    expect(extractCraftedImagePrompt(assistantText, "I need a photo about Xmas")).toBe(
      "A bright East African Christmas classroom with BrightBoard interactive display",
    );
  });

  it("renders calm 72h expired state in InlineMediaTurn and supports idempotent Edit chaining", async () => {
    const onEditCreated = vi.fn();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/media/jobs/job-old") {
        return Response.json({ id: "job-old", status: "expired" });
      }
      if (url === "/api/media/jobs/job-live/edit" && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        expect(body.idempotencyKey).toBeTruthy();
        expect(body.conversationId).toBe(55);
        return Response.json({ id: "job-edited-2", status: "queued", aspectRatio: "16:9" }, { status: 202 });
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<InlineMediaTurn jobId="job-old" initialStatus="queued" />);
    await waitFor(() => {
      expect(screen.getByTestId("inline-card-image-expired")).toHaveTextContent(/expired after 72 hours/i);
    });

    cleanup();
    render(
      <InlineMediaTurn
        jobId="job-live"
        conversationId={55}
        initialStatus="succeeded"
        onEditCreated={onEditCreated}
      />,
    );
    expect(screen.getByTestId("button-inline-image-download")).toHaveAttribute(
      "href",
      "/api/media/jobs/job-live/asset?download=1",
    );
    fireEvent.click(screen.getByTestId("button-inline-image-edit-toggle"));
    fireEvent.change(screen.getByTestId("input-inline-image-edit"), { target: { value: "Add warm fairy lights" } });
    fireEvent.click(screen.getByTestId("button-inline-image-edit-submit"));
    await waitFor(() => {
      expect(onEditCreated).toHaveBeenCalledWith({
        jobId: "job-edited-2",
        aspectRatio: "16:9",
        prompt: "Add warm fairy lights",
      });
    });
  });
});
