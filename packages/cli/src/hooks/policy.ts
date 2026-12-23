/**
 * The tool-call policy: a pure, agent-neutral decision over one tool call an agent is about to
 * make. A client adapter (Claude Code's PreToolUse hook today) turns its event into a `ToolCall`
 * and the decision into its own output; nothing here knows a client.
 *
 * What it governs: remote Git and GitHub writes, package publication, credential printing and
 * the hook's own configuration, within the tool paths it can see (a shell command line, an MCP
 * tool name, a file edit). Everything else passes through to the client's own permission checks:
 * this policy never grants a call, it only denies one or lets it continue unchanged.
 *
 * What it is not: a shell, a sandbox or a complete command detector. It classifies the literal
 * text of a command line; a script file, an alias, a function, a variable holding a command, a
 * second credential or a network client it does not model is a residual bypass, closed only by
 * the repository's CI, restricted credentials and the owner's controls. See
 * docs/agents/tool-call-enforcement.md.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { type SimpleCommand, splitCommandLine } from "./shell.ts";

export const POLICY_VERSION = "comforge-tool-policy/v1";

export const MODES = ["off", "observe", "enforce"] as const;
export type Mode = (typeof MODES)[number];

export type ToolCall =
  | { kind: "shell"; command: string }
  | { kind: "mcp"; server: string; tool: string }
  | { kind: "file-write"; path: string; projectDir: string }
  | { kind: "other"; tool: string };

/** redirect: a Comforge workflow does this; prohibited: an owner action; opaque: cannot check. */
export type RuleClass = "redirect" | "prohibited" | "opaque";

export interface Rule {
  code: string;
  class: RuleClass;
  guidance: string;
}

/** Stable reason codes. A code is never renamed or reused for another meaning. */
export const RULES = {
  "git-push": {
    class: "redirect",
    guidance:
      "Push through Comforge instead: `comforge verify <TICKET>`, then `comforge publish <TICKET> --title …` (or `comforge deliver`). Run it without --execute first and read the plan; --execute needs the owner's authorization for the ticket. Local commits are unaffected.",
  },
  "git-force-push": {
    class: "prohibited",
    guidance:
      "Force-pushing rewrites published history. It is an owner action and Comforge has no command for it; ask the owner.",
  },
  "remote-ref-delete": {
    class: "prohibited",
    guidance:
      "Deleting a remote branch or tag is an owner action (`comforge cleanup` removes only what the lifecycle created, after a merge). Ask the owner.",
  },
  "github-pr-write": {
    class: "redirect",
    guidance:
      "Create or update the pull request through `comforge publish <TICKET> --title …` or `comforge deliver` (plan first, --execute with the owner's authorization).",
  },
  "github-comment": {
    class: "redirect",
    guidance:
      "A completion record goes through `comforge complete --result FILE`, an advisory review through `comforge review publish`. Any other comment is the owner's to post.",
  },
  "github-issue-create": {
    class: "redirect",
    guidance:
      "A specification issue is published with `comforge spec publish <TICKET> …` (plan first). Other issues are the owner's to create.",
  },
  "github-merge": {
    class: "prohibited",
    guidance: "Merging is an owner action; Comforge never merges. Ask the owner.",
  },
  "github-review": {
    class: "prohibited",
    guidance:
      "Approving, requesting changes or submitting a native review is an owner action. For an advisory review comment use `comforge review publish`.",
  },
  "github-close": {
    class: "prohibited",
    guidance:
      "Closing, reopening, locking, transferring or deleting an issue or pull request is an owner action. Ask the owner.",
  },
  "github-release": {
    class: "prohibited",
    guidance: "Releases are an owner action. Ask the owner.",
  },
  "github-admin": {
    class: "prohibited",
    guidance:
      "Repository settings, secrets, variables, workflows, rulesets and deploy keys are owner actions. Ask the owner.",
  },
  "github-write": {
    class: "prohibited",
    guidance:
      "A direct GitHub write skips Comforge's authorization and write ledger, and no Comforge command does this one. Ask the owner.",
  },
  "github-api-write": {
    class: "redirect",
    guidance:
      "A direct GitHub API write skips Comforge's authorization and write ledger. Use the Comforge command for it (`publish`, `deliver`, `complete`, `spec publish`, `review publish`, `artifacts attach`); otherwise ask the owner.",
  },
  "package-publish": {
    class: "prohibited",
    guidance: "Publishing a package is an owner release action. Ask the owner.",
  },
  "credential-exposure": {
    class: "prohibited",
    guidance:
      "Printing a GitHub credential would let any later command bypass this policy. Comforge commands read the configured credential themselves.",
  },
  "hook-config-write": {
    class: "prohibited",
    guidance:
      "The agent settings that hold this policy are the owner's to change (`comforge agent hooks uninstall` is an owner command). Ask the owner.",
  },
  "dispatch-control": {
    class: "prohibited",
    guidance:
      "Authorizing, starting, resuming, retrying, recovering, cancelling or feeding the local dispatcher is the owner's decision, made outside an agent session (`comforge dispatch status` and `inspect` stay readable). Ask the owner.",
  },
  "mcp-unidentified-write": {
    class: "opaque",
    guidance:
      "This MCP tool looks like a pull request write on a server the policy does not know. If the server is GitHub, use the Comforge command for the write; the owner declares the server's identity in the hook configuration (`--github-server NAME`, or `--other-server NAME` for a server that is not GitHub).",
  },
  "opaque-governed": {
    class: "opaque",
    guidance:
      "This command hides a Git or GitHub operation from the check (an inline script, a here-document, a variable used as a command, or quoting the checker cannot follow). Run the git or gh command directly so it can be checked, or use the Comforge command for it.",
  },
  "tdd-implementation-before-red": {
    class: "redirect",
    guidance:
      "The initiative runs test-first (workflow.tdd): production code may change only after the cycle's failing tests are verified. Write the tests, run `comforge tdd red <TICKET>`, then implement. No cycle open: `comforge tdd begin <TICKET> --criterion ID --expect TEST`.",
  },
  "tdd-protected-test-write": {
    class: "redirect",
    guidance:
      "Tests, fixtures and runner configuration are frozen once RED is verified (workflow.tdd.protectTests). Make the implementation pass them as they are; a changed requirement needs `comforge tdd reset <TICKET> --reason TEXT` with an owner-signed grant.",
  },
  "tdd-policy-write": {
    class: "prohibited",
    guidance:
      "The TDD policy (comforge.config.json) and Comforge's local state are not writable while a test-first task is active. Policy changes are owner decisions merged to the base branch.",
  },
  "tdd-phase-transition-denied": {
    class: "redirect",
    guidance:
      "No TDD cycle is open for this initiative, so tests have no baseline yet. Open one with `comforge tdd begin <TICKET> --criterion ID --expect TEST`, then write the failing tests.",
  },
  "tdd-state-unavailable": {
    class: "opaque",
    guidance:
      "The initiative's TDD state could not be read, so this write cannot be checked against its phase and is blocked (fail-safe). Run `comforge tdd status <TICKET>` and `comforge doctor` to find the cause.",
  },
} as const satisfies Record<string, Omit<Rule, "code">>;
export type ReasonCode = keyof typeof RULES;

export interface Finding {
  code: ReasonCode;
  class: RuleClass;
  /** A fixed label of what matched (e.g. "git push"), never the command's own text. */
  matched: string;
}

export type Decision =
  | { action: "pass"; findings: [] }
  | { action: "deny"; code: ReasonCode; class: RuleClass; matched: string; findings: Finding[] };

/** What the client is told: a deny in enforce mode, otherwise nothing. */
export type Outcome =
  | { effect: "pass-through"; decision: Decision }
  | { effect: "deny"; decision: Extract<Decision, { action: "deny" }>; message: string }
  | { effect: "observe"; decision: Decision };

const SEVERITY: Record<RuleClass, number> = { prohibited: 3, redirect: 2, opaque: 1 };

/** The largest command line the adapter hands to the policy. */
export const MAX_COMMAND_BYTES = 256 * 1024;
const MAX_DEPTH = 4;

const finding = (code: ReasonCode, matched: string): Finding => ({
  code,
  class: RULES[code].class,
  matched,
});

/**
 * A governed Git/GitHub operation named anywhere in text the checker cannot structure (inline
 * scripts, here-documents of interpreters, unparsable lines). Deliberately broad.
 */
const GOVERNED_TEXT =
  /\bgit\b[\s\S]{0,200}?\b(?:push|send-pack|http-push)\b|\bgh\b[\s\S]{0,60}?\b(?:pr|issue|release|repo|api|workflow|run|secret|variable|label|ruleset|auth)\b|\b(?:api|uploads)\.github\.com\b|\b(?:npm|pnpm|yarn|bun|cargo)\b[\s\S]{0,60}?\bpublish\b/;

/**
 * The agent configuration that holds this policy's hook or plugin, for every client the hook
 * supports: Claude Code settings, Codex project config and hooks, OpenCode config (which lists
 * plugins and permissions) and Comforge's own OpenCode plugin file. A client that reloads its
 * configuration mid-session would otherwise let one edit switch the policy off.
 */
const AGENT_CONFIG_FILE =
  /(?:^|\/)(?:\.claude\/settings(?:\.local)?\.json|\.codex\/(?:config\.toml|hooks\.json)|\.opencode\/plugins?\/comforge(?:\/[^/]+|[^/]*\.[cm]?[jt]s)|opencode\.jsonc?)$/i;
/**
 * A directory that holds agent configuration: removing, moving or restoring it as a whole takes
 * the hook's configuration with it. Matched case-insensitively, like the files, because the
 * default macOS and Windows file systems are.
 */
const AGENT_CONFIG_DIR =
  /(?:^|\/)(?:\.claude|\.codex|\.opencode(?:\/plugins?(?:\/comforge)?)?)\/?$/i;
/** A bare file name counts only when the same line names its client's directory (`cd .codex && …`). */
const AGENT_CONFIG_NAMES: readonly (readonly [RegExp, RegExp])[] = [
  [/\.claude\b/i, /(?:^|\/)settings(?:\.local)?\.json$/i],
  [/\.codex\b/i, /(?:^|\/)(?:config\.toml|hooks\.json)$/i],
  [/\.opencode\b/i, /(?:^|\/)comforge(?:\/[^/]+|[^/]*\.[cm]?[jt]s)$/i],
];
const AGENT_CONFIG_TEXT =
  "(?:\\.claude\\/settings|\\.codex\\/(?:config\\.toml|hooks\\.json)|opencode\\.jsonc?|\\.opencode\\/plugins?\\/)";
/** Inline code that names an agent configuration file and writes a file. */
const SETTINGS_WRITE_TEXT = new RegExp(
  `${AGENT_CONFIG_TEXT}[\\s\\S]{0,200}?(?:writeFile|appendFile|\\bopen\\([^)]*['"][wa]|>|unlink|rm\\b|rename)|(?:writeFile|appendFile|\\bopen\\(|unlink|rename)[\\s\\S]{0,200}?${AGENT_CONFIG_TEXT}`,
  "i",
);

/** Whether a word names an agent configuration file, given the whole command line. */
/**
 * The local dispatcher's own configuration and state (default `~/.config/comforge/dispatch.json`
 * and `~/.local/state/comforge/dispatch/`): an agent never writes them.
 */
const DISPATCH_STATE = /(?:^|\/)comforge\/dispatch(?:\.json$|\/|$)/;

function agentConfigTarget(line: string): (word: string) => boolean {
  const named = AGENT_CONFIG_NAMES.filter(([dir]) => dir.test(line)).map(([, file]) => file);
  return (w) => {
    // `./`, `//` and `..` segments name the same file: judge the normalized path.
    const n = w.includes("/") ? path.posix.normalize(w) : w;
    return (
      AGENT_CONFIG_FILE.test(n) || AGENT_CONFIG_DIR.test(n) || named.some((file) => file.test(n))
    );
  };
}

/**
 * A shell command as the policy should read it when it runs in `dir`: a working directory inside
 * an agent configuration directory makes bare file names (`echo {} > hooks.json`) its files, so
 * the directory is made explicit, exactly as `cd DIR && command` would read.
 */
export function inDirectory(command: string, dir: string | undefined, projectDir: string): string {
  if (!dir || !/(?:^|\/)\.(?:claude|codex|opencode)(?:\/|$)/i.test(dir)) return command;
  const shown =
    dir.startsWith("/") && dir.startsWith(`${projectDir}/`)
      ? path.posix.relative(projectDir, dir)
      : dir;
  return `cd '${shown.replace(/'/g, "'\\''")}' && ${command}`;
}

/** The files an apply_patch-format patch adds, updates, deletes or moves to. */
export function patchTargets(patch: string): string[] {
  const out: string[] = [];
  for (const m of patch.matchAll(
    /^[ \t]*\*\*\* (?:(?:Add|Update|Delete) File|Move to):[ \t]*(.+?)[ \t]*\r?$/gm,
  ))
    out.push(m[1] as string);
  return out;
}

const basename = (w: string) => w.slice(w.lastIndexOf("/") + 1);

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "mksh", "fish", "ash"]);
const INTERPRETERS: Record<string, readonly string[]> = {
  python: ["-c"],
  python3: ["-c"],
  node: ["-e", "--eval", "-p", "--print"],
  bun: ["-e", "--eval", "-p", "--print"],
  deno: ["eval"],
  perl: ["-e", "-E"],
  ruby: ["-e"],
  php: ["-r"],
  osascript: ["-e"],
};
/** Arguments that name a governed operation when the command word itself is unknown. */
const GOVERNED_VERBS = new Set(["push", "send-pack", "publish", "merge", "pr", "api", "release"]);

/** Words that start a command without being it. */
const KEYWORDS = new Set([
  "{",
  "}",
  "!",
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "do",
  "done",
  "while",
  "until",
  "case",
  "esac",
  "in",
  "function",
]);
/** Command prefixes and the options of theirs that take a separate value. */
const WRAPPERS: Record<string, readonly string[]> = {
  command: [],
  builtin: [],
  exec: ["-a"],
  nohup: [],
  time: [],
  nice: ["-n"],
  ionice: ["-c", "-n", "-p"],
  timeout: ["-s", "--signal", "-k", "--kill-after"],
  stdbuf: ["-i", "-o", "-e"],
  sudo: ["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U"],
  doas: ["-u", "-C"],
  env: ["-u", "--unset", "-C", "--chdir", "-S", "--split-string"],
  caffeinate: ["-t", "-w"],
  unbuffer: [],
  chronic: [],
  xargs: ["-I", "-L", "-n", "-P", "-s", "-d", "-E", "-a"],
  watch: ["-n", "--interval", "-d"],
  npx: ["-p", "--package", "-c"],
  bunx: ["-p", "--package"],
  pnpx: [],
};
/** `pnpm exec|dlx`, `yarn dlx|exec`, `bun x`: a package manager running another command. */
const RUNNER_VERBS: Record<string, readonly string[]> = {
  pnpm: ["exec", "dlx"],
  yarn: ["dlx", "exec"],
  bun: ["x"],
};
/** A wrapper whose first non-option argument is a duration, not the command. */
const TAKES_DURATION = new Set(["timeout"]);

/** The command a simple command runs, after assignments, keywords and wrappers. */
function unwrap(words: readonly string[]): { words: string[]; viaXargs: boolean } {
  let i = 0;
  let viaXargs = false;
  for (;;) {
    while (
      i < words.length &&
      (KEYWORDS.has(words[i] as string) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i] as string))
    )
      i++;
    const name = basename(words[i] ?? "");
    if (RUNNER_VERBS[name]?.includes(words[i + 1] ?? "")) {
      i += 2;
      continue;
    }
    const valued = WRAPPERS[name];
    if (valued === undefined) break;
    if (name === "xargs") viaXargs = true;
    i++;
    while (i < words.length) {
      const w = words[i] as string;
      if (w === "--") {
        i++;
        break;
      }
      if (name === "env" && /^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) {
        i++;
        continue;
      }
      if (!w.startsWith("-") || w === "-") break;
      i += valued.includes(w) ? 2 : 1;
    }
    if (TAKES_DURATION.has(name) && i < words.length) i++;
  }
  return { words: words.slice(i), viaXargs };
}

/** Git options before the subcommand that take a separate value. */
const GIT_VALUED = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--super-prefix",
  "--config-env",
  "--exec-path",
  "--list-cmds",
]);

function gitSubcommand(args: readonly string[]): { sub: string | null; rest: string[] } {
  let i = 0;
  while (i < args.length) {
    const a = args[i] as string;
    if (!a.startsWith("-")) return { sub: a, rest: args.slice(i + 1) };
    i += GIT_VALUED.has(a) ? 2 : 1;
  }
  return { sub: null, rest: [] };
}

function classifyGitPush(args: readonly string[], label: string): Finding {
  for (const a of args) {
    if (
      a === "-f" ||
      a === "--force" ||
      a.startsWith("--force-with-lease") ||
      a === "--force-if-includes" ||
      a === "--mirror" ||
      (/^-[a-zA-Z]+$/.test(a) && a.includes("f")) ||
      (/^\+/.test(a) && a.length > 1)
    )
      return finding("git-force-push", `${label} --force`);
    // `:branch` is a delete refspec; `--prune` deletes remote refs with no local counterpart.
    if (a === "-d" || a === "--delete" || a === "--prune" || /^:./.test(a))
      return finding("remote-ref-delete", `${label} --delete`);
  }
  return finding("git-push", label);
}

const asksForHelp = (args: readonly string[]) => args.includes("--help") || args.includes("-h");

function classifyGit(args: readonly string[], viaXargs: boolean): Finding | null {
  if (asksForHelp(args)) return null;
  const { sub, rest } = gitSubcommand(args);
  if (sub === null) return viaXargs ? finding("opaque-governed", "xargs git") : null;
  if (sub === "push")
    // A dry run negotiates with the remote but writes nothing.
    return rest.includes("--dry-run") || rest.includes("-n")
      ? null
      : classifyGitPush(rest, "git push");
  if (sub === "send-pack" || sub === "http-push") return finding("git-push", `git ${sub}`);
  if ((sub === "lfs" || sub === "subtree") && rest.includes("push"))
    return finding("git-push", `git ${sub} push`);
  if (
    (sub === "credential" && rest[0] === "fill") ||
    (sub.startsWith("credential-") && rest.includes("get"))
  )
    return finding("credential-exposure", `git ${sub}`);
  return null;
}

/** gh options before the command path that take a separate value. */
const GH_VALUED = new Set(["-R", "--repo", "--hostname"]);

const GH: Record<string, Record<string, ReasonCode>> = {
  pr: {
    create: "github-pr-write",
    new: "github-pr-write",
    edit: "github-pr-write",
    ready: "github-pr-write",
    "update-branch": "github-pr-write",
    comment: "github-comment",
    merge: "github-merge",
    review: "github-review",
    close: "github-close",
    reopen: "github-close",
    lock: "github-close",
    unlock: "github-close",
  },
  issue: {
    create: "github-issue-create",
    new: "github-issue-create",
    comment: "github-comment",
    edit: "github-write",
    close: "github-close",
    reopen: "github-close",
    delete: "github-close",
    transfer: "github-close",
    lock: "github-close",
    unlock: "github-close",
    pin: "github-write",
    unpin: "github-write",
    develop: "github-write",
  },
  release: {
    create: "github-release",
    new: "github-release",
    edit: "github-release",
    delete: "github-release",
    "delete-asset": "github-release",
    upload: "github-release",
  },
  repo: {
    create: "github-admin",
    new: "github-admin",
    delete: "github-admin",
    edit: "github-admin",
    rename: "github-admin",
    archive: "github-admin",
    unarchive: "github-admin",
    fork: "github-write",
    sync: "github-write",
    "deploy-key": "github-admin",
    autolink: "github-admin",
  },
  workflow: { run: "github-admin", enable: "github-admin", disable: "github-admin" },
  run: { cancel: "github-admin", rerun: "github-admin", delete: "github-admin" },
  secret: { set: "github-admin", delete: "github-admin", remove: "github-admin" },
  variable: { set: "github-admin", delete: "github-admin", remove: "github-admin" },
  ruleset: {},
  label: {
    create: "github-write",
    edit: "github-write",
    delete: "github-write",
    clone: "github-write",
  },
  cache: { delete: "github-write" },
  gist: {
    create: "github-write",
    new: "github-write",
    edit: "github-write",
    delete: "github-write",
  },
  alias: { set: "opaque-governed", import: "opaque-governed" },
  auth: { token: "credential-exposure" },
  project: {
    create: "github-write",
    edit: "github-write",
    delete: "github-write",
    close: "github-write",
    copy: "github-write",
    link: "github-write",
    unlink: "github-write",
    "item-add": "github-write",
    "item-create": "github-write",
    "item-edit": "github-write",
    "item-delete": "github-write",
    "item-archive": "github-write",
    "field-create": "github-write",
    "field-delete": "github-write",
    "mark-template": "github-write",
  },
  "ssh-key": { add: "github-admin", delete: "github-admin" },
  "gpg-key": { add: "github-admin", delete: "github-admin" },
};

const API_DATA_FLAGS = new Set(["-f", "-F", "--field", "--raw-field", "--input"]);

function classifyGhApi(args: readonly string[]): Finding | null {
  let method: string | null = null;
  let hasData = false;
  let endpoint: string | null = null;
  const fields: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "-X" || a === "--method") method = (args[++i] ?? "").toUpperCase();
    else if (a.startsWith("--method=")) method = a.slice(9).toUpperCase();
    else if (/^-X[A-Za-z]+$/.test(a)) method = a.slice(2).toUpperCase();
    else if (API_DATA_FLAGS.has(a)) {
      hasData = true;
      fields.push(a === "--input" ? `@${args[++i] ?? ""}` : (args[++i] ?? ""));
    } else if (/^--(?:field|raw-field|input)=/.test(a)) {
      hasData = true;
      fields.push(a.startsWith("--input") ? `@${a.slice(8)}` : a.slice(a.indexOf("=") + 1));
    } else if (/^-[fF]./.test(a)) {
      hasData = true;
      fields.push(a.slice(2));
    } else if (
      a === "-H" ||
      a === "--header" ||
      a === "-q" ||
      a === "--jq" ||
      a === "-t" ||
      a === "--template" ||
      a === "--cache" ||
      a === "-p" ||
      a === "--preview" ||
      a === "--hostname"
    )
      i++;
    else if (!a.startsWith("-") && endpoint === null) endpoint = a;
  }
  if (endpoint === "graphql" || endpoint === "/graphql") {
    if (fields.some((f) => /^query=@/.test(f) || f === "-" || f.startsWith("@") || f.includes("$")))
      return finding("opaque-governed", "gh api graphql (query from a file)");
    return fields.some((f) => /\bmutation\b/i.test(f))
      ? finding("github-api-write", "gh api graphql mutation")
      : null;
  }
  const effective = method ?? (hasData ? "POST" : "GET");
  if (effective === "GET" || effective === "HEAD") return null;
  if (endpoint && /\/merge$/.test(endpoint)) return finding("github-merge", "gh api merge");
  return finding("github-api-write", `gh api ${effective}`);
}

function classifyGh(args: readonly string[]): Finding | null {
  const path: string[] = [];
  for (let i = 0; i < args.length && path.length < 2; i++) {
    const a = args[i] as string;
    if (GH_VALUED.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith("-")) continue;
    path.push(a);
    if (a === "api") return classifyGhApi(args.slice(i + 1));
  }
  const [group, verb] = path;
  if (group === undefined || asksForHelp(args)) return null;
  if (
    group === "auth" &&
    verb === "status" &&
    (args.includes("-t") || args.includes("--show-token"))
  )
    return finding("credential-exposure", "gh auth status --show-token");
  const code = GH[group]?.[verb ?? ""];
  return code ? finding(code, `gh ${group} ${verb}`) : null;
}

const GITHUB_HOST = /(?:^|\/\/|@|\.)(?:api\.github\.com|uploads\.github\.com)\b/;
const CURL_DATA = new Set([
  "-d",
  "--data",
  "--data-raw",
  "--data-binary",
  "--data-urlencode",
  "--json",
  "-F",
  "--form",
  "--form-string",
  "-T",
  "--upload-file",
]);

function classifyHttp(name: string, args: readonly string[]): Finding | null {
  if (!args.some((a) => GITHUB_HOST.test(a))) return null;
  let write = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (name === "curl") {
      if (a === "-X" || a === "--request") {
        if (!/^(GET|HEAD)$/i.test(args[i + 1] ?? "")) write = true;
        i++;
      } else if (/^-[a-zA-Z]*X/.test(a) && !a.startsWith("--")) {
        const m = a.slice(a.indexOf("X") + 1) || (args[++i] ?? "");
        if (!/^(GET|HEAD)$/i.test(m)) write = true;
      } else if (CURL_DATA.has(a) || /^--(?:data[a-z-]*|json|form)=/.test(a)) write = true;
      else if (/^-[a-zA-Z]*[dFT]/.test(a) && !a.startsWith("--")) write = true;
    } else if (/^--(?:method|post-data|post-file|body-data|body-file)/.test(a)) {
      if (!/^--method=(GET|HEAD)$/i.test(a)) write = true;
    }
  }
  return write ? finding("github-api-write", `${name} api.github.com`) : null;
}

function classifyPublish(name: string, args: readonly string[]): Finding | null {
  // A dry run builds and checks the package without uploading it.
  if (args.includes("--dry-run")) return null;
  const first = args.find((a) => !a.startsWith("-") && !a.startsWith("+"));
  // `npm run publish` runs a package script of that name: a script is a residual, not a publish.
  const script = first === "run" || first === "run-script";
  const verb = args.find((a) => a === "publish" || a === "unpublish");
  if (["npm", "pnpm", "bun", "cargo"].includes(name) && verb && !script)
    return finding("package-publish", `${name} ${verb}`);
  if (
    name === "npm" &&
    (first === "deprecate" ||
      (first === "dist-tag" && /^(add|rm)$/.test(args[args.indexOf("dist-tag") + 1] ?? "")))
  )
    return finding("package-publish", `npm ${first}`);
  if (name === "yarn" && (first === "publish" || (first === "npm" && args.includes("publish"))))
    return finding("package-publish", "yarn publish");
  if (name === "gem" && first === "push") return finding("package-publish", "gem push");
  if (name === "twine" && first === "upload") return finding("package-publish", "twine upload");
  if ((name === "changeset" || name === "lerna") && first === "publish")
    return finding("package-publish", `${name} publish`);
  if (name === "semantic-release" && !args.includes("--dry-run") && !args.includes("-d"))
    return finding("package-publish", "semantic-release");
  return null;
}

/**
 * Whether a command writes, moves or removes `target`. Reading the settings (cat, jq, sed -n,
 * cp to elsewhere, a JSON check) is never denied; only the commands below with the file as
 * what they change.
 */
function writesFile(
  name: string,
  args: readonly string[],
  isTarget: (a: string) => boolean,
): boolean {
  const operands = args.filter((a) => !a.startsWith("-"));
  switch (name) {
    case "rm":
    case "unlink":
    case "truncate":
    case "shred":
    case "chmod":
    case "chown":
    case "touch":
    case "tee":
      return operands.some(isTarget);
    case "sed":
    case "perl":
    case "gsed":
      return (
        args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith("--in-place")) &&
        operands.some(isTarget)
      );
    case "mv":
      return operands.some(isTarget);
    case "cp":
    case "install":
    case "ln":
    case "rsync":
      return operands.length > 1 && isTarget(operands[operands.length - 1] as string);
    case "dd":
      return args.some((a) => a.startsWith("of=") && isTarget(a.slice(3)));
    case "git": {
      const { sub, rest } = gitSubcommand(args);
      return (
        (sub === "checkout" ||
          sub === "restore" ||
          sub === "rm" ||
          sub === "mv" ||
          sub === "stash" ||
          sub === "reset") &&
        rest.some(isTarget)
      );
    }
    default:
      return false;
  }
}

/**
 * The Comforge CLI however it is spelled: `comforge`, a path ending in it, the package
 * (`@comforge/cli`, `@comforge/cli@x.y.z` through npx or bunx) or its entry file run by a runtime
 * (`node …/@comforge/cli/dist/cli.js`, the way a published harness is run).
 */
const COMFORGE_CLI =
  /(?:^|\/)@comforge\/cli(?:@[0-9A-Za-z.+-]+)?(?:\/(?:dist\/cli\.js|src\/cli\.ts))?$/;
const isComforgeCli = (w: string): boolean =>
  w === "comforge" || basename(w) === "comforge" || COMFORGE_CLI.test(w);

/** `comforge dispatch` actions that change what the dispatcher does: the owner's alone. */
const DISPATCH_CONTROL = new Set([
  "authorize",
  "run",
  "watch",
  "resume",
  "pause",
  "cancel",
  "retry",
  "recover",
  "enqueue",
  // Issue #216 (R2): a person takes a job into their own terminal, and returns it.
  "takeover",
  "return",
]);

/**
 * The local dispatcher: an agent may read it, never steer it. Fail safe and position-free, because
 * the CLI accepts flags (and their values) anywhere: the word `dispatch` followed anywhere by a
 * controlling word, or by `--record` (also as `--record=…`), is denied. A flag value that happens
 * to be a controlling word is denied too.
 */
function classifyDispatch(words: readonly string[]): Finding | null {
  const at = words.indexOf("dispatch");
  if (at < 0) return null;
  for (const w of words.slice(at + 1)) {
    const name = w.split("=")[0] as string;
    if (DISPATCH_CONTROL.has(name)) return finding("dispatch-control", `dispatch ${name}`);
    if (name === "--record") return finding("dispatch-control", "dispatch scan --record");
  }
  return null;
}

/** Programs that may run the Comforge CLI: itself, a JavaScript runtime or a package manager. */
const CLI_RUNNERS = new Set(["node", "deno", "bun", "npm", "pnpm", "yarn", "tsx", "ts-node"]);

function classifyComforge(words: readonly string[]): Finding | null {
  // `comforge agent hooks uninstall --write`, or a reinstall that changes the hook, run by the agent.
  const at = words.findIndex(isComforgeCli);
  if (at < 0) return null;
  // Global options (`--cwd DIR`, `--json`, `--agent`) may come before the command.
  const rest: string[] = [];
  for (let i = at + 1; i < words.length; i++) {
    const w = words[i] as string;
    if (w === "--cwd") i++;
    else if (!w.startsWith("--") || w === "--write" || w === "--hooks") rest.push(w);
  }
  // Issue #216: a deep audit starts another agent on the owner's model account.
  if (rest[0] === "audit" && words.slice(at + 1).some((w) => w === "--execute"))
    return finding("dispatch-control", "audit run --execute");
  if (rest[0] !== "agent" || !rest.includes("--write")) return null;
  if (rest[1] === "hooks" || (rest[1] === "install" && rest.includes("--hooks")))
    return finding("hook-config-write", "comforge agent hooks --write");
  return null;
}

/** Classifies one simple command. `depth` bounds recursion into `sh -c` and `eval`. */
function classifySimple(cmd: SimpleCommand, depth: number, out: Finding[], line: string): void {
  const isSettings = agentConfigTarget(line);
  for (const target of cmd.writes)
    if (isSettings(target)) out.push(finding("hook-config-write", "redirect to agent settings"));
  const { words, viaXargs } = unwrap(cmd.words);
  if (words.length === 0) return;
  const head = words[0] as string;
  const name = basename(head);
  const args = words.slice(1);
  const headIndex = cmd.words.length - words.length;

  // A command word built from an expansion: the checker cannot know what runs.
  if (cmd.expanded[headIndex] || head.includes("$")) {
    if (
      GOVERNED_TEXT.test(words.join(" ")) ||
      args.some((a) => GOVERNED_VERBS.has(a)) ||
      /\b(?:git|gh)\b/.test(line)
    )
      out.push(finding("opaque-governed", "command from an expansion"));
    return;
  }
  if (writesFile(name, args, isSettings))
    out.push(finding("hook-config-write", `${name} on agent settings`));
  const isDispatchState = (w: string) =>
    DISPATCH_STATE.test(w.includes("/") ? path.posix.normalize(w) : w);
  if (cmd.writes.some(isDispatchState) || writesFile(name, args, isDispatchState))
    out.push(finding("dispatch-control", `${name} on the dispatcher's configuration or state`));

  if (SHELLS.has(name)) {
    const c = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
    if (c >= 0 && args[c + 1] !== undefined) classifyText(args[c + 1] as string, depth + 1, out);
    else if (c < 0 && args.every((a) => a.startsWith("-"))) {
      for (const body of cmd.heredocs) classifyText(body, depth + 1, out);
      // A shell reading commands from a pipe: what it runs is the text piped in.
      if (cmd.heredocs.length === 0 && GOVERNED_TEXT.test(line))
        out.push(finding("opaque-governed", `${name} reading commands from stdin`));
    }
    return;
  }
  if (name === "eval") {
    classifyText(args.join(" "), depth + 1, out);
    return;
  }
  const inline = INTERPRETERS[name] ?? (/^python3?(\.\d+)?$/.test(name) ? ["-c"] : undefined);
  // `bun run …` and `node script.js` are not inline code: only the inline flags, or a script on stdin.
  const inlineUsed =
    inline !== undefined && (args.some((a) => inline.includes(a)) || cmd.heredocs.length > 0);
  if (inline && inlineUsed) {
    const texts: string[] = [...cmd.heredocs];
    for (let i = 0; i < args.length; i++)
      if (inline.includes(args[i] as string)) texts.push(args[i + 1] ?? "");
    if (texts.some((t) => GOVERNED_TEXT.test(t)))
      out.push(finding("opaque-governed", `${name} inline script`));
    if (texts.some((t) => SETTINGS_WRITE_TEXT.test(t)))
      out.push(finding("hook-config-write", `${name} inline script writes agent settings`));
    return;
  }
  // Codex's patch tool run as a shell command (`apply_patch <<'EOF' …`, or the patch as its argument).
  if (name === "apply_patch" || name === "applypatch") {
    const texts = [...cmd.heredocs, ...args];
    if (texts.some((t) => patchTargets(t).some(isSettings)))
      out.push(finding("hook-config-write", "apply_patch on agent settings"));
    return;
  }
  if (name === "find") {
    const e = args.findIndex(
      (a) => a === "-exec" || a === "-execdir" || a === "-ok" || a === "-okdir",
    );
    if (e >= 0) {
      const end = args.findIndex((a, i) => i > e && (a === ";" || a === "+"));
      classifySimple(
        {
          words: args.slice(e + 1, end < 0 ? undefined : end),
          expanded: [],
          writes: [],
          heredocs: [],
        },
        depth,
        out,
        line,
      );
    }
    return;
  }
  let f: Finding | null = null;
  if (name === "git") f = classifyGit(args, viaXargs);
  else if (name === "gh")
    f = viaXargs && args.length === 0 ? finding("opaque-governed", "xargs gh") : classifyGh(args);
  else if (name === "hub")
    f =
      args[0] === "push" ||
      args[0] === "api" ||
      args[0] === "pull-request" ||
      args[0] === "merge" ||
      args[0] === "release"
        ? finding("github-write", `hub ${args[0]}`)
        : null;
  else if (name === "curl" || name === "wget") f = classifyHttp(name, args);
  else if (
    [
      "npm",
      "pnpm",
      "yarn",
      "bun",
      "cargo",
      "gem",
      "twine",
      "changeset",
      "lerna",
      "semantic-release",
    ].includes(name)
  ) {
    f = classifyPublish(name, args);
    // `bun run comforge …`
    if (!f) f = classifyComforge(args);
  }
  if (
    !f &&
    (name === "comforge" ||
      head.endsWith("/comforge") ||
      isComforgeCli(head) ||
      name === "node" ||
      name === "deno")
  )
    f = classifyComforge(words);
  // `comforge dispatch …` under any spelling: the CLI itself, `bun run harness -- dispatch …`,
  // `node …/cli.js dispatch …`, `bun packages/cli/src/cli.ts dispatch …`.
  if (!f && (name === "comforge" || isComforgeCli(head) || CLI_RUNNERS.has(name)))
    f = classifyDispatch(words);
  if (f) out.push(f);
}

/**
 * The paths a command line writes, moves or removes, as written (relative or absolute), found by
 * the same parsing and write model the settings rule uses; `opaque` when part of the line could
 * not be read (an inline script, an unparsable or too deeply nested line). Best effort, never a
 * shell: a script file or an unmodelled program writes without being seen here.
 */
export function writeTargets(line: string): { targets: string[]; opaque: boolean } {
  const out = { targets: [] as string[], opaque: false, cwd: "" };
  collectTargets(line, 0, out);
  return { targets: out.targets, opaque: out.opaque };
}

function collectTargets(
  text: string,
  depth: number,
  out: { targets: string[]; opaque: boolean; cwd: string },
): void {
  // A `cd` earlier on the line moves where later relative targets are (best effort, in order).
  const at = (t: string) =>
    out.cwd && !path.posix.isAbsolute(t) ? path.posix.join(out.cwd, t) : t;
  if (depth > MAX_DEPTH) {
    out.opaque = true;
    return;
  }
  const parsed = splitCommandLine(text);
  if (parsed.incomplete) out.opaque = true;
  for (const cmd of parsed.commands) {
    out.targets.push(...cmd.writes.map(at));
    const { words } = unwrap(cmd.words);
    if (words.length === 0) continue;
    const name = basename(words[0] as string);
    const args = words.slice(1);
    if (name === "cd") {
      const dir = args.find((a) => !a.startsWith("-"));
      if (dir === undefined || dir.includes("$") || dir === "~" || dir.startsWith("~/"))
        out.opaque = true;
      else out.cwd = path.posix.isAbsolute(dir) ? dir : path.posix.join(out.cwd, dir);
      continue;
    }
    if (SHELLS.has(name)) {
      const c = args.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
      if (c >= 0 && args[c + 1] !== undefined)
        collectTargets(args[c + 1] as string, depth + 1, out);
      else for (const body of cmd.heredocs) collectTargets(body, depth + 1, out);
      continue;
    }
    if (name === "eval") {
      collectTargets(args.join(" "), depth + 1, out);
      continue;
    }
    if (name === "apply_patch" || name === "applypatch") {
      for (const t of [...cmd.heredocs, ...args]) out.targets.push(...patchTargets(t).map(at));
      continue;
    }
    const inline = INTERPRETERS[name] ?? (/^python3?(\.\d+)?$/.test(name) ? ["-c"] : undefined);
    if (inline && (args.some((a) => inline.includes(a)) || cmd.heredocs.length > 0))
      out.opaque = true;
    // sed's first operand is its script unless the script is given with -e.
    const operands =
      (name === "sed" || name === "gsed") &&
      !args.some((a) => a === "-e" || a.startsWith("--expression"))
        ? dropFirstOperand(args)
        : args;
    writesFile(name, operands, (a) => {
      out.targets.push(at(a));
      return false;
    });
  }
  for (const sub of parsed.substitutions) collectTargets(sub, depth + 1, out);
}

function dropFirstOperand(args: readonly string[]): string[] {
  const i = args.findIndex((a) => !a.startsWith("-"));
  return i < 0 ? [...args] : [...args.slice(0, i), ...args.slice(i + 1)];
}

function classifyText(text: string, depth: number, out: Finding[]): void {
  if (depth > MAX_DEPTH) {
    if (GOVERNED_TEXT.test(text)) out.push(finding("opaque-governed", "command nested too deeply"));
    return;
  }
  const parsed = splitCommandLine(text);
  if (parsed.incomplete) {
    if (GOVERNED_TEXT.test(text)) out.push(finding("opaque-governed", "unparsable command line"));
    // What was parsed before the problem is still classified below.
  }
  for (const cmd of parsed.commands) classifySimple(cmd, depth, out, text);
  for (const sub of parsed.substitutions) classifyText(sub, depth + 1, out);
}

/**
 * MCP server identities the owner declares in the hook's own configuration: `github` servers are
 * judged as GitHub whatever their name; `other` servers are never judged as GitHub.
 */
export interface McpIdentities {
  github: readonly string[];
  other: readonly string[];
}
export const NO_IDENTITIES: McpIdentities = { github: [], other: [] };

/** Servers whose tools are GitHub's by name; another name is GitHub only when declared. */
const GITHUB_SERVER = /github|octokit|^gh$|^gh[_-]/i;
/** Comforge's own server: its tools pass to Comforge's own authorization. */
const COMFORGE_SERVER = /^comforge$/i;
const READ_VERBS = new Set([
  "get",
  "list",
  "search",
  "read",
  "fetch",
  "view",
  "show",
  "download",
  "query",
  "describe",
  "check",
  "find",
  "count",
  "compare",
  "diff",
]);
const PROHIBITED_VERBS: Record<string, ReasonCode> = {
  merge: "github-merge",
  approve: "github-review",
  review: "github-review",
  release: "github-release",
  delete: "github-close",
  close: "github-close",
  lock: "github-close",
  transfer: "github-close",
  archive: "github-admin",
  secret: "github-admin",
  dispatch: "github-admin",
  rerun: "github-admin",
  cancel: "github-admin",
};
const WRITE_VERBS = new Set([
  "create",
  "update",
  "edit",
  "push",
  "add",
  "remove",
  "reopen",
  "fork",
  "submit",
  "request",
  "assign",
  "unassign",
  "dismiss",
  "enable",
  "disable",
  "set",
  "write",
  "comment",
  "reply",
  "publish",
  "upload",
  "rename",
  "star",
  "unstar",
  "label",
  "mark",
  "resolve",
  "convert",
  "run",
  "trigger",
  "commit",
  "patch",
  "put",
  "post",
  "unlock",
  "pin",
  "unpin",
]);

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Whether a server is judged as GitHub: declared other servers never, declared GitHub ones always. */
export function isGithubServer(server: string, ids: McpIdentities = NO_IDENTITIES): boolean {
  const lower = server.toLowerCase();
  if (ids.other.some((o) => o.toLowerCase() === lower)) return false;
  if (ids.github.some((g) => g.toLowerCase() === lower)) return true;
  return GITHUB_SERVER.test(server);
}

/** A pull request write named by a tool on a server of unknown identity. */
function unidentifiedWrite(tool: string): Finding | null {
  const parts = words(tool);
  if (READ_VERBS.has(parts[0] ?? "")) return null;
  const pullRequest = parts.some(
    (p, i) => p === "pr" || p === "prs" || (p === "pull" && /^requests?$/.test(parts[i + 1] ?? "")),
  );
  if (!pullRequest) return null;
  if (!parts.some((p) => WRITE_VERBS.has(p) || p in PROHIBITED_VERBS)) return null;
  return finding("mcp-unidentified-write", "MCP pull request write on an unidentified server");
}

function classifyMcp(server: string, tool: string, ids: McpIdentities): Finding | null {
  if (
    COMFORGE_SERVER.test(server) &&
    !ids.github.some((g) => g.toLowerCase() === server.toLowerCase())
  )
    return null;
  if (!isGithubServer(server, ids))
    return ids.other.some((o) => o.toLowerCase() === server.toLowerCase())
      ? null
      : unidentifiedWrite(tool);
  const parts = words(tool);
  // Read tools name their verb first (get_release, list_reviews); a write verb later is an object.
  if (READ_VERBS.has(parts[0] ?? "")) return null;
  for (const p of parts) {
    const code = PROHIBITED_VERBS[p];
    if (code) return finding(code, `GitHub MCP ${p}`);
  }
  if (parts.some((p) => WRITE_VERBS.has(p))) return finding("github-api-write", "GitHub MCP write");
  if (parts.some((p) => READ_VERBS.has(p))) return null;
  // A GitHub tool whose name says neither: conservatively treated as a write.
  return finding("github-write", "GitHub MCP unclassified tool");
}

export function evaluate(call: ToolCall, ids: McpIdentities = NO_IDENTITIES): Decision {
  const out: Finding[] = [];
  if (call.kind === "shell") classifyText(call.command, 0, out);
  else if (call.kind === "mcp") {
    const f = classifyMcp(call.server, call.tool, ids);
    if (f) out.push(f);
  } else if (call.kind === "file-write") {
    const abs = path.posix.normalize(call.path);
    const rel = abs.startsWith(call.projectDir)
      ? abs.slice(call.projectDir.length).replace(/^\/+/, "")
      : abs;
    if (AGENT_CONFIG_FILE.test(rel) || AGENT_CONFIG_FILE.test(abs))
      out.push(finding("hook-config-write", "edit of agent settings"));
    if (DISPATCH_STATE.test(abs))
      out.push(finding("dispatch-control", "edit of the dispatcher's configuration or state"));
  }
  if (out.length === 0) return { action: "pass", findings: [] };
  const top = [...out].sort((a, b) => SEVERITY[b.class] - SEVERITY[a.class])[0] as Finding;
  return { action: "deny", code: top.code, class: top.class, matched: top.matched, findings: out };
}

export function denialMessage(d: Extract<Decision, { action: "deny" }>, mode: Mode): string {
  return `Comforge tool-call policy (${mode}) denied this call before it ran [${d.code}: ${d.matched}]. ${RULES[d.code].guidance}`;
}

export function decide(call: ToolCall, mode: Mode, ids: McpIdentities = NO_IDENTITIES): Outcome {
  if (mode === "off") return { effect: "pass-through", decision: { action: "pass", findings: [] } };
  const decision = evaluate(call, ids);
  if (mode === "observe") return { effect: "observe", decision };
  if (decision.action === "deny")
    return { effect: "deny", decision, message: denialMessage(decision, mode) };
  return { effect: "pass-through", decision };
}

/** A short, non-reversible fingerprint of a call for local telemetry; never its text. */
export function fingerprint(call: ToolCall): { sha256: string; bytes: number } {
  const text =
    call.kind === "shell"
      ? call.command
      : call.kind === "mcp"
        ? `${call.server}/${call.tool}`
        : call.kind === "file-write"
          ? call.path
          : call.tool;
  return {
    sha256: createHash("sha256").update(text).digest("hex").slice(0, 16),
    bytes: Buffer.byteLength(text),
  };
}
