/**
 * Deterministic secret-value redaction, applied to the raw document text before
 * anything is parsed, persisted, indexed or returned. Parsing works on the redacted
 * text, so the title, verdict, sections, FTS rows and the parser fallback can never
 * see an unredacted value.
 *
 * Values only: an environment variable NAME (`SERVICE_TOKEN_SECRET`) is
 * documentation and stays. Placeholders (`$VAR`, `<token>`, `YOUR_…`, `…`) stay.
 *
 * Defence in depth, not proof: pattern matching cannot recognise every secret a
 * prose document might contain.
 */

interface SecretPattern {
  kind: string;
  pattern: RegExp;
  /** Index of the capture group holding the secret; 0 = the whole match. */
  group: number;
}

const PLACEHOLDER = /^(?:\$|<|\{|your[_-]|example|placeholder|xxx|\.\.\.|…|changeme|redacted)/i;

const PATTERNS: SecretPattern[] = [
  {
    kind: "private-key",
    // The marker plus an adjacent base64 body (or a nearby END line). A prose mention
    // of the marker alone must not swallow the rest of the document.
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:[\s\S]{0,8192}?-----END [A-Z0-9 ]*PRIVATE KEY-----|(?:\r?\n[A-Za-z0-9+/=]{16,})*)/g,
    group: 0,
  },
  { kind: "anthropic-key", pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/g, group: 0 },
  { kind: "openai-key", pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}/g, group: 0 },
  {
    kind: "github-token",
    pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g,
    group: 0,
  },
  { kind: "aws-access-key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, group: 0 },
  { kind: "google-api-key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g, group: 0 },
  { kind: "slack-token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, group: 0 },
  {
    kind: "jwt",
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{16,}/g,
    group: 0,
  },
  {
    kind: "authorization-header",
    pattern:
      /\b(?:Authorization|Proxy-Authorization)\s*:\s*(?:Bearer|Basic|Token)\s+([A-Za-z0-9._~+/=-]{20,})/gi,
    group: 1,
  },
  {
    kind: "credential-url",
    pattern: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"'`]{1,64}:([^\s/@"'`]{6,})@/gi,
    group: 1,
  },
  {
    kind: "secret-assignment",
    pattern:
      /\b[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|API_KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY)\s*[:=]\s*["']?([^\s"'`,;)]{16,})/g,
    group: 1,
  },
];

export interface RedactionResult {
  text: string;
  count: number;
  kinds: string[];
}

function looksLikeSecret(value: string): boolean {
  if (PLACEHOLDER.test(value)) return false;
  if (/^(.)\1+$/.test(value)) return false; // "xxxxxxxx"
  // A real token mixes character classes; prose words and identifiers rarely do.
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/].filter((re) => re.test(value)).length;
  return classes >= 2 && !/^[A-Z_]+$/.test(value);
}

export function redactSecrets(input: string): RedactionResult {
  let text = input;
  let count = 0;
  const kinds = new Set<string>();
  for (const { kind, pattern, group } of PATTERNS) {
    text = text.replace(pattern, (match: string, ...groups: unknown[]) => {
      const secret = group === 0 ? match : String(groups[group - 1] ?? "");
      if (!secret || (group !== 0 && !looksLikeSecret(secret))) return match;
      if (group === 0 && kind !== "private-key" && PLACEHOLDER.test(secret)) return match;
      count += 1;
      kinds.add(kind);
      const marker = `[REDACTED:${kind}]`;
      return group === 0 ? marker : match.replace(secret, marker);
    });
  }
  return { text, count, kinds: [...kinds].sort() };
}
