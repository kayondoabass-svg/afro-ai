// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStarter, starters } from "../lib/afro-shared/site-harness/catalog";
import { renderSite } from "../lib/afro-shared/site-harness/render";
import { heroLayoutIds } from "../lib/afro-shared/site-harness/designs";
import { isolatedBrowser } from "./lib/isolated-browser";

const enabled = process.env.AFRO_TEMPLATE_DESIGN_BROWSER === "1";
describe.skipIf(!enabled)("Real Chromium template layouts, with no services or sign-in", () => {
  let browser: Awaited<ReturnType<typeof isolatedBrowser>>;
  const external: string[] = [], exceptions: string[] = [];
  let frameId: string;
  beforeAll(async () => {
    browser = await isolatedBrowser();
    frameId = (await browser.send("Page.getFrameTree")).frameTree.frame.id;
    browser.onEvent(message => {
      if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.text);
      if (message.method === "Fetch.requestPaused") {
        external.push(message.params.request.url);
        void browser.send("Fetch.failRequest", { requestId: message.params.requestId, errorReason: "BlockedByClient" });
      }
    });
    await browser.send("Fetch.enable", { patterns: [{ urlPattern: "http*" }] });
  });
  afterAll(async () => { await browser?.close(); });

  it("fits all 21 complete sites at desktop, phone and narrow-phone widths", async () => {
    for (const width of [1440, 390, 320]) {
      await browser.send("Emulation.setDeviceMetricsOverride", { width, height: 960, deviceScaleFactor: 1, mobile: width < 500 });
      for (const starter of starters) {
        const manifest = createStarter(starter.id, "A Customer's Independent Studio");
        const html = renderSite(manifest, { formAction: "https://example.test/api/forms/1/submit" });
        await browser.send("Page.setDocumentContent", { frameId, html });
        const result = await browser.evaluate(`({
          overflow:document.documentElement.scrollWidth>innerWidth+2,
          heading:document.querySelector("h1")?.textContent,
          form:!!document.querySelector("#contact form"),
          hero:document.querySelector(".hero")?.dataset.heroLayout,
          grid: getComputedStyle(document.querySelector(".features")).display,
          bodyLayout:getComputedStyle(document.body).display,
          mainWidth:document.querySelector("main").getBoundingClientRect().width,
          pageStacked:document.querySelector("header").getBoundingClientRect().bottom<=document.querySelector("main").getBoundingClientRect().top+2&&document.querySelector("footer").getBoundingClientRect().top>=document.querySelector("main").getBoundingClientRect().bottom-2,
          missingImages:Array.from(document.images).filter(i=>i.complete&&!i.naturalWidth).length
        })`);
        expect(result, `${starter.id} at ${width}px`).toMatchObject({ overflow: false, heading: manifest.headline, form: true, hero: manifest.heroLayout, missingImages: 0, bodyLayout: "block", pageStacked: true });
        expect(result.mainWidth, `${starter.id} page width at ${width}px`).toBeGreaterThanOrEqual(Math.min(width - 40, 1160) - 1);
      }
    }
    expect(external).toEqual([]);
    expect(exceptions).toEqual([]);
  }, 60_000);

  it("changes actual hero geometry, not just the colour or class name", async () => {
    await browser.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
    for (const heroLayout of heroLayoutIds) {
      await browser.send("Page.setDocumentContent", { frameId, html: renderSite({ ...createStarter("restaurant", "Customer"), heroLayout }) });
      const geometry = await browser.evaluate(`(()=>{
        const h=document.querySelector(".hero"), t=h.querySelector("h1");
        const r=h.getBoundingClientRect(),tr=t.getBoundingClientRect();
        const media=h.querySelector(".hero-media")?.getBoundingClientRect();
        return {centered:Math.abs(tr.left+tr.width/2-r.left-r.width/2)<3,
          split:!!media&&media.left>tr.right+10,
          poster:getComputedStyle(h).overflow==="hidden"&&r.height>400,
          text:getComputedStyle(h).maxWidth==="920px"};
      })()`);
      expect(geometry[heroLayout === "centered" ? "centered" : heroLayout === "split" ? "split" : heroLayout === "poster" ? "poster" : "text"], heroLayout).toBe(true);
    }
  });
});
