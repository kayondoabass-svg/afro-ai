import { useCallback, useEffect, useRef } from "react";

export const NAV_INDEX_KEY = "__afroNavIdx";

type Guard = { isActive: () => boolean; confirm: () => boolean };
type Installed = { guards: Set<Guard>; uninstall: () => void; index: () => number };
const installs = new WeakMap<Window, Installed>();

const stamp = (data: unknown, idx: number) =>
  data && typeof data === "object" ? { ...(data as Record<string, unknown>), [NAV_INDEX_KEY]: idx }
    : data == null ? { [NAV_INDEX_KEY]: idx } : data; // primitives are preserved untouched (unguarded index)
const readIdx = (state: unknown) => {
  const v = state && typeof state === "object" ? (state as Record<string, unknown>)[NAV_INDEX_KEY] : undefined;
  return typeof v === "number" ? v : undefined;
};

/**
 * Installs one permanent history guard per window. Every entry is stamped with
 * a namespaced index in history.state (existing state preserved), so a
 * cancelled back/forward is undone with history.go(delta) without truncating
 * forward history. The replayed popstate is swallowed so the router never sees it.
 */
export function installNavigationGuard(win: Window): Installed {
  const existing = installs.get(win);
  if (existing) return existing;
  const guards = new Set<Guard>();
  const h = win.history;
  const origPush = h.pushState;
  const origReplace = h.replaceState;
  let idx = readIdx(h.state) ?? 0;
  const base = idx;
  origReplace.call(h, stamp(h.state, idx), "", win.location.href);
  let replaying: number | null = null;
  let bypassUnload = false;

  const active = () => Array.from(guards).find(g => g.isActive());
  const allow = (target: string | URL | null | undefined) => {
    const g = active();
    if (!g || target == null) return true;
    const next = new URL(String(target), win.location.href);
    if (next.pathname === win.location.pathname && next.search === win.location.search) return true;
    return g.confirm();
  };
  const push: typeof h.pushState = function (this: History, data, unused, url) {
    if (!allow(url)) return;
    idx += 1;
    origPush.call(this, stamp(data, idx), unused, url);
  };
  const replace: typeof h.replaceState = function (this: History, data, unused, url) {
    if (!allow(url)) return;
    origReplace.call(this, stamp(data, idx), unused, url);
  };
  h.pushState = push;
  h.replaceState = replace;

  const onPop = (e: PopStateEvent) => {
    const target = readIdx(e.state);
    if (replaying !== null) {
      e.stopImmediatePropagation();
      replaying = null;
      return;
    }
    // Entries older than the install point are unstamped; assume one step behind it.
    const to = target ?? base - 1;
    const delta = to - idx;
    const g = active();
    if (!g || delta === 0 || g.confirm()) { idx = to; return; }
    e.stopImmediatePropagation();
    replaying = idx;
    h.go(-delta);
  };
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || a.hasAttribute("download") || (a.target && a.target !== "_self")) return; // new tabs stay normal
    let url: URL;
    try { url = new URL(a.href, win.location.href); } catch { return; }
    if (url.origin === win.location.origin) return; // router (pushState) or beforeunload handles these
    const g = active();
    if (!g) return;
    if (!g.confirm()) { e.preventDefault(); return; }
    bypassUnload = true;
    win.setTimeout(() => { bypassUnload = false; }, 1500);
  };
  const onUnload = (e: BeforeUnloadEvent) => {
    if (bypassUnload || !active()) return;
    e.preventDefault();
    e.returnValue = "";
  };
  win.addEventListener("popstate", onPop, true);
  win.addEventListener("beforeunload", onUnload);
  win.document.addEventListener("click", onClick, true);
  const inst: Installed = {
    guards,
    index: () => idx,
    uninstall: () => {
      if (h.pushState === push) h.pushState = origPush;
      if (h.replaceState === replace) h.replaceState = origReplace;
      win.removeEventListener("popstate", onPop, true);
      win.removeEventListener("beforeunload", onUnload);
      win.document.removeEventListener("click", onClick, true);
      installs.delete(win);
    },
  };
  installs.set(win, inst);
  return inst;
}

/**
 * Guards router push/replace (links + navigate), back/forward, external anchor
 * exits and reload/close while `active`. `confirmFn` should mention that a
 * download is available in the editor.
 */
export function useUnsavedGuard(active: boolean, confirmFn: () => boolean): () => void {
  const activeRef = useRef(active);
  activeRef.current = active;
  const skipRef = useRef(false);
  const confirmRef = useRef(confirmFn);
  confirmRef.current = confirmFn;
  useEffect(() => {
    const inst = installNavigationGuard(window);
    const g: Guard = { isActive: () => activeRef.current && !skipRef.current, confirm: () => confirmRef.current() };
    inst.guards.add(g);
    return () => { inst.guards.delete(g); };
  }, []);
  // Let the very next navigation through after the caller already confirmed (avoids asking twice).
  return useCallback(() => {
    skipRef.current = true;
    window.setTimeout(() => { skipRef.current = false; }, 0);
  }, []);
}
