/**
 * Optional external scanners: gitleaks (secrets), zizmor (GitHub Actions), osv-scanner (known
 * vulnerabilities in locked dependencies).
 *
 * Trust boundary:
 * - Adapters are fixed here. A policy chooses which run and whether they are required; it can
 *   never supply a command line, a binary path or extra arguments.
 * - The binary is found on PATH by its fixed name, from absolute PATH entries only, and refused
 *   when it resolves inside the repository, so a change cannot plant the scanner it is judged by.
 * - Each scanner reads a private temporary copy of exactly the files under assessment (the
 *   evaluated state, never the working tree). Scanner configuration files in the repository
 *   (`.gitleaks.toml`, `zizmor.yml`, `osv-scanner.toml`, …) are not copied, because a change
 *   could use them to silence its own findings.
 * - Argument vectors only, no shell; a minimal environment with no credentials; a timeout; a
 *   bounded output. No network: zizmor runs `--offline`, osv-scanner `--offline` unless the
 *   trusted policy sets `network: true` (then it sends package names and versions to the OSV API,
 *   never source).
 * - A scanner that is missing, times out, exits unexpectedly or prints a malformed report is an
 *   operational failure, never a clean result.
 *
 * This is the only module of the package that writes to the file system, and it writes only
 * inside a directory it creates under the OS temporary directory and removes afterwards.
 */
import { spawnSync } from "node:child_process";
import { accessSync, constants, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { basenameOf, matchesAny } from "../paths.js";
import { parseSarif, SarifError } from "./sarif.js";
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const VERSION_TIMEOUT_MS = 10_000;
/** Files a change could use to configure a scanner; never passed to one. */
export const SCANNER_CONFIG_FILES = [
    "**/.gitleaks.toml",
    "**/.gitleaksignore",
    "**/gitleaks.toml",
    "**/zizmor.yml",
    "**/zizmor.yaml",
    "**/.zizmor.yml",
    "**/osv-scanner.toml",
    ".github/zizmor.yml",
];
const LOCKFILES = new Set([
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "Cargo.lock",
    "go.mod",
    "requirements.txt",
    "poetry.lock",
    "uv.lock",
    "Pipfile.lock",
    "Gemfile.lock",
    "composer.lock",
    "pom.xml",
    "gradle.lockfile",
]);
export const ADAPTERS = {
    gitleaks: {
        name: "gitleaks",
        versionArgs: ["version"],
        relevant: () => true,
        args: (dir, c) => [
            "dir",
            dir,
            "--report-format",
            "sarif",
            "--report-path",
            "-",
            "--redact",
            // An inline `gitleaks:allow` comment is part of the change under assessment.
            "--ignore-gitleaks-allow",
            "--no-banner",
            "--no-color",
            "--exit-code",
            "0",
            "--log-level",
            "error",
            "--max-target-megabytes",
            "16",
            "--timeout",
            String(c.timeoutSeconds),
        ],
        okExits: [0],
        emptyExits: [],
        isError: () => true,
        subject: (ruleId, _message, locator) => `${ruleId}:${locator}`,
    },
    zizmor: {
        name: "zizmor",
        versionArgs: ["--version"],
        relevant: (p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p) ||
            /(^|\/)action\.ya?ml$/.test(p) ||
            /^\.github\/dependabot\.ya?ml$/.test(p),
        // Inline `zizmor: ignore[…]` comments are part of the change under assessment.
        args: (dir) => [
            "--format",
            "sarif",
            "--offline",
            "--no-exit-codes",
            "--no-config",
            "--no-ignores",
            "--no-progress",
            dir,
        ],
        okExits: [0],
        emptyExits: [3],
        isError: (level) => level === "error",
        subject: (ruleId, message) => `${ruleId} ${message}`,
    },
    "osv-scanner": {
        name: "osv-scanner",
        versionArgs: ["--version"],
        relevant: (p) => LOCKFILES.has(basenameOf(p)),
        args: (dir, c) => [
            "scan",
            "source",
            "--recursive",
            "--format",
            "sarif",
            "--verbosity",
            "error",
            ...(c.network ? [] : ["--offline"]),
            dir,
        ],
        // 1 = vulnerabilities found; 128 = no package sources found.
        okExits: [0, 1],
        emptyExits: [128],
        isError: () => true,
        subject: (ruleId, message) => `${ruleId} ${message}`,
    },
};
const MINIMAL_ENV_KEYS = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "SYSTEMROOT"];
export const defaultProcessRunner = (binary, args, options) => {
    const env = { NO_COLOR: "1" };
    for (const key of MINIMAL_ENV_KEYS) {
        const v = process.env[key];
        if (v !== undefined)
            env[key] = v;
    }
    const r = spawnSync(binary, args, {
        cwd: options.cwd,
        env,
        encoding: "utf8",
        timeout: options.timeoutMs,
        maxBuffer: MAX_OUTPUT_BYTES,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
    });
    const timedOut = r.error?.code === "ETIMEDOUT";
    return {
        status: r.status,
        stdout: r.stdout ?? "",
        timedOut,
        ...(r.error && !timedOut && { error: r.error.message }),
    };
};
/**
 * Finds `name` on PATH: absolute entries only, an executable regular file, and never inside
 * `repositoryRoot` (resolved through links).
 */
export function resolveBinary(name, repositoryRoot, pathEnv = process.env.PATH ?? "") {
    const realRoot = (() => {
        try {
            return realpathSync(repositoryRoot);
        }
        catch {
            return path.resolve(repositoryRoot);
        }
    })();
    for (const dir of pathEnv.split(path.delimiter)) {
        if (!dir || !path.isAbsolute(dir))
            continue;
        const candidate = path.join(dir, name);
        let real;
        try {
            accessSync(candidate, constants.X_OK);
            real = realpathSync(candidate);
        }
        catch {
            continue;
        }
        if (real === realRoot || real.startsWith(realRoot + path.sep))
            return {
                refused: `${name} on PATH resolves inside the repository (${dir}); refusing to run it`,
            };
        return { path: real };
    }
    return undefined;
}
/** Writes `files` into a fresh private directory, runs the scanner, removes the directory. */
export function runScanner(adapter, config, files, host) {
    const selected = [...files.entries()].filter(([p]) => adapter.relevant(p) && !matchesAny(p, SCANNER_CONFIG_FILES));
    if (selected.length === 0)
        return { name: adapter.name, status: "not-applicable", files: 0 };
    const found = host.resolve(adapter.name);
    if (!found)
        return {
            name: adapter.name,
            status: "unavailable",
            files: selected.length,
            reason: `${adapter.name} is not installed (not found on PATH)`,
        };
    if ("refused" in found)
        return { name: adapter.name, status: "failed", files: selected.length, reason: found.refused };
    const version = host.run(found.path, adapter.versionArgs, {
        timeoutMs: VERSION_TIMEOUT_MS,
        cwd: host.tempRoot ?? tmpdir(),
    });
    const versionText = /\d+\.\d+\.\d+[\w.+-]*/.exec(version.stdout)?.[0];
    if (version.status !== 0 || !versionText)
        return {
            name: adapter.name,
            status: "failed",
            files: selected.length,
            reason: `${adapter.name} did not report a version (exit ${version.status ?? "none"})`,
        };
    const scratch = mkdtempSync(path.join(host.tempRoot ?? tmpdir(), "comforge-security-"));
    const dir = path.join(scratch, "tree");
    try {
        for (const [rel, text] of selected) {
            const target = path.join(dir, ...rel.split("/"));
            mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
            writeFileSync(target, text, { mode: 0o600 });
        }
        const r = host.run(found.path, adapter.args(dir, config), {
            timeoutMs: config.timeoutSeconds * 1000,
            cwd: scratch,
        });
        const base = { name: adapter.name, version: versionText, files: selected.length };
        if (r.timedOut)
            return { ...base, status: "failed", reason: `timed out after ${config.timeoutSeconds}s` };
        if (r.error)
            return { ...base, status: "failed", reason: `could not run: ${r.error}` };
        if (r.status !== null && adapter.emptyExits.includes(r.status))
            return {
                ...base,
                status: "complete",
                report: { tools: [], results: [], truncated: 0, outsideRoot: 0 },
            };
        if (r.status === null || !adapter.okExits.includes(r.status))
            return { ...base, status: "failed", reason: `exited ${r.status ?? "by signal"}` };
        try {
            const report = parseSarif(r.stdout, [dir, realpathSync(dir)]);
            return { ...base, status: "complete", report };
        }
        catch (error) {
            if (error instanceof SarifError)
                return { ...base, status: "failed", reason: `malformed report: ${error.message}` };
            throw error;
        }
    }
    finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
