/**
 * Manual / post-deploy live AI smoke test.
 * Never run during regular Vitest CI (live provider calls).
 *
 * Usage on droplet:
 *   set -a; source /srv/afro-ai/shared/.env; set +a
 *   ./node_modules/.bin/tsx scripts/smoke-ai.ts
 */

import path from "node:path";
import { getResolvedModelRegistry } from "../artifacts/api-server/src/config/models";
import { loadAgentSkillsFromDisk } from "../artifacts/api-server/src/agent-skills";
import { embedTextWithModel, activeEmbeddingModel } from "../artifacts/api-server/src/embeddings";
import { classifyIntent } from "../artifacts/api-server/src/services/chatRouter";
import { aiChatComplete } from "../artifacts/api-server/src/ai-chat-provider";
import { isImagenAvailable } from "../artifacts/api-server/src/imagen";
import { isVeoAvailable } from "../artifacts/api-server/src/veo";

const TOTAL_TIMEOUT_MS = 20_000;

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
}

async function main() {
  const controller = new AbortController();
  const hardTimer = setTimeout(() => {
    controller.abort();
    console.error(`[smoke-ai] FAIL: Timed out after ${TOTAL_TIMEOUT_MS}ms.`);
    process.exit(1);
  }, TOTAL_TIMEOUT_MS);

  const results: CheckResult[] = [];
  const record = (name: string, ok: boolean, detail: string) => {
    results.push({ name, ok, detail });
    console.log(`[smoke-ai] ${ok ? "PASS" : "FAIL"} ${name}: ${detail}`);
  };

  try {
    // 1. Model registry deprecation check (zero cost)
    const reg = getResolvedModelRegistry();
    if (reg.retiredWarnings.length > 0) {
      const msg = reg.retiredWarnings
        .map((w) => `${w.role}=${w.model} (use ${w.notice.replacement})`)
        .join("; ");
      record("model-registry", false, `Retired model override detected: ${msg}`);
    } else {
      record("model-registry", true, `primary=${reg.primaryProvider}, ${reg.entries.length} roles resolved`);
    }

    // 2. Agent Skills bundle check (prefer dist/agent-skills if built, else .agents/skills)
    const distSkillsDir = path.resolve(process.cwd(), "dist/agent-skills");
    const repoSkillsDir = path.resolve(process.cwd(), ".agents/skills");
    const loadedDist = loadAgentSkillsFromDisk(distSkillsDir);
    const loaded = loadedDist.length > 0 ? loadedDist : loadAgentSkillsFromDisk(repoSkillsDir);
    const sourceLabel = loadedDist.length > 0 ? "dist/agent-skills" : ".agents/skills";
    record(
      "agent-skills-bundle",
      loaded.length >= 9,
      `${loaded.length}/9 skills loaded from ${sourceLabel}`,
    );

    // 3. Config-only media/audio checks (never burn paid media credits on deploy)
    const hasOpenAiKey = Boolean(process.env.AI_INTEGRATIONS_OPENAI_API_KEY || process.env.OPENAI_API_KEY);
    record(
      "media-config",
      isImagenAvailable() && hasOpenAiKey,
      `imagen=${isImagenAvailable() ? "configured" : "missing"}, veo=${isVeoAvailable() ? "configured" : "temporarily-unavailable"}, audio=${hasOpenAiKey ? "configured" : "missing"}`,
    );

    // 4. Live intent routing check
    const [buildIntent, chatIntent] = await Promise.all([
      classifyIntent({ prompt: "Build a bakery landing page website" }),
      classifyIntent({ prompt: "hello" }),
    ]);
    const intentOk = buildIntent.intent === "APP_OR_WEBSITE" && chatIntent.intent === "GENERAL_CHAT";
    record(
      "intent-router",
      intentOk,
      `build=${buildIntent.intent}, greeting=${chatIntent.intent}`,
    );

    // 5. Live embeddings check
    const expectedEmbed = activeEmbeddingModel();
    const embedRes = await embedTextWithModel("Afro AI post-deploy smoke test", { timeoutMs: 8_000 });
    const embedOk =
      Array.isArray(embedRes.vector) &&
      embedRes.vector.length > 0 &&
      Number.isFinite(embedRes.vector[0]) &&
      embedRes.model === expectedEmbed;
    record(
      "embeddings-live",
      embedOk,
      `model=${embedRes.model}, dims=${embedRes.vector.length}`,
    );

    // 6. Live primary chat check — MUST fail loudly if fallback rescued a dead primary!
    let fallbackFired: string | null = null;
    const chatRes = await aiChatComplete({
      tier: "starter",
      maxTokens: 24,
      temperature: 0,
      signal: controller.signal,
      messages: [
        { role: "system", content: "Reply with the single word OK." },
        { role: "user", content: "Ping" },
      ],
      onModelFallback: (from, to) => {
        fallbackFired = `${from} -> ${to}`;
      },
    });
    const chatOk = Boolean(chatRes.text.trim()) && !fallbackFired;
    record(
      "chat-primary-live",
      chatOk,
      fallbackFired
        ? `Primary model failed and fell back (${fallbackFired})!`
        : `provider=${chatRes.provider}, model=${chatRes.model}, reply="${chatRes.text.slice(0, 30)}"`,
    );
  } catch (err: any) {
    record("unhandled-error", false, err?.message || String(err));
  } finally {
    clearTimeout(hardTimer);
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length > 0) {
    console.error(`[smoke-ai] FAILED (${failed.length}/${results.length} checks failed).`);
    process.exit(1);
  }
  console.log(`[smoke-ai] ALL ${results.length} CHECKS PASSED.`);
  process.exit(0);
}

void main();
