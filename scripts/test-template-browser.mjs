// Public-draft smoke test using the installed Chromium. Never logs in or publishes.
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const dir = await mkdtemp(join(tmpdir(), "template-smoke-"));
const port = 19327;
const browserEnv = { PATH: process.env.PATH, HOME: dir };
for (const key of ["LD_LIBRARY_PATH", "LD_PRELOAD", "LD_AUDIT"]) if (process.env[key]) browserEnv[key] = process.env[key];
const proc = spawn("/repl/tools/bin/chromium", ["--headless", "--no-sandbox", "--disable-dev-shm-usage", `--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${dir}`, "about:blank"], { env: browserEnv, stdio: "ignore", detached: true });
let ws;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) { const end = Date.now() + 20000; while (Date.now() < end) { try { const result = await fn(); if (result) return result; } catch {} await delay(100); } throw new Error("Browser condition timed out"); }
try {
  const tabs = await until(async () => { const response = await fetch(`http://127.0.0.1:${port}/json/list`); return await response.json(); });
  const page = tabs.find(tab => tab.type === "page" && !tab.url.startsWith("chrome-extension:"));
  assert.ok(page, "A normal Chromium page target is available");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(resolve => ws.addEventListener("open", resolve, { once: true }));
  const pending = new Map(), errors = [], requests = [];
  let id = 0, downloads = 0;
  ws.addEventListener("message", event => {
    const data = JSON.parse(event.data);
    if (data.id) { const item = pending.get(data.id); if (item) { pending.delete(data.id); clearTimeout(item.timer); data.error ? item.reject(new Error(data.error.message)) : item.resolve(data.result); } }
    if (data.method === "Page.javascriptDialogOpening") void send("Page.handleJavaScriptDialog", { accept: true });
    if (data.method === "Runtime.exceptionThrown") errors.push(data.params.exceptionDetails.text);
    if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") {
      const messages = data.params.args.map(arg => arg.description || arg.value || "").join(" ");
      // React error boundaries catch exceptions before exceptionThrown fires.
      if (/No QueryClient set|Invalid hook call|Minified React error/.test(messages)) errors.push(messages.slice(0,1500));
    }
    if (data.method === "Network.requestWillBeSent") requests.push(data.params.request.url);
    if (data.method === "Page.downloadWillBegin") downloads++;
  });
  function send(method, params = {}) { return new Promise((resolve, reject) => { const next = ++id; const timer = setTimeout(() => { pending.delete(next); reject(new Error(`Browser command timed out: ${method}`)); }, 25000); pending.set(next, { resolve, reject, timer }); ws.send(JSON.stringify({ id: next, method, params })); }); }
  async function evaluate(expression) {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
  async function click(selector) {
    await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`));
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(e.disabled)throw Error("Disabled control");e.scrollIntoView({block:"center"});e.focus();e.dispatchEvent(new MouseEvent("mousedown",{bubbles:true,button:0}));e.dispatchEvent(new MouseEvent("mouseup",{bubbles:true,button:0}));e.click();})()`);
    await delay(100);
  }
  async function fill(selector, text) {
    await until(() => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`));
    await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.select();})()`);
    await send("Input.insertText", { text });
  }
  async function command(text) {
    await fill("#local-command", text);
    await evaluate('document.querySelector("#local-command").form.requestSubmit()');
  }
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  await send("Page.bringToFront");
  await send("Network.setBlockedURLs", { urls: ["*generativelanguage.googleapis.com*", "*api.openai.com*", "*fonts.googleapis.com*", "*fonts.gstatic.com*"] });
  await send("Emulation.setDeviceMetricsOverride", { width: 402, height: 874, deviceScaleFactor: 1, mobile: true });
  const downloadPath = join(dir, "downloads"); await mkdir(downloadPath);
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath, eventsEnabled: true });
  await send("Page.navigate", { url: process.env.TEMPLATE_TEST_URL || "http://127.0.0.1:80/template-builder" });
  try { await until(() => evaluate('!!document.querySelector(\'[data-testid="text-templates-heading"]\')')); }
  catch (error) {
    console.log("Public page diagnostic:", await evaluate('JSON.stringify({url:location.href,title:document.title,text:document.body.innerText.slice(0,700)})'), "Uncaught errors:", errors);
    throw error;
  }
  assert.equal(await evaluate('document.querySelectorAll(\'[data-testid^="card-template-"]\').length'), 21, "All existing starter choices are present");
  assert.equal(await evaluate('!!document.querySelector(\'[data-testid="empty-preview"]\')'), false, "No empty editor before template selection");
  console.log("Template library: 21 choices, no empty editor");
  await click('[data-testid="button-use-template-restaurant"]');
  await until(() => evaluate('!!document.querySelector(\'[data-testid="input-name"]\')'));
  await fill('[data-testid="input-name"]', "Harbor Test Studio");
  await until(() => evaluate('document.querySelector(\'[data-testid="iframe-preview"]\')?.srcdoc.includes("Harbor Test Studio")'));
  await fill('[data-testid="input-headline"]', "Edited without a model");
  await evaluate('document.querySelector(\'[data-testid="details-quick-edits"]\').open=true');
  await command("palette ocean"); await command("font inter"); await command("add gallery");
  console.log("Manual edits applied without AI");
  await until(() => evaluate('document.querySelector("iframe")?.srcdoc.includes("data:font/woff2;base64,")'));
  await click('[data-testid="tab-more"]');
  await until(() => evaluate('!!document.querySelector(\'[data-testid="button-add-post"]\')'));
  await click('[data-testid="button-add-post"]');
  await fill('[data-testid="input-post-title-0"]', "First local article");
  await command("move blog up");
  await click('[data-testid="tab-media"]');
  const illustration = await evaluate('document.querySelector(\'[data-testid^="button-illustration-"]\')?.getAttribute("data-testid")');
  assert.ok(illustration, "An original illustration is available");
  await click(`[data-testid="${illustration}"]`);
  const html = await evaluate('document.querySelector("iframe").srcdoc');
  assert.ok(html.includes("Edited without a model"));
  assert.ok(html.includes("First local article"));
  assert.ok(html.includes("data:image/svg+xml;base64,"));
  assert.ok(html.includes('href="#article-'));
  assert.equal(await evaluate('document.querySelector(\'[data-testid="status-save"]\').getAttribute("data-status")'), "local");
  assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth + 2"), false, "Mobile page has no horizontal overflow");
  assert.equal(await evaluate('!!document.querySelector(\'[data-testid="button-download-html"]\')'), false, "Developer exports are not in the main toolbar");
  await click('[data-testid="button-pane-preview"]');
  assert.equal(await evaluate('getComputedStyle(document.querySelector("#pane-edit")).display'), "none");
  assert.notEqual(await evaluate('getComputedStyle(document.querySelector("#pane-preview")).display'), "none");
  await click('[data-testid="button-device-mobile"]');
  assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth + 2"), false, "Phone preview fits a narrow phone");
  await click('[data-testid="button-pane-edit"]');
  await click('[data-testid="tab-more"]');
  await until(() => evaluate('!!document.querySelector(\'[data-testid="text-forms-signin"]\')'));
  assert.equal(await evaluate('!!document.querySelector(\'[data-testid="input-form-id"]\')'), false, "No numeric Form ID field");
  console.log("Mobile panels and named form guidance checked");
  // Open the actual Radix trigger with pointer events, not a programmatic hidden-item click.
  await evaluate('(()=>{const b=document.querySelector(\'[data-testid="button-more-options"]\');b.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true,button:0,pointerType:"mouse",ctrlKey:false}));})()');
  await click('[data-testid="button-download-html"]');
  const files = await until(async () => { const list = await readdir(downloadPath); return list.some(x => x.endsWith(".html")) && list; });
  const exported = await readFile(join(downloadPath, files.find(x => x.endsWith(".html"))), "utf8");
  assert.ok(exported.includes("First local article"));
  assert.ok(!/<script|fonts\.googleapis|fonts\.gstatic/.test(exported));
  console.log("Advanced menu HTML download checked");
  await delay(700);
  await send("Page.reload");
  await until(() => evaluate('document.querySelector(\'[data-testid="input-name"]\')?.value === "Harbor Test Studio"'));
  assert.equal(await evaluate('document.querySelector(\'[data-testid="input-headline"]\').value'), "Edited without a model", "Reload recovers local edits");
  assert.equal(requests.filter(url => /\/api\/(?:.*\/messages|.*generate|chat\/stream)/.test(url)).length, 0, "No model endpoint was requested");
  assert.equal(errors.length, 0, "No uncaught browser errors");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate("document.documentElement.scrollWidth > innerWidth + 2"), false, "Desktop page has no horizontal overflow");
  console.log(JSON.stringify({ result: "passed", journey: "21-template library, select, edit, palette, local font, blog, illustration, reorder, mobile tabs, advanced export menu, HTML download and reload recovery", mobile: true, desktop: true, modelRequests: 0, uncaughtErrors: errors.length, authenticatedUI: "not tested" }));
} finally {
  ws?.close();
  try { process.kill(-proc.pid, "SIGTERM"); } catch {}
  await delay(200); await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}
