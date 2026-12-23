import { maskSecrets } from "../protocols.ts";

/**
 * Credentials in repository text, masked before an agent, a report, a journal or the cache can hold
 * them. Whole texts only: a key's body has no marker of its own, so a line cut from the middle of
 * one cannot be recognised. Line breaks are kept, so a line number means the same afterwards.
 */
const MASK = "[redacted]";
const PATTERNS: readonly RegExp[] = [
  // A private key, to its end or (cut short) to the end of the text.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$(?![\s\S]))/g,
  // A password in a URL.
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]*:[^\s/@"'`]+@/gi,
  // A literal assigned to a name that says what it is.
  /\b[\w-]*(?:password|passwd|secret|token|api[_-]?key|private[_-]?key)["']?\s*[:=]\s*["'`][^"'`\s$<{]{12,}["'`]/gi,
];

export function maskText(text: string): string {
  let out = text;
  for (const p of PATTERNS)
    out = out.replace(p, (m) => `${MASK}${"\n".repeat(m.split("\n").length - 1)}`);
  return maskSecrets(out);
}
export const holdsSecret = (text: string): boolean => maskText(text) !== text;
