/**
 * Small review fixtures from the actual renderer, not hand-built mockups.
 * Run --baseline BEFORE changing the renderer; ordinary runs preserve it.
 */
import { mkdir, writeFile, access } from "node:fs/promises";
import { createStarter } from "../lib/afro-shared/site-harness/catalog";
import { renderSite } from "../lib/afro-shared/site-harness/render";
const folder = "artifacts/mockup-sandbox/src/components/mockups/template-versions/_fixtures";
await mkdir(folder, { recursive: true });
if (process.argv.includes("--baseline")) {
  const target = `${folder}/current.html`;
  try { await access(target); throw new Error("The existing baseline must not be overwritten."); }
  catch (error: any) { if (error.code !== "ENOENT") throw error; }
  await writeFile(target, renderSite(createStarter("restaurant", "Harbor Kitchen")));
} else {
  for (const [id, name, file] of [
    ["restaurant", "Harbor Kitchen", "restaurant"],
    ["photography", "Northlight Studio", "portfolio"],
    ["ngo-charity", "Growing Together", "community"],
  ]) await writeFile(`${folder}/${file}.html`, renderSite(createStarter(id, name)));
}
