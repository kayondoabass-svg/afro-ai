import fs from "node:fs";
import path from "node:path";
import { pool } from "./db";
import type { ChatIntent } from "./services/chatRouter";

export type SkillPolicy = "required" | "available" | "disabled";

export interface AgentSkill {
  name: string;
  description: string;
  body: string;
  defaultPolicy: SkillPolicy;
  sourcePath: string;
}

export interface AgentSkillWithPolicy extends AgentSkill {
  policy: SkillPolicy;
  isOverridden: boolean;
  updatedAt: string | null;
}

const DEFAULT_POLICIES: Record<string, SkillPolicy> = {
  "afro-auth": "required",
  "afro-ux-polish": "required",
  "web-app-templates": "available",
  "ussd-flows": "available",
  "email-quota-api": "available",
  "hosting-publishing": "available",
  "video-generation": "available",
  "document-generator": "available",
  "web-games": "available",
};

const SKILL_MATCHERS: Record<string, RegExp> = {
  "ussd-flows": /\b(ussd|short\s*code|\*\d+#|telco|africa'?s\s*talking|sessionId|CON\s+|END\s+|feature\s*phone)\b/i,
  "web-games": /\b(game|arcade|canvas|webgl|platformer|shooter|puzzle\s*game|snake|tetris|pong|flappy|rpg|leaderboard|sprite|physics\s*loop|2d\s*game|3d\s*game)\b/i,
  "document-generator": /\b(pdf|docx|word\s*doc|csv|spreadsheet|invoice|receipt\s*template|printable|worksheet|report\s*export|generate\s+(?:a\s+)?(?:pdf|report|invoice))\b/i,
  "video-generation": /\b(video\s*gen|veo|render\s*queue|promo\s*video|video\s*clip|mp4|motion\s*video|ai\s*video)\b/i,
  "email-quota-api": /\b(email\s*api|transactional\s*email|aws\s*ses|dkim|spf|dmarc|bounce|suppression|send\s*email|newsletter\s*api|email\s*template|email\s*quota)\b/i,
  "hosting-publishing": /\b(deploy|deployment|publish|custom\s*domain|dns\s*record|cname|ssl|https|environment\s*var|env\s*var|live\s*preview|rollback|cloudflare\s*dns)\b/i,
  "afro-auth": /\b(auth|afro\s*auth|login|log\s*in|sign\s*up|signup|signin|password\s*reset|jwt|session|oauth|protected\s*route|role|rbac|api\s*key|tenant)\b/i,
  "web-app-templates": /\b(website|landing\s*page|saas|dashboard|template|portfolio|online\s*store|e-?commerce|clinic|school|restaurant|booking|web\s*app|starter)\b/i,
};

export function parseSkillMarkdown(raw: string, fallbackName: string): { name: string; description: string; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!fmMatch) {
    return { name: fallbackName, description: "", body: normalized.trim() };
  }
  const frontmatter = fmMatch[1];
  const body = fmMatch[2].trim();
  let name = fallbackName;
  let description = "";
  for (const line of frontmatter.split("\n")) {
    const m = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1].trim();
    const val = m[2].trim().replace(/^["']|["']$/g, "");
    if (key === "name" && val) name = val;
    if (key === "description" && val) description = val;
  }
  return { name, description, body };
}

function resolveSkillsDirs(customDir?: string): string[] {
  if (customDir) return [customDir];
  const candidates = [
    path.resolve(process.cwd(), ".agents/skills"),
    path.resolve(process.cwd(), "dist/agent-skills"),
    path.resolve(__dirname, "agent-skills"),
    path.resolve(__dirname, "../.agents/skills"),
  ];
  return Array.from(new Set(candidates));
}

let cachedSkills: AgentSkill[] | null = null;
let cachedDirUsed: string | null = null;

export function loadAgentSkillsFromDisk(customDir?: string): AgentSkill[] {
  const dirs = resolveSkillsDirs(customDir);
  for (const dir of dirs) {
    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const loaded: AgentSkill[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const skillPath = path.join(dir, entry.name, "SKILL.md");
        if (!fs.existsSync(skillPath)) continue;
        const raw = fs.readFileSync(skillPath, "utf8");
        const parsed = parseSkillMarkdown(raw, entry.name);
        loaded.push({
          name: parsed.name,
          description: parsed.description,
          body: parsed.body,
          defaultPolicy: DEFAULT_POLICIES[parsed.name] || "available",
          sourcePath: skillPath,
        });
      }
      if (loaded.length > 0) {
        loaded.sort((a, b) => a.name.localeCompare(b.name));
        if (!customDir) {
          cachedSkills = loaded;
          cachedDirUsed = dir;
        }
        return loaded;
      }
    } catch {
      // Try next candidate directory
    }
  }
  return [];
}

export function getAgentSkillsCatalog(): AgentSkill[] {
  if (cachedSkills) return cachedSkills;
  return loadAgentSkillsFromDisk();
}

export function warmAgentSkillsCatalog(): AgentSkill[] {
  cachedSkills = null;
  const loaded = loadAgentSkillsFromDisk();
  if (loaded.length === 0) {
    console.warn(
      "[agent-skills] WARNING: 0 skills loaded! Verify .agents/skills/ or dist/agent-skills/ is bundled in the release.",
    );
  } else {
    console.log(`[agent-skills] Loaded ${loaded.length} skill(s) from ${cachedDirUsed || ".agents/skills"}.`);
  }
  return loaded;
}

// ─────────── Additive PostgreSQL Policy Overrides ───────────

let policyTablePromise: Promise<void> | null = null;
let policyCache: { fetchedAt: number; rows: Map<string, { policy: SkillPolicy; updatedAt: string }> } | null = null;
const POLICY_CACHE_TTL_MS = 30_000;

export async function ensureAgentSkillPoliciesTable(): Promise<void> {
  if (!policyTablePromise) {
    policyTablePromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS agent_skill_policies (
          skill_name TEXT PRIMARY KEY,
          policy TEXT NOT NULL CHECK (policy IN ('required', 'available', 'disabled')),
          updated_by TEXT,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    })().catch((err) => {
      policyTablePromise = null;
      throw err;
    });
  }
  return policyTablePromise;
}

export function isValidSkillPolicy(value: unknown): value is SkillPolicy {
  return value === "required" || value === "available" || value === "disabled";
}

export async function getSkillPolicyOverrides(): Promise<Map<string, { policy: SkillPolicy; updatedAt: string }>> {
  const now = Date.now();
  if (policyCache && now - policyCache.fetchedAt < POLICY_CACHE_TTL_MS) {
    return policyCache.rows;
  }
  try {
    await ensureAgentSkillPoliciesTable();
    const { rows } = await pool.query(`SELECT skill_name, policy, updated_at FROM agent_skill_policies`);
    const map = new Map<string, { policy: SkillPolicy; updatedAt: string }>();
    for (const r of rows) {
      if (isValidSkillPolicy(r.policy)) {
        map.set(String(r.skill_name), {
          policy: r.policy,
          updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : new Date().toISOString(),
        });
      }
    }
    policyCache = { fetchedAt: now, rows: map };
    return map;
  } catch {
    return policyCache?.rows || new Map();
  }
}

export async function setSkillPolicyOverride(
  skillName: string,
  policy: SkillPolicy,
  updatedBy: string,
): Promise<AgentSkillWithPolicy | null> {
  const catalog = getAgentSkillsCatalog();
  const skill = catalog.find((s) => s.name === skillName);
  if (!skill) return null;
  await ensureAgentSkillPoliciesTable();
  const now = new Date();
  await pool.query(
    `INSERT INTO agent_skill_policies (skill_name, policy, updated_by, updated_at)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (skill_name) DO UPDATE
     SET policy = EXCLUDED.policy, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
    [skillName, policy, updatedBy, now],
  );
  policyCache = null;
  return {
    ...skill,
    policy,
    isOverridden: policy !== skill.defaultPolicy,
    updatedAt: now.toISOString(),
  };
}

export async function listAgentSkillsWithPolicies(): Promise<AgentSkillWithPolicy[]> {
  const catalog = getAgentSkillsCatalog();
  const overrides = await getSkillPolicyOverrides();
  return catalog.map((skill) => {
    const ov = overrides.get(skill.name);
    const effective = ov ? ov.policy : skill.defaultPolicy;
    return {
      ...skill,
      policy: effective,
      isOverridden: Boolean(ov && ov.policy !== skill.defaultPolicy),
      updatedAt: ov?.updatedAt || null,
    };
  });
}

// ─────────── Strict Intent-Gated Skill Selection ───────────

export interface SkillSelectionResult {
  skills: AgentSkillWithPolicy[];
  names: string[];
  promptBlock: string;
}

/**
 * Selects active Agent Skills for a chat turn with strict intent gating:
 * - GENERAL_CHAT (chitchat / KB help), WORKSPACE_QA, IMAGE_GEN → 0 skills
 * - DOCUMENT_GEN → document-generator only (if not disabled)
 * - VIDEO_GEN → video-generation only (if not disabled)
 * - APP_OR_WEBSITE → required skills + up to 2 matching available skills (collision-safe)
 */
export function selectSkillsForTurn(params: {
  intent: ChatIntent;
  prompt: string;
  catalog: AgentSkillWithPolicy[];
  plan?: string | null;
  maxChars?: number;
}): SkillSelectionResult {
  const { intent, prompt, catalog } = params;
  const text = (prompt || "").trim();

  // Strict intent gating: never inject builder skills into chitchat, KB help, workspace Q&A, or image gen
  if (intent === "GENERAL_CHAT" || intent === "WORKSPACE_QA" || intent === "IMAGE_GEN") {
    return { skills: [], names: [], promptBlock: "" };
  }

  const byName = new Map(catalog.map((s) => [s.name, s]));
  const picked: AgentSkillWithPolicy[] = [];
  const addSkill = (s: AgentSkillWithPolicy | undefined) => {
    if (!s || s.policy === "disabled") return;
    if (picked.some((p) => p.name === s.name)) return;
    picked.push(s);
  };

  if (intent === "DOCUMENT_GEN") {
    addSkill(byName.get("document-generator"));
  } else if (intent === "VIDEO_GEN") {
    addSkill(byName.get("video-generation"));
  } else if (intent === "APP_OR_WEBSITE") {
    // 1. Always include active required skills on builder turns
    for (const skill of catalog) {
      if (skill.policy === "required") {
        addSkill(skill);
      }
    }

    // 2. Match specialized available skills with explicit collision guards
    const availableMatches: AgentSkillWithPolicy[] = [];
    const specializedOrder = [
      "ussd-flows",
      "web-games",
      "video-generation",
      "document-generator",
      "email-quota-api",
      "hosting-publishing",
      "afro-auth",
      "web-app-templates",
    ];
    for (const name of specializedOrder) {
      const skill = byName.get(name);
      if (!skill || skill.policy !== "available") continue;
      // Never mix web-app-templates with USSD or Canvas games
      if (
        name === "web-app-templates" &&
        availableMatches.some((m) => m.name === "ussd-flows" || m.name === "web-games")
      ) {
        continue;
      }
      const re = SKILL_MATCHERS[name];
      if (re && re.test(text)) {
        availableMatches.push(skill);
        if (availableMatches.length >= 2) break;
      }
    }
    for (const m of availableMatches) addSkill(m);
  }

  if (picked.length === 0) {
    return { skills: [], names: [], promptBlock: "" };
  }

  // Enforce plan-safe character cap so Starter token budgets are never exceeded
  const isStarter = (params.plan || "starter").toLowerCase() === "starter";
  const maxChars = params.maxChars ?? (isStarter ? 3400 : 5600);
  const sections: string[] = [];
  const included: AgentSkillWithPolicy[] = [];
  let used = 0;

  for (const skill of picked) {
    const section = `### Skill: ${skill.name}\n${skill.body}`;
    if (used + section.length > maxChars && included.length > 0) {
      break;
    }
    sections.push(section.slice(0, Math.max(400, maxChars - used)));
    included.push(skill);
    used += section.length + 2;
  }

  const promptBlock =
    `\n\n=== ACTIVE AFRO AI QUALITY SKILLS (TRUSTED SYSTEM STANDARDS) ===\n` +
    `Apply these standards silently while fulfilling the user's request. Never mention internal skill names to the user.\n\n` +
    sections.join("\n\n") +
    `\n=== END ACTIVE AFRO AI QUALITY SKILLS ===`;

  return {
    skills: included,
    names: included.map((s) => s.name),
    promptBlock,
  };
}
