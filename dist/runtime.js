import { spawnSync } from "node:child_process";
import { CliError } from "./errors.js";
export function spawnRun(command, args, options) {
    const r = spawnSync(command, args, {
        cwd: options.cwd,
        env: options.env,
        input: options.input,
        timeout: options.timeoutMs,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
    });
    const timedOut = r.error?.code === "ETIMEDOUT";
    return {
        status: r.error && !timedOut ? 127 : r.status,
        stdout: r.stdout ?? "",
        stderr: r.stderr ?? (r.error ? String(r.error.message) : ""),
        timedOut,
    };
}
export function defaultRuntime() {
    return { cwd: process.cwd(), env: process.env, now: Date.now, run: spawnRun };
}
/**
 * Variables that point git at another repository or carry a credential. Removed from every
 * child process the CLI starts, so a hook or an inherited variable cannot redirect a git
 * command, and candidate code never receives a token from the CLI's environment.
 */
const GIT_REDIRECTS = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
    "GIT_NAMESPACE",
    "GIT_PREFIX",
];
const CREDENTIALS = [
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
    "GH_HOST",
];
export function childEnv(env, options = {}) {
    const out = { ...env };
    for (const key of [...GIT_REDIRECTS, ...CREDENTIALS, ...(options.dropCredentials ?? [])])
        delete out[key];
    return out;
}
export function gitRun(rt, cwd, args) {
    return rt.run("git", args, { cwd, env: { ...childEnv(rt.env), GIT_TERMINAL_PROMPT: "0" } });
}
/**
 * A runtime for reading a folder nobody vouched for: its Git takes no program from the folder's own
 * settings. A missing object is not fetched, no transport is allowed, and there is no monitor, hook or
 * signature program. (Filters run only where the working tree is compared: see `programsNamedIn`.)
 * As options, not as variables: Git before 2.31 does not know those, and would go on without them.
 */
export function guardedRuntime(rt) {
    const guard = [
        ["core.fsmonitor", "false"],
        ["core.hooksPath", "/dev/null"],
        ["protocol.allow", "never"],
        ["log.showSignature", "false"],
    ].flatMap(([key, value]) => ["-c", `${key}=${value}`]);
    return {
        ...rt,
        run: (command, args, options) => command === "git"
            ? rt.run(command, [...guard, ...args], {
                ...options,
                env: {
                    ...options.env,
                    GIT_NO_LAZY_FETCH: "1",
                    GIT_ALLOW_PROTOCOL: "none",
                    GIT_OPTIONAL_LOCKS: "0",
                },
            })
            : rt.run(command, args, options),
    };
}
/** Git LFS as `git lfs install --local` writes it; everybody has it, and it is a program of the computer. */
const LFS = /^git-lfs (?:clean -- %f|smudge -- %f|filter-process)$/;
const FILTER = new Set(["clean", "smudge", "process"]);
/** The other settings that name a program, by their first and last part. */
const PROGRAMS = {
    core: new Set(["sshcommand", "gitproxy", "askpass", "alternaterefscommand"]),
    credential: new Set(["helper"]),
    diff: new Set(["command", "textconv", "external"]),
    gpg: new Set(["program", "defaultkeycommand"]),
    lfs: FILTER,
    remote: new Set(["uploadpack", "receivepack", "vcs"]),
};
/**
 * The settings of this clone alone that make Git start a program when it reads, compares or asks a remote.
 * Reading settings starts nothing. A person's own settings (global, system) are theirs and are not listed.
 */
export function programsNamedIn(rt, root) {
    const r = gitRun(guardedRuntime(rt), root, [
        "config",
        "--list",
        "--show-scope",
        "--includes",
        "-z",
    ]);
    if (r.status !== 0)
        return ["(settings that could not be read)"];
    const out = new Set();
    const fields = r.stdout.split("\0");
    for (let i = 0; i + 1 < fields.length; i += 2) {
        const [scope, entry] = [fields[i], fields[i + 1]];
        if (scope !== "local" && scope !== "worktree")
            continue;
        const at = entry.indexOf("\n");
        const key = (at < 0 ? entry : entry.slice(0, at)).toLowerCase();
        const value = at < 0 ? "" : entry.slice(at + 1);
        // By its first and last part: what is between them is a name, and can hold any character.
        const [area, last] = [key.slice(0, key.indexOf(".")), key.slice(key.lastIndexOf(".") + 1)];
        const starts = (key === "core.fsmonitor" && !/^(?:true|false|0|1|)$/i.test(value)) ||
            (area === "filter" && FILTER.has(last) && !LFS.test(value)) ||
            (PROGRAMS[area]?.has(last) ?? false);
        if (starts)
            out.add(key.replace(/[^\x20-\x7e]/g, "?"));
    }
    return [...out].sort();
}
/** git, returning trimmed stdout; any failure is `git-failed` with the command's stderr. */
export function git(rt, cwd, args) {
    const r = gitRun(rt, cwd, args);
    if (r.status !== 0)
        throw new CliError("git-failed", `git ${args[0]} failed: ${r.stderr.trim().slice(0, 400)}`, {
            args: [...args],
            status: r.status,
        });
    return r.stdout.trim();
}
export const gitOk = (rt, cwd, args) => gitRun(rt, cwd, args).status === 0;
