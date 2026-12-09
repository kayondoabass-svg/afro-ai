import { describe, it, expect } from "vitest";
import {
  generateProjectVaultKey,
  encryptProjectSecret,
  decryptAllProjectSecrets,
  normalizeSecretKeyName,
} from "./vaultService";
import {
  resolveInsideWorkspace,
  sanitizeIdSegment,
  formatDockerEnvFile,
  buildHardenedDockerArgs,
  appendConsoleLog,
  getConsoleHistory,
  clearConsoleHistory,
  RUN_PRESETS,
} from "./project-shell";

describe("vaultService (AES-256-GCM envelope encryption)", () => {
  it("encrypts and decrypts secrets per project and isolates keys between tenants/projects", () => {
    const keyA = generateProjectVaultKey();
    const keyB = generateProjectVaultKey();

    const projectA = { id: 1, user_id: "user-a", ...keyA };
    const projectB = { id: 2, user_id: "user-b", ...keyB };

    const encA = encryptProjectSecret("sk_live_tenant_a_only", projectA);
    expect(encA.encrypted_value).not.toContain("sk_live_tenant_a_only");

    // Project A decrypts its own secret cleanly
    const envA = decryptAllProjectSecrets(
      [{ key: "STRIPE_KEY", ...encA }],
      projectA,
    );
    expect(envA).toEqual({ STRIPE_KEY: "sk_live_tenant_a_only" });

    // Project B CANNOT decrypt Project A's ciphertext (GCM auth tag fails)
    expect(() =>
      decryptAllProjectSecrets([{ key: "STRIPE_KEY", ...encA }], projectB),
    ).toThrow();
  });

  it("enforces strict uppercase env-var key names", () => {
    expect(normalizeSecretKeyName(" stripe_api_key ")).toBe("STRIPE_API_KEY");
    expect(normalizeSecretKeyName("_INTERNAL_2")).toBe("_INTERNAL_2");
    for (const bad of ["", "123_START", "BAD-KEY", "../EVIL", "KEY;rm -rf /"]) {
      expect(() => normalizeSecretKeyName(bad)).toThrow();
    }
  });
});

describe("project-shell workspace isolation", () => {
  it("blocks path traversal outside a project's workspace directory", () => {
    const base = "/tmp/afro-workspaces/u_tenant1/p_42";
    expect(resolveInsideWorkspace(base, ".")).toBe(base);
    expect(resolveInsideWorkspace(base, "src/index.ts")).toBe(`${base}/src/index.ts`);
    expect(() => resolveInsideWorkspace(base, "../../etc/passwd")).toThrow(/outside project workspace/);
    expect(() => resolveInsideWorkspace(base, "/etc/shadow")).toThrow(/outside project workspace/);
  });

  it("sanitizes workspace ID segments and formats Docker env-file without host leakage or newline injection", () => {
    expect(sanitizeIdSegment("user_123-abc")).toBe("user_123-abc");
    expect(sanitizeIdSegment("../42")).toBe("42");

    const envFile = formatDockerEnvFile({
      API_KEY: "abc\nINJECTED=1",
      "bad-key": "ignored",
      DB_URL: "postgres://tenant-only",
    });
    expect(envFile).toContain("API_KEY=abcINJECTED=1");
    expect(envFile).toContain("DB_URL=postgres://tenant-only");
    expect(envFile).not.toContain("bad-key");
    expect(envFile).not.toContain("VAULT_MASTER_KEY");
    expect(envFile).not.toContain("SESSION_SECRET");
  });

  it("enforces all hardened Docker sandbox flags and never mounts docker.sock or host root", () => {
    const args = buildHardenedDockerArgs({
      containerName: "afroai-proj-42-abc",
      workspaceDir: "/tmp/afro-workspaces/u_t1/p_42",
      envFilePath: "/tmp/afro-env-abc.env",
      dockerImage: "afro-terminal-box",
    });
    expect(args).toContain("--cap-drop=ALL");
    expect(args).toContain("--security-opt=no-new-privileges:true");
    expect(args).toContain("--pids-limit=64");
    expect(args).toContain("--memory=256m");
    expect(args).toContain("--memory-swap=256m");
    expect(args).toContain("--cpus=.5");
    expect(args).toContain("--network=none");
    expect(args).toContain("--read-only");
    expect(args).toContain("--add-host=metadata.google.internal:127.0.0.1");
    expect(args.join(" ")).not.toContain("docker.sock");
    expect(args.join(" ")).not.toContain("-v /:");
    expect(RUN_PRESETS.run_js).toEqual(["node", "index.js"]);
    expect(RUN_PRESETS.npm_start).toEqual(["npm", "start"]);
  });

  it("caps per-project console history at 500 entries and isolates logs between tenants", () => {
    clearConsoleHistory("u1", 99);
    clearConsoleHistory("u2", 99);
    for (let i = 0; i < 510; i++) {
      appendConsoleLog("u1", 99, { channel: "run", type: "stdout", data: `line-${i}\n` });
    }
    const hist1 = getConsoleHistory("u1", 99);
    expect(hist1).toHaveLength(500);
    expect(hist1[0].data).toBe("line-10\n");
    expect(hist1[499].data).toBe("line-509\n");
    expect(getConsoleHistory("u2", 99)).toHaveLength(0);
    clearConsoleHistory("u1", 99);
    expect(getConsoleHistory("u1", 99)).toHaveLength(0);
  });
});
