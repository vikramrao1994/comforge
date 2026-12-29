import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fail } from "../errors.ts";
import { maskSecrets } from "../protocols.ts";
import type { RunResult, Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";

/**
 * `comforge consumer <verify|readback|update>`: how a repository that installs Comforge
 * packages from npm proves that what it installed is exactly what was released.
 *
 * - `verify` (offline, for CI): every package in the consumer's lock record is installed at
 *   its recorded version, once, as a real directory, with exactly the recorded files; the
 *   lockfile resolves it from the registry with the recorded integrity; the direct ones are
 *   exact dependencies and the transitive ones are not declared.
 * - `readback <package> <version>` (network, read-only): the registry tarball is compared file
 *   by file with the public Git release at its tag, and its SLSA provenance must bind the
 *   tarball to that repository, publish workflow, tag and commit (unless the consumer's policy
 *   names a first-release exception for that exact version).
 * - `update <package@version>... [--rollback] [--execute]`: reads every target back BEFORE
 *   installing anything, installs, reads back every transitive package whose version moved,
 *   refuses nested copies, runs the consumer's own tests, and writes the lock record; on any
 *   failure it restores the manifest, the lockfile and the record and reinstalls them. It
 *   never commits, pushes or opens a pull request.
 *
 * The verifier is always the CLI that is already installed and was itself verified when it
 * was adopted: a candidate release never supplies the code that verifies it.
 */

export const CONSUMER_ACTIONS = ["verify", "readback", "update"] as const;
export type ConsumerAction = (typeof CONSUMER_ACTIONS)[number];
export const CONSUMER_POLICY_FILE = "comforge.consumer.json";
export const CONSUMER_POLICY_SCHEMA = "comforge-consumer/v1";
export const CONSUMER_LOCK_SCHEMA = "comforge-consumer-lock/v1";
const REGISTRY = "https://registry.npmjs.org";
const SLSA = "https://slsa.dev/provenance/v1";
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Each package's release identity in the Comforge repository (tag prefix, publish workflow). */
export const RELEASE_IDENTITY: Readonly<
  Record<string, { tagPrefix: string; workflow: string; branch: string }>
> = {
  "@comforge/core": {
    tagPrefix: "core/v",
    workflow: ".github/workflows/npm-publish.yml",
    branch: "releases/core",
  },
  "@comforge/github": {
    tagPrefix: "github/v",
    workflow: ".github/workflows/npm-publish-github.yml",
    branch: "releases/github",
  },
  "@comforge/ledger": {
    tagPrefix: "ledger/v",
    workflow: ".github/workflows/npm-publish-ledger.yml",
    branch: "releases/ledger",
  },
  "@comforge/knowledge": {
    tagPrefix: "knowledge/v",
    workflow: ".github/workflows/npm-publish-knowledge.yml",
    branch: "releases/knowledge",
  },
  "@comforge/dispatch": {
    tagPrefix: "dispatch/v",
    workflow: ".github/workflows/npm-publish-dispatch.yml",
    branch: "releases/dispatch",
  },
  "@comforge/verification": {
    tagPrefix: "verification/v",
    workflow: ".github/workflows/npm-publish-verification.yml",
    branch: "releases/verification",
  },
  "@comforge/validation": {
    tagPrefix: "validation/v",
    workflow: ".github/workflows/npm-publish-validation.yml",
    branch: "releases/validation",
  },
  "@comforge/artifacts": {
    tagPrefix: "artifacts/v",
    workflow: ".github/workflows/npm-publish-artifacts.yml",
    branch: "releases/artifacts",
  },
  "@comforge/cli": {
    tagPrefix: "cli/v",
    workflow: ".github/workflows/npm-publish-cli.yml",
    branch: "releases/cli",
  },
  "@comforge/mcp": {
    tagPrefix: "mcp/v",
    workflow: ".github/workflows/npm-publish-mcp.yml",
    branch: "releases/mcp",
  },
};

export interface ConsumerPolicy {
  schema: typeof CONSUMER_POLICY_SCHEMA;
  releaseRepository: string;
  record: string;
  lockfile: "bun.lock" | "package-lock.json";
  install: { frozen: string[]; update: string[] };
  packages: Record<string, { direct: boolean }>;
  /** Exact versions published without provenance (a first release), each with its reason. */
  provenanceExceptions: { package: string; version: string; reason: string }[];
  /** The consumer's own integration tests, run against a fresh install by `update`. */
  tests: string[][];
}

export interface LockEntry {
  version: string;
  integrity: string;
  gitRelease: { repository: string; tag: string; commit: string; releaseRecordSha256: string };
  provenance: "verified" | { exception: string };
  files: Record<string, string>;
}
export interface ConsumerLock {
  schema: typeof CONSUMER_LOCK_SCHEMA;
  packages: Record<string, LockEntry>;
}

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const sha512b64 = (b: Buffer) => createHash("sha512").update(b).digest("base64");
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));
const writeAtomic = (file: string, text: string) => {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
};

export function readPolicy(root: string): ConsumerPolicy {
  const file = path.join(root, CONSUMER_POLICY_FILE);
  if (!existsSync(file)) return fail("config-missing", `${CONSUMER_POLICY_FILE} is missing`);
  let p: ConsumerPolicy;
  try {
    p = readJson(file) as ConsumerPolicy;
  } catch {
    return fail("config-invalid", `${CONSUMER_POLICY_FILE} is not JSON`);
  }
  const bad = (m: string): never => fail("config-invalid", `${CONSUMER_POLICY_FILE}: ${m}`);
  if (p?.schema !== CONSUMER_POLICY_SCHEMA) bad(`schema must be ${CONSUMER_POLICY_SCHEMA}`);
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(p.releaseRepository ?? ""))
    bad("releaseRepository must be OWNER/REPO");
  if (typeof p.record !== "string" || p.record.includes(".."))
    bad("record must be a repository-relative path");
  if (!["bun.lock", "package-lock.json"].includes(p.lockfile))
    bad("lockfile must be bun.lock or package-lock.json");
  if (!Array.isArray(p.install?.frozen) || !Array.isArray(p.install?.update))
    bad("install.frozen and install.update are argv arrays");
  const names = Object.keys(p.packages ?? {});
  if (names.length === 0) bad("packages is empty");
  for (const n of names)
    if (!Object.hasOwn(RELEASE_IDENTITY, n)) bad(`${n} is not a Comforge package`);
  for (const e of p.provenanceExceptions ?? [])
    if (!names.includes(e.package) || !SEMVER.test(e.version) || !e.reason)
      bad("each provenance exception names a package, an exact version and a reason");
  if (!Array.isArray(p.tests) || p.tests.some((t) => !Array.isArray(t) || t.length === 0))
    bad("tests is a list of argv arrays");
  return { ...p, provenanceExceptions: p.provenanceExceptions ?? [] };
}

export function readLock(root: string, policy: ConsumerPolicy): ConsumerLock {
  const file = path.join(root, policy.record);
  if (!existsSync(file)) return fail("config-missing", `${policy.record} is missing`);
  const lock = readJson(file) as ConsumerLock;
  if (lock?.schema !== CONSUMER_LOCK_SCHEMA)
    return fail("config-invalid", `${policy.record} schema must be ${CONSUMER_LOCK_SCHEMA}`);
  return lock;
}

// ───────────────────────────── verify (offline) ─────────────────────────────

function listFiles(root: string, dir = ""): string[] {
  const out: string[] = [];
  for (const e of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(root, rel));
    else out.push(rel);
  }
  return out.sort();
}

/** Every installed copy of each named package anywhere under node_modules. */
export function installedCopies(
  root: string,
  names: string[],
): Record<string, { dir: string; version: string }[]> {
  const found: Record<string, { dir: string; version: string }[]> = Object.fromEntries(
    names.map((n) => [n, []]),
  );
  const walk = (nm: string, depth: number) => {
    if (depth > 8 || !existsSync(nm)) return;
    for (const e of readdirSync(nm, { withFileTypes: true })) {
      if (e.name === ".bin" || e.name === ".cache") continue;
      const dirs = e.name.startsWith("@")
        ? readdirSync(path.join(nm, e.name)).map((s) => path.join(nm, e.name, s))
        : [path.join(nm, e.name)];
      for (const dir of dirs) {
        const manifest = path.join(dir, "package.json");
        if (!existsSync(manifest)) continue;
        const name = path.relative(nm, dir).split(path.sep).join("/");
        if (name in found)
          found[name]?.push({ dir, version: (readJson(manifest) as { version: string }).version });
        walk(path.join(dir, "node_modules"), depth + 1);
      }
    }
  };
  walk(path.join(root, "node_modules"), 0);
  return found;
}

/** The lockfile's resolved version and integrity for a top-level package. */
export function lockfileEntry(
  root: string,
  lockfile: ConsumerPolicy["lockfile"],
  name: string,
): { version: string; integrity: string; source: string } | null {
  const text = readFileSync(path.join(root, lockfile), "utf8");
  if (lockfile === "bun.lock") {
    const m = new RegExp(
      `"${name.replace("/", "\\/")}": \\["${name.replace("/", "\\/")}@([^"]+)", "([^"]*)", \\{[^\\n]*\\}, "(sha512-[A-Za-z0-9+/=]+)"\\]`,
    ).exec(text);
    return m
      ? { version: m[1] as string, source: m[2] as string, integrity: m[3] as string }
      : null;
  }
  const lock = JSON.parse(text) as {
    packages?: Record<string, { version?: string; integrity?: string; resolved?: string }>;
  };
  const e = lock.packages?.[`node_modules/${name}`];
  return e?.version && e.integrity
    ? { version: e.version, integrity: e.integrity, source: e.resolved ?? "" }
    : null;
}

export function verifyConsumer(root: string): {
  pass: boolean;
  checks: { package: string; check: string; pass: boolean; detail?: string }[];
} {
  const policy = readPolicy(root);
  const lock = readLock(root, policy);
  const manifest = readJson(path.join(root, "package.json")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    workspaces?: unknown;
  };
  const checks: { package: string; check: string; pass: boolean; detail?: string }[] = [];
  const add = (pkg: string, check: string, pass: boolean, detail?: string) =>
    checks.push({ package: pkg, check, pass, ...(pass || !detail ? {} : { detail }) });
  const names = Object.keys(policy.packages);
  const recorded = Object.keys(lock.packages).sort();
  add(
    "*",
    "record-covers-policy",
    JSON.stringify(recorded) === JSON.stringify([...names].sort()),
    `record ${recorded.join(", ")}`,
  );
  const declared = Object.keys(manifest.dependencies ?? {})
    .filter((d) => d.startsWith("@comforge/"))
    .sort();
  const direct = names.filter((n) => policy.packages[n]?.direct).sort();
  add(
    "*",
    "direct-dependencies",
    JSON.stringify(declared) === JSON.stringify(direct),
    `declared ${declared.join(", ")}`,
  );
  add(
    "*",
    "no-dev-dependencies",
    !Object.keys(manifest.devDependencies ?? {}).some((d) => d.startsWith("@comforge/")),
  );
  add("*", "no-workspaces", manifest.workspaces === undefined);
  const copies = installedCopies(root, names);
  for (const name of names) {
    const e = lock.packages[name];
    if (!e) continue;
    if (policy.packages[name]?.direct)
      add(
        name,
        "exact-dependency",
        manifest.dependencies?.[name] === e.version,
        `declared ${manifest.dependencies?.[name]}`,
      );
    const c = copies[name] ?? [];
    add(
      name,
      "single-copy",
      c.length === 1,
      `${c.length} copies: ${c.map((x) => `${path.relative(root, x.dir)}@${x.version}`).join(", ")}`,
    );
    const dir = path.join(root, "node_modules", ...name.split("/"));
    add(
      name,
      "installed-version",
      c[0]?.version === e.version && c[0]?.dir === dir,
      `installed ${c[0]?.version}`,
    );
    add(
      name,
      "real-directory",
      existsSync(dir) && !lstatSync(dir).isSymbolicLink(),
      "a link, not an installed copy",
    );
    const lf = lockfileEntry(root, policy.lockfile, name);
    add(
      name,
      "lockfile-integrity",
      lf?.version === e.version &&
        lf.integrity === e.integrity &&
        !/^(github:|git\+|file:|workspace:|link:)/.test(lf.source),
      `lockfile ${lf?.version} ${lf?.integrity}`,
    );
    if (existsSync(dir)) {
      const files = listFiles(dir);
      const wrong = files.filter((f) => sha256(readFileSync(path.join(dir, f))) !== e.files[f]);
      add(
        name,
        "installed-files",
        JSON.stringify(files) === JSON.stringify(Object.keys(e.files).sort()) && wrong.length === 0,
        `${files.length} files, ${wrong.length} differ${wrong.length ? `: ${wrong.slice(0, 5).join(", ")}` : ""}`,
      );
    }
    const exception = policy.provenanceExceptions.find(
      (x) => x.package === name && x.version === e.version,
    );
    add(
      name,
      "provenance",
      e.provenance === "verified" || (typeof e.provenance === "object" && !!exception),
      "unverified provenance without a policy exception for this exact version",
    );
  }
  return { pass: checks.every((c) => c.pass), checks };
}

// ───────────────────────────── readback (network, read-only) ─────────────────────────────

/** A public release checked out anonymously at its tag, verified against its own record. */
function withRelease<T>(
  rt: Runtime,
  repository: string,
  releaseUrl: string | undefined,
  name: string,
  version: string,
  fn: (
    dir: string,
    commit: string,
    record: { files: Record<string, string> },
    recordSha: string,
  ) => T,
): T {
  const id = RELEASE_IDENTITY[name] as (typeof RELEASE_IDENTITY)[string];
  const tag = `${id.tagPrefix}${version}`;
  const url = releaseUrl ?? `https://github.com/${repository}.git`;
  const env = {
    PATH: rt.env.PATH,
    HOME: rt.env.HOME,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
  const remote = rt.run("git", ["ls-remote", url, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], {
    cwd: rt.cwd,
    env,
  });
  const lines = remote.stdout.trim().split("\n").filter(Boolean);
  const peeled = lines.find((l) => l.endsWith("^{}")) ?? lines[0];
  const commit = peeled?.split(/\s+/)[0] ?? "";
  if (remote.status !== 0 || !/^[0-9a-f]{40}$/.test(commit))
    return fail("not-found", `${repository} has no tag ${tag}`);
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-readback-"));
  try {
    const clone = rt.run(
      "git",
      ["clone", "--quiet", "--no-tags", "--branch", id.branch, url, "r"],
      { cwd: dir, env },
    );
    if (clone.status !== 0) return fail("git-failed", `cannot clone ${id.branch} of ${repository}`);
    const r = path.join(dir, "r");
    if (rt.run("git", ["checkout", "--quiet", commit], { cwd: r, env }).status !== 0)
      return fail("not-found", `${tag} (${commit}) is not on ${id.branch}`);
    const recordFile = path.join(r, "RELEASE.json");
    if (!existsSync(recordFile)) return fail("evidence-missing", `${tag} has no RELEASE.json`);
    const record = readJson(recordFile) as {
      schema: string;
      package: string;
      version: string;
      tag: string;
      files: Record<string, string>;
    };
    if (record.package !== name || record.version !== version || record.tag !== tag)
      return fail(
        "conflict",
        `RELEASE.json at ${tag} names ${record.package}@${record.version} (${record.tag})`,
      );
    const changed = Object.entries(record.files).filter(
      ([f, d]) => !existsSync(path.join(r, f)) || sha256(readFileSync(path.join(r, f))) !== d,
    );
    if (changed.length)
      return fail(
        "conflict",
        `release files differ from RELEASE.json: ${changed.map(([f]) => f).join(", ")}`,
      );
    return fn(r, commit, record, sha256(readFileSync(recordFile)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Reads one published version back against its public release; returns the lock entry. */
export async function readbackPackage(
  rt: Runtime,
  policy: ConsumerPolicy,
  name: string,
  version: string,
  /** Tests only: a local clone URL for the release repository. Never a flag or an environment variable. */
  internal: { releaseUrl?: string } = {},
): Promise<{ entry: LockEntry; checks: { check: string; pass: boolean; detail: string }[] }> {
  if (!Object.hasOwn(policy.packages, name))
    return fail("usage", `${name} is not in ${CONSUMER_POLICY_FILE}`);
  if (!SEMVER.test(version))
    return fail("usage", `${version} is not an exact MAJOR.MINOR.PATCH version`);
  const f = rt.fetchImpl ?? fetch;
  const res = await f(`${REGISTRY}/${name.replace("/", "%2f")}`);
  if (!res.ok) return fail("github-failed", `registry answered ${res.status} for ${name}`);
  const meta = (
    (await res.json()) as {
      versions?: Record<
        string,
        { dist?: { integrity?: string; tarball?: string; attestations?: { url?: string } } }
      >;
    }
  ).versions?.[version];
  if (!meta?.dist?.integrity || !meta.dist.tarball)
    return fail("not-found", `${name}@${version} is not on the registry`);
  const integrity = meta.dist.integrity;
  const bytes = Buffer.from(await (await f(meta.dist.tarball)).arrayBuffer());
  const checks: { check: string; pass: boolean; detail: string }[] = [];
  const add = (check: string, pass: boolean, detail: string) =>
    checks.push({ check, pass, detail });
  add("tarball-integrity", `sha512-${sha512b64(bytes)}` === integrity, `${bytes.length} bytes`);
  const unpack = mkdtempSync(path.join(tmpdir(), "comforge-tarball-"));
  try {
    writeFileSync(path.join(unpack, "p.tgz"), bytes);
    if (rt.run("tar", ["-xzf", "p.tgz"], { cwd: unpack }).status !== 0)
      return fail("io", "cannot unpack the tarball");
    const root = path.join(unpack, "package");
    const files = Object.fromEntries(
      listFiles(root).map((p) => [p, sha256(readFileSync(path.join(root, p)))]),
    );
    return await withRelease(
      rt,
      policy.releaseRepository,
      internal.releaseUrl,
      name,
      version,
      async (_dir, commit, record, recordSha) => {
        // Every packed file is a released file byte for byte; only the derived manifest differs.
        const notReleased = Object.entries(files).filter(
          ([p, d]) => p !== "package.json" && record.files[p] !== d,
        );
        add(
          "files-match-release",
          notReleased.length === 0 && "package.json" in files,
          notReleased.length
            ? `not released: ${notReleased.map(([p]) => p).join(", ")}`
            : `${Object.keys(files).length} files`,
        );
        const exception = policy.provenanceExceptions.find(
          (x) => x.package === name && x.version === version,
        );
        let provenance: LockEntry["provenance"] = "verified";
        if (exception) {
          provenance = { exception: exception.reason };
          add("provenance", true, `policy exception: ${exception.reason}`);
        } else {
          const url = meta.dist?.attestations?.url;
          const a = url ? await f(url) : null;
          const statement = a?.ok ? provenanceStatement(await a.json()) : null;
          const problems = statement
            ? checkProvenance(statement, {
                name,
                version,
                integrity,
                repository: policy.releaseRepository,
                tag: `${RELEASE_IDENTITY[name]?.tagPrefix}${version}`,
                commit,
              })
            : ["no SLSA provenance statement"];
          add(
            "provenance",
            problems.length === 0,
            problems.length ? problems.join(", ") : "binds tarball, workflow, tag and commit",
          );
        }
        return {
          checks,
          entry: {
            version,
            integrity,
            gitRelease: {
              repository: policy.releaseRepository,
              tag: `${RELEASE_IDENTITY[name]?.tagPrefix}${version}`,
              commit,
              releaseRecordSha256: recordSha,
            },
            provenance,
            files,
          },
        };
      },
    );
  } finally {
    rmSync(unpack, { recursive: true, force: true });
  }
}

export function provenanceStatement(attestations: unknown): Record<string, unknown> | null {
  const list =
    (
      attestations as {
        attestations?: {
          predicateType?: string;
          bundle?: { dsseEnvelope?: { payload?: string } };
        }[];
      }
    )?.attestations ?? [];
  const payload = list.find((x) => x.predicateType === SLSA)?.bundle?.dsseEnvelope?.payload;
  return payload
    ? (JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as Record<string, unknown>)
    : null;
}

export function checkProvenance(
  statement: Record<string, unknown>,
  o: {
    name: string;
    version: string;
    integrity: string;
    repository: string;
    tag: string;
    commit: string;
  },
): string[] {
  const problems: string[] = [];
  const s = statement as {
    subject?: { name?: string; digest?: { sha512?: string } }[];
    predicate?: {
      buildDefinition?: {
        externalParameters?: { workflow?: { repository?: string; path?: string; ref?: string } };
        resolvedDependencies?: { digest?: { gitCommit?: string } }[];
      };
    };
  };
  const subject = s.subject?.[0];
  if (decodeURIComponent(subject?.name ?? "") !== `pkg:npm/${o.name}@${o.version}`)
    problems.push("subject name");
  if (
    subject?.digest?.sha512 !==
    Buffer.from(o.integrity.replace(/^sha512-/, ""), "base64").toString("hex")
  )
    problems.push("subject digest");
  const w = s.predicate?.buildDefinition?.externalParameters?.workflow ?? {};
  if (w.repository !== `https://github.com/${o.repository}`) problems.push("workflow repository");
  if (w.path !== RELEASE_IDENTITY[o.name]?.workflow) problems.push("workflow path");
  if (w.ref !== `refs/tags/${o.tag}`) problems.push("workflow ref");
  if (s.predicate?.buildDefinition?.resolvedDependencies?.[0]?.digest?.gitCommit !== o.commit)
    problems.push("source commit");
  return problems;
}

// ───────────────────────────── update ─────────────────────────────

export function parseTargets(values: string[]): { name: string; version: string }[] {
  return values.map((v) => {
    const at = v.lastIndexOf("@");
    const name = v.slice(0, at);
    const version = v.slice(at + 1);
    if (at <= 0 || !SEMVER.test(version))
      fail("usage", `${v}: expected @comforge/<name>@MAJOR.MINOR.PATCH`);
    return { name, version };
  });
}

const cmp = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/** Issue #206 R2: where an update stopped, as a closed set. */
export type UpdatePhase =
  | "manifest"
  | "install"
  | "resolution"
  | "readback"
  | "verify"
  | "tests"
  | "unexpected";
/** A consumer test that hangs is stopped, and reported as timed out, not as passing. */
const TEST_TIMEOUT_MS = 30 * 60 * 1000;
const OUTPUT_LIMIT = 4000;
const SENSITIVE_FLAG =
  /^--?[A-Za-z0-9_-]*(token|secret|password|passwd|key|auth|credential)[A-Za-z0-9_-]*$/i;

/** A command's words with the value of any sensitive-looking flag, and secret shapes, redacted. */
export function redactArgv(argv: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const word = argv[i] as string;
    const eq = word.indexOf("=");
    if (eq > 0 && SENSITIVE_FLAG.test(word.slice(0, eq)))
      out.push(`${word.slice(0, eq)}=[redacted]`);
    else if (SENSITIVE_FLAG.test(word) && i + 1 < argv.length) {
      out.push(word, "[redacted]");
      i += 1;
    } else out.push(maskSecrets(word));
  }
  return out;
}
function exitText(r: RunResult): string {
  return r.timedOut ? "timed out" : r.status === null ? "stopped by a signal" : `exit ${r.status}`;
}
function commandCheck(argv: readonly string[], index: number, of: number, r: RunResult) {
  return {
    index,
    of,
    command: redactArgv(argv),
    exit: r.status,
    signal: r.status === null && !r.timedOut ? "unknown" : null,
    timedOut: r.timedOut,
  };
}
/**
 * The end of what the command printed, bounded and redacted: secret shapes masked, the checkout's
 * absolute path shortened, control characters dropped. Never the environment.
 */
function outputOf(r: RunResult, root: string): string {
  const text = `${r.stdout}${r.stdout && r.stderr ? "\n" : ""}${r.stderr}`
    // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escapes are dropped
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are dropped
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .split(root)
    .join("<consumer>");
  const tail = text.length > OUTPUT_LIMIT - 40 ? `…${text.slice(-(OUTPUT_LIMIT - 40))}` : text;
  return maskSecrets(tail);
}

export async function updateConsumer(
  rt: Runtime,
  root: string,
  o: { targets: { name: string; version: string }[]; rollback: boolean; execute: boolean },
  /** Tests only: see readbackPackage. */
  internal: { releaseUrl?: string } = {},
): Promise<Record<string, unknown>> {
  const policy = readPolicy(root);
  const lock = readLock(root, policy);
  for (const t of o.targets) {
    if (!policy.packages[t.name]?.direct)
      fail(
        "usage",
        `${t.name} is not a direct dependency; transitive packages follow the direct ones`,
      );
    const current = lock.packages[t.name]?.version;
    if (current === t.version) fail("conflict", `${t.name} is already at ${t.version}`);
    if (current && cmp(t.version, current) < 0 && !o.rollback)
      fail(
        "policy-denied",
        `${t.version} is older than ${current}; pass --rollback to pin it deliberately`,
      );
  }
  // Read every target back before anything changes: a candidate never runs before it verifies.
  const verified: Record<string, LockEntry> = {};
  for (const t of o.targets) {
    const r = await readbackPackage(rt, policy, t.name, t.version, internal);
    if (!r.checks.every((c) => c.pass))
      fail("validation-failed", `${t.name}@${t.version} did not read back`, { checks: r.checks });
    verified[t.name] = r.entry;
  }
  if (!o.execute)
    return {
      action: "update",
      execute: false,
      targets: o.targets,
      readback: "pass",
      wouldWrite: ["package.json", policy.lockfile, policy.record],
    };

  const files = ["package.json", policy.lockfile, policy.record];
  const backup = mkdtempSync(path.join(tmpdir(), "comforge-consumer-backup-"));
  for (const f of files) copyFileSync(path.join(root, f), path.join(backup, path.basename(f)));
  /**
   * Issue #206 R2: every refusal says which phase failed and what the rollback did, checked rather
   * than assumed: each file is compared with its saved copy after it is put back, and the frozen
   * reinstall's own exit is reported. Restoration that cannot be confirmed says so.
   */
  const restore = (
    reason: string,
    detail: Record<string, unknown> = {},
    phase: UpdatePhase = "unexpected",
  ): never => {
    let files_: "restored" | "unverified" = "restored";
    for (const f of files) {
      const saved = path.join(backup, path.basename(f));
      try {
        copyFileSync(saved, path.join(root, f));
        if (!readFileSync(path.join(root, f)).equals(readFileSync(saved))) files_ = "unverified";
      } catch {
        files_ = "unverified";
      }
    }
    for (const n of Object.keys(policy.packages))
      rmSync(path.join(root, "node_modules", ...n.split("/")), { recursive: true, force: true });
    const [cmd, ...args] = policy.install.frozen as [string, ...string[]];
    const reinstall = rt.run(cmd, args, { cwd: root });
    // The saved copies are kept when the files could not be confirmed, for a person to compare.
    if (files_ === "restored") rmSync(backup, { recursive: true, force: true });
    const rollback = {
      files: files_,
      reinstall: reinstall.status === 0 ? "ok" : "failed",
      verified: files_ === "restored" && reinstall.status === 0,
    };
    const after =
      files_ !== "restored"
        ? `; the previous pins could NOT be confirmed restored: compare ${files.join(", ")} with the copies kept in ${path.basename(backup)} under the system temporary folder`
        : reinstall.status === 0
          ? "; restored the previous pins"
          : "; restored the previous pins (reinstall failed: rerun the frozen install)";
    return fail("validation-failed", `${maskSecrets(reason)}${after}`, {
      phase,
      ...detail,
      rollback,
    });
  };
  try {
    let text = readFileSync(path.join(root, "package.json"), "utf8");
    for (const t of o.targets) {
      const from = lock.packages[t.name]?.version ?? "";
      const re = new RegExp(
        `("${t.name.replace("/", "\\/")}"\\s*:\\s*)"${from.replaceAll(".", "\\.")}"`,
      );
      if (!re.test(text))
        return restore(`package.json does not depend on ${t.name} ${from} exactly`, {}, "manifest");
      text = text.replace(re, `$1"${t.version}"`);
    }
    writeFileSync(path.join(root, "package.json"), text);
    const [cmd, ...args] = policy.install.update as [string, ...string[]];
    const installed = rt.run(cmd, args, { cwd: root });
    if (installed.status !== 0)
      return restore(
        `the install failed (${exitText(installed)})`,
        {
          check: commandCheck(policy.install.update, 0, 1, installed),
          output: outputOf(installed, root),
        },
        "install",
      );
    const names = Object.keys(policy.packages);
    const copies = installedCopies(root, names);
    const nested = names.filter((n) => (copies[n]?.length ?? 0) !== 1);
    if (nested.length)
      return restore(
        "unexpected resolution",
        { packages: nested.map((n) => ({ name: n, copies: copies[n]?.map((c) => c.version) })) },
        "resolution",
      );
    const next: Record<string, LockEntry> = {};
    for (const n of names) {
      const installed = copies[n]?.[0]?.version as string;
      if (verified[n]) next[n] = verified[n] as LockEntry;
      else if (lock.packages[n]?.version === installed) next[n] = lock.packages[n] as LockEntry;
      else {
        const r = await readbackPackage(rt, policy, n, installed, internal);
        if (!r.checks.every((c) => c.pass))
          return restore(
            `transitive ${n}@${installed} did not read back`,
            { checks: r.checks },
            "readback",
          );
        next[n] = r.entry;
      }
    }
    writeAtomic(
      path.join(root, policy.record),
      `${JSON.stringify({ schema: CONSUMER_LOCK_SCHEMA, packages: next }, null, 2)}\n`,
    );
    const check = verifyConsumer(root);
    if (!check.pass)
      return restore(
        "the installed graph does not verify",
        { checks: check.checks.filter((c) => !c.pass) },
        "verify",
      );
    for (const [index, t] of policy.tests.entries()) {
      const [c, ...a] = t as [string, ...string[]];
      const ran = rt.run(c, a, { cwd: root, timeoutMs: TEST_TIMEOUT_MS });
      if (ran.status !== 0)
        return restore(
          `the consumer tests failed: test ${index + 1} of ${policy.tests.length} (${exitText(ran)}): ${redactArgv(t).join(" ")}`,
          { check: commandCheck(t, index, policy.tests.length, ran), output: outputOf(ran, root) },
          "tests",
        );
    }
    rmSync(backup, { recursive: true, force: true });
    return {
      action: "update",
      execute: true,
      moved: names
        .filter((n) => lock.packages[n]?.version !== next[n]?.version)
        .map((n) => ({ name: n, from: lock.packages[n]?.version ?? null, to: next[n]?.version })),
      wrote: files,
      next: "review the diff, commit it and open a pull request; nothing was committed or pushed",
    };
  } catch (e) {
    if ((e as { name?: string }).name === "CliError") throw e;
    return restore(`update failed: ${(e as Error).message}`, {}, "unexpected");
  }
}

export async function consumer(
  rt: Runtime,
  root: string,
  o: {
    action: ConsumerAction;
    positional: string[];
    rollback: boolean;
    execute: boolean;
    write: boolean;
  },
): Promise<CommandResult> {
  if (o.action === "verify") {
    const r = verifyConsumer(root);
    return { result: { action: "verify", ...r }, exit: r.pass ? 0 : 1 };
  }
  if (o.action === "readback") {
    const [name, version] = o.positional;
    if (!name || !version) return fail("usage", "consumer readback <package> <version>");
    const policy = readPolicy(root);
    const r = await readbackPackage(rt, policy, name, version);
    const pass = r.checks.every((c) => c.pass);
    if (o.write && pass) {
      const lock: ConsumerLock = existsSync(path.join(root, policy.record))
        ? readLock(root, policy)
        : { schema: CONSUMER_LOCK_SCHEMA, packages: {} };
      lock.packages[name] = r.entry;
      mkdirSync(path.dirname(path.join(root, policy.record)), { recursive: true });
      writeAtomic(
        path.join(root, policy.record),
        `${JSON.stringify({ ...lock, packages: Object.fromEntries(Object.entries(lock.packages).sort()) }, null, 2)}\n`,
      );
    }
    return {
      result: {
        action: "readback",
        package: name,
        version,
        pass,
        checks: r.checks,
        wrote: o.write && pass ? policy.record : null,
      },
      exit: pass ? 0 : 1,
    };
  }
  return {
    result: await updateConsumer(rt, root, {
      targets: parseTargets(o.positional),
      rollback: o.rollback,
      execute: o.execute,
    }),
  };
}
