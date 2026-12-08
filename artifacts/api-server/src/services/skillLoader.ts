import fs from "fs/promises";
import { existsSync } from "fs";
import path from "path";

export interface SkillMeta {
  name: string;
  description: string;
  references: string[];
}

const SKILL_NAME_RE = /^[a-z0-9-]+$/;
const REFERENCE_NAME_RE = /^[a-z0-9-]+\.md$/;
const MAX_SKILL_BYTES = 32_000;

/**
 * Resolve the skills directory across both TypeScript dev (src/skills or server/skills)
 * and compiled production builds (dist/skills next to dist/index.cjs).
 */
export function resolveSkillsDir(overrideDir?: string): string {
  if (overrideDir) return path.resolve(overrideDir);
  const candidates = [
    typeof __dirname === "string" ? path.resolve(__dirname, "skills") : "",
    typeof __dirname === "string" ? path.resolve(__dirname, "..", "skills") : "",
    path.resolve(process.cwd(), "dist", "skills"),
    path.resolve(process.cwd(), "artifacts", "api-server", "src", "skills"),
    path.resolve(process.cwd(), "server", "skills"),
  ].filter(Boolean);

  for (const dir of candidates) {
    if (existsSync(dir)) return dir;
  }
  return path.resolve(process.cwd(), "artifacts", "api-server", "src", "skills");
}

/** Zero-dependency YAML frontmatter parser for simple `name` and `description` fields. */
export function parseFrontmatter(raw: string): { data: Record<string, string>; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { data: {}, body: normalized };
  }
  const endIdx = normalized.indexOf("\n---\n", 4);
  if (endIdx === -1) {
    return { data: {}, body: normalized };
  }
  const header = normalized.slice(4, endIdx);
  const body = normalized.slice(endIdx + 5).trim();
  const data: Record<string, string> = {};
  for (const line of header.split("\n")) {
    const match = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (!match) continue;
    const key = match[1].trim();
    let val = match[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    data[key] = val;
  }
  return { data, body };
}

function isInsideDir(baseDir: string, targetPath: string): boolean {
  const rel = path.relative(baseDir, targetPath);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

let cachedSkills: { dir: string; items: SkillMeta[] } | null = null;

export function clearSkillCache(): void {
  cachedSkills = null;
}

/** Stage 1: Lightweight metadata (~50 tokens/skill) for the system prompt. */
export async function getAvailableSkills(overrideDir?: string): Promise<SkillMeta[]> {
  const dir = resolveSkillsDir(overrideDir);
  if (cachedSkills && cachedSkills.dir === dir) {
    return cachedSkills.items;
  }

  let entries: import("fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const skills: SkillMeta[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SKILL_NAME_RE.test(entry.name)) continue;
    const skillPath = path.join(dir, entry.name, "SKILL.md");
    try {
      const raw = await fs.readFile(skillPath, "utf-8");
      const { data } = parseFrontmatter(raw);
      if (data.name && data.description && SKILL_NAME_RE.test(data.name)) {
        const refs = await listSkillReferences(entry.name, dir);
        skills.push({ name: data.name, description: data.description, references: refs });
      }
    } catch {
      // Skip folders without a readable SKILL.md
    }
  }

  skills.sort((a, b) => a.name.localeCompare(b.name));
  cachedSkills = { dir, items: skills };
  return skills;
}

export async function listSkillReferences(skillName: string, overrideDir?: string): Promise<string[]> {
  if (!SKILL_NAME_RE.test(skillName)) return [];
  const dir = resolveSkillsDir(overrideDir);
  const refsDir = path.resolve(dir, skillName, "references");
  if (!isInsideDir(dir, refsDir)) return [];
  try {
    const entries = await fs.readdir(refsDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && REFERENCE_NAME_RE.test(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Format Stage 1 discovery menu for injection into the system prompt. */
export async function buildSkillMenuPrompt(overrideDir?: string): Promise<string> {
  const skills = await getAvailableSkills(overrideDir);
  if (!skills.length) return "";
  const lines = skills.map((s) => {
    const refNote = s.references.length ? ` (references: ${s.references.join(", ")})` : "";
    return `- **${s.name}**: ${s.description}${refNote}`;
  });
  return [
    "You have access to modular Afro AI procedural skills. Whenever a user's request matches a skill below, call `load_skill` FIRST before planning, editing, or auditing:",
    ...lines,
  ].join("\n");
}

/** Stage 2: Load full SKILL.md instructions on demand with strict path-traversal defense. */
export async function loadSkillInstructions(skillName: string, overrideDir?: string): Promise<{ name: string; content: string; references: string[] }> {
  if (typeof skillName !== "string" || !SKILL_NAME_RE.test(skillName)) {
    throw new Error("Invalid skill name. Use lowercase letters, digits, and hyphens only.");
  }
  const baseDir = resolveSkillsDir(overrideDir);
  const canonicalBase = await fs.realpath(baseDir);
  const skillPath = path.resolve(canonicalBase, skillName, "SKILL.md");
  if (!isInsideDir(canonicalBase, skillPath)) {
    throw new Error("Skill path is outside the skills directory.");
  }
  let canonicalTarget: string;
  try {
    canonicalTarget = await fs.realpath(skillPath);
  } catch {
    throw new Error(`Unknown skill '${skillName}'.`);
  }
  if (!isInsideDir(canonicalBase, canonicalTarget)) {
    throw new Error("Skill path escaped the skills directory.");
  }
  const stat = await fs.stat(canonicalTarget);
  if (!stat.isFile() || stat.size > MAX_SKILL_BYTES) {
    throw new Error("Skill file is unreadable or exceeds size limit.");
  }
  const content = await fs.readFile(canonicalTarget, "utf-8");
  const references = await listSkillReferences(skillName, canonicalBase);
  return { name: skillName, content, references };
}

/** Stage 2b: Load an optional deep reference file inside `<skill>/references/<name>.md`. */
export async function loadSkillReference(
  skillName: string,
  referenceName: string,
  overrideDir?: string,
): Promise<{ skill: string; reference: string; content: string }> {
  if (typeof skillName !== "string" || !SKILL_NAME_RE.test(skillName)) {
    throw new Error("Invalid skill name.");
  }
  if (typeof referenceName !== "string" || !REFERENCE_NAME_RE.test(referenceName)) {
    throw new Error("Invalid reference name. Must match ^[a-z0-9-]+\\.md$.");
  }
  const baseDir = resolveSkillsDir(overrideDir);
  const canonicalBase = await fs.realpath(baseDir);
  const skillRefsDir = path.resolve(canonicalBase, skillName, "references");
  if (!isInsideDir(canonicalBase, skillRefsDir)) {
    throw new Error("Skill reference directory is outside the skills directory.");
  }
  const targetPath = path.resolve(skillRefsDir, referenceName);
  if (!isInsideDir(skillRefsDir, targetPath)) {
    throw new Error("Reference path escapes the skill references directory.");
  }
  let canonicalRefsDir: string;
  let canonicalTarget: string;
  try {
    canonicalRefsDir = await fs.realpath(skillRefsDir);
    canonicalTarget = await fs.realpath(targetPath);
  } catch {
    throw new Error(`Reference '${referenceName}' not found for skill '${skillName}'.`);
  }
  if (!isInsideDir(canonicalBase, canonicalRefsDir) || !isInsideDir(canonicalRefsDir, canonicalTarget)) {
    throw new Error("Reference path escaped the allowed directory.");
  }
  const stat = await fs.stat(canonicalTarget);
  if (!stat.isFile() || stat.size > MAX_SKILL_BYTES) {
    throw new Error("Reference file is unreadable or exceeds size limit.");
  }
  const content = await fs.readFile(canonicalTarget, "utf-8");
  return { skill: skillName, reference: referenceName, content };
}

export const LOAD_SKILL_TOOL = {
  type: "function",
  function: {
    name: "load_skill",
    description: "Load the full step-by-step playbook for a specialized Afro AI skill before executing complex workflows (security audit, secure codegen, project kickoff, workspace editing, auth, chatbot, SEO, or GitHub release).",
    parameters: {
      type: "object",
      properties: {
        skill_name: {
          type: "string",
          description: "Exact skill name from the available skills menu (lowercase letters, digits, hyphens).",
          minLength: 1,
          maxLength: 64,
        },
      },
      required: ["skill_name"],
      additionalProperties: false,
    },
  },
};

export const LOAD_SKILL_REFERENCE_TOOL = {
  type: "function",
  function: {
    name: "load_skill_reference",
    description: "Load an optional deep reference checklist from a loaded skill's references/ folder (for example, owasp-checklist.md for security-audit).",
    parameters: {
      type: "object",
      properties: {
        skill_name: { type: "string", minLength: 1, maxLength: 64 },
        reference_name: { type: "string", description: "Exact markdown filename such as owasp-checklist.md", minLength: 4, maxLength: 64 },
      },
      required: ["skill_name", "reference_name"],
      additionalProperties: false,
    },
  },
};
