import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { rm, readFile, cp } from "fs/promises";
import { buildKeyoRelease } from "../scripts/keyo-release";
import { execFileSync } from "node:child_process";
import path from "node:path";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building KEYO portable app...");
  execFileSync(process.execPath,[path.resolve("artifacts/keyo-mobile/node_modules/vite/bin/vite.js"),"build"],{
    cwd:path.resolve("artifacts/keyo-mobile"),stdio:"inherit",env:{...process.env,BASE_PATH:"",NODE_ENV:"production"},
  });
  console.log("packaging KEYO Studio developer release...");
  await buildKeyoRelease();

  console.log("building server...");
  let revision: string|null=null;
  try { revision=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8",stdio:["ignore","pipe","ignore"]}).trim(); } catch {}
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    // The server compatibility link now resolves inside an artifact. Keep
    // the existing application aliases rather than picking scaffold options.
    tsconfig: "tsconfig.legacy.json",
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
      "__AFRO_BUILD_SHA__": JSON.stringify(revision),
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // Bundle modular Agent Skills (.md playbooks + references) alongside dist/index.cjs
  await cp("artifacts/api-server/src/skills", "dist/skills", { recursive: true });
  await cp(".agents/skills", "dist/agent-skills", { recursive: true });
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
