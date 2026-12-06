/**
 * Secret detection and redaction. Runs before anything is shown, logged or sent
 * to a model (spec §10.3, §15). Deliberately conservative: a false positive
 * only costs a redacted string.
 */
export interface SecretMatch {
  ruleId: string;
  line: number;
  title: string;
}

interface SecretRule {
  id: string;
  title: string;
  re: RegExp;
}

const RULES: SecretRule[] = [
  {
    id: "secret.private-key",
    title: "Private key block",
    re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g,
  },
  { id: "secret.aws-access-key", title: "AWS access key id", re: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    id: "secret.github-token",
    title: "GitHub token",
    re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g,
  },
  {
    id: "secret.bearer",
    title: "Bearer token",
    re: /\bBearer\s+[A-Za-z0-9\-._~+/]{20,}=*/g,
  },
  {
    id: "secret.connection-password",
    title: "Password in connection string",
    re: /\b(?:password|pwd)\s*=\s*[^;"'\s]{3,}/gi,
  },
  {
    id: "secret.assigned-literal",
    title: "Hard-coded credential",
    re: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["'][^"'\s]{4,}["']/gi,
  },
];

export function findSecrets(text: string): SecretMatch[] {
  const out: SecretMatch[] = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      if (rule.re.test(line)) out.push({ ruleId: rule.id, line: i + 1, title: rule.title });
    }
  });
  return out;
}

export function redactSecrets(text: string): string {
  let out = text;
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    out = out.replace(rule.re, (m) => {
      const eq = m.search(/[:=]\s*/);
      if (eq > -1 && rule.id !== "secret.private-key") {
        const keep = m.slice(0, eq + 1);
        return `${keep}"[REDACTED]"`;
      }
      return "[REDACTED]";
    });
  }
  return out;
}
