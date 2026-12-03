/**
 * Secret signatures and redaction.
 *
 * Detection reports a signature kind and a location; the matched value is never returned, logged
 * or stored. A finding's subject is a one-way hash prefix of the value, so the same secret in the
 * same place keeps one identity without the report carrying it.
 *
 * The signature set follows `@comforge/knowledge`'s `redactSecrets` (same kinds, same placeholder
 * rules), except that a named assignment must be a quoted literal on the same line, or a dotenv
 * line: detection blocks a change, so `TOKEN = config.token` must not match, where redaction can
 * afford to over-match. The packages are independent, so neither imports the other. High-precision formats only: a generic "looks random" detector belongs in a dedicated
 * scanner (gitleaks), which this engine runs when the policy configures it.
 *
 * Defence in depth, not proof: pattern matching cannot recognise every secret.
 */
import { createHash } from "node:crypto";

interface Signature {
  readonly kind: string;
  readonly pattern: RegExp;
  /** Capture group holding the secret; 0 = the whole match. */
  readonly group: number;
}

const PLACEHOLDER = /^(?:\$|<|\{|your[_-]|example|placeholder|xxx|\.\.\.|…|changeme|redacted)/i;

const SIGNATURES: readonly Signature[] = [
  {
    kind: "private-key",
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----(?:[\s\S]{0,8192}?-----END [A-Z0-9 ]*PRIVATE KEY-----|(?:\r?\n[A-Za-z0-9+/=]{16,})+)/g,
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
  { kind: "npm-token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/g, group: 0 },
  { kind: "stripe-live-key", pattern: /\b[sr]k_live_[A-Za-z0-9]{20,}/g, group: 0 },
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
    // A quoted literal on the same line: `API_KEY = "…"`, `"API_KEY": "…"`.
    pattern:
      /\b[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|API_KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY)["']?[ \t]*[:=][ \t]*["']([^\s"'`]{16,})["']/g,
    group: 1,
  },
  {
    kind: "secret-assignment",
    // A dotenv line: `API_KEY=…` alone on its line.
    pattern:
      /^[ \t]*(?:export[ \t]+)?[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|API_KEY|APIKEY|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY)[ \t]*=[ \t]*([^\s"'`#]{16,})[ \t]*$/gm,
    group: 1,
  },
];

export const SECRET_KINDS: readonly string[] = [...new Set(SIGNATURES.map((s) => s.kind))];

function looksLikeSecret(value: string): boolean {
  if (PLACEHOLDER.test(value)) return false;
  if (/^(.)\1+$/.test(value)) return false;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/].filter((re) => re.test(value)).length;
  return classes >= 2 && !/^[A-Z_]+$/.test(value);
}

function accepts(sig: Signature, secret: string): boolean {
  if (!secret) return false;
  if (sig.group !== 0) return looksLikeSecret(secret);
  return sig.kind === "private-key" || !PLACEHOLDER.test(secret);
}

export interface SecretMatch {
  readonly kind: string;
  /** 1-based line of the match start. */
  readonly line: number;
  /**
   * Identity of the match without the value. For fixed-format tokens (high entropy) a sha256
   * prefix of the value, so a moved token keeps its identity; for low-entropy forms (a password
   * in a URL, an assignment, a header) a digest of the line with the value blanked out, because
   * an unsalted digest of a short password could be reversed by guessing.
   */
  readonly digest: string;
}

const LOW_ENTROPY_KINDS = new Set(["credential-url", "secret-assignment", "authorization-header"]);
/** Matches read per file; more makes the caller's coverage incomplete. */
export const MAX_SECRET_MATCHES = 1000;

/** Matches in `text`; values are hashed and dropped. Bounded to `max` matches. */
function lineAt(text: string, index: number): string {
  const start = text.lastIndexOf("\n", index) + 1;
  const end = text.indexOf("\n", index);
  return text.slice(start, end === -1 ? undefined : end);
}

export function detectSecrets(text: string, max = MAX_SECRET_MATCHES): SecretMatch[] {
  const out: SecretMatch[] = [];
  for (const sig of SIGNATURES) {
    sig.pattern.lastIndex = 0;
    for (const m of text.matchAll(sig.pattern)) {
      const secret = sig.group === 0 ? m[0] : (m[sig.group] ?? "");
      if (!accepts(sig, secret)) continue;
      const index = m.index ?? 0;
      let line = 1;
      for (let i = text.indexOf("\n"); i !== -1 && i < index; i = text.indexOf("\n", i + 1)) line++;
      out.push({
        kind: sig.kind,
        line,
        digest: LOW_ENTROPY_KINDS.has(sig.kind)
          ? `ctx-${createHash("sha256")
              .update(lineAt(text, index).split(secret).join("\u0000"))
              .digest("hex")
              .slice(0, 16)}`
          : createHash("sha256").update(secret).digest("hex").slice(0, 16),
      });
      if (out.length >= max) return out;
    }
  }
  return out;
}

/** Replaces every signature match with `[REDACTED:<kind>]`. */
export function redactText(input: string): string {
  let text = input;
  for (const sig of SIGNATURES) {
    text = text.replace(sig.pattern, (match: string, ...groups: unknown[]) => {
      const secret = sig.group === 0 ? match : String(groups[sig.group - 1] ?? "");
      if (!accepts(sig, secret)) return match;
      const marker = `[REDACTED:${sig.kind}]`;
      return sig.group === 0 ? marker : match.replace(secret, marker);
    });
  }
  return text;
}

/** Redacts, then bounds a value for a report (control characters escaped). */
/**
 * Masks values a signature cannot recognise but whose position says they are credentials: URL
 * userinfo, sensitive query parameters, and the value after a sensitive command-line flag or
 * `KEY=` assignment. Applied to everything a report quotes (evidence, subjects, messages).
 */
export function maskCredentials(value: string): string {
  return value
    .replace(/(\b[a-z][a-z0-9+.-]{1,20}:\/\/)[^\s/@"'`]+@/gi, "$1[REDACTED]@")
    .replace(
      /([?&;](?:[a-z0-9_-]*(?:key|token|secret|password|passwd|pwd|auth|signature|sig|credential)[a-z0-9_-]*)=)[^&#\s"'`]+/gi,
      "$1[REDACTED]",
    )
    .replace(
      /((?:^|[\s"',[])--?[a-z0-9-]*(?:key|token|secret|password|passwd|auth|credential)[a-z0-9-]*(?:[=\s"',]+))(?!-)[^\s"',\]]+/gi,
      "$1[REDACTED]",
    )
    .replace(
      /(\b[A-Za-z_][A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL)[A-Za-z0-9_]*\s*[=:]\s*["']?)[^\s"'`,;]+/gi,
      "$1[REDACTED]",
    );
}

/** Characters that change how a line renders: controls, invisible and bidirectional marks. */
const RENDER_UNSAFE =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: escaping them is the point
  /[\u0000-\u001f\u007f-\u009f\u00ad\u180e\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2069\ufeff]|[\u{e0000}-\u{e007f}]/gu;

/** Escapes characters that could forge or hide terminal output (for paths and quoted text). */
export function printable(value: string): string {
  return value.replace(RENDER_UNSAFE, (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`);
}

export function safeValue(value: string, max = 300): string {
  const redacted = maskCredentials(redactText(value)).replace(
    RENDER_UNSAFE,
    (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16)}}`,
  );
  return redacted.length > max ? `${redacted.slice(0, max)}…` : redacted;
}
