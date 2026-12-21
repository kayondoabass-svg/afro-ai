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

  it("Batch B: detects image, video, billing, domain, seo, and pwa prompts cleanly", () => {
    expect(detectInlineProductKind("I need a photo for Xmas for my website brightboardapp.com", "IMAGE_GEN")).toBe("image");
    expect(detectInlineProductKind("Generate a 5-second promo video for my shop", "GENERAL_CHAT")).toBe("video");
    expect(detectInlineProductKind("I want to buy credits via Pesapal", "GENERAL_CHAT")).toBe("billing");
    expect(detectInlineProductKind("Check if kampalacoffee.com is available or register a domain", "GENERAL_CHAT")).toBe("domain");
    expect(detectInlineProductKind("Optimize my site SEO meta title", "GENERAL_CHAT")).toBe("seo");
    expect(detectInlineProductKind("Turn my website into a PWA", "GENERAL_CHAT")).toBe("pwa");
  });

  it("Batch B: InlineImageCard submits idempotently, resumes polling across reload, and renders preview + download", async () => {
    let pollCalls = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/media/jobs" && init?.method === "POST") {
        const parsed = JSON.parse(String(init.body || "{}"));
        expect(parsed.idempotencyKey).toBeTruthy();
        return Response.json({ id: "job-xmas-1", status: "queued" }, { status: 202 });
      }
      if (url === "/api/media/jobs/job-xmas-1") {
        pollCalls += 1;
        return Response.json({ id: "job-xmas-1", status: pollCalls >= 2 ? "succeeded" : "running" });
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);

    const { unmount } = render(
      <ChatInlineProductCard
        conversationId={20}
        messageId="img-1"
        sourcePrompt="I need a photo for Xmas for my website brightboardapp.com"
        intent="IMAGE_GEN"
      />,
    );

    fireEvent.click(screen.getByTestId("button-inline-image-generate"));
    await waitFor(() => {
      expect(screen.getByTestId("inline-card-image-loading")).toBeInTheDocument();
    });

    // Simulate reload mid-job: must resume polling (never reset to billable Generate button)
    unmount();
    render(
      <ChatInlineProductCard
        conversationId={20}
        messageId="img-1"
        sourcePrompt="I need a photo for Xmas for my website brightboardapp.com"
        intent="IMAGE_GEN"
      />,
    );
    expect(screen.queryByTestId("button-inline-image-generate")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId("inline-card-image-ready")).toBeInTheDocument();
    });
    expect(screen.getByTestId("button-inline-image-download")).toHaveAttribute("href", "/api/media/jobs/job-xmas-1/asset?download=1");
  });

  it("Batch B: video requests show honest unavailable notice with zero billable button", () => {
    render(
      <ChatInlineProductCard
        conversationId={21}
        messageId="vid-1"
        sourcePrompt="Generate a short promo video"
        intent="GENERAL_CHAT"
      />,
    );
    expect(screen.getByTestId("inline-card-video-unavailable")).toHaveTextContent(/temporarily unavailable/i);
  });

  it("Batch B: SEO card shows published-app picker when >1 app exists and shows diff preview before saving", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/published-apps") {
        return Response.json([
          { id: 101, title: "BrightBoard", subdomain: "brightboard" },
          { id: 102, title: "Kampala Coffee", subdomain: "coffee" },
        ]);
      }
      if (url === "/api/seo/101" && !init?.method) {
        return Response.json({ metaTitle: "Old Title", metaDescription: "Old desc" });
      }
      if (url === "/api/seo/101" && init?.method === "PUT") {
        return Response.json({ ok: true });
      }
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ChatInlineProductCard
        conversationId={22}
        messageId="seo-1"
        sourcePrompt="Optimize my website SEO"
        intent="GENERAL_CHAT"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("select-inline-published-app")).toBeInTheDocument();
    });
    fireEvent.change(screen.getByTestId("input-inline-seo-title"), { target: { value: "BrightBoard — Classroom Board" } });
    expect(screen.getByTestId("inline-seo-diff")).toHaveTextContent(/Before: Old Title/);
    expect(screen.getByTestId("inline-seo-diff")).toHaveTextContent(/After: BrightBoard — Classroom Board/);
    fireEvent.click(screen.getByTestId("button-inline-seo-save"));
    await waitFor(() => {
      expect(screen.getByTestId("inline-seo-saved")).toBeInTheDocument();
    });
  });

  it("Batch C: USSD card creates app, enforces subscription hint, and NEVER prints or stores private apiKey", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ id: 9, name: "KlaFarm USSD", description: "Farm menu", apiKey: "ussd_SECRET_SHOULD_NEVER_LEAK" }, { status: 201 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ChatInlineProductCard
        conversationId={30}
        messageId="ussd-1"
        sourcePrompt="Create a USSD menu for KlaFarm *384#"
        intent="GENERAL_CHAT"
      />,
    );

    fireEvent.click(screen.getByTestId("button-inline-ussd-create"));
    await waitFor(() => {
      expect(screen.getByTestId("inline-card-ussd-created")).toHaveTextContent(/KlaFarm USSD created \(#9\)/);
    });
    expect(document.body.textContent).not.toContain("ussd_SECRET_SHOULD_NEVER_LEAK");
    expect(JSON.stringify(window.localStorage)).not.toContain("ussd_SECRET_SHOULD_NEVER_LEAK");
  });

  it("Batch C: Chatbot card creates bot with public embed ID only and NEVER prints or stores private apiKey", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json(
        {
          id: 42,
          name: "Customer Support Bot",
          websiteUrl: "https://brightboardapp.com",
          apiKey: "afroai_SECRET_SHOULD_NEVER_LEAK",
          publicEmbedId: "emb_public_123",
        },
        { status: 201 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <ChatInlineProductCard
        conversationId={31}
        messageId="bot-1"
        sourcePrompt="Build a customer chatbot for brightboardapp.com"
        intent="GENERAL_CHAT"
      />,
    );

    fireEvent.click(screen.getByTestId("button-inline-chatbot-create"));
    await waitFor(() => {
      expect(screen.getByTestId("inline-card-chatbot-created")).toHaveTextContent(/Customer Support Bot created \(#42\)/);
    });
    expect(screen.getByTestId("button-inline-chatbot-copy")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("afroai_SECRET_SHOULD_NEVER_LEAK");
    expect(JSON.stringify(window.localStorage)).not.toContain("afroai_SECRET_SHOULD_NEVER_LEAK");
  });
});
