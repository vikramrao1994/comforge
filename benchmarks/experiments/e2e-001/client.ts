/**
 * Cost: none by itself — builds the client's launch (arguments, settings, environment,
 * Seatbelt profile) and supervises one process; whether a model is reached depends on the
 * command it is given (the tests give it a scripted stand-in).
 *
 * Subscription-first execution of Claude Code (protocol.json `client`):
 *
 * - Authentication is the client's own login. No credential is read, copied or forwarded:
 *   every variable that would move a session to API billing or another provider is removed,
 *   and a session whose init event reports an `apiKeySource` other than "none" is killed
 *   before its first model turn completes (fail closed).
 * - Isolation (macOS): the whole client runs under a Seatbelt profile that denies reads of
 *   credential and personal locations, denies writes outside the run's world and the
 *   client's own per-project state, and allows outbound network only to TCP 443, loopback
 *   and the system resolver. Claude Code reads its subscription login from the login
 *   keychain through `/usr/bin/security`, so the keychain stays reachable to the session's
 *   own tools under the owner's account: that profile is NOT credential isolation, and a
 *   live run under it must accept the residuals by name in its signed authorization.
 *   Only a separate OS user removes them.
 * - Limits: wall clock and inactivity are hard (the process group is killed). Model turns
 *   and context tokens are SOFT thresholds: the installed client has no turn or token cap
 *   of its own, so they are observed from the stream and the group is killed at the first
 *   event past them; the overrun of that one turn is reported, never hidden.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

// ───────────────────────────── environment ─────────────────────────────

/** Never forwarded: each would change billing, provider or credential reach. */
export const FORBIDDEN_ENV: readonly RegExp[] = [
  /^ANTHROPIC_/,
  /^CLAUDE_CODE_USE_/,
  /^CLAUDE_CODE_OAUTH_TOKEN$/,
  /^CLAUDE_CONFIG_DIR$/,
  /^(AWS|GOOGLE|AZURE|GCLOUD)_/,
  /^OPENAI_/,
  /^(GH|GITHUB)_/,
  /^SSH_AUTH_SOCK$/,
  /^(GIT|SSH)_ASKPASS$/,
  /^NPM_TOKEN$/,
  /_API_KEY$/,
  /SECRET/,
  /PASSWORD/,
  /PRIVATE_KEY/,
];

/** The client's base environment; nothing else is inherited. */
export const BASE_ENV_NAMES = [
  "HOME",
  "USER",
  "LOGNAME",
  "PATH",
  "TMPDIR",
  "LANG",
  "TERM",
  "NO_COLOR",
  "DISABLE_AUTOUPDATER",
  "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
  // Set only under the egress-allowlist profile: the loopback proxy (egress.ts), never a credential.
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
] as const;
/**
 * Arm variables the client may receive. The two tokens authenticate only against the run's
 * synthetic GitHub on 127.0.0.1; they are synthetic constants, not credentials.
 */
export const ARM_ENV_NAMES = [
  "SYN_GH_ORIGIN",
  "SYN_GH_TOKEN",
  "ACME_TOKEN",
  "BENCH_TOOL_LOG",
  "COMFORGE_CLI_JS",
  // Not credentials: they make git skip the global and system config the Seatbelt profile
  // denies reads of (repository-001 sessions run git on real history).
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
] as const;

export function clientEnv(o: {
  home: string;
  user: string;
  tmpdir: string;
  path: string;
  arm: Record<string, string>;
  /** The egress proxy's loopback URL (egress-allowlist profile only). */
  proxyUrl?: string | null;
}): Record<string, string> {
  const unknown = Object.keys(o.arm).filter(
    (n) => !(ARM_ENV_NAMES as readonly string[]).includes(n) && n !== "PATH",
  );
  if (unknown.length)
    throw new Error(`arm environment names outside the allowlist: ${unknown.join(", ")}`);
  const env: Record<string, string> = {
    HOME: o.home,
    USER: o.user,
    LOGNAME: o.user,
    PATH: o.arm.PATH ?? o.path,
    TMPDIR: o.tmpdir,
    LANG: "en_US.UTF-8",
    TERM: "dumb",
    NO_COLOR: "1",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ...(o.proxyUrl
      ? { HTTPS_PROXY: o.proxyUrl, HTTP_PROXY: o.proxyUrl, NO_PROXY: "127.0.0.1,localhost" }
      : {}),
    ...Object.fromEntries(Object.entries(o.arm).filter(([n]) => n !== "PATH")),
  };
  const bad = forbiddenNames(env);
  if (bad.length) throw new Error(`forbidden names in the client environment: ${bad.join(", ")}`);
  return env;
}

export const forbiddenNames = (env: Record<string, string | undefined>) =>
  Object.keys(env).filter(
    (n) =>
      FORBIDDEN_ENV.some((p) => p.test(n)) ||
      ![...BASE_ENV_NAMES, ...ARM_ENV_NAMES].includes(n as never),
  );

// ───────────────────────────── launch ─────────────────────────────

/**
 * The headless launch. `--setting-sources project` loads no user settings (and with them no
 * user plugins or hooks); the fixture repositories carry no project settings. `--strict-mcp-config`
 * with the arm's own file excludes user MCP servers. `dontAsk` with `--permission-prompts none`
 * denies anything not pre-approved instead of waiting. `--bare` is not used: it skips keychain
 * reads, i.e. the subscription login.
 */
export function claudeArgs(o: {
  sessionId: string;
  resume: boolean;
  settingsFile: string;
  mcpConfigFile: string;
  tools: readonly string[];
  model: string;
}): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    ...(o.resume ? ["--resume", o.sessionId] : ["--session-id", o.sessionId]),
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--setting-sources",
    "project",
    "--settings",
    o.settingsFile,
    "--strict-mcp-config",
    "--mcp-config",
    o.mcpConfigFile,
    "--tools",
    o.tools.filter((t) => !t.startsWith("mcp__")).join(","),
    "--no-chrome",
    "--model",
    o.model,
  ];
}

/** Permission settings for every arm: the same allow list, the same denials. */
export function clientSettings(
  allowMcp: boolean,
  /** Further tools every arm of a plan allows alike, for example ToolSearch and Skill. */
  allowTools: readonly string[] = [],
): Record<string, unknown> {
  return {
    permissions: {
      allow: [
        "Read",
        "Edit",
        "Write",
        "Glob",
        "Grep",
        "Bash",
        ...(allowMcp ? ["mcp__comforge"] : []),
        ...allowTools,
      ],
      deny: [
        "WebFetch",
        "WebSearch",
        "Bash(curl:*)",
        "Bash(wget:*)",
        "Bash(ssh:*)",
        "Bash(scp:*)",
        "Bash(gh:*)",
        "Bash(security:*)",
        "Bash(sudo:*)",
        "Bash(open:*)",
        "Bash(osascript:*)",
        "Bash(launchctl:*)",
      ],
    },
  };
}

/** Claude Code's per-project state directory name for a working directory. */
export const claudeProjectDir = (cwd: string) => {
  // Claude Code names the directory after the resolved path (a run under /var/folders, a
  // symlink to /private/var/folders on macOS, writes to the /private one) with every character
  // other than a letter or digit replaced by "-" (the macOS temp root has "r_/" segments: the
  // client's own folders read "r--"). The profile must allow exactly that name, or the session
  // cannot write its transcript and cannot compact its context.
  const abs = path.resolve(cwd);
  return (existsSync(abs) ? realpathSync(abs) : abs).replace(/[^a-zA-Z0-9]/g, "-");
};

/** Locations no session may read, whatever the arm. */
export function sensitiveReadPaths(home: string): string[] {
  const h = (p: string) => path.join(home, p);
  return [
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".config/gcloud",
    ".config/gh",
    ".netrc",
    ".git-credentials",
    ".npmrc",
    ".docker",
    ".kube",
    ".zshrc",
    ".zshenv",
    ".zprofile",
    ".bashrc",
    ".bash_profile",
    ".profile",
    ".gitconfig",
    ".config/git",
    "Library/Mail",
    "Library/Messages",
    "Library/Cookies",
    "Library/Application Support/Google",
    "Library/Group Containers",
    "Library/Containers",
    "Desktop",
    "Documents",
    "Downloads",
    "Pictures",
    "Movies",
    "Music",
  ].map(h);
}

/** Seatbelt matches real paths, so a symlinked prefix (/var → /private/var) is resolved first. */
const real = (p: string) => {
  const abs = path.resolve(p);
  let head = abs;
  const tail: string[] = [];
  while (!existsSync(head) && path.dirname(head) !== head) {
    tail.unshift(path.basename(head));
    head = path.dirname(head);
  }
  try {
    return path.join(realpathSync(head), ...tail);
  } catch {
    // Privacy-protected folders (~/Library/Mail and similar) refuse even lstat; keep the path.
    return abs;
  }
};
const q = (p: string) => JSON.stringify(real(p));

/**
 * The Seatbelt profile for one run. Default-allow with explicit denials (the client and its
 * toolchain need broad system access), as in a supervisor that has run headless sessions
 * this way. The world root is the only writable tree besides temp and the client's own
 * state for this run's project; user configuration that would run code in a later session
 * (settings, CLAUDE.md, agents, commands, skills, plugins, hooks, user MCP servers) is never
 * writable. Network: loopback and the resolver, plus TCP 443 to any address unless `egress` is
 * "loopback-only", where the provider is reached only through the allowlisting proxy (egress.ts).
 */
export function seatbeltProfile(o: {
  home: string;
  worldRoot: string;
  cwd: string;
  denyRead?: string[];
  /** Read-only trees the session needs even under a denied location (the experiment's own install). */
  allowRead?: string[];
  /**
   * Regular expressions (Seatbelt regex syntax) of further paths no session may read, for
   * locations whose names are not known in advance. `allowRead` still wins over them.
   */
  denyReadRegex?: string[];
  egress?: "tcp-443" | "loopback-only";
}): string {
  const c = (p: string) => path.join(o.home, ".claude", p);
  const denyRead = [...sensitiveReadPaths(o.home), ...(o.denyRead ?? [])];
  const neverWritable = [
    path.join(o.home, ".claude.json"),
    path.join(o.home, ".claude.json.backup"),
    ...[
      "settings.json",
      "settings.local.json",
      "CLAUDE.md",
      "agents",
      "commands",
      "skills",
      "plugins",
      "hooks",
      "output-styles",
      "keybindings.json",
      "projects",
    ].map(c),
  ];
  return [
    "(version 1)",
    "(allow default)",
    `(deny file-read* ${denyRead.map((p) => `(subpath ${q(p)})`).join(" ")})`,
    ...(o.denyReadRegex?.length
      ? [
          `(deny file-read* ${o.denyReadRegex.map((r) => `(regex ${JSON.stringify(r)})`).join(" ")})`,
        ]
      : []),
    `(deny process-exec ${["/bin/launchctl", "/usr/bin/open", "/usr/bin/osascript", "/usr/bin/sudo", "/usr/bin/su", "/usr/bin/login", "/usr/bin/ssh", "/usr/bin/scp"].map((p) => `(literal ${JSON.stringify(p)})`).join(" ")})`,
    "(deny network-outbound)",
    ...((o.egress ?? "tcp-443") === "tcp-443"
      ? ['(allow network-outbound (remote tcp "*:443"))']
      : []),
    '(allow network-outbound (remote ip "localhost:*"))',
    '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
    `(deny file-write* (subpath ${q(o.home)}))`,
    `(allow file-write* (subpath ${q(o.worldRoot)}) (subpath ${q(c(""))}) (subpath ${q(path.join(o.home, "Library", "Caches"))}) (subpath "/private/tmp") (subpath "/private/var/folders"))`,
    `(deny file-write* ${neverWritable.map((p) => `(subpath ${q(p)})`).join(" ")})`,
    `(allow file-write* (subpath ${q(c(path.join("projects", claudeProjectDir(o.cwd))))}) (literal ${q(c("projects"))}))`,
    `(allow file-read* (subpath ${q(o.worldRoot)})${(o.allowRead ?? []).map((p) => ` (subpath ${q(p)})`).join("")})`,
    // Module resolution lstat()s every parent of an allowed tree; only those exact directories'
    // metadata is re-allowed, never a listing or a file inside them.
    ...ancestors(o.allowRead ?? []).map((d) => `(allow file-read-metadata (literal ${q(d)}))`),
    "",
  ].join("\n");
}

const ancestors = (trees: string[]) => {
  const out = new Set<string>();
  for (const t of trees)
    for (let d = path.dirname(real(t)); d !== path.dirname(d); d = path.dirname(d)) out.add(d);
  return [...out].sort();
};

/** Wraps a command in the profile (macOS only); elsewhere there is no supported isolation here. */
export function isolatedCommand(profileFile: string, command: string, args: string[]) {
  if (process.platform !== "darwin")
    throw new Error("isolation-unavailable: Seatbelt is macOS-only");
  return { command: "/usr/bin/sandbox-exec", args: ["-f", profileFile, command, ...args] };
}

// ───────────────────────────── supervision ─────────────────────────────

export interface SessionLimits {
  /** Hard: the process group is killed. */
  wallMs: number;
  /** Hard: no output for this long kills the group. */
  inactivityMs: number;
  /** Soft: killed at the first assistant message past it. */
  softMaxTurns: number | null;
  /** Soft: killed at the first assistant message whose context exceeds it. */
  softMaxContextTokens: number | null;
}

export type StopReason =
  | "exited"
  | "wall-clock"
  | "inactivity"
  | "soft-turns"
  | "soft-context-tokens"
  | "api-key-source"
  | "no-init"
  | "init-mismatch";

export interface SessionOutcome {
  stdout: string;
  stderrTail: string;
  code: number | null;
  stop: StopReason;
  wallMs: number;
  apiKeySource: string | null;
  /** What the init check found, when the session was stopped for it. */
  initProblem?: string | null;
  /** The provider's usage or rate limit was reached (the campaign stops; never a fallback). */
  quotaExhausted: boolean;
  observedTurns: number;
  peakContextTokens: number | null;
  /** Arrival time (ms from start) of each non-empty stdout line, for the sanitized trace. */
  lineTimes: number[];
}

// "You've hit your session limit · resets …" (also weekly and per-model variants), and the
// `system/api_retry` error categories the client documents for limits and billing.
const QUOTA =
  /hit your [a-z ]*limit|session limit|weekly limit|usage limit|rate[ _-]?limit|billing_error|quota|too many requests/i;

/** Whether a finished session ended on the provider's limits rather than on the task. */
export function quotaSignal(resultLine: Record<string, unknown> | null, stderr: string): boolean {
  if (resultLine && resultLine.is_error === true) {
    const text = JSON.stringify([resultLine.result, resultLine.subtype, resultLine.error]);
    if (QUOTA.test(text)) return true;
  }
  return QUOTA.test(stderr.slice(-4000));
}

/**
 * Runs one client process in its own process group and supervises it from its stream. The
 * prompt goes in on stdin, never on the command line. On every stop the whole group is
 * killed, so tool subprocesses do not outlive the session.
 */
export async function superviseSession(o: {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
  stdin: string;
  limits: SessionLimits;
  /** Subscription mode requires "none"; API mode passes null to skip the check. */
  requiredApiKeySource: string | null;
  /**
   * Checks the init event against what was preregistered; a returned problem kills the session
   * at once ("init-mismatch"), before it does any work.
   */
  initCheck?: (init: Record<string, unknown>) => string | null;
}): Promise<SessionOutcome> {
  const started = performance.now();
  const child = spawn(o.command, o.args, {
    cwd: o.cwd,
    env: o.env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  let stop: StopReason = "exited";
  let stdout = "";
  let stderr = "";
  let apiKeySource: string | null = null;
  let sawInit = false;
  let initProblem: string | null = null;
  let turns = 0;
  let peak: number | null = null;
  let result: Record<string, unknown> | null = null;
  let retryQuota = false;
  const lineTimes: number[] = [];
  const seen = new Set<string>();
  const killGroup = (why: StopReason) => {
    if (stop === "exited") stop = why;
    try {
      process.kill(-(child.pid as number), "SIGKILL");
    } catch {}
  };
  let idle = setTimeout(() => killGroup("inactivity"), o.limits.inactivityMs);
  const wall = setTimeout(() => killGroup("wall-clock"), o.limits.wallMs);
  child.stderr.on("data", (d) => {
    stderr = `${stderr}${d}`.slice(-16_000);
  });
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    stdout += `${line}\n`;
    if (line.trim()) lineTimes.push(Math.round(performance.now() - started));
    clearTimeout(idle);
    idle = setTimeout(() => killGroup("inactivity"), o.limits.inactivityMs);
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    if (m.type === "system" && m.subtype === "init") {
      sawInit = true;
      apiKeySource = typeof m.apiKeySource === "string" ? m.apiKeySource : null;
      if (o.requiredApiKeySource !== null && apiKeySource !== o.requiredApiKeySource)
        killGroup("api-key-source");
      else if (o.initCheck) {
        initProblem = o.initCheck(m);
        if (initProblem) killGroup("init-mismatch");
      }
    } else if (m.type === "assistant") {
      if (o.requiredApiKeySource !== null && !sawInit) killGroup("no-init");
      const msg = m.message as { id?: string; usage?: Record<string, number> } | undefined;
      const id = msg?.id ?? `anon-${seen.size}`;
      if (!seen.has(id)) {
        seen.add(id);
        turns++;
        const u = msg?.usage ?? {};
        const ctx =
          (u.input_tokens ?? 0) +
          (u.cache_creation_input_tokens ?? 0) +
          (u.cache_read_input_tokens ?? 0);
        peak = Math.max(peak ?? 0, ctx);
        if (o.limits.softMaxTurns !== null && turns > o.limits.softMaxTurns)
          killGroup("soft-turns");
        if (o.limits.softMaxContextTokens !== null && ctx > o.limits.softMaxContextTokens)
          killGroup("soft-context-tokens");
      }
    } else if (m.type === "result") result = m;
    else if (
      m.type === "system" &&
      m.subtype === "api_retry" &&
      QUOTA.test(JSON.stringify(m.error ?? ""))
    )
      retryQuota = true;
  });
  child.stdin.end(o.stdin);
  const code = await new Promise<number | null>((resolve) => child.on("close", (c) => resolve(c)));
  clearTimeout(idle);
  clearTimeout(wall);
  // Descendants that ignored the parent's exit are killed with the group.
  try {
    process.kill(-(child.pid as number), "SIGKILL");
  } catch {}
  return {
    stdout,
    stderrTail: stderr.slice(-2000),
    code,
    stop,
    wallMs: Math.round(performance.now() - started),
    apiKeySource,
    initProblem,
    quotaExhausted: (retryQuota && code !== 0) || quotaSignal(result, stderr),
    observedTurns: turns,
    peakContextTokens: peak,
    lineTimes,
  };
}

/**
 * Preflight: the client is logged in with the subscription (`claude auth status`, documented
 * `authMethod` "claude.ai"). Run with the same sanitized environment the sessions get, so an
 * API key elsewhere in the owner's shell cannot change the answer.
 */
export function authPreflight(
  claudeBin: string,
  env: Record<string, string>,
  run: (
    cmd: string,
    args: string[],
    env: Record<string, string>,
  ) => { status: number | null; stdout: string } = (c, a, e) => {
    const r = spawnSync(c, a, { env: e, encoding: "utf8", timeout: 30_000 });
    return { status: r.status, stdout: r.stdout ?? "" };
  },
): { ok: boolean; authMethod: string | null; problem: string | null } {
  const r = run(claudeBin, ["auth", "status"], env);
  let method: string | null = null;
  try {
    method = (JSON.parse(r.stdout) as { authMethod?: string }).authMethod ?? null;
  } catch {}
  if (r.status !== 0) return { ok: false, authMethod: method, problem: "not logged in" };
  if (method !== "claude.ai")
    return {
      ok: false,
      authMethod: method,
      problem: `authMethod is ${method}, not the subscription login`,
    };
  return { ok: true, authMethod: method, problem: null };
}
