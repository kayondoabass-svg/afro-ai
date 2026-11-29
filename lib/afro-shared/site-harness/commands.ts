import { siteManifestSchema, sectionTypes, type SiteManifest } from "./catalog";

export function applySiteCommand(current: SiteManifest, command: string): { manifest: SiteManifest; message: string } {
  const text = command.trim();
  if (text.length > 500) throw new Error("Use a short template command.");
  let next = structuredClone(current);
  let match: RegExpMatchArray | null;
  if ((match = text.match(/^palette (forest|ocean|plum|sand|midnight)$/i))) next.palette = match[1].toLowerCase() as SiteManifest["palette"];
  else if ((match = text.match(/^font (system|serif|inter)$/i))) next.font = match[1].toLowerCase() as SiteManifest["font"];
  else if ((match = text.match(/^header (minimal|centered|action)$/i))) next.header = match[1].toLowerCase() as SiteManifest["header"];
  else if ((match = text.match(/^footer (simple|columns)$/i))) next.footer = match[1].toLowerCase() as SiteManifest["footer"];
  else if ((match = text.match(/^(headline|subtitle|name) (.+)$/i))) next = { ...next, [match[1].toLowerCase()]: match[2] };
  else if ((match = text.match(/^(add|remove) (hero|features|gallery|blog|contact)$/i))) {
    const section = match[2].toLowerCase() as typeof sectionTypes[number];
    next.sections = match[1].toLowerCase() === "add" ? Array.from(new Set([...next.sections, section])) : next.sections.filter(s => s !== section);
  } else if ((match = text.match(/^move (hero|features|gallery|blog|contact) (up|down)$/i))) {
    const index = next.sections.indexOf(match[1].toLowerCase() as typeof sectionTypes[number]);
    if (index < 0) throw new Error("Add that section before moving it.");
    const target = index + (match[2].toLowerCase() === "up" ? -1 : 1);
    if (target >= 0 && target < next.sections.length) [next.sections[index], next.sections[target]] = [next.sections[target], next.sections[index]];
  } else throw new Error("Not a supported local command. Use the editor controls, or choose custom AI chat separately.");
  next = siteManifestSchema.parse(next);
  return { manifest: next, message: "Applied locally. Save when ready; no model request was made." };
}
