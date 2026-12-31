export type Checked<T> = ({ status: "available" } & T) | { status: "unavailable" };

export type KeyoReleaseAsset = { name: string; bytes: number; sha256: string | null; url: string };
export type KeyoReleaseRow = { version: string; publishedAt: string; url: string; assets: KeyoReleaseAsset[] };

export interface KeyoOps {
  checkedAt: string;
  currentVersion: string;
  releases: Checked<{ current: KeyoReleaseRow | null; fallback: KeyoReleaseRow | null; nextPublished: boolean }>;
  ci: Checked<{ name: string; conclusion: string; sha: string; url: string; updatedAt: string }>;
  mainVersion: Checked<{ version: string }>;
  mcp: Checked<{ listed: boolean; version: string | null }>;
  dns: Checked<{ verified: boolean }>;
  server: {
    status: "not_configured" | "reachable" | "unreachable";
    /** true: a request without a token was refused with 401. */
    authEnforced: boolean | null;
    /** null when no server token is configured. */
    tokenAccepted: boolean | null;
    contextLimit: number | null;
  };
}
