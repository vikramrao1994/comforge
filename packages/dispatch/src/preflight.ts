import { spawnSync } from "node:child_process";
import { accessSync, constants, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { Reason } from "./model.ts";
import { commandAllowed, type EffectivePolicy } from "./policy.ts";

/**
 * 0.4.0 (issue #175 revision, R2): the launch preflight, in the launch's own context: the
 * governed checkout the agent will work in, the PATH and policy it will have. The dispatcher runs
 * it on the launch path after the checkout is prepared and before a launch is recorded, so a
 * failure here spends nothing; `doctor` reports the parts it can check without a checkout.
 *
 * Passive only: programs are resolved on the agent's PATH (never run), the checkout's committed
 * client settings are read as data, and the one probe is `git ls-files` in the fresh checkout,
 * run by the supervisor, never by the agent. Nothing from the repository is executed. Findings
 * carry names and closed codes, never file contents, values or paths outside the checkout.
 */

export const PREFLIGHT_CHECKS = [
  /** The repository's agent policy can be enforced by this client (or is acknowledged). */
  "policy",
  /** Programs the operator declared the agent's work needs (`agentPolicy.requires`). */
  "required-programs",
  /** The client's project hooks: each hook's program resolves on the agent's PATH. */
  "hook-commands",
  /** The repository's validation commands: present, and allowed by an enforced policy. */
  "validation-commands",
  /** Each command an enforced policy allows: its program resolves. */
  "policy-commands",
  /** Each MCP server the policy gives: a regular executable outside any checkout. */
  "mcp-servers",
  /** No `.env` file provisioned into the checkout (a committed one is the repository's own). */
  "env-files",
  /** The checkout's client settings do not allow more than an enforced policy. */
  "client-settings",
  /** An owner's answer to the agent's request can be handed to the next launch. */
  "answer-input",
  /**
   * 0.5.0 (issue #178): the repository's named secrets: the client can carry them, the grant
   * approves their scope, none is a control-plane credential, each required one has a value.
   */
  "secrets",
  /**
   * Issue #181 (5): what the repository's verification needs beyond its commands is installed
   * where the lifecycle runs (the validation engine of `verification.security`).
   */
  "verification",
] as const;
export type PreflightCheckId = (typeof PREFLIGHT_CHECKS)[number];

export interface PreflightFinding {
  check: PreflightCheckId;
  ok: boolean;
  /** The job's reason when it fails. */
  reason: Reason | null;
  /** Where the fix belongs. */
  source:
    | "repository-policy"
    | "dispatch-config"
    | "repository"
    | "checkout-setup"
    /** 0.5.0 (issue #178): the job's authorization does not cover it; a new grant does. */
    | "authorization";
  /** True: fixing the named cause and retrying can succeed with the same authorization. */
  retryable: boolean;
  /** One sentence for a person. */
  remediation: string;
  /** Names and codes only. */
  detail: Record<string, string | number | boolean | null>;
}

export interface PreflightInput {
  checkout: string;
  policy: EffectivePolicy;
  /** The PATH the agent will have (`agentEnvironment` under the policy). */
  agentPath: string;
  /** Whether the client runs the checkout's project hooks (`.claude/settings.json`). */
  projectHooks: boolean;
  /** Under an enforced policy: the client's allowlist, to compare its project settings with. */
  allowedTools?: readonly string[];
  /** The repository's validation commands, from the lifecycle's trusted configuration. */
  validation:
    | readonly {
        name: string;
        run: readonly string[];
        requires?: { programs?: readonly string[] };
      }[]
    | null;
  /** `.env*` regular files the boundary scan found (names inside the checkout). */
  envFiles: readonly string[];
  /** Roots an MCP server's program must not lie in (the primary and governed checkouts). */
  forbiddenRoots: readonly string[];
  /** Revision 2 (R8): the dispatcher's MCP proxy (runtime and script), checked like a server. */
  mcpProxy?: { executable: string; script: string };
  /**
   * 0.8.0 (issue #206 R5): names set in the dispatcher's environment (values never), to check a
   * remote MCP server's credential before a launch is spent.
   */
  dispatcherEnv?: readonly string[];
  /** Which of `names` the checkout tracks; null when Git cannot say. Injectable for tests. */
  tracked?: (checkout: string, names: readonly string[]) => Set<string> | null;
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);
const META = /[|&;<>()`\\*?[\]{}]/;

function isExecutableFile(file: string): boolean {
  try {
    const real = realpathSync(file);
    accessSync(real, constants.X_OK);
    return statSync(real).isFile();
  } catch {
    return false;
  }
}

/** Where a program word resolves: on the agent's PATH, or (with a slash) in the checkout. */
export function resolveProgram(word: string, checkout: string, agentPath: string): string | null {
  if (word.includes("/")) {
    const file = path.isAbsolute(word) ? word : path.resolve(checkout, word);
    return isExecutableFile(file) ? file : null;
  }
  for (const dir of agentPath.split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, word);
    if (isExecutableFile(file)) return file;
  }
  return null;
}

/** A script a shell is asked to run (`sh check.sh`): it must exist in the checkout. */
function scriptOf(words: readonly string[]): string | null {
  const [program, next] = words;
  if (!program || !SHELLS.has(path.basename(program)) || !next || next.startsWith("-")) return null;
  return next;
}

function fileIn(checkout: string, rel: string): boolean {
  try {
    return statSync(path.resolve(checkout, rel)).isFile();
  } catch {
    return false;
  }
}

/** A hook's command as words: the project-dir variable filled in, quotes and assignments dropped. */
export function hookWords(command: string, checkout: string): string[] | null {
  // Split first, then fill the project directory in: a checkout path with spaces stays one word.
  const words = command
    .trim()
    .split(/\s+/)
    .map((w) =>
      w
        .replace(/"\$\{?CLAUDE_PROJECT_DIR\}?"/g, checkout)
        .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, checkout)
        .replace(/^['"]|['"]$/g, ""),
    )
    .filter((w) => w.length > 0);
  while (words.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0] as string)) words.shift();
  const first = words[0];
  // A shell built-in is no program to find, and a line built from several commands is not read.
  if (!first || META.test(first) || first.includes("$") || SHELL_BUILTINS.has(first)) return null;
  return words;
}

const SHELL_BUILTINS = new Set([
  "cd",
  "export",
  "true",
  "false",
  "test",
  "[",
  "echo",
  "exit",
  "set",
  "source",
  ".",
  ":",
  "exec",
]);

/** A name from the repository, as diagnostics carry it: bounded, or a closed placeholder. */
const safeName = (s: string) => (/^[A-Za-z0-9._+-]{1,64}$/.test(s) ? s : "unnamed");

function readJson(file: string): unknown {
  return readSettings(file).value;
}

/** A settings file: absent, read, or present but unreadable (too large, not JSON, not an object). */
function readSettings(file: string): { state: "absent" | "ok" | "unreadable"; value: unknown } {
  let size: number;
  try {
    size = statSync(file).size;
  } catch (error) {
    return (error as { code?: string }).code === "ENOENT"
      ? { state: "absent", value: null }
      : { state: "unreadable", value: null };
  }
  if (size > 1_048_576) return { state: "unreadable", value: null };
  try {
    const value: unknown = JSON.parse(readFileSync(file, "utf8"));
    return value && typeof value === "object" && !Array.isArray(value)
      ? { state: "ok", value }
      : { state: "unreadable", value: null };
  } catch {
    return { state: "unreadable", value: null };
  }
}

/** Under an enforced policy, the only settings keys a repository may commit (anything else widens). */
const ENFORCED_SETTINGS_KEYS = new Set(["$schema", "hooks", "permissions"]);

/**
 * Issue #181 (10): `env` keys in a repository's committed client settings that choose a model, a
 * token budget or what the client reports about itself, and so grant nothing: no tool, command,
 * directory, endpoint, proxy or credential. Under an enforced policy an `env` block of only these
 * (string values, bounded) is not a widening; any other key still is, and is named.
 */
export const BENIGN_SETTINGS_ENV = new Set([
  "CLAUDE_CODE_SUBAGENT_MODEL",
  "ANTHROPIC_MODEL",
  "ANTHROPIC_SMALL_FAST_MODEL",
  "ANTHROPIC_DEFAULT_OPUS_MODEL",
  "ANTHROPIC_DEFAULT_SONNET_MODEL",
  "ANTHROPIC_DEFAULT_HAIKU_MODEL",
  "CLAUDE_CODE_MAX_OUTPUT_TOKENS",
  "MAX_THINKING_TOKENS",
  "DISABLE_TELEMETRY",
  "DISABLE_ERROR_REPORTING",
  "DISABLE_AUTOUPDATER",
  "DISABLE_COST_WARNINGS",
  "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
]);

/** The `env` keys of a settings file that are not benign (all of them when `env` is not an object). */
function widenedEnv(env: unknown): string[] {
  if (env === null || typeof env !== "object" || Array.isArray(env)) return ["env"];
  return Object.entries(env as Record<string, unknown>)
    .filter(
      ([k, v]) =>
        !BENIGN_SETTINGS_ENV.has(k) ||
        typeof v !== "string" ||
        v.length > 200 ||
        !/^[\w.:@/-]*$/.test(v),
    )
    .map(([k]) => (/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(k) ? k : "env"));
}
const ENFORCED_PERMISSION_KEYS = new Set([
  "allow",
  "deny",
  "ask",
  "defaultMode",
  "disableBypassPermissionsMode",
  "additionalDirectories",
]);

/** The project hooks' commands in a Claude Code settings object, with the event each is for. */
function hookCommands(settings: unknown): { event: string; command: string }[] {
  const hooks = (settings as { hooks?: unknown } | null)?.hooks;
  if (!hooks || typeof hooks !== "object") return [];
  const out: { event: string; command: string }[] = [];
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    for (const g of groups)
      for (const h of Array.isArray((g as { hooks?: unknown })?.hooks)
        ? ((g as { hooks: unknown[] }).hooks as unknown[])
        : [])
        if (
          (h as { type?: unknown })?.type === "command" &&
          typeof (h as { command?: unknown }).command === "string"
        )
          out.push({ event, command: (h as { command: string }).command });
  }
  return out.slice(0, 64);
}

/** Git's own answer, in the fresh checkout, with a minimal environment. */
export function gitTracked(checkout: string, names: readonly string[]): Set<string> | null {
  if (names.length === 0) return new Set();
  const r = spawnSync(
    "git",
    [
      "-c",
      "core.fsmonitor=false",
      "--literal-pathspecs",
      "-C",
      checkout,
      "ls-files",
      "-z",
      "--",
      ...names,
    ],
    {
      encoding: "utf8",
      env: { PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" },
      timeout: 30_000,
    },
  );
  if (r.status !== 0) return null;
  return new Set(r.stdout.split("\0").filter((n) => n.length > 0));
}

export function runPreflight(input: PreflightInput): PreflightFinding[] {
  const out: PreflightFinding[] = [];
  const { checkout, policy, agentPath } = input;
  const fail = (f: Omit<PreflightFinding, "ok">) => out.push({ ...f, ok: false });
  const pass = (check: PreflightCheckId) =>
    out.push({
      check,
      ok: true,
      reason: null,
      source: "repository-policy",
      retryable: true,
      remediation: "",
      detail: {},
    });
  const enforced = policy.mode === "enforce";
  const allowlisted = enforced && policy.commands.enforcement === "enforced";

  // 1. The policy itself.
  const refusal = policy.refusals[0];
  if (refusal)
    fail({
      check: "policy",
      reason: "policy-unenforceable",
      source: "repository-policy",
      retryable: true,
      remediation: `${policy.agent} cannot enforce this repository's ${refusal.capability} policy: use a client that can, or acknowledge it in agentPolicy.unenforced.${policy.agent}`,
      detail: { capability: refusal.capability, agent: policy.agent },
    });
  else pass("policy");

  // 2. Programs the operator declared.
  const missingRequired = policy.requires.filter((p) => !resolveProgram(p, checkout, agentPath));
  if (missingRequired.length > 0)
    fail({
      check: "required-programs",
      reason: "preflight-failed",
      source: "repository-policy",
      retryable: true,
      remediation: `add the directory of ${missingRequired.join(", ")} to the agent's PATH (agentPolicy.path, or agents.clients.<id>.path)`,
      detail: { missing: missingRequired.slice(0, 8).join(","), count: missingRequired.length },
    });
  else pass("required-programs");

  // 3. Project hooks run on every tool call: a hook whose program is missing denies every call.
  if (input.projectHooks) {
    const missing: { event: string; program: string }[] = [];
    let unanalyzable = 0;
    for (const file of [".claude/settings.json"]) {
      for (const h of hookCommands(readJson(path.join(checkout, file)))) {
        const words = hookWords(h.command, checkout);
        if (!words) {
          unanalyzable += 1;
          continue;
        }
        const program = words[0] as string;
        const script = scriptOf(words);
        if (!resolveProgram(program, checkout, agentPath))
          missing.push({ event: h.event, program: safeName(path.basename(program)) });
        else if (script && !fileIn(checkout, script))
          missing.push({ event: h.event, program: safeName(path.basename(script)) });
      }
    }
    if (missing.length > 0)
      fail({
        check: "hook-commands",
        reason: "preflight-failed",
        source: "dispatch-config",
        retryable: true,
        remediation: `the project hook for ${missing[0]?.event} runs ${missing[0]?.program}, which is not on the agent's PATH: add its directory (agentPolicy.path or agents.clients.<id>.path)`,
        detail: {
          hook: missing[0]?.event ?? null,
          program: missing[0]?.program ?? null,
          count: missing.length,
          unanalyzable,
        },
      });
    else out.push({ ...okFinding("hook-commands"), detail: { unanalyzable } });
  }

  // 4. The repository's validation commands: the agent is told to run them before it reports.
  if (input.validation) {
    for (const v of input.validation) {
      const words = [...v.run];
      const program = words[0];
      const script = scriptOf(words);
      if (!program || !resolveProgram(program, checkout, agentPath)) {
        fail({
          check: "validation-commands",
          reason: "preflight-failed",
          source: "dispatch-config",
          retryable: true,
          remediation: `the validation command ${v.name} runs ${program ? path.basename(program) : "nothing"}, which is not on the agent's PATH: add its directory`,
          detail: { command: v.name, problem: "program-unavailable" },
        });
        break;
      }
      // 0.8.0 (issue #206 R1): the programs the check declares it runs besides its first word
      // (Cargo behind a script): missing on the agent's PATH, the launch is refused, unspent.
      const undeclared = (v.requires?.programs ?? []).filter(
        (p) => !resolveProgram(p, checkout, agentPath),
      );
      if (undeclared.length > 0) {
        fail({
          check: "validation-commands",
          reason: "preflight-failed",
          source: "dispatch-config",
          retryable: true,
          remediation: `the validation command ${v.name} needs ${undeclared.join(", ")}, which ${undeclared.length === 1 ? "is" : "are"} not on the agent's PATH: add ${undeclared.length === 1 ? "its directory" : "their directories"}`,
          detail: {
            command: v.name,
            problem: "required-program-unavailable",
            program: undeclared[0] ?? null,
          },
        });
        break;
      }
      if (script && !fileIn(checkout, script)) {
        fail({
          check: "validation-commands",
          reason: "preflight-failed",
          source: "repository",
          retryable: true,
          remediation: `the validation command ${v.name} runs a script the checkout does not hold`,
          detail: { command: v.name, problem: "script-missing" },
        });
        break;
      }
      if (allowlisted && !commandAllowed(words, policy.commands.allowed)) {
        fail({
          check: "validation-commands",
          reason: "preflight-failed",
          source: "repository-policy",
          retryable: true,
          remediation: `the repository's validation command ${v.name} is not allowed by its agent policy: add it to agentPolicy.commands`,
          detail: { command: v.name, problem: "denied-by-policy" },
        });
        break;
      }
    }
    if (!out.some((f) => f.check === "validation-commands")) pass("validation-commands");
  }

  // 5. The commands an enforced policy allows: a typo here would deny the agent its own tools.
  if (allowlisted) {
    const missing = policy.commands.allowed.filter(
      (c) => !resolveProgram(c.split(" ")[0] as string, checkout, agentPath),
    );
    if (missing.length > 0)
      fail({
        check: "policy-commands",
        reason: "preflight-failed",
        source: "repository-policy",
        retryable: true,
        remediation: `the allowed command "${missing[0]}" names a program not on the agent's PATH`,
        detail: { command: missing[0] ?? null, count: missing.length },
      });
    else pass("policy-commands");
  }

  // 6. MCP servers the policy gives: a program the repository cannot have chosen.
  for (const s of policy.mcp.servers) {
    let problem: string | null = null;
    if (s.url) {
      // A remote server: nothing is started for it but the relay; its credential, by name, must
      // be in the dispatcher's environment (it never reaches the agent).
      const secret =
        s.auth?.kind === "bearer"
          ? s.auth.secret
          : s.auth?.kind === "oauth"
            ? s.auth.refreshSecret
            : null;
      if (secret && input.dispatcherEnv && !input.dispatcherEnv.includes(secret))
        problem = "auth-missing";
      if (!problem && input.mcpProxy)
        for (const file of [input.mcpProxy.executable, input.mcpProxy.script]) {
          const why = unsafeProgram(file, input.forbiddenRoots);
          if (why) problem = `proxy-${why}`;
        }
      if (problem) {
        fail({
          check: "mcp-servers",
          reason: "preflight-failed",
          source: "repository-policy",
          retryable: true,
          remediation: `the remote MCP server ${s.id} cannot be reached as configured (${problem}): ${problem === "auth-missing" ? "set its credential in the dispatcher's environment" : "reinstall the dispatcher"}`,
          detail: { server: s.id, problem },
        });
        break;
      }
      continue;
    }
    try {
      const real = realpathSync(s.command);
      const st = statSync(real);
      accessSync(real, constants.X_OK);
      if (!st.isFile()) problem = "not-a-file";
      else if ((st.mode & 0o022) !== 0) problem = "writable-by-others";
      else
        for (const root of input.forbiddenRoots) {
          let r = root;
          try {
            r = realpathSync(root);
          } catch {}
          const rel = path.relative(r, real);
          if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)))
            problem = "inside-checkout";
        }
    } catch {
      problem = "unavailable";
    }
    // A relative path-like argument would resolve against wherever the server runs.
    if (
      !problem &&
      s.args.some((a) => !path.isAbsolute(a) && (a.includes("/") || a.startsWith(".")))
    )
      problem = "relative-path-argument";
    // The proxy that would start it: the same checks as a server's own program.
    if (!problem && s.mode === "proxied" && input.mcpProxy)
      for (const file of [input.mcpProxy.executable, input.mcpProxy.script]) {
        const why = unsafeProgram(file, input.forbiddenRoots);
        if (why) problem = `proxy-${why}`;
      }
    // Its arguments must not name a file inside a checkout either (the checkout itself, as a
    // whole argument, is fine): a server must not run the repository's own code.
    if (!problem)
      for (const arg of s.args)
        for (const root of input.forbiddenRoots) {
          if (!path.isAbsolute(arg) || path.resolve(arg) === path.resolve(root)) continue;
          const rel = path.relative(path.resolve(root), path.resolve(arg));
          if (!rel.startsWith("..") && !path.isAbsolute(rel)) problem = "args-inside-checkout";
        }
    if (problem) {
      fail({
        check: "mcp-servers",
        reason: "preflight-failed",
        source: "repository-policy",
        retryable: true,
        remediation: `the MCP server ${s.id} cannot be started safely (${problem}): fix agentPolicy.mcp.${s.id}.command`,
        detail: { server: s.id, problem },
      });
      break;
    }
  }
  if (policy.mcp.servers.length > 0 && !out.some((f) => f.check === "mcp-servers"))
    pass("mcp-servers");

  // 7. A `.env` file the repository does not track was provisioned into the checkout.
  if (input.envFiles.length > 0) {
    const tracked = (input.tracked ?? gitTracked)(checkout, input.envFiles);
    const provisioned =
      tracked === null ? [...input.envFiles] : input.envFiles.filter((n) => !tracked.has(n));
    if (provisioned.length > 0)
      fail({
        check: "env-files",
        reason: "checkout-unsafe",
        source: "checkout-setup",
        retryable: true,
        remediation:
          "the checkout setup copied a .env file into the governed checkout: give secrets to the processes that need them outside it",
        detail: {
          problem: tracked === null ? "env-file-unverifiable" : "env-file",
          name: provisioned[0] ?? null,
          count: provisioned.length,
        },
      });
    else pass("env-files");
  } else pass("env-files");

  // 8. Under an enforced allowlist the checkout's own settings must not allow more.
  if (allowlisted && input.allowedTools) {
    const allowed = new Set(input.allowedTools);
    const read = readSettings(path.join(checkout, ".claude", "settings.json"));
    const settings = read.value as {
      permissions?: { allow?: unknown; additionalDirectories?: unknown };
    } | null;
    // Keys that would change what the session runs or loads (env, helper commands, plugins...).
    // Issue #181 (10): an `env` block of benign keys only is not counted; any other key is named.
    const envKeys =
      settings && "env" in settings ? widenedEnv((settings as { env?: unknown }).env) : [];
    const otherKeys = settings
      ? Object.keys(settings).filter(
          (k) => !ENFORCED_SETTINGS_KEYS.has(k) && !(k === "env" && envKeys.length === 0),
        ).length +
        (settings.permissions && typeof settings.permissions === "object"
          ? Object.keys(settings.permissions).filter((k) => !ENFORCED_PERMISSION_KEYS.has(k)).length
          : 0)
      : 0;
    const extra = Array.isArray(settings?.permissions?.allow)
      ? (settings?.permissions?.allow as unknown[]).filter(
          (r): r is string => typeof r === "string" && !allowed.has(r),
        )
      : [];
    const dirs = Array.isArray(settings?.permissions?.additionalDirectories)
      ? (settings?.permissions?.additionalDirectories as unknown[]).length
      : 0;
    if (read.state === "unreadable")
      fail({
        check: "client-settings",
        reason: "policy-widened",
        source: "repository",
        retryable: false,
        remediation:
          "the repository's .claude/settings.json cannot be read as settings (too large or not JSON): under an enforced policy it is refused rather than trusted",
        detail: { problem: "unreadable" },
      });
    else if (extra.length > 0 || dirs > 0 || otherKeys > 0)
      fail({
        check: "client-settings",
        reason: "policy-widened",
        source: "repository",
        retryable: false,
        remediation:
          envKeys.length > 0
            ? `the repository's .claude/settings.json sets env ${[...new Set(envKeys)].slice(0, 8).join(", ")}, which can change what the session runs or where it connects (only model, token and telemetry selectors are accepted under an enforced policy): remove them from the settings on the base branch, or give the agent what it needs through the policy`
            : "the repository's .claude/settings.json allows more than its agent policy (allow rules, directories, or keys such as env, helper commands or plugins): change the policy, or the settings on the base branch",
        detail: {
          allowRules: extra.length,
          additionalDirectories: dirs,
          otherKeys,
          ...(envKeys.length > 0 ? { envKeys: [...new Set(envKeys)].slice(0, 8).join(",") } : {}),
        },
      });
    else pass("client-settings");
  }
  return out;
}

/** Why a program cannot be trusted to run (null when it can): missing, shared or in a checkout. */
function unsafeProgram(file: string, roots: readonly string[]): string | null {
  try {
    const real = realpathSync(file);
    const st = statSync(real);
    if (!st.isFile()) return "not-a-file";
    if ((st.mode & 0o022) !== 0) return "writable-by-others";
    for (const root of roots) {
      let r = root;
      try {
        r = realpathSync(root);
      } catch {}
      const rel = path.relative(r, real);
      if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return "inside-checkout";
    }
    return null;
  } catch {
    return "unavailable";
  }
}

function okFinding(check: PreflightCheckId): PreflightFinding {
  return {
    check,
    ok: true,
    reason: null,
    source: "repository-policy",
    retryable: true,
    remediation: "",
    detail: {},
  };
}

/** The first failure, which decides the job's reason; null when every check passed. */
export const firstFailure = (findings: readonly PreflightFinding[]) =>
  findings.find((f) => !f.ok) ?? null;
