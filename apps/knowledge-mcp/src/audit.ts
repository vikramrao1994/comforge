/**
 * Metadata-only audit records, one JSON line each, to the Worker's logs (Workers Logs when the
 * operator enables observability; `wrangler tail` otherwise). A record names the request, the
 * principal's pseudonym, the JSON-RPC method and tool name, the repository id, the outcome and the
 * duration. It never carries query text, arguments, document content, tokens, secrets, the
 * GitHub id or login, or an IP address. Retention is the logging platform's (see README.md).
 */
export interface AuditRecord {
  type: "mcp-request" | "mcp-tool" | "auth";
  at: string;
  requestId: string;
  principal: string | null;
  /** JSON-RPC method names, e.g. tools/call; never params. */
  methods?: string[];
  tool?: string;
  repository?: string | null;
  outcome: string;
  code?: string | null;
  status?: number;
  durationMs?: number;
  environment: string;
}

const encoder = new TextEncoder();

/** A stable, non-reversible pseudonym for a principal: HMAC over SHA-256, keyed with the audit pepper. */
export async function pseudonym(pepper: string, subject: string): Promise<string> {
  if (!pepper || pepper.length < 32) throw new Error("audit pepper missing or too short");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pepper),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(subject)));
  return `p_${[...mac.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

const ALLOWED_KEYS = new Set([
  "type",
  "at",
  "requestId",
  "principal",
  "methods",
  "tool",
  "repository",
  "outcome",
  "code",
  "status",
  "durationMs",
  "environment",
]);

/** Writes one record; keys outside the closed set are dropped, so nothing else can leak. */
export function audit(record: AuditRecord, sink: (line: string) => void = console.log): void {
  const clean = Object.fromEntries(
    Object.entries(record).filter(([k, v]) => ALLOWED_KEYS.has(k) && v !== undefined),
  );
  sink(JSON.stringify(clean));
}
