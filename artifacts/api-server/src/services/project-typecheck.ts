import fs from "fs/promises";
import path from "path";
import { spawn } from "child_process";

const MAX_TYPECHECK_BYTES = 100_000;

export async function typecheckCodeSnippet(
  code: string,
  filePathHint: string,
): Promise<{ ok: boolean; errors: string[]; file: string }> {
  if (Buffer.byteLength(code, "utf8") > MAX_TYPECHECK_BYTES) {
    throw new Error("File exceeds the 100 KB typecheck limit.");
  }
  const lower = filePathHint.toLowerCase();
  const ext = lower.endsWith(".tsx")
    ? "tsx"
    : lower.endsWith(".jsx")
      ? "jsx"
      : lower.endsWith(".js") || lower.endsWith(".mjs")
        ? "js"
        : "ts";

  const tmpDir = path.join(process.cwd(), ".local", "vibe-tc");
  await fs.mkdir(tmpDir, { recursive: true });
  const tmpFile = path.join(tmpDir, `agent-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`);
  await fs.writeFile(tmpFile, code, "utf8");

  try {
    const raw = await new Promise<string>((resolve) => {
      let buf = "";
      const proc = spawn(
        "npx",
        [
          "--no-install",
          "tsc",
          "--noEmit",
          "--esModuleInterop",
          "--target",
          "es2020",
          "--moduleResolution",
          "node",
          "--jsx",
          "react-jsx",
          "--skipLibCheck",
          tmpFile,
        ],
        { cwd: process.cwd(), timeout: 10_000 },
      );
      proc.stdout.on("data", (d) => { buf += d.toString(); });
      proc.stderr.on("data", (d) => { buf += d.toString(); });
      proc.on("close", () => resolve(buf));
      proc.on("error", () => resolve(buf));
    });
    const errors = raw
      .split("\n")
      .filter((l) => l.includes("error TS"))
      .slice(0, 15)
      .map((l) => l.replace(tmpFile, filePathHint));
    return { ok: errors.length === 0, errors, file: filePathHint };
  } finally {
    await fs.unlink(tmpFile).catch(() => {});
  }
}
