// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it } from "vitest";

it("keeps tsx configuration valid in a logging worker after cwd changes", () => {
  const root = process.cwd();
  const api = path.join(root, "artifacts/api-server");
  const temporary = mkdtempSync(path.join(tmpdir(), "afro-tsx-worker-"));
  const fixture = path.join(temporary, "worker-check.mjs");
  const launcher = pathToFileURL(path.join(api, "workspace-launch.mjs")).href;
  const logger = pathToFileURL(path.join(api, "src/lib/logger.ts")).href;
  try {
    writeFileSync(fixture, `
      process.chdir(${JSON.stringify(root)});
      const { logger } = await import(${JSON.stringify(logger)});
      logger.info("worker-started-successfully");
      await new Promise((resolve, reject) => {
        logger.on("error", reject);
        logger.flush((error) => error ? reject(error) : resolve());
      });
    `);
    // Exercise the actual launcher arguments, replacing only the application
    // entry point so this regression test needs no database or paid providers.
    const bootstrap = `
      const { developmentCommand } = await import(${JSON.stringify(launcher)});
      const { execFileSync } = await import("node:child_process");
      const args = [...developmentCommand.slice(0, -1), ${JSON.stringify(fixture)}];
      process.stdout.write(execFileSync(process.execPath, args, {
        cwd: ${JSON.stringify(api)}, encoding: "utf8",
        env: { ...process.env, NODE_ENV: "development" }, timeout: 15000
      }));
    `;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", bootstrap], {
      cwd: root,
      encoding: "utf8",
      timeout: 20000,
    });
    expect(output).toContain("worker-started-successfully");
    expect(output).not.toContain("Cannot resolve tsconfig");
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
