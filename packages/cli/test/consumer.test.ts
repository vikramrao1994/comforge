import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CONSUMER_LOCK_SCHEMA,
  CONSUMER_POLICY_FILE,
  CONSUMER_POLICY_SCHEMA,
  type ConsumerPolicy,
  checkProvenance,
  type LockEntry,
  readbackPackage,
  updateConsumer,
  verifyConsumer,
} from "../src/commands/consumer.ts";
import { defaultRuntime, type Runtime } from "../src/runtime.ts";

// The consumer's verification without the network: a synthetic release repository (a local
// clone URL), a synthetic registry (an injected fetch) and a synthetic consumer checkout.

const scratch = mkdtempSync(path.join(tmpdir(), "consumer-test-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const sh = (cwd: string, cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@e",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@e",
    },
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

const FILES: Record<string, string> = {
  "dist/index.js": "export const v = 1;\n",
  LICENSE: "Apache-2.0\n",
  "README.md": "# core\n",
};
const MANIFEST = `${JSON.stringify({ name: "@comforge/core", version: "1.0.0", type: "module" }, null, 2)}\n`;

/** A release branch with RELEASE.json, tagged core/v1.0.0; returns its clone URL and commit. */
let made: { url: string; commit: string } | null = null;
function release(): { url: string; commit: string } {
  if (made) return made;
  const dir = path.join(scratch, "release");
  mkdirSync(dir, { recursive: true });
  sh(dir, "git", ["init", "-q", "-b", "releases/core"]);
  for (const [f, t] of Object.entries(FILES)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), t);
  }
  writeFileSync(path.join(dir, "package.json"), MANIFEST);
  const record = {
    schema: "comforge-release/v1",
    package: "@comforge/core",
    version: "1.0.0",
    tag: "core/v1.0.0",
    files: Object.fromEntries(Object.entries(FILES).map(([f, t]) => [f, sha256(t)])),
  };
  writeFileSync(path.join(dir, "RELEASE.json"), JSON.stringify(record));
  sh(dir, "git", ["add", "."]);
  sh(dir, "git", ["commit", "-qm", "release"]);
  sh(dir, "git", ["tag", "core/v1.0.0"]);
  made = { url: `file://${dir}`, commit: sh(dir, "git", ["rev-parse", "HEAD"]) };
  return made;
}

/** The registry tarball (npm layout: package/…), its integrity and a provenance attestation. */
function registry(commit: string, tamper = false) {
  const dir = path.join(scratch, `pack-${tamper}`);
  mkdirSync(path.join(dir, "package", "dist"), { recursive: true });
  for (const [f, t] of Object.entries(FILES))
    writeFileSync(
      path.join(dir, "package", f),
      tamper && f === "dist/index.js" ? "export const v = 2;\n" : t,
    );
  writeFileSync(path.join(dir, "package", "package.json"), MANIFEST);
  sh(dir, "tar", ["-czf", "p.tgz", "package"]);
  const bytes = readFileSync(path.join(dir, "p.tgz"));
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  const statement = {
    subject: [
      {
        name: "pkg:npm/%40comforge/core@1.0.0",
        digest: { sha512: createHash("sha512").update(bytes).digest("hex") },
      },
    ],
    predicate: {
      buildDefinition: {
        externalParameters: {
          workflow: {
            repository: "https://github.com/acme/comforge",
            path: ".github/workflows/npm-publish.yml",
            ref: "refs/tags/core/v1.0.0",
          },
        },
        resolvedDependencies: [{ digest: { gitCommit: commit } }],
      },
    },
  };
  const att = {
    attestations: [
      {
        predicateType: "https://slsa.dev/provenance/v1",
        bundle: {
          dsseEnvelope: { payload: Buffer.from(JSON.stringify(statement)).toString("base64") },
        },
      },
    ],
  };
  const fetchImpl = (async (url: string) => {
    if (url.endsWith("%2fcore"))
      return Response.json({
        versions: {
          "1.0.0": {
            dist: { integrity, tarball: "https://t/p.tgz", attestations: { url: "https://t/att" } },
          },
        },
      });
    if (url === "https://t/p.tgz") return new Response(bytes);
    if (url === "https://t/att") return Response.json(att);
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { integrity, fetchImpl, statement };
}

const policy = (over: Partial<ConsumerPolicy> = {}): ConsumerPolicy => ({
  schema: CONSUMER_POLICY_SCHEMA,
  releaseRepository: "acme/comforge",
  record: "comforge.consumer.lock.json",
  lockfile: "bun.lock",
  install: { frozen: ["true"], update: ["true"] },
  packages: { "@comforge/core": { direct: true } },
  provenanceExceptions: [],
  tests: [["true"]],
  ...over,
});
const rt = (fetchImpl: typeof fetch): Runtime => ({ ...defaultRuntime(), fetchImpl });

describe("readback", () => {
  const rel = release();
  test("binds the registry tarball to the release files and its provenance", async () => {
    const r = registry(rel.commit);
    const out = await readbackPackage(rt(r.fetchImpl), policy(), "@comforge/core", "1.0.0", {
      releaseUrl: rel.url,
    });
    expect(out.checks.filter((c) => !c.pass)).toEqual([]);
    expect(out.entry.gitRelease.commit).toBe(rel.commit);
    expect(out.entry.provenance).toBe("verified");
  });

  test("refuses a tarball whose files are not the released ones", async () => {
    const r = registry(rel.commit, true);
    const out = await readbackPackage(rt(r.fetchImpl), policy(), "@comforge/core", "1.0.0", {
      releaseUrl: rel.url,
    });
    expect(out.checks.find((c) => c.check === "files-match-release")?.pass).toBe(false);
  });

  test("provenance must name the repository, workflow, tag and commit", () => {
    const r = registry(rel.commit);
    const o = {
      name: "@comforge/core",
      version: "1.0.0",
      integrity: r.integrity,
      repository: "acme/comforge",
      tag: "core/v1.0.0",
      commit: rel.commit,
    };
    expect(checkProvenance(r.statement, o)).toEqual([]);
    expect(checkProvenance(r.statement, { ...o, commit: "0".repeat(40) })).toEqual([
      "source commit",
    ]);
    expect(checkProvenance(r.statement, { ...o, repository: "evil/comforge" })).toEqual([
      "workflow repository",
    ]);
  });
});

/** A consumer checkout with the package installed exactly as recorded. */
function consumerCheckout(entry: LockEntry, p: ConsumerPolicy = policy()) {
  const dir = mkdtempSync(path.join(scratch, "consumer-"));
  sh(dir, "git", ["init", "-q"]);
  writeFileSync(
    path.join(dir, "package.json"),
    `${JSON.stringify({ name: "app", dependencies: { "@comforge/core": entry.version } }, null, 2)}\n`,
  );
  writeFileSync(
    path.join(dir, "bun.lock"),
    `{\n  "packages": {\n    "@comforge/core": ["@comforge/core@${entry.version}", "", {}, "${entry.integrity}"],\n  }\n}\n`,
  );
  const installed = path.join(dir, "node_modules", "@comforge", "core");
  mkdirSync(path.join(installed, "dist"), { recursive: true });
  for (const [f, t] of Object.entries(FILES)) writeFileSync(path.join(installed, f), t);
  writeFileSync(path.join(installed, "package.json"), MANIFEST);
  writeFileSync(path.join(dir, CONSUMER_POLICY_FILE), JSON.stringify(p));
  writeFileSync(
    path.join(dir, p.record),
    JSON.stringify({ schema: CONSUMER_LOCK_SCHEMA, packages: { "@comforge/core": entry } }),
  );
  return { dir, installed };
}

describe("verify and update", () => {
  const rel = release();
  const reg = registry(rel.commit);
  const entry = async () =>
    (
      await readbackPackage(rt(reg.fetchImpl), policy(), "@comforge/core", "1.0.0", {
        releaseUrl: rel.url,
      })
    ).entry;
  const failed = (dir: string) =>
    verifyConsumer(dir)
      .checks.filter((c) => !c.pass)
      .map((c) => c.check);

  test("passes for the recorded install and fails on every tampering", async () => {
    const e = await entry();
    const { dir, installed } = consumerCheckout(e);
    expect(failed(dir)).toEqual([]);
    writeFileSync(path.join(installed, "dist/index.js"), "export const v = 3;\n");
    expect(failed(dir)).toEqual(["installed-files"]);
    writeFileSync(path.join(installed, "dist/index.js"), FILES["dist/index.js"] as string);
    writeFileSync(
      path.join(dir, "bun.lock"),
      readFileSync(path.join(dir, "bun.lock"), "utf8").replace("sha512-", "sha512-X"),
    );
    expect(failed(dir)).toEqual(["lockfile-integrity"]);
  });

  test("a nested second copy and an unexcepted missing provenance both fail", async () => {
    const e = await entry();
    const { dir } = consumerCheckout({ ...e, provenance: { exception: "first release" } });
    const nested = path.join(
      dir,
      "node_modules",
      "@acme",
      "x",
      "node_modules",
      "@comforge",
      "core",
    );
    mkdirSync(nested, { recursive: true });
    writeFileSync(path.join(dir, "node_modules", "@acme", "x", "package.json"), "{}");
    writeFileSync(
      path.join(nested, "package.json"),
      JSON.stringify({ name: "@comforge/core", version: "0.9.0" }),
    );
    expect(failed(dir)).toEqual(expect.arrayContaining(["single-copy", "provenance"]));
  });

  test("update restores manifest, lockfile and record when the consumer's tests fail", async () => {
    const e = await entry();
    const { dir } = consumerCheckout({ ...e, version: "0.9.0" }, policy({ tests: [["false"]] }));
    const before = ["package.json", "bun.lock", "comforge.consumer.lock.json"].map((f) =>
      readFileSync(path.join(dir, f), "utf8"),
    );
    const local: Runtime = { ...rt(reg.fetchImpl), cwd: dir };
    const run = updateConsumer(local, dir, {
      targets: [{ name: "@comforge/core", version: "1.0.0" }],
      rollback: false,
      execute: true,
    });
    // readback goes to the real repository URL here, which a test cannot reach: it fails
    // before anything changes, and the files stay byte-identical.
    await expect(run).rejects.toThrow();
    expect(
      ["package.json", "bun.lock", "comforge.consumer.lock.json"].map((f) =>
        readFileSync(path.join(dir, f), "utf8"),
      ),
    ).toEqual(before);
  });

  test("update writes the new pins when everything verifies, and restores them when the tests fail", async () => {
    const e = await entry();
    const bump = ["sh", "-c", "sed -i.bak 's/@0.9.0/@1.0.0/' bun.lock && rm bun.lock.bak"];
    for (const tests of [[["false"]], [["true"]]]) {
      const p = policy({ install: { frozen: ["true"], update: bump }, tests });
      const { dir } = consumerCheckout({ ...e, version: "0.9.0" }, p);
      const before = ["package.json", "bun.lock", p.record].map((f) =>
        readFileSync(path.join(dir, f), "utf8"),
      );
      const run = updateConsumer(
        { ...rt(reg.fetchImpl), cwd: dir },
        dir,
        { targets: [{ name: "@comforge/core", version: "1.0.0" }], rollback: false, execute: true },
        { releaseUrl: rel.url },
      );
      if (tests[0]?.[0] === "false") {
        await expect(run).rejects.toThrow(/consumer tests failed/);
        expect(
          ["package.json", "bun.lock", p.record].map((f) =>
            readFileSync(path.join(dir, f), "utf8"),
          ),
        ).toEqual(before);
      } else {
        const out = (await run) as { moved: { to: string }[] };
        expect(out.moved).toEqual([{ name: "@comforge/core", from: "0.9.0", to: "1.0.0" }]);
        expect(failed(dir)).toEqual([]);
      }
    }
  });

  test("issue #206 R2: a failed consumer test names its step, command, exit and output, redacted, and the verified rollback", async () => {
    const e = await entry();
    const bump = ["sh", "-c", "sed -i.bak 's/@0.9.0/@1.0.0/' bun.lock && rm bun.lock.bak"];
    const token = `ghp_${"a".repeat(36)}`;
    const failing = [
      "sh",
      "-c",
      `echo 'widget spec: expected 2, received 3'; echo 'auth ${token}' >&2; exit 3`,
      "--token",
      "s3cret-value",
    ];
    const p = policy({ install: { frozen: ["true"], update: bump }, tests: [["true"], failing] });
    const { dir } = consumerCheckout({ ...e, version: "0.9.0" }, p);
    const before = ["package.json", "bun.lock", p.record].map((f) =>
      readFileSync(path.join(dir, f), "utf8"),
    );
    const error = (await updateConsumer(
      { ...rt(reg.fetchImpl), cwd: dir },
      dir,
      { targets: [{ name: "@comforge/core", version: "1.0.0" }], rollback: false, execute: true },
      { releaseUrl: rel.url },
    ).catch((x) => x)) as {
      code: string;
      message: string;
      detail: Record<string, unknown> & { check: { command: string[] }; output: string };
    };
    expect(error.code).toBe("validation-failed");
    expect(error.message).toContain("the consumer tests failed: test 2 of 2 (exit 3)");
    expect(error.detail.phase).toBe("tests");
    expect(error.detail.check).toMatchObject({
      index: 1,
      of: 2,
      exit: 3,
      signal: null,
      timedOut: false,
    });
    // The command is shown, its sensitive arguments are not.
    expect(error.detail.check.command.slice(0, 2)).toEqual(["sh", "-c"]);
    expect(error.detail.check.command).toContain("--token");
    expect(JSON.stringify(error.detail)).not.toContain("s3cret-value");
    // Bounded output, with the failing assertion and without the token.
    expect(error.detail.output).toContain("expected 2, received 3");
    expect(JSON.stringify(error)).not.toContain(token);
    expect(error.detail.output.length).toBeLessThanOrEqual(4000);
    // The rollback is checked, not assumed.
    expect(error.detail.rollback).toEqual({ files: "restored", reinstall: "ok", verified: true });
    expect(
      ["package.json", "bun.lock", p.record].map((f) => readFileSync(path.join(dir, f), "utf8")),
    ).toEqual(before);
  });

  test("an older version needs --rollback, and a transitive package is never named", async () => {
    const e = await entry();
    const { dir } = consumerCheckout(
      { ...e, version: "2.0.0" },
      policy({
        packages: { "@comforge/core": { direct: true }, "@comforge/github": { direct: false } },
      }),
    );
    const local = rt(reg.fetchImpl);
    await expect(
      updateConsumer(local, dir, {
        targets: [{ name: "@comforge/core", version: "1.0.0" }],
        rollback: false,
        execute: false,
      }),
    ).rejects.toThrow(/--rollback/);
    await expect(
      updateConsumer(local, dir, {
        targets: [{ name: "@comforge/github", version: "1.0.0" }],
        rollback: false,
        execute: false,
      }),
    ).rejects.toThrow(/not a direct dependency/);
  });
});
