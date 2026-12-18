import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import path from "node:path";
import { canonicalJson } from "@comforge/core";
import type { DispatchConfig } from "./config.ts";
import type { Reason } from "./model.ts";

/**
 * 0.5.0 (issue #178): explicit, repository-scoped secret passthrough. The operator names the
 * development credentials one repository's dispatched agent may have (`agentPolicy.secrets`),
 * and the dispatcher puts exactly those values in the agent process's own environment at launch,
 * where the agent's permitted subprocesses (`bun run test:llm`, a commit hook) inherit them.
 *
 * What it is: direct passthrough. The agent, and everything it runs, can read these values and
 * send them anywhere its network allows. It is not a broker that hides them from code, and the
 * agent policy's command allowlist is not a sandbox. Use dedicated, least-privilege development
 * keys with a provider spend limit and a short life, and revoke them after use.
 *
 * What it guarantees:
 *
 * - **Named, never implied.** Absent or empty: no secret, exactly as before. No wildcard, no
 *   prefix, no "all of the environment". Each name is resolved from one operator-chosen source:
 *   the dispatcher's own environment, an operator env file read as data, or a host's provider.
 * - **Never the control plane's.** GitHub and publication tokens, Comforge's own variables,
 *   webhook secrets and loader variables are refused as names and as sources, and a resolved
 *   value equal to one of the dispatcher's control-plane credentials is refused at launch.
 * - **Approved by scope.** A grant names the scope digest it approves (names and sources, never
 *   values); a changed scope needs a new grant. Nothing read from a checkout, an issue, an agent
 *   or an answer is an input to the scope.
 * - **Kept out of records.** Values exist in memory between resolution and spawn, and in the
 *   child's environment. Never in the job, the journal, events, grants, diagnostics or arguments;
 *   exact values are masked in the output and outcome the dispatcher keeps and reports (values
 *   under 8 characters are refused, so every passed value can be masked). What the agent writes
 *   into the checkout, a commit or a pull request is not masked, nor is an escaped, encoded or
 *   split copy: masking cannot stop deliberate or encoded leakage.
 */

export const SECRET_SCOPE_SCHEMA = "comforge-dispatch-secret-scope/v1";
export const SECRETS_ACKNOWLEDGEMENT = "agent-reads-values";
export const MAX_SECRETS = 16;
const MAX_VALUE = 16_384;
/** Shorter values could not be masked reliably in kept output: refused (`too-short`). */
export const MIN_SECRET_LENGTH = 8;
const MAX_FILE = 65_536;

export type SecretSource = "environment" | "file" | "provider";

/**
 * Where a secret may be used (issue #178 revision, R1): in the agent's process (`agent`, the
 * default) and/or in the dispatcher's independent verification of the agent's work (`verify`).
 */
export const SECRET_PHASES = ["agent", "verify"] as const;
export type SecretPhase = (typeof SECRET_PHASES)[number];

/** One order everywhere: by UTF-16 code unit, never by locale (a digest must not vary by host). */
const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Variables that belong to the dispatcher's control plane or its publication: refused as a name
 * and as a source (`from`), so no alias reaches them either.
 */
const CONTROL_PLANE: readonly RegExp[] = [
  /^(?:GH|GITHUB)_/,
  /GITHUB_TOKEN|GH_TOKEN|GITHUB_APP|GITHUB_PAT/,
  /^COMFORGE_/,
  /^(?:NPM|NODE_AUTH|YARN_NPM_AUTH|BUN_AUTH)_TOKEN$/,
  /^NPM_CONFIG_/,
  /^ACTIONS_/,
  /^RUNNER_/,
  /^SSH_/,
  /^GIT_/,
  /^GPG_/,
  // Publication and signing credentials of other ecosystems (blind review of #178).
  /^(?:NPM|PYPI|TWINE|CARGO_REGISTRY|DOCKER|GITLAB|COSIGN|SIGSTORE)_/,
  /SIGNING_KEY|WEBHOOK_SECRET/,
];

/** Variables that configure the process rather than the work: never set through this feature. */
const RESERVED = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TMPDIR",
  "SHELL",
  "TZ",
  "TERM",
  "NO_COLOR",
  "PWD",
  "OLDPWD",
  "IFS",
  "ENV",
  "BASH_ENV",
  "PROMPT_COMMAND",
  "SHELLOPTS",
  "NODE_OPTIONS",
  "NODE_PATH",
  "NODE_EXTRA_CA_CERTS",
  "NODE_TLS_REJECT_UNAUTHORIZED",
  "BUN_OPTIONS",
  "PYTHONPATH",
  "PYTHONSTARTUP",
  "PERL5OPT",
  "PERL5LIB",
  "RUBYOPT",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "PYTHONHOME",
  "RUBYLIB",
  "JAVA_TOOL_OPTIONS",
  "_JAVA_OPTIONS",
  "JDK_JAVA_OPTIONS",
  "GOFLAGS",
  "RUSTC_WRAPPER",
  "CARGO_HOME",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "CURL_CA_BUNDLE",
  "REQUESTS_CA_BUNDLE",
  "BUN_INSTALL",
  "EDITOR",
  "VISUAL",
  "PAGER",
  "CC",
  "CXX",
  "CDPATH",
  "PS4",
]);
const RESERVED_PREFIX = /^(?:LD_|DYLD_|LC_|XDG_|PIP_|UV_)/;

/** Why a variable may not be passed, or null. `role`: the agent's name for it, or its source. */
export function secretNameProblem(name: string, role: "name" | "from"): string | null {
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) return "not a single variable name (no wildcards)";
  if (CONTROL_PLANE.some((re) => re.test(name)))
    return "a control-plane credential (GitHub, publication, Comforge, Git or SSH)";
  // As a name it would reconfigure the agent's process; as a source it is no credential.
  if (RESERVED.has(name) || RESERVED_PREFIX.test(name))
    return role === "name"
      ? "a variable that configures the process, not the work"
      : "a process variable, not a credential";
  return null;
}

export interface SecretEntry {
  /** The variable the agent sees. */
  name: string;
  /** Where its value is read: a variable of the source (the same name unless aliased). */
  from: string;
  required: boolean;
  /** Where it may be used: the agent, the verification, or both (sorted). */
  phases: SecretPhase[];
}

/** One repository's secret scope: names and sources only. Its digest is what a grant approves. */
export interface SecretScope {
  schema: typeof SECRET_SCOPE_SCHEMA;
  repository: string;
  repositoryKey: string;
  source: SecretSource;
  file: string | null;
  entries: SecretEntry[];
  names: string[];
  /** The names the agent is given, and the names verification is given. */
  agentNames: string[];
  verifyNames: string[];
  digest: string;
}

/** The secret scope of one configured repository, or null when it passes none. */
export function secretScope(config: DispatchConfig, repositoryKey: string): SecretScope | null {
  const entry = config.repositories[repositoryKey];
  const policy = entry?.agentPolicy?.secrets;
  if (!entry || !policy || policy.pass.length === 0) return null;
  const entries = policy.pass
    .map((p) => ({
      name: p.name,
      from: p.from ?? p.name,
      required: p.required,
      phases: [...new Set(p.phases)].sort(byCodeUnit) as SecretPhase[],
    }))
    .sort((a, b) => byCodeUnit(a.name, b.name));
  const file = policy.source === "file" ? (policy.file ?? null) : null;
  // What is approved: the repository, where values come from, and which name each becomes.
  // `required` is left out: it never widens what an agent can have.
  const digest = createHash("sha256")
    .update(
      canonicalJson({
        schema: SECRET_SCOPE_SCHEMA,
        repository: entry.repository.toLowerCase(),
        repositoryId: entry.repositoryId,
        source: policy.source,
        file,
        // Phases are approved too; an agent-only entry hashes as before the revision, so a
        // scope with no verification phase keeps its digest (and its grants).
        entries: entries.map((e) =>
          e.phases.length === 1 && e.phases[0] === "agent"
            ? { name: e.name, from: e.from }
            : { name: e.name, from: e.from, phases: e.phases },
        ),
      }),
    )
    .digest("hex");
  return {
    schema: SECRET_SCOPE_SCHEMA,
    repository: entry.repository,
    repositoryKey,
    source: policy.source,
    file,
    entries,
    names: entries.map((e) => e.name),
    agentNames: entries.filter((e) => e.phases.includes("agent")).map((e) => e.name),
    verifyNames: entries.filter((e) => e.phases.includes("verify")).map((e) => e.name),
    digest,
  };
}

/** What a grant says about secrets: the scope digest it approves and the names in it. */
export interface ApprovedSecrets {
  scope: string;
  names: readonly string[];
  /** The names approved for verification as well (absent: none). */
  verify?: readonly string[];
}

/** Whether a grant approves exactly this scope (null scope: nothing needs approving). */
export function scopeApproved(scope: SecretScope | null, approved?: ApprovedSecrets): boolean {
  if (scope === null) return true;
  if (!approved || approved.scope !== scope.digest) return false;
  const same = (given: readonly string[], want: readonly string[]) => {
    const g = [...given].sort(byCodeUnit);
    return g.length === want.length && g.every((n, i) => n === want[i]);
  };
  return same(approved.names, scope.names) && same(approved.verify ?? [], scope.verifyNames);
}

/** What a client can do with a scope: carry it, refuse it, or have its own login changed by it. */
export interface ClientSecretSupport {
  client: "none" | "supported" | "unsupported" | "conflict";
  /** Names that would change the client's own sign-in (its provider's variables). */
  conflicts: string[];
}

export function clientSecretSupport(
  scope: SecretScope | null,
  capability: { clientLogin: readonly string[] } | undefined,
): ClientSecretSupport {
  // Only what the agent is given concerns its client; verification runs no client.
  const agentEntries = scope?.entries.filter((e) => e.phases.includes("agent")) ?? [];
  if (agentEntries.length === 0) return { client: "none", conflicts: [] };
  if (!capability) return { client: "unsupported", conflicts: [] };
  const login = capability.clientLogin.map((p) => new RegExp(p));
  // A name that would change the client's sign-in, or a source that is its own login credential
  // (the dispatcher's Anthropic key handed over as LLM_KEY): both refused for it.
  const conflicts = agentEntries
    .filter((e) => login.some((re) => re.test(e.name) || re.test(e.from)))
    .map((e) => e.name);
  return conflicts.length > 0
    ? { client: "conflict", conflicts }
    : { client: "supported", conflicts: [] };
}

/**
 * An env file as data: `NAME=value` lines, an optional `export `, `#` comments. A value wrapped
 * in matching quotes loses them and is otherwise literal: no expansion, no escapes, no commands.
 * Lines of any other shape are ignored.
 */
export function parseEnvFile(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let value = (m[2] as string).trim();
    const q = value[0];
    if ((q === '"' || q === "'") && value.length >= 2 && value.endsWith(q))
      value = value.slice(1, -1);
    out.set(m[1] as string, value);
  }
  return out;
}

const within = (file: string, root: string) => {
  const rel = path.relative(root, file);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};
const realOr = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

/**
 * Reads an operator env file: a regular file (never a link), owned by this user, readable by
 * nobody else, outside every configured and governed checkout. Problems carry codes only.
 */
export function readSecretFile(
  file: string,
  forbiddenRoots: readonly string[],
): { ok: true; values: Map<string, string> } | { ok: false; missing: boolean; problem: string } {
  const dir = realOr(path.dirname(file));
  const real = path.join(dir, path.basename(file));
  for (const root of forbiddenRoots)
    if (within(real, realOr(root)) || within(file, path.resolve(root)))
      return { ok: false, missing: false, problem: "inside-checkout" };
  let st: ReturnType<typeof lstatSync>;
  try {
    st = lstatSync(file);
  } catch {
    return { ok: false, missing: true, problem: "absent" };
  }
  if (st.isSymbolicLink()) return { ok: false, missing: false, problem: "link" };
  if (!st.isFile()) return { ok: false, missing: false, problem: "not-a-file" };
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch {
    return { ok: false, missing: true, problem: "unreadable" };
  }
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.ino !== st.ino)
      return { ok: false, missing: false, problem: "changed" };
    if (process.platform !== "win32") {
      if ((opened.mode & 0o077) !== 0)
        return { ok: false, missing: false, problem: "readable-by-others" };
      const uid = typeof process.getuid === "function" ? process.getuid() : null;
      if (uid !== null && opened.uid !== uid)
        return { ok: false, missing: false, problem: "not-owned" };
    }
    if (opened.size > MAX_FILE) return { ok: false, missing: false, problem: "too-large" };
    const buf = Buffer.alloc(opened.size);
    let at = 0;
    while (at < buf.length) {
      const n = readSync(fd, buf, at, buf.length - at, at);
      if (n <= 0) break;
      at += n;
    }
    return { ok: true, values: parseEnvFile(buf.subarray(0, at).toString("utf8")) };
  } finally {
    closeSync(fd);
  }
}

/** A host's secret provider (a vault, a keychain): asked for one name at each launch. */
export type SecretProvider = (ref: {
  repository: string;
  repositoryKey: string;
  name: string;
  from: string;
}) => string | null | undefined | Promise<string | null | undefined>;

export interface SecretResolution {
  ok: boolean;
  reason: Extract<Reason, "secrets-missing" | "secrets-refused" | "secrets-unapproved"> | null;
  remediation: string;
  /** Names and codes only. */
  detail: Record<string, string | number | boolean | null>;
  /** The values, by the agent's names. Never recorded; empty unless `ok`. */
  values: Record<string, string>;
}

/**
 * Why this client cannot be given the repository's secrets, from the configuration alone, or
 * null. Checked before a checkout is made, and again at launch.
 */
export function secretClientRefusal(
  support: ClientSecretSupport,
  agent: string,
): SecretResolution | null {
  const refused = (remediation: string, detail: SecretResolution["detail"]): SecretResolution => ({
    ok: false,
    reason: "secrets-refused",
    remediation,
    detail,
    values: {},
  });
  if (support.client === "unsupported")
    return refused(
      `${agent} cannot be given this repository's secrets: use a client that supports secret passthrough (claude-code, codex), or remove agentPolicy.secrets`,
      { agent, problem: "client-unsupported" },
    );
  if (support.client === "conflict")
    return refused(
      `${support.conflicts.join(", ")} would change ${agent}'s own sign-in, or is read from its own login credential: pass it to another client, or leave it out`,
      { agent, problem: "client-login", names: support.conflicts.join(",") },
    );
  return null;
}

/**
 * The launch's secrets: checked against the client, the grant and the control plane, then
 * resolved fresh from their source. Pure except for the file read and the provider call.
 */
export async function resolveSecrets(input: {
  scope: SecretScope | null;
  support: ClientSecretSupport;
  agent: string;
  approved: ApprovedSecrets | undefined;
  env: Readonly<Record<string, string | undefined>>;
  provider?: SecretProvider;
  forbiddenRoots: readonly string[];
  /** Variables of the dispatcher's own that are control-plane credentials beyond the patterns. */
  controlPlaneNames: readonly string[];
  /** Which phase's entries to resolve (default `agent`). The approval is always the whole scope's. */
  phase?: SecretPhase;
  /**
   * Revision review: the allowed clients' login patterns. A verification entry may not read one
   * of those variables under another name (the dispatcher's provider login, renamed).
   */
  loginPatterns?: readonly string[];
}): Promise<SecretResolution> {
  const phase = input.phase ?? "agent";
  const { scope } = input;
  const none = { values: {} as Record<string, string> };
  if (scope === null) return { ok: true, reason: null, remediation: "", detail: {}, values: {} };
  const refuse = (
    reason: NonNullable<SecretResolution["reason"]>,
    remediation: string,
    detail: SecretResolution["detail"],
  ): SecretResolution => ({ ok: false, reason, remediation, detail, ...none });
  if (phase === "agent") {
    const client = secretClientRefusal(input.support, input.agent);
    if (client) return client;
  } else {
    const login = (input.loginPatterns ?? []).map((p) => new RegExp(p));
    const renamed = (scope?.entries ?? []).filter(
      (e) =>
        e.phases.includes("verify") && e.from !== e.name && login.some((re) => re.test(e.from)),
    );
    if (renamed.length > 0)
      return {
        ok: false,
        reason: "secrets-refused",
        remediation: `${renamed.map((e) => e.name).join(", ")} would hand verification a client's login credential under another name: pass a dedicated development key`,
        detail: { problem: "login-renamed", names: renamed.map((e) => e.name).join(","), phase },
        values: {},
      };
  }
  if (!scopeApproved(scope, input.approved))
    return refuse(
      "secrets-unapproved",
      `the job's authorization does not approve this repository's secrets (${scope.names.join(", ")}): authorize it again, naming secret scope ${scope.digest.slice(0, 16)}`,
      {
        scope: scope.digest.slice(0, 16),
        approved: input.approved ? input.approved.scope.slice(0, 16) : null,
        names: scope.names.join(","),
      },
    );

  let read: (from: string, name: string) => Promise<string | null>;
  if (scope.source === "environment") {
    read = async (from) => input.env[from] ?? null;
  } else if (scope.source === "file") {
    const file = readSecretFile(scope.file as string, input.forbiddenRoots);
    if (!file.ok)
      return file.missing
        ? refuse(
            "secrets-missing",
            "the secrets file (agentPolicy.secrets.file) cannot be read: create it, owner-only (chmod 600)",
            { source: "file", problem: file.problem },
          )
        : refuse(
            "secrets-refused",
            file.problem === "inside-checkout"
              ? "the secrets file lies inside a checkout: keep it elsewhere"
              : file.problem === "readable-by-others"
                ? "the secrets file is readable by others: chmod 600 it"
                : `the secrets file is unsafe (${file.problem}): use a regular file you own, not a link`,
            { source: "file", problem: file.problem },
          );
    read = async (from) => file.values.get(from) ?? null;
  } else {
    const provider = input.provider;
    if (!provider)
      return refuse(
        "secrets-refused",
        "agentPolicy.secrets.source is provider, and this dispatcher has no secret provider",
        { source: "provider", problem: "no-provider" },
      );
    read = async (from, name) => {
      const v = await provider({
        repository: scope.repository,
        repositoryKey: scope.repositoryKey,
        name,
        from,
      });
      return typeof v === "string" ? v : null;
    };
  }

  // The dispatcher's own credentials, by value: no alias, copy or file can hand one over.
  const controlValues = new Set(
    Object.entries(input.env)
      .filter(
        ([k, v]) =>
          typeof v === "string" &&
          v.length >= 8 &&
          (secretNameProblem(k, "from")?.startsWith("a control-plane") ||
            input.controlPlaneNames.includes(k)),
      )
      .map(([, v]) => v as string),
  );
  const values: Record<string, string> = {};
  const missing: string[] = [];
  const failed: string[] = [];
  for (const e of scope.entries.filter((x) => x.phases.includes(phase))) {
    let v: string | null;
    try {
      v = await read(e.from, e.name);
    } catch {
      // A provider's message may hold anything, the value included: only the name is kept.
      failed.push(e.name);
      continue;
    }
    if (v === null || v.length === 0 || v.length > MAX_VALUE || v.includes("\0")) {
      if (e.required) missing.push(e.name);
      continue;
    }
    if (v.length < MIN_SECRET_LENGTH)
      return refuse(
        "secrets-refused",
        `${e.name} is shorter than ${MIN_SECRET_LENGTH} characters, too short to mask in what the dispatcher keeps: use a real development key`,
        { problem: "too-short", name: e.name },
      );
    if (controlValues.has(v))
      return refuse(
        "secrets-refused",
        `${e.name} resolves to one of the dispatcher's control-plane credentials: use a dedicated development credential`,
        { problem: "control-plane-value", name: e.name },
      );
    values[e.name] = v;
  }
  if (failed.length > 0 || missing.length > 0) {
    const names = [...failed, ...missing];
    return refuse(
      "secrets-missing",
      scope.source === "environment"
        ? `set ${names.join(", ")} in the dispatcher's environment (from ${scope.entries
            .filter((e) => names.includes(e.name))
            .map((e) => e.from)
            .join(", ")}), then retry`
        : scope.source === "file"
          ? `add ${names.join(", ")} to the secrets file, then retry`
          : `the secret provider has no value for ${names.join(", ")}${failed.length > 0 ? " (it failed)" : ""}: fix it, then retry`,
      { source: scope.source, names: names.join(","), count: names.length, phase },
    );
  }
  return { ok: true, reason: null, remediation: "", detail: {}, values };
}

/**
 * The environment of the dispatcher's independent verification (issue #178 revision, R1): the
 * dispatcher's own environment without any secret-looking or control-plane variable and without
 * any variable a repository's secrets policy names (as a name or a source), plus exactly the
 * verification-phase values the job's grant approves. Never the agent's secrets, never the
 * dispatcher's publication, signing, webhook or Git credentials.
 *
 * What it cannot see: a credential the operator keeps under a name that looks like neither
 * (`DATABASE_URL`). Do not keep such variables in the dispatcher's environment, or name them in a
 * secrets policy, which removes them.
 */
export function verificationEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  config: DispatchConfig,
  secretLooking: RegExp,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const named = new Set<string>(config.events.webhooks.map((t) => t.secretEnv));
  for (const r of Object.values(config.repositories))
    for (const p of r.agentPolicy?.secrets?.pass ?? []) {
      named.add(p.name);
      named.add(p.from ?? p.name);
    }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string") continue;
    if (named.has(k) || secretLooking.test(k)) continue;
    if (secretNameProblem(k, "from")?.startsWith("a control-plane")) continue;
    out[k] = v;
  }
  return { ...out, ...values };
}

/** Masks every exact value in every string of a JSON-like structure. */
export function redactDeep<T>(value: T, secrets: readonly string[]): T {
  const known = secrets.filter((s) => s.length >= 8).sort((a, b) => b.length - a.length);
  if (known.length === 0) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      let out = v;
      for (const s of known) out = out.split(s).join("[redacted]");
      return out;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object")
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k) as string, walk(x)]));
    return v;
  };
  return walk(value) as T;
}
