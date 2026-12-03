import { render, screen, fireEvent } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import TemplatesPage from "@/pages/templates";
import { starters } from "@shared/site-harness/catalog";
const { navigate } = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => ["/templates", navigate],
  Link: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("@/hooks/use-language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }));

const byTitle = new Map<string, string>(starters.map(s => [s.title, s.id]));

it("every template button opens its own starter in the manual template builder", () => {
  render(<TemplatesPage />);
  const buttons = screen.getAllByTestId(/^button-use-template-/);
  expect(buttons).toHaveLength(21);
  const seen = new Set<string>();
  for (const button of buttons) {
    navigate.mockClear();
    const slug = button.getAttribute("data-testid")!.replace("button-use-template-", "");
    const title = screen.getByTestId(`text-template-title-${slug}`).textContent!;
    fireEvent.click(button);
    expect(navigate).toHaveBeenCalledTimes(1);
    const url = new URL(navigate.mock.calls[0][0], "https://example.com");
    expect(url.pathname).toBe("/template-builder");
    expect(url.searchParams.get("starter")).toBe(byTitle.get(title));
    expect([...url.searchParams.keys()]).toEqual(["starter"]);
    seen.add(url.searchParams.get("starter")!);
  }
  expect(seen.size).toBe(21);
});

it("cards do not navigate on their own; only explicit buttons open a starter", () => {
  render(<TemplatesPage />);
  for (const card of screen.getAllByTestId(/^card-template-/)) {
    navigate.mockClear();
    fireEvent.click(card);
    expect(navigate).not.toHaveBeenCalled();
  }
});
