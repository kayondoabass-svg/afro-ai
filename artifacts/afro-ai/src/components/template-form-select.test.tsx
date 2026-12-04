// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TemplateFormSelect } from "./template-form-select";

let request: ReturnType<typeof vi.fn>;
beforeEach(() => {
  request = vi.fn(async () => new Response("[]", { headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", request);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(userKey = "owner-a", value?: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onChange = vi.fn();
  const ui = (owner: string) => (
    <QueryClientProvider client={client}>
      <TemplateFormSelect userKey={owner} value={value} onChange={onChange} />
    </QueryClientProvider>
  );
  const view = render(ui(userKey));
  return { onChange, changeOwner: (owner: string) => view.rerender(ui(owner)) };
}

it("offers active owned forms by name, while only sending the selected numeric id", async () => {
  request.mockResolvedValue(new Response(JSON.stringify([
    { id: 7, name: "Customer enquiries", isActive: true },
    { id: 8, name: "Paused bookings", isActive: false },
  ])));
  const { onChange } = mount();
  const select = await screen.findByRole("combobox", { name: "Contact form" });
  expect(screen.getByRole("option", { name: "Customer enquiries" })).toBeTruthy();
  expect(screen.queryByRole("option", { name: "Paused bookings" })).toBeNull();
  fireEvent.change(select, { target: { value: "7" } });
  expect(onChange).toHaveBeenLastCalledWith(7);
  fireEvent.change(select, { target: { value: "" } });
  expect(onChange).toHaveBeenLastCalledWith(undefined);
  expect(request).toHaveBeenCalledWith("/api/forms", { credentials: "include" });
});

it("does not fetch forms before sign-in", () => {
  mount("");
  expect(screen.getByTestId("text-forms-signin")).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});

it("shows an actionable empty state without changing the draft", async () => {
  const { onChange } = mount();
  await screen.findByTestId("empty-forms");
  expect(screen.getByTestId("link-create-form").getAttribute("href")).toBe("/forms");
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps a missing or paused existing form selected until the user changes it", async () => {
  const { onChange } = mount("owner-a", 99);
  const select = await screen.findByRole("combobox", { name: "Contact form" }) as HTMLSelectElement;
  expect(select.value).toBe("99");
  expect(screen.getByTestId("text-form-unavailable")).toBeTruthy();
  expect(onChange).not.toHaveBeenCalled();
});

it("keeps the selection on fetch failure and allows retry", async () => {
  request.mockRejectedValueOnce(new Error("Disconnected"));
  const { onChange } = mount("owner-a", 99);
  await screen.findByTestId("error-forms");
  request.mockResolvedValueOnce(new Response(JSON.stringify([{ id: 99, name: "Recovered form", isActive: true }])));
  fireEvent.click(screen.getByTestId("button-retry-forms"));
  await screen.findByRole("option", { name: "Recovered form" });
  expect(onChange).not.toHaveBeenCalled();
});

it("does not reuse another account's cached form list", async () => {
  request.mockResolvedValueOnce(new Response(JSON.stringify([{ id: 7, name: "Private A", isActive: true }])));
  const { changeOwner } = mount();
  await screen.findByRole("option", { name: "Private A" });
  request.mockImplementation(() => new Promise(() => {}));
  changeOwner("owner-b");
  await waitFor(() => expect(screen.queryByRole("option", { name: "Private A" })).toBeNull());
  expect(screen.getByTestId("skeleton-forms")).toBeTruthy();
});

it("reports a malformed response as an error instead of saying there are no forms", async () => {
  request.mockResolvedValueOnce(new Response(JSON.stringify({ error: "Unexpected response" })));
  mount();
  await screen.findByTestId("error-forms");
  expect(screen.queryByTestId("empty-forms")).toBeNull();
});
