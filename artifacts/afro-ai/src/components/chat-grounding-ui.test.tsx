// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  ChatSourcePills,
  ScrollToBottomButton,
  WorkspaceQuickChips,
  getWorkspaceQuickChips,
  parseGroundedSourcesEvent,
} from "./chat-grounding-ui";

describe("chat-grounding-ui (Task #195)", () => {
  it("parses display-only sources SSE events, shortens platform titles, and caps at 2 labels", () => {
    expect(parseGroundedSourcesEvent({ type: "other" })).toBeNull();
    expect(parseGroundedSourcesEvent({ type: "sources", sources: [] })).toBeNull();
    const parsed = parseGroundedSourcesEvent({
      type: "sources",
      sources: [
        { label: "README.md", kind: "workspace" },
        { label: "readme.md", kind: "workspace" },
        { label: "Afro AI FAQ — Pricing & Payments", kind: "platform_public" },
        { label: "Afro AI Media Studio & Security Guidelines", kind: "platform_public" },
      ],
    });
    expect(parsed).toEqual([
      { label: "README.md", kind: "workspace" },
      { label: "FAQ · Pricing & Payments", kind: "platform_public" },
    ]);
  });

  it("renders compact From: source pills only when sources exist", () => {
    const { rerender } = render(<ChatSourcePills sources={[]} />);
    expect(screen.queryByTestId("chat-source-pills")).toBeNull();

    rerender(
      <ChatSourcePills
        sources={[
          { label: "README.md", kind: "workspace" },
          { label: "Pricing FAQ", kind: "platform_public" },
        ]}
      />,
    );
    expect(screen.getAllByTestId("chat-source-pill")).toHaveLength(2);
    expect(screen.getByText("From: README.md")).toBeTruthy();
    expect(screen.getByText("From: Pricing FAQ")).toBeTruthy();
  });

  it("shows and triggers the floating scroll-to-bottom button", () => {
    const onClick = vi.fn();
    const { rerender } = render(<ScrollToBottomButton visible={false} onClick={onClick} />);
    expect(screen.queryByTestId("button-scroll-to-bottom")).toBeNull();

    rerender(<ScrollToBottomButton visible={true} onClick={onClick} />);
    fireEvent.click(screen.getByTestId("button-scroll-to-bottom"));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("shows concise workspace-aware quick chips when workspace files exist", () => {
    const chipsWithFiles = getWorkspaceQuickChips(true);
    expect(chipsWithFiles.map((c) => c.label)).toEqual([
      "Summarize",
      "Security",
      "Mobile UX",
    ]);

    const onSelect = vi.fn();
    render(<WorkspaceQuickChips hasWorkspaceFiles={true} onSelect={onSelect} />);
    fireEvent.click(screen.getByTestId("quick-chip-summarize-app"));
    expect(onSelect).toHaveBeenCalledWith(expect.stringContaining("README"));
  });
});
