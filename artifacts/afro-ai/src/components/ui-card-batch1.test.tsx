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
import { extractCraftedImagePrompt, InlineVideoUnavailableCard } from "./chat-inline-batch-b";
import { InlineGameTurn } from "./inline-game-turn";
import { detectInlineProductKind } from "./chat-inline-products";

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

  it("renders strictly sandboxed InlineGameTurn with CSP and keeps website-embedded games in builder lane", () => {
    expect(detectInlineProductKind("Build me a snake game")).toBe("game");
    expect(detectInlineProductKind("Add a game to my website")).toBeNull();

    const gameReply = "Here is your game!\n```html\n<!DOCTYPE html><html><head><title>Neon Snake</title></head><body><canvas id='c'></canvas></body></html>\n```";
    render(<InlineGameTurn sourcePrompt="Build me a snake game" assistantContent={gameReply} />);
    const iframe = screen.getByTestId("iframe-inline-game");
    expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
    expect(iframe.getAttribute("srcdoc")).toContain("Content-Security-Policy");
    expect(screen.getByTestId("inline-card-game")).toHaveTextContent("Neon Snake");

    // Fullscreen modal opens and closes cleanly
    fireEvent.click(screen.getByTestId("button-inline-game-fullscreen"));
    expect(screen.getByTestId("modal-inline-game-fullscreen")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("modal-inline-game-fullscreen")).not.toBeInTheDocument();
  });

  it("renders honest Video unavailable card with prompt copy button", () => {
    render(
      <InlineVideoUnavailableCard
        sourcePrompt="Make a promo video for BrightBoard"
        assistantContent="Video generation is paused.\n> Cinematic 5-second pan across an African classroom using BrightBoard"
      />,
    );
    expect(screen.getByTestId("inline-card-video-unavailable")).toHaveTextContent(/temporarily unavailable/i);
    expect(screen.getByTestId("button-inline-video-copy-prompt")).toBeInTheDocument();
  });
});
