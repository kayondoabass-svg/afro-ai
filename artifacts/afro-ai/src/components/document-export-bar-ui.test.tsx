import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentExportBar } from "./document-export-bar";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("document preview and export UX", () => {
  const content = "# Weekly Budget\n\n| Item | Amount |\n| --- | --- |\n| Transport | 20 |";

  it("opens a safe preview and returns directly to chat", () => {
    render(<DocumentExportBar content={content} label="Weekly Budget" />);

    fireEvent.click(screen.getByTestId("button-document-preview"));
    const preview = screen.getByTestId("iframe-document-preview");
    expect(preview).toHaveAttribute("sandbox", "");
    expect(preview).toHaveAttribute("srcdoc", expect.stringContaining("<h1>Weekly Budget</h1>"));
    expect(screen.getByTestId("button-document-back")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("button-document-back"));
    expect(screen.queryByTestId("iframe-document-preview")).not.toBeInTheDocument();
    expect(screen.getByTestId("document-export-bar")).toBeInTheDocument();
  });

  it("uses a hidden same-page print frame instead of opening a new tab", () => {
    const originalUrl = window.location.href;
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    render(<DocumentExportBar content={content} label="Weekly Budget" />);

    fireEvent.click(screen.getByTestId("button-export-pdf"));

    const printFrame = document.querySelector<HTMLIFrameElement>('iframe[title="Print document"]');
    expect(printFrame).not.toBeNull();
    expect(printFrame?.srcdoc).toContain("<h1>Weekly Budget</h1>");
    expect(printFrame?.style.left).toBe("-10000px");
    expect(openSpy).not.toHaveBeenCalled();
    expect(window.location.href).toBe(originalUrl);
  });

  it("uses the iPhone share sheet instead of a download link", () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { userAgent: "iPhone", platform: "iPhone", maxTouchPoints: 5, share });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click");
    render(<DocumentExportBar content={content} label="Weekly Budget" />);

    fireEvent.click(screen.getByTestId("button-export-word"));

    expect(share).toHaveBeenCalledWith({ files: [expect.objectContaining({ name: "weekly-budget.doc" })] });
    expect(click).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
