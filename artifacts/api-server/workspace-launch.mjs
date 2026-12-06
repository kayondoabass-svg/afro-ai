import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const workspaceRoot = fileURLToPath(new URL("../../", import.meta.url));
const tsconfig = fileURLToPath(new URL("../../tsconfig.legacy.json", import.meta.url));

// Resolve before tsx starts: worker threads inherit the loader configuration,
// and the legacy entry point changes cwd to the workspace root.
export const developmentCommand = [
  fileURLToPath(import.meta.resolve("tsx/cli")),
  "--tsconfig",
  tsconfig,
  fileURLToPath(new URL("./workspace-dev.mjs", import.meta.url)),
];

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const child = spawn(process.execPath, developmentCommand, {
    cwd: workspaceRoot,
    stdio: "inherit",
    env: { ...process.env, TSX_TSCONFIG_PATH: tsconfig },
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    process.stderr.write(`API development launcher failed: ${error.message}\n`);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    if (signal) {
      process.removeAllListeners(signal);
      process.kill(process.pid, signal);
    }
    else process.exitCode = code ?? 1;
  });
}
