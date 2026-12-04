// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { Router } from "wouter";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStarter } from "@shared/site-harness/catalog";
import { readDraft, writeDraft, ownerKey } from "@/lib/template-draft-storage";
import { workspaceTranslationsEn } from "@/lib/workspace-translations";

// ---------- isolated fixtures (no app auth is bypassed: useAuth itself is the mocked boundary) ----------
const auth = vi.hoisted(() => ({ user: null as null | { id: string } }));
const api = vi.hoisted(() => ({
  create: vi.fn(), save: vi.fn(), get: vi.fn(), list: vi.fn(async () => []), propose: vi.fn(),
}));
vi.mock("@/hooks/use-auth", () => ({ useAuth: () => ({ user: auth.user, isLoading: false }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/components/template-command-bar", () => ({ TemplateCommandBar: () => null }));
vi.mock("@/hooks/use-language", () => ({
  useLanguage: () => ({
    language: "en", setLanguage: () => {},
    t: (k: string, p?: Record<string, string | number>) =>
      (workspaceTranslationsEn[k] ?? k).replace(/\{(\w+)\}/g, (_: string, n: string) => String(p?.[n] ?? "")),
  }),
}));
vi.mock("@workspace/api-client-react", () => ({
  getGetTemplateSiteQueryKey: (id: number) => [`/api/template-sites/${id}`],
  getListTemplateSitesQueryKey: () => ["/api/template-sites"],
  getExportTemplateSiteUrl: (id: number) => `/api/template-sites/${id}/export`,
  useGetTemplateSiteCatalog: () => ({ data: undefined }),
  useListTemplateSites: (o: { query: { enabled: boolean; queryKey: unknown[] } }) =>
    useQuery({ queryKey: o.query.queryKey, enabled: o.query.enabled, queryFn: () => api.list() }),
  useGetTemplateSite: (id: number, o: { query: { enabled: boolean; queryKey: unknown[] } }) =>
    useQuery({ queryKey: o.query.queryKey, enabled: o.query.enabled, queryFn: () => api.get(id) }),
  getTemplateSite: (id: number) => api.get(id),
  useCreateTemplateSite: () => ({ mutateAsync: api.create }),
  useSaveTemplateSite: () => ({ mutateAsync: api.save }),
  proposeTemplateEdit: api.propose,
}));

import TemplateBuilderPage from "./template-builder";

// ---------- test router with real search params ----------
function makeLocation(initial: string) {
  let current = initial;
  const subs = new Set<() => void>();
  const history: string[] = [initial];
  const navigate = (to: string, opts?: { replace?: boolean }) => {
    current = to;
    if (opts?.replace) history[history.length - 1] = to; else history.push(to);
    subs.forEach(f => f());
  };
  const sub = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
  const hook = () => [useSyncExternalStore(sub, () => current.split("?")[0]), navigate] as [string, typeof navigate];
  const searchHook = () => useSyncExternalStore(sub, () => current.split("?")[1] ?? "");
  return { hook, searchHook, navigate, history, get current() { return current; } };
}

const deferred = <T,>() => {
  let resolve!: (v: T) => void; let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const base = createStarter("restaurant", "Mama Kitchen");
const docOf = (id: number, name: string, revision: string) => ({
  conversationId: id, name, revision, manifestJson: JSON.stringify({ ...base, name }), images: [], publishedUrl: null,
});

function mount(path: string) {
  const loc = makeLocation(path);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = () => (
    <QueryClientProvider client={qc}>
      <Router hook={loc.hook} searchHook={loc.searchHook}><TemplateBuilderPage /></Router>
    </QueryClientProvider>
  );
  const view = render(ui());
  return { loc, qc, rerender: () => view.rerender(ui()) };
}
const nameInput = () => screen.getByTestId("input-name") as HTMLInputElement;
const typeName = (v: string) => fireEvent.change(nameInput(), { target: { value: v } });
const status = () => screen.getByTestId("status-save").getAttribute("data-status");

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  auth.user = { id: "u1" };
  Object.values(api).forEach(f => f.mockReset());
  api.list.mockResolvedValue([]);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([]), { headers: { "Content-Type": "application/json" } })));
  vi.spyOn(window, "confirm").mockReturnValue(true);
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("TemplateBuilderPage create", () => {
  it("sends ONE request with the full manifest and a stable importKey, and keeps edits made while it is in flight", async () => {
    const pending = deferred<ReturnType<typeof docOf>>();
    api.create.mockReturnValue(pending.promise);
    const { loc } = mount("/template-builder?starter=restaurant");
    await screen.findByTestId("input-name");
    typeName("Sent Name");
    fireEvent.click(screen.getByTestId("button-create-workspace"));
    typeName("Typed During Create");
    await act(async () => { pending.resolve(docOf(41, "Sent Name", "r1")); await pending.promise; });

    expect(api.create).toHaveBeenCalledTimes(1);
    const body = api.create.mock.calls[0][0].data;
    expect(Object.keys(body).sort()).toEqual(["importKey", "manifestJson", "name", "starterId", "template"]);
    const sent = JSON.parse(body.manifestJson);
    expect(sent).toMatchObject({ name: "Sent Name", starterId: "restaurant", sections: base.sections, palette: base.palette });
    expect(body.importKey).toMatch(/.{8,}/);
    await waitFor(() => expect(loc.current).toBe("/template-builder?site=41"));
    expect(nameInput().value).toBe("Typed During Create");
    expect(status()).toBe("unsaved");
  });

  it("Retry after a failed create reuses the same importKey", async () => {
    api.create.mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce(docOf(42, "Mama Kitchen", "r1"));
    mount("/template-builder?starter=restaurant");
    await screen.findByTestId("input-name");
    fireEvent.click(screen.getByTestId("button-create-workspace"));
    await screen.findByTestId("alert-save-error");
    expect(readDraft({ owner: ownerKey("u1"), site: "new" })?.manifest.starterId).toBe("restaurant");
    fireEvent.click(screen.getByTestId("button-retry-create"));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(api.create.mock.calls[1][0].data.importKey).toBe(api.create.mock.calls[0][0].data.importKey);
  });
});

describe("TemplateBuilderPage saved workspace", () => {
  it("keeps the latest draft when edits happen while a save is awaiting", async () => {
    api.get.mockResolvedValue(docOf(5, "Server Name", "r1"));
    const pending = deferred<ReturnType<typeof docOf>>();
    api.save.mockReturnValue(pending.promise);
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    typeName("First");
    fireEvent.click(screen.getByTestId("button-save"));
    expect(status()).toBe("saving");
    typeName("Second");
    await act(async () => { pending.resolve(docOf(5, "First", "r2")); await pending.promise; });
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0][0]).toMatchObject({ conversationId: 5, data: { expectedRevision: "r1" } });
    expect(nameInput().value).toBe("Second");
    expect(status()).toBe("unsaved");
  });

  it("failed save keeps the draft, shows Failed and stores it locally", async () => {
    api.get.mockResolvedValue(docOf(5, "Server Name", "r1"));
    api.save.mockRejectedValue(new Error("boom"));
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    typeName("Mine");
    fireEvent.click(screen.getByTestId("button-save"));
    await screen.findByTestId("alert-save-error");
    expect(status()).toBe("failed");
    expect(nameInput().value).toBe("Mine");
    await waitFor(() => expect(readDraft({ owner: ownerKey("u1"), site: 5 })?.manifest.name).toBe("Mine"));
  });

  it("reload offers recovery of unsaved edits but never auto-applies them", async () => {
    writeDraft({ owner: ownerKey("u1"), site: 5 }, { ...base, name: "Unsaved Local" }, { importKey: "0b1c2d3e-4f50-4a61-8b72-938a4b5c6d7e", baseRevision: "r1" });
    api.get.mockResolvedValue(docOf(5, "Server Name", "r1"));
    mount("/template-builder?site=5");
    await screen.findByTestId("alert-recovery");
    expect(nameInput().value).toBe("Server Name");
    expect(status()).toBe("saved");
    fireEvent.click(screen.getByTestId("button-restore-recovery"));
    expect(nameInput().value).toBe("Unsaved Local");
    expect(status()).toBe("unsaved");
  });

  it("conflict keeps local and server versions; explicit load or overwrite", async () => {
    api.get.mockResolvedValueOnce(docOf(5, "Server Name", "r1"));
    const err = Object.assign(new Error("stale"), { status: 409 });
    api.save.mockRejectedValueOnce(err).mockResolvedValueOnce(docOf(5, "Mine", "r3"));
    api.get.mockResolvedValue(docOf(5, "Other Tab", "r2"));
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    typeName("Mine");
    fireEvent.click(screen.getByTestId("button-save"));
    await screen.findByTestId("details-conflict");
    expect(status()).toBe("conflict");
    expect(nameInput().value).toBe("Mine");
    expect(screen.getByTestId("details-conflict").textContent).toContain("Other Tab");

    fireEvent.click(screen.getByTestId("button-overwrite"));
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2));
    expect(api.save.mock.calls[1][0].data.expectedRevision).toBe("r2");
    expect(JSON.parse(api.save.mock.calls[1][0].data.manifestJson).name).toBe("Mine");
    await waitFor(() => expect(status()).toBe("saved"));
  });

  it("conflict Load saved version replaces the draft only when chosen", async () => {
    api.get.mockResolvedValueOnce(docOf(5, "Server Name", "r1")).mockResolvedValue(docOf(5, "Other Tab", "r2"));
    api.save.mockRejectedValueOnce(Object.assign(new Error("stale"), { status: 409 }));
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    typeName("Mine");
    fireEvent.click(screen.getByTestId("button-save"));
    await screen.findByTestId("details-conflict");
    expect(nameInput().value).toBe("Mine");
    fireEvent.click(screen.getByTestId("button-load-latest"));
    await waitFor(() => expect(nameInput().value).toBe("Other Tab"));
    expect(status()).toBe("saved");
  });
});

describe("TemplateBuilderPage accounts", () => {
  it("anonymous draft persists immediately on sign-in click and is imported only explicitly", async () => {
    auth.user = null;
    const { rerender, loc } = mount("/template-builder?starter=restaurant");
    await screen.findByTestId("input-name");
    typeName("Anon Shop");
    fireEvent.click(screen.getByTestId("link-signin-save")); // within the 400ms debounce
    expect(readDraft({ owner: "anon", site: "new" })?.manifest.name).toBe("Anon Shop");
    expect(sessionStorage.getItem("after_login_redirect")).toBe("/template-builder");

    expect(loc.current).toBe("/login");
    // after sign-in the login page returns to after_login_redirect
    auth.user = { id: "u1" };
    act(() => loc.navigate("/template-builder"));
    rerender();
    await screen.findByTestId("alert-anon-import");
    expect(screen.queryByDisplayValue("Anon Shop")).toBeNull(); // not attached automatically
    const anonKey = readDraft({ owner: "anon", site: "new" })!.importKey;
    fireEvent.click(screen.getByTestId("button-import-anon"));
    expect(nameInput().value).toBe("Anon Shop");
    api.create.mockResolvedValue(docOf(77, "Anon Shop", "r1"));
    fireEvent.click(screen.getByTestId("button-create-workspace"));
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0][0].data.importKey).toBe(anonKey);
    await waitFor(() => expect(readDraft({ owner: "anon", site: "new" })).toBeNull());
  });

  it("account change never shows or stores the previous account's data", async () => {
    api.get.mockImplementation(async () => (auth.user?.id === "u1" ? docOf(5, "U1 Private", "r1") : new Promise(() => {})));
    const { rerender, loc, qc } = mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("U1 Private"));
    typeName("U1 Unsaved");

    auth.user = { id: "u2" };
    rerender();
    await waitFor(() => expect(loc.current).toBe("/template-builder"));
    expect(screen.queryByDisplayValue("U1 Private")).toBeNull();
    expect(screen.queryByDisplayValue("U1 Unsaved")).toBeNull();
    // u1's unsaved edit went to u1's own slot only
    expect(readDraft({ owner: ownerKey("u1"), site: 5 })?.manifest.name).toBe("U1 Unsaved");
    expect(readDraft({ owner: ownerKey("u2"), site: 5 })).toBeNull();
    expect(readDraft({ owner: ownerKey("u2"), site: "new" })).toBeNull();
    // previous owner's cached workspace is gone and not shared with u2's key
    expect(qc.getQueriesData({ queryKey: ["/api/template-sites/5"] }).filter(([, d]) => d)).toHaveLength(0);

    // Even if u2 opens the same id, u1's document is never used while u2's request is pending.
    act(() => loc.navigate("/template-builder?site=5"));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByDisplayValue("U1 Private")).toBeNull();
  });
});

describe("TemplateBuilderPage same-project AI assistance", () => {
  it("reviews suggestions before changing the draft and saves to the same conversation", async () => {
    api.get.mockResolvedValue(docOf(5, "Server Name", "r1"));
    const suggested = { ...base, name: "Server Name", headline: "A reviewed headline" };
    api.propose.mockResolvedValue({
      conversationId: 5, expectedRevision: "r1", manifestJson: JSON.stringify(suggested),
    });
    api.save.mockImplementation(async ({ data }) => ({
      ...docOf(5, "Server Name", "r2"), manifestJson: data.manifestJson,
    }));
    const { loc } = mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    fireEvent.change(screen.getByTestId("input-ai-instruction"), { target: { value: "Improve the headline" } });
    fireEvent.click(screen.getByTestId("button-ai-suggest"));
    await screen.findByTestId("panel-ai-review");
    expect((screen.getByTestId("input-headline") as HTMLInputElement).value).toBe(base.headline);
    expect(api.save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-ai-apply"));
    expect((screen.getByTestId("input-headline") as HTMLInputElement).value).toBe(suggested.headline);
    expect(status()).toBe("unsaved");
    fireEvent.click(screen.getByTestId("button-save"));
    await waitFor(() => expect(status()).toBe("saved"));
    expect(api.save.mock.calls[0][0]).toMatchObject({ conversationId: 5, data: { expectedRevision: "r1" } });
    expect(loc.current).toBe("/template-builder?site=5");
    expect(api.create).not.toHaveBeenCalled();
  });

  it("keeps manual editing and saving available when the AI provider has no credit", async () => {
    api.get.mockResolvedValue(docOf(5, "Server Name", "r1"));
    api.propose.mockRejectedValue(new Error("AI service is out of credit"));
    api.save.mockResolvedValue(docOf(5, "Manual work survives", "r2"));
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    fireEvent.change(screen.getByTestId("input-ai-instruction"), { target: { value: "Improve the design" } });
    fireEvent.click(screen.getByTestId("button-ai-suggest"));
    await screen.findByTestId("text-ai-error");
    expect(api.propose).toHaveBeenCalledTimes(1);
    typeName("Manual work survives");
    fireEvent.click(screen.getByTestId("button-save"));
    await waitFor(() => expect(status()).toBe("saved"));
    expect(api.propose).toHaveBeenCalledTimes(1);
  });

  it("rejects a suggestion if manual edits were made while it was loading", async () => {
    api.get.mockResolvedValue(docOf(5, "Server Name", "r1"));
    const pending = deferred<object>();
    api.propose.mockReturnValue(pending.promise);
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    fireEvent.change(screen.getByTestId("input-ai-instruction"), { target: { value: "Improve headline" } });
    fireEvent.click(screen.getByTestId("button-ai-suggest"));
    typeName("My newer draft");
    await act(async () => {
      pending.resolve({ conversationId: 5, expectedRevision: "r1", manifestJson: JSON.stringify({ ...base, name: "AI name" }) });
      await pending.promise;
    });
    await screen.findByTestId("text-ai-error");
    expect(nameInput().value).toBe("My newer draft");
    expect(screen.queryByTestId("panel-ai-review")).toBeNull();
  });
});

describe("TemplateBuilderPage publishing safeguards", () => {
  it("requires saving before publishing and never sends unsaved HTML", async () => {
    api.get.mockResolvedValue(docOf(5, "Server Name", "r1"));
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    typeName("Not yet saved");
    fireEvent.click(screen.getByTestId("button-open-publish"));
    await screen.findByTestId("text-publish-needs-save");
    expect(screen.queryByTestId("button-publish")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => url === "/api/publish")).toBe(false);
  });

  it.each([
    ["success", 'data: {"type":"result","url":"https://test.example.com"}\n\n', true],
    ["missing confirmation", 'data: {"type":"step","detail":"Working"}\n\n', false],
    ["failure", 'data: {"type":"error","message":"Hosting limit reached"}\n\n', false],
  ])("handles a %s publisher stream truthfully", async (_label, stream, confirmed) => {
    const savedDoc = { ...docOf(5, "Server Name", "r1"), html: "<!doctype html><h1>Saved source</h1>" };
    api.get.mockResolvedValue(savedDoc);
    const publishFetch = vi.mocked(fetch).mockImplementation(async (url) => {
      if (url === "/api/publish") return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
      return new Response("[]", { headers: { "Content-Type": "application/json" } });
    });
    mount("/template-builder?site=5");
    await waitFor(() => expect(nameInput().value).toBe("Server Name"));
    fireEvent.click(screen.getByTestId("button-open-publish"));
    fireEvent.click(await screen.findByTestId("button-publish"));
    await screen.findByTestId(confirmed ? "text-publish-url" : "text-publish-error");
    const call = publishFetch.mock.calls.find(([url]) => url === "/api/publish")!;
    expect(JSON.parse(call[1]!.body as string)).toMatchObject({
      conversationId: 5, expectedRevision: "r1", htmlContent: savedDoc.html,
    });
    expect(status()).toBe(confirmed ? "published" : "saved");
  });
});

describe("TemplateBuilderPage simplified entry and controls", () => {
  it("starts in the existing 21-template library rather than an empty editor", async () => {
    mount("/template-builder");
    await screen.findByTestId("text-templates-heading");
    expect(screen.getAllByTestId(/^card-template-/)).toHaveLength(21);
    expect(screen.queryByTestId("empty-preview")).toBeNull();
    expect(screen.getByTestId("input-import-draft")).toBeTruthy();
    expect(screen.queryByTestId("link-template-builder")).toBeNull();
  });

  it("restores a recoverable local draft instead of replacing it with the library", async () => {
    writeDraft({ owner: ownerKey("u1"), site: "new" }, { ...base, name: "Recovered local site" }, { importKey: "0b1c2d3e-4f50-4a61-8b72-938a4b5c6d7e" });
    mount("/template-builder");
    await waitFor(() => expect(nameInput().value).toBe("Recovered local site"));
    expect(screen.queryByTestId("text-templates-heading")).toBeNull();
  });

  it("keeps exports out of the main toolbar and supports keyboard access to More options", async () => {
    const userEvent = (await import("@testing-library/user-event")).default.setup();
    mount("/template-builder?starter=restaurant");
    await screen.findByTestId("input-name");
    expect(screen.queryByTestId("button-download-html")).toBeNull();
    expect(screen.queryByTestId("button-download-draft-toolbar")).toBeNull();
    expect((screen.getByTestId("details-quick-edits") as HTMLDetailsElement).open).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "More options" }));
    expect(screen.getByTestId("button-download-html").getAttribute("role")).toBe("menuitem");
    expect(screen.getByTestId("button-download-draft-toolbar")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByTestId("button-download-html")).toBeNull());
  });

  it("switches the mobile editing pane without changing the project or discarding text", async () => {
    const { loc } = mount("/template-builder?starter=restaurant");
    await screen.findByTestId("input-name");
    typeName("Mobile local edit");
    fireEvent.click(screen.getByTestId("button-pane-preview"));
    expect(screen.getByTestId("button-pane-preview").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("iframe-preview").getAttribute("srcdoc")).toContain("Mobile local edit");
    fireEvent.keyDown(screen.getByTestId("button-pane-preview"), { key: "ArrowLeft" });
    expect(screen.getByTestId("button-pane-edit").getAttribute("aria-selected")).toBe("true");
    expect(nameInput().value).toBe("Mobile local edit");
    expect(loc.current).toBe("/template-builder?starter=restaurant");
  });
});
