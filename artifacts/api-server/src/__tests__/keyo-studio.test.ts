// @vitest-environment node
import { describe, it, expect } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { keyoStudioPage } from "../keyo-studio-page";
import { JSDOM } from "jsdom";
import { KEYO_FILENAME, KEYO_VERSION } from "../../scripts/keyo-release";
import { KEYO_DESKTOP_VERSION } from "../../packages/keyo-studio/src/version.mjs";
import { KEYO_PUBLIC_LINKS, KEYO_RELEASE_BUNDLE, keyoReleaseNotes, prepareReleaseAssets, KEYO_CHECKSUMS } from "../../scripts/keyo-release-assets";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

const exec = promisify(execFile);
describe("KEYO Studio independent runner", () => {
  it("runs the isolated Node numerical and real-worker HTTP suite from root CI", async () => {
    const { stdout } = await exec(process.execPath, [
      "--test",
      "packages/keyo-studio/test/engine.test.mjs",
      "packages/keyo-studio/test/server.test.mjs",
      "packages/keyo-studio/test/desktop.test.mjs",
      "packages/keyo-studio/test/disk-tensors.test.mjs",
    ], { timeout: 30000, maxBuffer: 256 * 1024 });
    expect(stdout).toMatch(/fail 0/);
  });
  it("offers the actual package and release API without claiming native or model certification", () => {
    const html = keyoStudioPage();
    expect(html).toContain(`/downloads/keyo-studio/${KEYO_FILENAME}`);
    expect(html).toContain("/api/keyo-studio/release");
    expect(html).toContain(KEYO_PUBLIC_LINKS.github);
    expect(html).toContain(KEYO_PUBLIC_LINKS.huggingFace);
    expect(html).toContain(KEYO_RELEASE_BUNDLE);
    expect(html).toContain(`${KEYO_PUBLIC_LINKS.github}/releases/download/v${KEYO_DESKTOP_VERSION}/KEYO-Studio-${KEYO_DESKTOP_VERSION}-win32-x64.zip`);
    expect(html).toContain(`${KEYO_PUBLIC_LINKS.github}/releases/download/v${KEYO_DESKTOP_VERSION}/KEYO-Studio-${KEYO_DESKTOP_VERSION}-desktop-SHA256SUMS.txt`);
    expect(html).toContain("116 MB");
    for (const suffix of ["win32-x64-setup.exe", "linux-x64.AppImage", "darwin-arm64.dmg", "darwin-x64.dmg"]) expect(html).toContain(`KEYO-Studio-${KEYO_DESKTOP_VERSION}-${suffix}`);
    expect(html).toContain("The installers are unsigned");
    expect(html).not.toMatch(/about (118|123|151|158) MB/);
    expect(html).toContain('<details class="developers" id="developers">');
    for (const os of ["windows", "mac", "linux", "mobile"]) expect(html).toContain(`data-os="${os}"`);
    expect(html).toContain("Starter model: about 1 GB, downloaded separately.");
    expect(html).toContain("not the Windows app");
    expect(html).toContain('id="install-windows"');
    expect(html).toContain("choose Run anyway");
    expect(html).toContain("Load downloaded model");
    expect(html).toContain("No account is required");
    expect(html).toContain("Do not disable antivirus");
    expect(html).toContain('id="platforms"');
    expect(html).toContain('id="install-linux"');
    expect(html).toContain("./keyo-studio");
    expect(html).toContain('id="install-macos"');
    expect(html).toContain(`KEYO-Studio-${KEYO_DESKTOP_VERSION}-darwin-arm64.dmg`);
    expect(html).toContain(`KEYO-Studio-${KEYO_DESKTOP_VERSION}-darwin-x64.dmg`);
    expect(html).toContain("choose Open Anyway for KEYO Studio");
    expect(html).toContain("No native iOS application yet.");
    expect(html).toContain(`/keyo-studio/portable/`);
    const table = new JSDOM(html).window.document.querySelector("#platforms table")!;
    expect(table.querySelectorAll('a.button[href="/keyo-studio/portable/"]')).toHaveLength(2);
    expect(table.querySelectorAll('a.button[data-public-destination*="/releases/download/"]')).toHaveLength(4);
    expect(html).toContain(`KEYO-Studio-${KEYO_DESKTOP_VERSION}-win32-x64.zip`);
    expect(html).toContain("Not a certified Mac release.");
    expect(html).toContain('rel="canonical" href="https://afroaigroup.com/keyo-studio"');
    expect(html).toContain(KEYO_VERSION);
    expect(html).toContain("Node.js 20");
    expect(html).toContain("Ugandan-built by KEYO Technologies");
    expect(html).toContain("not yet certified");
    expect(html).not.toMatch(/first (?:one )?(?:from|in) Africa|eighth globally/i);
    expect(html).not.toMatch(/<script[^>]+src=/i);
  });
  it.each([
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, "windows"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0, "mac"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5, "mobile"],
    ["Mozilla/5.0 (X11; Linux x86_64)", 0, "linux"],
    ["Mozilla/5.0 (Linux; Android 14)", 5, "mobile"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5, "mobile"],
  ])("leads with the right download for %s (%i touch points)", (userAgent, touchPoints, expected) => {
    const dom = new JSDOM(keyoStudioPage(), {
      url: "https://example.test/keyo-studio", runScripts: "dangerously",
      beforeParse(window) {
        Object.defineProperty(window.navigator, "userAgent", { value: userAgent });
        Object.defineProperty(window.navigator, "maxTouchPoints", { value: touchPoints });
        window.matchMedia = (() => ({ matches: false, addEventListener() {} })) as any;
      },
    });
    expect(dom.window.document.querySelector("#download")?.getAttribute("data-show")).toBe(expected);
    dom.window.close();
  });
  it("prepares checksum-verified prerelease files and honest release notes", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "keyo-release-"));
    try {
      const assets = await prepareReleaseAssets(directory, KEYO_FILENAME, Buffer.from("tgz fixture"), Buffer.from("zip fixture"));
      expect(assets).toHaveLength(5);
      const checksums = await readFile(path.join(directory, KEYO_CHECKSUMS), "utf8");
      for (const asset of assets) {
        const data = await readFile(path.join(directory, asset.filename));
        expect(createHash("sha256").update(data).digest("hex")).toBe(asset.sha256);
        if (asset.filename !== KEYO_CHECKSUMS && asset.filename !== KEYO_RELEASE_BUNDLE) expect(checksums).toContain(`${asset.sha256}  ${asset.filename}`);
      }
      expect(keyoReleaseNotes).toContain("Installers and guided first start");
      expect(keyoReleaseNotes).toContain("Not yet verified on physical hardware");
      expect(keyoReleaseNotes).toMatch(/Real 30B GGUF checkpoint execution[\s\S]*Phone performance certification/);
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
});
