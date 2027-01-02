/**
 * Repository detection for onboarding: the base branch, the languages, the CI provider and the
 * validation commands a repository already implies. Detection reads files and Git metadata only;
 * it never runs a script it discovers (a package.json script, a Makefile target) and never writes.
 * Whatever it cannot decide is reported as ambiguous or unknown, never guessed silently.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { childEnv, gitRun } from "./runtime.js";
const REMOTE_TIMEOUT_MS = 15_000;
/** Asks the remote which branch its HEAD names (`git ls-remote --symref`), without credentials prompts. */
function askRemote(rt, root, remote, outside = false) {
    // From outside, the folder's settings have no part in it: only its address is taken, and a relative one is
    // the folder's own neighbour.
    const url = outside
        ? gitRun(rt, root, ["config", "--local", "--get", `remote.${remote}.url`]).stdout.trim()
        : "";
    const address = /^\.{1,2}\//.test(url) ? path.resolve(root, url) : url;
    if (outside && (!address || address.startsWith("-")))
        return { branch: null, empty: false, error: `${remote} has no usable address` };
    const r = rt.run("git", ["ls-remote", "--symref", outside ? address : remote, "HEAD"], {
        cwd: outside ? path.parse(root).root : root,
        env: {
            ...childEnv(rt.env),
            GIT_TERMINAL_PROMPT: "0",
            GIT_ASKPASS: "true",
            // Never a transport that is a command (ext::), whatever the folder's own settings allow.
            GIT_ALLOW_PROTOCOL: rt.env.GIT_ALLOW_PROTOCOL ?? "https:http:ssh:git:file",
            SSH_ASKPASS: "true",
            // Never wait for a password or a host-key prompt (a caller's own ssh command is kept).
            GIT_SSH_COMMAND: rt.env.GIT_SSH_COMMAND ?? "ssh -o BatchMode=yes -o ConnectTimeout=10",
        },
        timeoutMs: REMOTE_TIMEOUT_MS,
    });
    if (r.timedOut)
        return { branch: null, empty: false, error: `${remote} did not answer in time` };
    if (r.status !== 0)
        return {
            branch: null,
            empty: false,
            error: `${remote} could not be read (${(r.stderr.trim().split("\n").pop() ?? "").slice(0, 200) || "no detail"}); private remotes need a Git credential, offline use passes --base-branch`,
        };
    const m = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(r.stdout);
    if (m)
        return { branch: m[1], empty: false, error: null };
    return { branch: null, empty: r.stdout.trim() === "", error: null };
}
export function discoverBaseBranch(rt, root, remote, options = {}) {
    const notes = [];
    const read = (args) => {
        const r = gitRun(rt, root, args);
        return r.status === 0 ? r.stdout.trim() || null : null;
    };
    const asked = remote && !options.offline
        ? askRemote(rt, root, remote, options.outside)
        : {
            branch: null,
            empty: false,
            error: remote ? "not asked (offline)" : "no remote is configured",
        };
    const tracking = remote
        ? (read(["symbolic-ref", "--quiet", "--short", `refs/remotes/${remote}/HEAD`])?.slice(remote.length + 1) ?? null)
        : null;
    const local = read(["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const gitDefault = read(["config", "--get", "init.defaultBranch"]);
    const evidence = { remote: asked.branch, remoteTracking: tracking, local, gitDefault };
    const base = { evidence, remoteEmpty: asked.empty, remoteError: asked.error };
    if (options.override) {
        if (asked.branch && asked.branch !== options.override)
            notes.push(`the remote's default branch is ${asked.branch}, but ${options.override} was chosen explicitly`);
        return { ...base, branch: options.override, source: "override", status: "confirmed", notes };
    }
    if (asked.branch) {
        if (tracking && tracking !== asked.branch)
            notes.push(`refs/remotes/${remote}/HEAD names ${tracking}, which is stale; git remote set-head ${remote} --auto updates it`);
        return { ...base, branch: asked.branch, source: "remote", status: "confirmed", notes };
    }
    if (asked.empty)
        notes.push(`${remote} has no branches yet: the first commit you push decides its default branch`);
    else if (asked.error)
        notes.push(asked.error);
    if (tracking) {
        if (local && local !== tracking && !asked.empty)
            notes.push(`the checkout is on ${local}; the base is ${tracking} (as last fetched)`);
        return { ...base, branch: tracking, source: "remote-tracking", status: "inferred", notes };
    }
    // Nothing remote names a branch: the checkout's own branch is the best evidence, not proof.
    const unborn = gitRun(rt, root, ["rev-parse", "--verify", "--quiet", "HEAD"]).status !== 0;
    if (local) {
        const conflict = gitDefault && gitDefault !== local && unborn;
        if (conflict)
            notes.push(`the unborn checkout is on ${local} but init.defaultBranch is ${gitDefault}; pass --base-branch to choose`);
        return {
            ...base,
            branch: local,
            source: "local",
            status: conflict ? "ambiguous" : unborn && asked.empty ? "inferred" : "inferred",
            notes,
        };
    }
    notes.push("HEAD is detached and nothing else names a branch; pass --base-branch NAME (main is only a placeholder)");
    if (gitDefault)
        return { ...base, branch: gitDefault, source: "git-default", status: "unknown", notes };
    return { ...base, branch: "main", source: "fallback", status: "unknown", notes };
}
const SKIP = new Set([
    ".git",
    "node_modules",
    "vendor",
    "target",
    "dist",
    "build",
    ".venv",
    "venv",
    "__pycache__",
    ".next",
    ".nuxt",
    ".output",
]);
const MAX_DEPTH = 3;
const MARKERS = [
    { file: "go.mod", language: () => "go" },
    { file: "go.work", language: () => "go" },
    { file: "Cargo.toml", language: () => "rust" },
    { file: "pyproject.toml", language: () => "python" },
    { file: "setup.py", language: () => "python" },
    {
        file: "package.json",
        language: (dir) => existsSync(path.join(dir, "tsconfig.json")) || existsSync(path.join(dir, "deno.json"))
            ? "typescript"
            : "javascript",
    },
];
function walkManifests(root) {
    const out = [];
    const visit = (dir, depth) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        const names = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
        for (const m of MARKERS)
            if (names.has(m.file))
                out.push({ rel: path.relative(root, path.join(dir, m.file)), language: m.language(dir) });
        if (depth >= MAX_DEPTH)
            return;
        for (const e of entries)
            if (e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith("."))
                visit(path.join(dir, e.name), depth + 1);
    };
    visit(root, 0);
    return out.sort((a, b) => a.rel.localeCompare(b.rel));
}
const CI_MARKERS = [
    [".github/workflows", "github-actions"],
    [".gitlab-ci.yml", "gitlab-ci"],
    [".circleci", "circleci"],
    ["azure-pipelines.yml", "azure-pipelines"],
    ["Jenkinsfile", "jenkins"],
    [".buildkite", "buildkite"],
];
export function detectRepository(root, hint = []) {
    const notes = [];
    const manifests = walkManifests(root);
    const byLanguage = new Map();
    for (const m of manifests) {
        const entry = byLanguage.get(m.language) ?? { evidence: [], root: false };
        entry.evidence.push(m.rel);
        if (!m.rel.includes("/"))
            entry.root = true;
        byLanguage.set(m.language, entry);
    }
    for (const id of hint)
        if (!byLanguage.has(id)) {
            byLanguage.set(id, { evidence: ["--language"], root: true });
            notes.push(`${id} comes from --language: nothing in the repository shows it yet; rerun init once its first files exist`);
        }
    const languages = [...byLanguage.entries()]
        .map(([id, v]) => ({ id, evidence: v.evidence, root: v.root }))
        .sort((a, b) => a.id.localeCompare(b.id));
    const atRoot = languages.filter((l) => l.root);
    const nested = languages.filter((l) => !l.root);
    const layout = languages.length === 0
        ? "empty"
        : nested.length > 0 || manifests.some((m) => m.rel.includes("/"))
            ? "nested"
            : atRoot.length > 1
                ? "multi-language"
                : "single";
    if (languages.length === 0)
        notes.push("no language detected: an empty repository needs --language (go, typescript, javascript, rust or python), or rerun after the first files exist");
    if (layout === "multi-language")
        notes.push(`several languages at the root (${atRoot.map((l) => l.id).join(", ")}): commands are proposed for each; check that all of them belong in validation`);
    if (nested.length > 0 || manifests.some((m) => m.rel.includes("/")))
        notes.push(`manifests below the root (${manifests
            .filter((m) => m.rel.includes("/"))
            .slice(0, 6)
            .map((m) => m.rel)
            .join(", ")}): a workspace or monorepo is not guessed; add its commands to validation.commands yourself`);
    const ci = CI_MARKERS.filter(([p]) => existsSync(path.join(root, p))).map(([, id]) => id);
    return { languages, layout, ci, notes };
}
const exists = (root, file) => existsSync(path.join(root, file));
/** The Go format check: lists unformatted files and fails, never rewrites them. */
export const GOFMT_CHECK = [
    "sh",
    "-c",
    'out="$(gofmt -l .)"; if [ -n "$out" ]; then echo "gofmt would change:" >&2; echo "$out" >&2; exit 1; fi',
];
export function proposeValidation(root, detection) {
    const commands = [];
    const provision = [];
    const recommendations = [];
    const has = (id) => detection.languages.some((l) => l.id === id && l.root);
    const add = (c) => {
        const name = commands.some((x) => x.name === c.name)
            ? `${c.source.split(":")[0]}-${c.name}`
            : c.name;
        commands.push({ ...c, name });
    };
    if (has("go")) {
        add({ name: "gofmt", run: GOFMT_CHECK, source: "go:default" });
        add({ name: "vet", run: ["go", "vet", "./..."], source: "go:default" });
        add({ name: "test", run: ["go", "test", "./..."], source: "go:default" });
        recommendations.push("go test -race ./... finds data races where cgo is available; add it to validation.commands if your CI runs it", "govulncheck is application scanning: run it in CI or add it as a validation command; it is separate from comforge security");
    }
    if (exists(root, "package.json")) {
        let pkg = {};
        try {
            pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) ?? {};
        }
        catch {
            recommendations.push("package.json is not valid JSON; its scripts were not read");
        }
        const pm = exists(root, "bun.lock") || exists(root, "bun.lockb")
            ? "bun"
            : exists(root, "pnpm-lock.yaml")
                ? "pnpm"
                : exists(root, "yarn.lock")
                    ? "yarn"
                    : "npm";
        provision.push(pm === "npm"
            ? exists(root, "package-lock.json")
                ? ["npm", "ci"]
                : ["npm", "install"]
            : pm === "yarn"
                ? ["yarn", "install", "--frozen-lockfile"]
                : [pm, "install", "--frozen-lockfile"]);
        for (const script of ["lint", "typecheck", "test"])
            if (pkg.scripts?.[script])
                add({ name: script, run: [pm, "run", script], source: `package.json:${script}` });
    }
    if (has("rust"))
        add({ name: "test", run: ["cargo", "test"], source: "rust:default" });
    if (has("python") && (exists(root, "pyproject.toml") || exists(root, "pytest.ini")))
        add({ name: "test", run: ["python3", "-m", "pytest"], source: "python:default" });
    if (commands.length === 0 &&
        exists(root, "Makefile") &&
        /^test:/m.test(readFileSync(path.join(root, "Makefile"), "utf8")))
        add({ name: "test", run: ["make", "test"], source: "Makefile:test" });
    return { commands, provision, recommendations };
}
const TEST_FILE = /\.(test|spec)\.(m?[jt]sx?|c[jt]s)$/;
/** `**\/*.test.ts`-style globs for the test files that exist (bounded walk, no dependencies). */
function testFileGlobs(root) {
    const found = new Set();
    const visit = (dir, depth) => {
        let entries;
        try {
            entries = readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const e of entries) {
            if (e.isFile()) {
                const m = TEST_FILE.exec(e.name);
                if (m)
                    found.add(`**/*.${m[1]}.${m[2]}`);
            }
            else if (e.isDirectory() && depth < 5 && !SKIP.has(e.name) && !e.name.startsWith("."))
                visit(path.join(dir, e.name), depth + 1);
        }
    };
    visit(root, 0);
    return [...found].sort();
}
const unsupported = (reason, evidence = []) => ({
    status: "unsupported",
    reason,
    evidence,
    section: null,
});
export function proposeTddRunner(root, detection) {
    const has = (id) => detection.languages.some((l) => l.id === id && l.root);
    if (existsSync(path.join(root, "package.json"))) {
        let pkg = {};
        try {
            pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) ?? {};
        }
        catch {
            return unsupported("package.json is not valid JSON; no runner was read", ["package.json"]);
        }
        const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
        const dep = (name) => name in deps;
        const test = pkg.scripts?.test ?? "";
        const bunLock = existsSync(path.join(root, "bun.lock")) || existsSync(path.join(root, "bun.lockb"));
        const globs = testFileGlobs(root);
        const ts = has("typescript");
        const testPaths = globs.length > 0 ? globs : ts ? ["**/*.test.ts", "**/*.spec.ts"] : ["**/*.test.js"];
        const evidenceFiles = globs.length > 0 ? [] : ["no test files yet: testPaths is a default to review"];
        const usesVitest = /\bvitest\b/.test(test) || (dep("vitest") && !/\bbun\s+test\b/.test(test));
        if (usesVitest) {
            if (!dep("vitest"))
                return unsupported("the test script runs vitest, but vitest is not a dependency in package.json; add it, then rerun", ["package.json:scripts.test"]);
            return {
                status: "focused",
                reason: "Vitest is a dependency: each cycle runs only the changed test files ({changed})",
                evidence: [
                    "package.json:vitest",
                    ...(test ? ["package.json:scripts.test"] : []),
                    ...evidenceFiles,
                ],
                section: {
                    protectTests: true,
                    testPaths,
                    supportPaths: [],
                    runner: {
                        kind: "vitest",
                        // The installed binary: never npx, so a cycle never downloads a runner.
                        run: [
                            "node_modules/.bin/vitest",
                            "run",
                            "--reporter=json",
                            "--outputFile={report}",
                            "{changed}",
                        ],
                    },
                },
            };
        }
        const others = [
            ["jest", /\bjest\b/],
            ["mocha", /\bmocha\b/],
            ["ava", /\bava\b/],
            ["@playwright/test", /\bplaywright\b/],
        ];
        const other = others.find(([d, script]) => dep(d) || script.test(test))?.[0];
        if (/\bbun\s+test\b/.test(test) || (bunLock && !other)) {
            return {
                status: "focused",
                reason: "Bun runs the tests: each cycle runs only the changed test files ({changed})",
                evidence: [
                    /\bbun\s+test\b/.test(test) ? "package.json:scripts.test" : "bun.lock",
                    ...evidenceFiles,
                ],
                section: {
                    protectTests: true,
                    testPaths,
                    supportPaths: [],
                    runner: {
                        kind: "bun",
                        run: ["bun", "test", "--reporter=junit", "--reporter-outfile={report}", "{changed}"],
                    },
                },
            };
        }
        if (other)
            return unsupported(`${other} has no TDD runner adapter (supported: bun, vitest, go, pytest); configure workflow.tdd.runner by hand, or leave TDD off`, [`package.json:${other}`]);
    }
    if (has("go"))
        return {
            status: "fixed-command",
            reason: "go test -json runs every package: Go has no file selection, so each cycle runs the whole command",
            evidence: ["go.mod"],
            section: {
                protectTests: true,
                testPaths: ["**/*_test.go"],
                supportPaths: ["**/testdata/**"],
                runner: { kind: "go", run: ["go", "test", "-json", "./..."] },
            },
        };
    if (has("python") &&
        (existsSync(path.join(root, "pytest.ini")) || existsSync(path.join(root, "pyproject.toml"))))
        return {
            status: "fixed-command",
            reason: "pytest runs its whole command; focused selection is only proposed for Bun and Vitest",
            evidence: [existsSync(path.join(root, "pytest.ini")) ? "pytest.ini" : "pyproject.toml"],
            section: {
                protectTests: true,
                testPaths: ["**/test_*.py", "**/*_test.py"],
                supportPaths: [],
                runner: { kind: "pytest", run: ["python3", "-m", "pytest", "--junitxml={report}"] },
            },
        };
    return unsupported("no supported test runner detected (bun, vitest, go, pytest); TDD stays off until workflow.tdd.runner is configured");
}
