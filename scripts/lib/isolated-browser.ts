import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Loopback-only disposable browser. No existing profile, cookies or user secrets. */
export async function isolatedBrowser() {
  const dir = await mkdtemp(join(tmpdir(), "afro-auth-browser-"));
  const env: Record<string, string> = { PATH: process.env.PATH || "", HOME: dir };
  for (const key of ["LD_LIBRARY_PATH", "LD_PRELOAD", "LD_AUDIT"]) {
    if (process.env[key]) env[key] = process.env[key]!;
  }
  const child = spawn("/repl/tools/bin/chromium", [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage",
    "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1",
    `--user-data-dir=${dir}`, "about:blank",
  ], { env, stdio: "ignore" });
  let socket: WebSocket | undefined;
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  async function until<T>(fn: () => Promise<T>, label = "browser condition"): Promise<NonNullable<T>> {
    const end = Date.now() + 25_000;
    while (Date.now() < end) {
      const value = await fn();
      if (value) return value as NonNullable<T>;
      await pause(100);
    }
    throw new Error(`Timed out: ${label}`);
  }
  try {
    const { readFile } = await import("node:fs/promises");
    const port = await until(async () => {
      try { return (await readFile(join(dir, "DevToolsActivePort"), "utf8")).split("\n")[0]; }
      catch { return undefined; }
    }, "Chromium startup");
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as any[];
    const page = pages.find(p => p.type === "page" && !p.url.startsWith("chrome-extension:"));
    if (!page) throw new Error("No application browser target");
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket!.addEventListener("open", () => resolve(), { once: true });
      socket!.addEventListener("error", () => reject(new Error("Browser connection failed")), { once: true });
    });
    let id = 0;
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    const listeners: ((message: any) => void)[] = [];
    socket.addEventListener("message", event => {
      const message = JSON.parse(String(event.data));
      const entry = pending.get(message.id);
      if (entry) {
        clearTimeout(entry.timer); pending.delete(message.id);
        message.error ? entry.reject(new Error(message.error.message)) : entry.resolve(message.result);
      }
      for (const listener of listeners) listener(message);
    });
    const send = (method: string, params: object = {}): Promise<any> => new Promise((resolve, reject) => {
      const next = ++id;
      const timer = setTimeout(() => { pending.delete(next); reject(new Error(`Browser command timed out: ${method}`)); }, 25_000);
      pending.set(next, { resolve, reject, timer });
      socket!.send(JSON.stringify({ id: next, method, params }));
    });
    const evaluate = async (expression: string): Promise<any> => {
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
      return result.result.value;
    };
    const click = async (selector: string) => {
      await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), selector);
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:"center",behavior:"instant"})`);
      await pause(100);
      const point = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)throw Error("Disabled control");const r=e.getBoundingClientRect();const x=r.x+r.width/2,y=r.y+r.height/2;const top=document.elementFromPoint(x,y);if(!e.contains(top))throw Error("Control covered by "+top?.tagName+" "+top?.getAttribute("data-testid"));return {x,y};})()`);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
    };
    const fill = async (selector: string, value: string) => {
      await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`), selector);
      await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select();})()`);
      await send("Input.insertText", { text: value });
    };
    await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
    await send("Page.bringToFront");
    return {
      send, evaluate, click, fill, until,
      onEvent: (listener: (message: any) => void) => listeners.push(listener),
      close: async () => {
        for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(new Error("Browser closed")); }
        socket?.close(); child.kill("SIGTERM");
        await new Promise<void>(resolve => child.exitCode !== null ? resolve() : child.once("exit", () => resolve()));
        await rm(dir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    socket?.close(); child.kill("SIGTERM");
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
