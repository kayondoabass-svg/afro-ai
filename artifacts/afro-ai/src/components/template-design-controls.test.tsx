// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TemplateDesignControls } from "./template-design-controls";
import { createSite, createStarter, type SiteManifest } from "@shared/site-harness/catalog";
import { designPresets } from "@shared/site-harness/designs";

afterEach(cleanup);
describe("Local design controls", () => {
  it("does not change a legacy document on render", () => {
    const change = vi.fn();
    render(<TemplateDesignControls manifest={createSite("business", "Customer")} onChange={change} />);
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByTestId("text-design-status").textContent).toContain("Original layout");
    expect(screen.getByLabelText("Introduction")).toHaveProperty("value", "");
  });
  it.each(designPresets)("applies $label without touching content, form, photos or section order", preset => {
    const change = vi.fn();
    const m = { ...createStarter("restaurant", "Customer"), accent: "#aabbcc", formId: 17 };
    render(<TemplateDesignControls manifest={m} onChange={change} />);
    fireEvent.click(screen.getByTestId(`button-design-${preset.id}`));
    const patch = change.mock.calls[0][0];
    expect(patch).toEqual({ ...preset.settings, accent: undefined });
    expect(patch).not.toHaveProperty("features");
    expect(patch).not.toHaveProperty("formId");
    expect(patch).not.toHaveProperty("images");
    expect(patch).not.toHaveProperty("sections");
  });
  it("offers descriptive, labelled controls and keeps manual combinations selected", () => {
    function Example() {
      const [m, setM] = useState<SiteManifest>(createSite("business", "Customer"));
      return <TemplateDesignControls manifest={m} onChange={patch => setM(prev => ({ ...prev, ...patch }))} />;
    }
    render(<Example />);
    fireEvent.click(screen.getByTestId("button-design-bold-studio"));
    expect(screen.getByTestId("button-design-bold-studio").getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(screen.getByLabelText("Introduction"), { target: { value: "split" } });
    expect(screen.getByTestId("text-design-status").textContent).toBe("Custom combination.");
    expect(screen.getByTestId("button-design-bold-studio").getAttribute("aria-pressed")).toBe("false");
    for (const label of ["Visual style", "Introduction", "Highlights", "Gallery", "Contact", "Footer"]) {
      expect(screen.getByLabelText(label).tagName).toBe("SELECT");
    }
  });
  it("recognizes a new feature-only layout on an old site", () => {
    render(<TemplateDesignControls manifest={{ ...createSite("business", "Customer"), featureLayout: "bento" }} onChange={vi.fn()} />);
    expect(screen.getByTestId("text-design-status").textContent).not.toContain("Original layout");
  });
});
