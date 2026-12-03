import { describe, it, expect, beforeEach } from "vitest";
import { installNavigationGuard, NAV_INDEX_KEY } from "./use-unsaved-guard";

/** Minimal browser history model: async-free popstate dispatch, forward stack kept. */
function fakeWindow() {
  const listeners: Record<string, Array<(e: any) => void>> = {};
  const docListeners: Array<(e: any) => void> = [];
  const entries: Array<{ state: unknown; url: string }> = [{ state: { app: "keep" }, url: "http://x.test/a" }];
  let cur = 0;
  const routerSeen: string[] = [];
  const win: any = {
    location: { get href() { return entries[cur].url; }, get pathname() { return new URL(entries[cur].url).pathname; }, get search() { return new URL(entries[cur].url).search; }, origin: "http://x.test" },
    history: {
      get state() { return entries[cur].state; },
      pushState(state: unknown, _u: string, url: string) { entries.splice(cur + 1); entries.push({ state, url: new URL(url, entries[cur].url).href }); cur++; },
      replaceState(state: unknown, _u: string, url?: string) { entries[cur] = { state, url: url ? new URL(url, entries[cur].url).href : entries[cur].url }; },
      go(d: number) { cur += d; fire(); },
      back() { this.go(-1); }, forward() { this.go(1); },
    },
    addEventListener(t: string, f: any) { (listeners[t] ||= []).push(f); },
    removeEventListener(t: string, f: any) { listeners[t] = (listeners[t] || []).filter(x => x !== f); },
    setTimeout: (f: () => void) => { void f; return 0; },
    document: { addEventListener: (_t: string, f: any) => docListeners.push(f), removeEventListener: () => {} },
  };
  function fire() {
    let stopped = false;
    const e = { state: entries[cur].state, stopImmediatePropagation: () => { stopped = true; } };
    for (const f of listeners.popstate || []) { f(e); if (stopped) return; }
    routerSeen.push(entries[cur].url);
  }
  return { win, entries, get cur() { return cur; }, routerSeen, click: (e: any) => docListeners.forEach(f => f(e)), unload: () => { const e: any = { preventDefault() { this.p = true; } }; (listeners.beforeunload || []).forEach(f => f(e)); return !!e.p; } };
}

describe("navigation guard", () => {
  let f: ReturnType<typeof fakeWindow>; let active: boolean; let answer: boolean; let asked: number; let inst: ReturnType<typeof installNavigationGuard>;
  beforeEach(() => {
    f = fakeWindow(); active = true; answer = false; asked = 0;
    inst = installNavigationGuard(f.win);
    inst.guards.add({ isActive: () => active, confirm: () => { asked++; return answer; } });
  });

  it("preserves existing history.state while stamping an index", () => {
    expect(f.entries[0].state).toEqual({ app: "keep", [NAV_INDEX_KEY]: 0 });
  });
  it("blocks and allows programmatic push/replace", () => {
    f.win.history.pushState(null, "", "/b");
    expect(f.entries).toHaveLength(1);
    f.win.history.replaceState(null, "", "/a?x"); // different search -> guarded
    expect(f.win.location.href).toBe("http://x.test/a");
    answer = true; f.win.history.pushState({ r: 1 }, "", "/b");
    expect(f.win.location.href).toBe("http://x.test/b");
    expect(f.entries[1].state).toEqual({ r: 1, [NAV_INDEX_KEY]: 1 });
  });
  it("cancelled back restores the URL without truncating forward history", () => {
    active = false; f.win.history.pushState(null, "", "/b"); f.win.history.pushState(null, "", "/c"); active = true;
    f.win.history.back();
    expect(asked).toBe(1);
    expect(f.win.location.href).toBe("http://x.test/c");
    expect(f.entries).toHaveLength(3);
    expect(f.routerSeen).toEqual([]); // canceled pop and its replay never reach the router
  });
  it("cancelled forward restores and accepted back/forward pass through", () => {
    active = false; f.win.history.pushState(null, "", "/b"); f.win.history.back(); active = true;
    f.routerSeen.length = 0;
    f.win.history.forward();
    expect(f.win.location.href).toBe("http://x.test/a");
    expect(f.entries).toHaveLength(2);
    answer = true; f.win.history.forward();
    expect(f.win.location.href).toBe("http://x.test/b");
    f.win.history.back();
    expect(f.routerSeen).toEqual(["http://x.test/b", "http://x.test/a"]);
    expect(inst.index()).toBe(0);
  });
  it("guards external anchors and reload, leaves new tabs alone", () => {
    const a = (href: string, target = "") => ({ href, target, hasAttribute: () => false });
    const ev = (el: unknown, extra = {}) => ({ button: 0, defaultPrevented: false, target: { closest: () => el }, preventDefault() { (this as any).defaultPrevented = true; }, ...extra });
    const ext = ev(a("https://elsewhere.test/")); f.click(ext);
    expect(ext.defaultPrevented).toBe(true);
    const tab = ev(a("https://elsewhere.test/", "_blank")); f.click(tab);
    expect(tab.defaultPrevented).toBe(false);
    const meta = ev(a("https://elsewhere.test/"), { metaKey: true }); f.click(meta);
    expect(meta.defaultPrevented).toBe(false);
    expect(f.unload()).toBe(true);
    active = false; expect(f.unload()).toBe(false);
  });
});
