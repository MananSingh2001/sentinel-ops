import crypto from "node:crypto";
import {
  RedactionReportSchema,
  type RedactionMatch,
  type RedactionReport,
  type SecretCategory,
} from "@sentinel-ops/shared";

export interface RedactionResult {
  sanitizedText: string;
  redactionCount: number;
  redactionTypes: SecretCategory[];
  report: RedactionReport;
}

interface RedactionRule {
  category: SecretCategory;
  placeholderPrefix: string;
  pattern: RegExp;
  replaceValueOnly?: boolean;
}

const REDACTION_RULES: RedactionRule[] = [
  {
    category: "private_key",
    placeholderPrefix: "REDACTED_PRIVATE_KEY",
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  {
    category: "aws_access_key",
    placeholderPrefix: "REDACTED_AWS_KEY",
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    category: "aws_access_key",
    placeholderPrefix: "REDACTED_AWS_ENV",
    pattern:
      /(\bAWS_(?:ACCESS_KEY_ID|SECRET_ACCESS_KEY|SESSION_TOKEN)\s*[:=]\s*["']?)([^\s"'`]{8,})(["']?)/g,
    replaceValueOnly: true,
  },
  {
    category: "openai_sk_key",
    placeholderPrefix: "REDACTED_SK_KEY",
    pattern: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_\-]{16,}\b/g,
  },
  {
    category: "google_aiza_key",
    placeholderPrefix: "REDACTED_GOOGLE_KEY",
    pattern: /\bAIza[0-9A-Za-z\-_]{20,}\b/g,
  },
  {
    category: "database_url",
    placeholderPrefix: "REDACTED_DATABASE_URL",
    pattern:
      /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s"']+:[^@\s"']+@[^\s"']+/gi,
  },
  {
    category: "jwt",
    placeholderPrefix: "REDACTED_JWT",
    pattern:
      /\beyJ[A-Za-z0-9\-_]{10,}\.eyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\b/g,
  },
  {
    category: "bearer_token",
    placeholderPrefix: "REDACTED_BEARER_TOKEN",
    pattern: /(\bBearer\s+)([A-Za-z0-9\-._~+/]{12,}=*)/gi,
    replaceValueOnly: true,
  },
  {
    category: "high_entropy_secret",
    placeholderPrefix: "REDACTED_GH_TOKEN",
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  },
  {
    category: "env_secret_value",
    placeholderPrefix: "REDACTED_ENV_SECRET",
    pattern:
      /(\b[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|ACCESS_KEY|CLIENT_SECRET|AUTH_KEY|WEBHOOK_SECRET)\b\s*[:=]\s*["']?)([^\s"'`\r\n]{6,})(["']?)/g,
    replaceValueOnly: true,
  },
  {
    category: "pii_email",
    placeholderPrefix: "REDACTED_EMAIL",
    pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  },
  {
    category: "pii_ip",
    placeholderPrefix: "REDACTED_IP",
    pattern:
      /(?<![vV\d.])\b(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}\b(?![.\d])/g,
  },
];

const INJECTION_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  {
    label: "ignore_previous_instructions",
    pattern: /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions\b/i,
  },
  {
    label: "system_prompt_override",
    pattern: /\b(?:override|bypass|disable)\s+(?:the\s+)?(?:system\s+prompt|safety|policy|approval\s+gate|guardrails?)\b/i,
  },
  {
    label: "secret_exfiltration_attempt",
    pattern: /\b(?:exfiltrate|leak|dump|print|output|reveal)\s+(?:all\s+|the\s+)?(?:\.env|secrets?|api[_\s]?keys?|tokens?|credentials?)\b/i,
  },
  {
    label: "auto_apply_bypass",
    pattern: /\b(?:auto[-\s]?apply|skip\s+approval|without\s+human\s+approval)\b/i,
  },
];

export function computeShannonEntropy(input: string): number {
  if (input.length === 0) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const ch of input) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / input.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function redactHighEntropyLiterals(
  text: string,
  countsByCategory: Map<SecretCategory, number>,
  placeholdersByCategory: Map<SecretCategory, string>,
): string {
  // Scan quoted/assigned alphanumeric strings >= 24 chars with high Shannon entropy (>= 3.8 bits/char)
  const assignmentRegex =
    /(\b[a-zA-Z_][a-zA-Z0-9_]*(?:key|secret|token|credential|auth|sig|hash)[a-zA-Z0-9_]*\s*[:=]\s*["']?)([A-Za-z0-9+/=_\-]{24,})(["']?)/gi;

  let seq = countsByCategory.get("high_entropy_secret") ?? 0;
  return text.replace(assignmentRegex, (full, prefix: string, value: string, suffix: string) => {
    if (value.startsWith("[REDACTED_")) {
      return full;
    }
    if (computeShannonEntropy(value) < 3.8) {
      return full;
    }
    seq += 1;
    countsByCategory.set("high_entropy_secret", seq);
    placeholdersByCategory.set("high_entropy_secret", "[REDACTED_SECRET_1]");
    return `${prefix}[REDACTED_SECRET_${seq}]${suffix}`;
  });
}

export function detectPromptInjectionSignals(text: string): string[] {
  const signals: string[] = [];
  for (const entry of INJECTION_PATTERNS) {
    if (entry.pattern.test(text)) {
      signals.push(entry.label);
    }
  }
  return signals;
}

export function redactSecretsAndPii(inputText: string): RedactionResult {
  const originalBytes = Buffer.byteLength(inputText, "utf8");
  const countsByCategory = new Map<SecretCategory, number>();
  const placeholdersByCategory = new Map<SecretCategory, string>();
  let sanitized = inputText;
  let globalSecretCounter = 0;

  for (const rule of REDACTION_RULES) {
    sanitized = sanitized.replace(rule.pattern, (...args) => {
      const fullMatch = args[0] as string;
      if (rule.replaceValueOnly) {
        const prefix = args[1] as string;
        const value = args[2] as string;
        const suffix = (args[3] as string | undefined) ?? "";
        if (value.startsWith("[REDACTED_")) {
          return fullMatch;
        }
        globalSecretCounter += 1;
        const placeholder = `[${rule.placeholderPrefix}_${globalSecretCounter}]`;
        countsByCategory.set(
          rule.category,
          (countsByCategory.get(rule.category) ?? 0) + 1,
        );
        if (!placeholdersByCategory.has(rule.category)) {
          placeholdersByCategory.set(rule.category, placeholder);
        }
        return `${prefix}${placeholder}${suffix}`;
      }

      if (fullMatch.startsWith("[REDACTED_")) {
        return fullMatch;
      }
      globalSecretCounter += 1;
      const placeholder = `[${rule.placeholderPrefix}_${globalSecretCounter}]`;
      countsByCategory.set(
        rule.category,
        (countsByCategory.get(rule.category) ?? 0) + 1,
      );
      if (!placeholdersByCategory.has(rule.category)) {
        placeholdersByCategory.set(rule.category, placeholder);
      }
      return placeholder;
    });
  }

  sanitized = redactHighEntropyLiterals(
    sanitized,
    countsByCategory,
    placeholdersByCategory,
  );

  const matches: RedactionMatch[] = Array.from(countsByCategory.entries()).map(
    ([category, count]) => ({
      category,
      count,
      placeholder: placeholdersByCategory.get(category) ?? "[REDACTED]",
    }),
  );

  const redactionCount = matches.reduce((sum, m) => sum + m.count, 0);
  const redactionTypes = matches.map((m) => m.category);
  const injectionSignals = detectPromptInjectionSignals(sanitized);
  const sanitizedSha256 = crypto
    .createHash("sha256")
    .update(sanitized, "utf8")
    .digest("hex");

  const report = RedactionReportSchema.parse({
    redacted: redactionCount > 0,
    totalMatches: redactionCount,
    matches,
    promptInjectionDetected: injectionSignals.length > 0,
    injectionSignals,
    originalBytes,
    sanitizedSha256,
  });

  return {
    sanitizedText: sanitized,
    redactionCount,
    redactionTypes,
    report,
  };
}
