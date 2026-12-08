import type { ProjectFile } from "../project-file-policy";
import { redactPrivateCredentials } from "../chat-credential-safety";

export interface SecurityFinding {
  severity: "high" | "medium" | "low";
  category: string;
  rule: string;
  path: string;
  line: number;
  snippet: string;
  remediation: string;
}

interface SecurityRule {
  id: string;
  severity: "high" | "medium" | "low";
  category: string;
  pattern: RegExp;
  filePattern: RegExp;
  remediation: string;
}

const RULES: SecurityRule[] = [
  {
    id: "hardcoded-secret",
    severity: "high",
    category: "Sensitive Data",
    pattern: /\b(?:sk_live_[A-Za-z0-9]{12,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/,
    filePattern: /\.(?:ts|tsx|js|jsx|mjs|cjs|html|json|env|yml|yaml)$/i,
    remediation: "Move secrets to environment variables or Afro AI Secrets; never hardcode keys in source files.",
  },
  {
    id: "dynamic-eval",
    severity: "high",
    category: "Input Validation",
    pattern: /\b(?:eval\s*\(|new\s+Function\s*\()/,
    filePattern: /\.(?:ts|tsx|js|jsx|mjs|cjs|html)$/i,
    remediation: "Replace eval() or new Function() with structured parsing or explicit functions.",
  },
  {
    id: "dom-xss-innerhtml",
    severity: "high",
    category: "Frontend",
    pattern: /(?:\.innerHTML\s*=|document\.write\s*\(|dangerouslySetInnerHTML)/,
    filePattern: /\.(?:ts|tsx|js|jsx|html)$/i,
    remediation: "Use textContent, DOM element builders, or a strict HTML sanitizer instead of raw innerHTML/dangerouslySetInnerHTML.",
  },
  {
    id: "javascript-uri",
    severity: "medium",
    category: "Frontend",
    pattern: /(?:href|src|action)\s*=\s*["']\s*javascript:/i,
    filePattern: /\.(?:ts|tsx|js|jsx|html)$/i,
    remediation: "Remove javascript: URLs and use event listeners or safe https:// paths.",
  },
  {
    id: "raw-sql-interpolation",
    severity: "high",
    category: "Input Validation",
    pattern: /sql\.raw\s*\(\s*`[^`]*\$\{/,
    filePattern: /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i,
    remediation: "Use parameterized queries instead of interpolating variables into sql.raw().",
  },
  {
    id: "mass-assignment-req-body",
    severity: "high",
    category: "Input Validation",
    pattern: /\.(?:create|update)[A-Za-z0-9_]*\s*\([^)]*\breq\.body\b/,
    filePattern: /\.(?:ts|js|mjs|cjs)$/i,
    remediation: "Pick explicit allowlisted fields from req.body (e.g. with Zod) instead of passing req.body directly to DB writes.",
  },
  {
    id: "potential-ssrf-fetch",
    severity: "high",
    category: "SSRF",
    pattern: /\bfetch\s*\(\s*(?:req\.body|req\.query|body\.url|url\b)/,
    filePattern: /\.(?:ts|js|mjs|cjs)$/i,
    remediation: "Validate user-supplied URLs against private/loopback/metadata IP ranges and disable unsafe redirects before calling fetch().",
  },
  {
    id: "insecure-cookie-flag",
    severity: "medium",
    category: "Configuration",
    pattern: /httpOnly\s*:\s*false/,
    filePattern: /\.(?:ts|js|mjs|cjs)$/i,
    remediation: "Set httpOnly: true on session and auth cookies so client-side JavaScript cannot steal them.",
  },
  {
    id: "wildcard-cors-credentials",
    severity: "medium",
    category: "Configuration",
    pattern: /Access-Control-Allow-Origin["']?\s*[:,]\s*["']\*["']/,
    filePattern: /\.(?:ts|js|mjs|cjs)$/i,
    remediation: "Use an explicit origin allowlist when serving authenticated APIs rather than wildcard '*'.",
  },
  {
    id: "shell-command-interpolation",
    severity: "high",
    category: "Input Validation",
    pattern: /\b(?:exec|execSync)\s*\(\s*`[^`]*\$\{/,
    filePattern: /\.(?:ts|js|mjs|cjs)$/i,
    remediation: "Use execFile/spawn with an argument array instead of interpolating strings into a shell command.",
  },
];

export function scanProjectSecurity(files: ProjectFile[]): {
  scannedFiles: number;
  summary: { high: number; medium: number; low: number; total: number };
  findings: SecurityFinding[];
  truncated: boolean;
} {
  const findings: SecurityFinding[] = [];
  let scannedFiles = 0;
  let truncated = false;

  for (const file of files) {
    if (file.encoding || file.language === "binary" || typeof file.content !== "string") continue;
    const applicable = RULES.filter((r) => r.filePattern.test(file.path));
    if (!applicable.length) continue;
    scannedFiles++;

    const lines = file.content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of applicable) {
        if (!rule.pattern.test(line)) continue;
        if (findings.length >= 40) {
          truncated = true;
          break;
        }
        findings.push({
          severity: rule.severity,
          category: rule.category,
          rule: rule.id,
          path: file.path,
          line: i + 1,
          snippet: redactPrivateCredentials(line.trim().slice(0, 180)),
          remediation: rule.remediation,
        });
      }
      if (truncated) break;
    }
    if (truncated) break;
  }

  const summary = {
    high: findings.filter((f) => f.severity === "high").length,
    medium: findings.filter((f) => f.severity === "medium").length,
    low: findings.filter((f) => f.severity === "low").length,
    total: findings.length,
  };

  return { scannedFiles, summary, findings, truncated };
}
