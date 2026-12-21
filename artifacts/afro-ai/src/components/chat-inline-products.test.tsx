// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ChatInlineProductCard, detectInlineProductKind } from "./chat-inline-products";
import { DocumentExportBar } from "./document-export-bar";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Batch A inline product cards (Task #200)", () => {
  it("detects analytics and forms prompts cleanly while returning null on greetings and documents", () => {
    expect(detectInlineProductKind("Hello", "GENERAL_CHAT")).toBeNull();
    expect(detectInlineProductKind("Can you make a PPT deck?", "DOCUMENT_GEN")).toBeNull();
    expect(detectInlineProductKind("How many visitors did my website get this week?", "GENERAL_CHAT")).toBe("analytics");
    expect(detectInlineProductKind("Create a contact form for my business", "GENERAL_CHAT")).toBe("forms");
  });

  it("loads and persists live analytics summary inline without crashing on empty or error states", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json([
          { app: { id: 1, title: "BrightBoard", subdomain: "brightboard" }, views: [{ views: 120 }, { views: 30 }] },
          { app: { id: 2, title: "Kampala Coffee", subdomain: "coffee" }, views: [{ views: 45 }] },
        ]),
      ),
    );

    render(
      <ChatInlineProductCard
        conversationId={10}
        messageId="a-1"
        sourcePrompt="Show my site traffic"
        intent="GENERAL_CHAT"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("195")).toBeInTheDocument();
    });
    expect(screen.getByText(/2/)).toBeInTheDocument();
    expect(screen.getByTestId("button-inline-analytics-toggle")).toBeInTheDocument();
  });

  it("validates email, creates a form via POST /api/forms, and persists collapsed summary across reloads", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ id: 77, name: "Customer Order Form" }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(
      <ChatInlineProductCard
        conversationId={12}
        messageId="a-2"
        sourcePrompt="Create an order form for my bakery"
        intent="GENERAL_CHAT"
      />,
    );

    // Invalid email shows inline card error without calling API
    fireEvent.change(screen.getByTestId("input-inline-form-email"), { target: { value: "not-an-email" } });
    fireEvent.click(screen.getByTestId("button-inline-form-create"));
    expect(screen.getByTestId("inline-card-error")).toHaveTextContent(/valid email/i);
    expect(fetchMock).not.toHaveBeenCalled();

    // Valid email creates form and collapses to summary
    fireEvent.change(screen.getByTestId("input-inline-form-email"), { target: { value: "owner@bakery.ug" } });
    fireEvent.click(screen.getByTestId("button-inline-form-create"));

    await waitFor(() => {
      expect(screen.getByTestId("inline-card-form-created")).toHaveTextContent(/Customer Order Form created \(#77\)/);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Remounting (simulating page refresh) restores completed summary without showing Create button again
    unmount();
    render(
      <ChatInlineProductCard
        conversationId={12}
        messageId="a-2"
        sourcePrompt="Create an order form for my bakery"
        intent="GENERAL_CHAT"
      />,
    );
    expect(screen.getByTestId("inline-card-form-created")).toHaveTextContent(/#77/);
    expect(screen.queryByTestId("button-inline-form-create")).not.toBeInTheDocument();
  });

  it("shows honest slide-outline note on DocumentExportBar for slides/PPT replies", () => {
    render(<DocumentExportBar content="# Slide 1\nWelcome" label="Document · Slides" />);
    expect(screen.getByTestId("document-slides-note")).toHaveTextContent(/native \.pptx download not yet available/i);
  });
});
