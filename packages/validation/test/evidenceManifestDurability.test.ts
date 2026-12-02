/**
 * Evidence manifests: bounded verification (actual object sizes checked before content is read,
 * per-object / per-batch / total budgets, fail-closed output parsing) and durable anchoring (an
 * archived commit must be reachable from the retained base, never only from a feature HEAD).
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Report } from "../src/contracts.ts";
import {
  EVIDENCE_MANIFEST_SCHEMA,
  type EvidenceManifest,
  serializeEvidenceManifest,
  verifyEvidenceManifests,
} from "../src/evidenceManifest.ts";
import { runHygiene } from "../src/hygiene.ts";
import { PolicyError, parseHygienePolicy } from "../src/policy.ts";
import { defaultObjectReader, type ObjectReader, openRepository } from "../src/repository.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const git = (cwd: string, ...args: string[]): string => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const write = (root: string, path: string, content: string | Uint8Array): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
};
const sha = (c: string | Uint8Array) => createHash("sha256").update(c).digest("hex");
const len = (c: string | Uint8Array) => (typeof c === "string" ? Buffer.byteLength(c) : c.length);
const entry = (path: string, commit: string, content: string | Uint8Array) => ({
  path,
  commit,
  sha256: sha(content),
  bytes: len(content),
  kind: "bin",
  retention: "archived" as const,
});
const manifest = (entries: EvidenceManifest["entries"]) =>
  serializeEvidenceManifest({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries });

function init(): string {
  const root = mkdtempSync(join(tmpdir(), "comforge-durable-"));
  dirs.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  git(root, "config", "commit.gpgsign", "false");
  return root;
}
const commitAll = (root: string, message: string) => {
  git(root, "add", "-A");
  git(root, "commit", "-q", "--allow-empty", "-m", message);
  return git(root, "rev-parse", "HEAD");
};
/** Publishes `main` as the remote-tracking ref a fetch from `origin` would leave. */
const publishMain = (root: string) =>
  git(root, "update-ref", "refs/remotes/origin/main", git(root, "rev-parse", "main"));

const verify = (
  root: string,
  anchor: "head" | { remote: string; branch: string },
  extra: { retainedBase?: string; limits?: object; objects?: ObjectReader } = {},
) =>
  verifyEvidenceManifests(
    openRepository(root, extra.objects ? { objects: extra.objects } : {}),
    ["evidence/b.json"],
    ["scripts/"],
    {
      anchor,
      ...(extra.retainedBase !== undefined && { retainedBase: extra.retainedBase }),
      ...(extra.limits && { limits: extra.limits }),
    },
  );
const states = (v: ReturnType<typeof verify>) =>
  Object.fromEntries([...v.entries].map(([p, e]) => [p, e.state]));
const codes = (v: ReturnType<typeof verify>) => v.problems.map((p) => p.code).sort();
const RETAINED = { remote: "origin", branch: "main" };

/** Archives every path given: commits the files, removes them, writes the manifest. */
function archived(files: Record<string, string | Uint8Array>) {
  const root = init();
  for (const [p, c] of Object.entries(files)) write(root, p, c);
  const added = commitAll(root, "add");
  git(root, "rm", "-q", ...Object.keys(files));
  commitAll(root, "archive");
  write(
    root,
    "evidence/b.json",
    manifest(Object.entries(files).map(([p, c]) => entry(p, added, c))),
  );
  publishMain(root);
  return { root, added };
}

/** Counts reads; optionally lies about metadata or content to test fail-closed behaviour. */
function spying(root: string, override: Partial<ObjectReader> = {}) {
  const real = defaultObjectReader(root);
  const calls = { info: 0, digests: 0, maxOutput: [] as number[] };
  const objects: ObjectReader = {
    info: (specs) => {
      calls.info++;
      return (override.info ?? real.info)(specs);
    },
    digests: (specs, max) => {
      calls.digests++;
      calls.maxOutput.push(max);
      return (override.digests ?? real.digests)(specs, max);
    },
  };
  return { objects, calls };
}

describe("bounded verification", () => {
  test("an object larger than its declared length is caught from metadata and never read", () => {
    const root = init();
    write(root, "scripts/big.bin", "x".repeat(4096));
    const added = commitAll(root, "add");
    git(root, "rm", "-q", "scripts/big.bin");
    commitAll(root, "rm");
    write(
      root,
      "evidence/b.json",
      manifest([{ ...entry("scripts/big.bin", added, "small"), kind: "bin" }]),
    );
    const spy = spying(root);
    const v = verify(root, "head", { objects: spy.objects });
    expect(codes(v)).toEqual(["entry-mismatch"]);
    expect(spy.calls.digests).toBe(0);
  });

  test("many entries cross batch boundaries, each batch capped at its expected output", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 25; i++)
      files[`scripts/f${String(i).padStart(2, "0")}.txt`] = `${i}`.repeat(100);
    const { root } = archived(files);
    const spy = spying(root);
    const v = verify(root, "head", { objects: spy.objects, limits: { batchBytes: 300 } });
    expect(Object.values(states(v)).every((s) => s === "verified")).toBe(true);
    expect(v.reasons).toEqual([]);
    expect(spy.calls.digests).toBeGreaterThanOrEqual(9);
    expect(Math.max(...spy.calls.maxOutput)).toBeLessThan(300 + 3 * (128 + 20) + 1);
  });

  test("binary and empty blobs verify byte-exact", () => {
    const { root } = archived({
      "scripts/empty.txt": "",
      "scripts/bin.dat": new Uint8Array([0, 255, 10, 0, 13]),
    });
    expect(states(verify(root, "head"))).toEqual({
      "scripts/bin.dat": "verified",
      "scripts/empty.txt": "verified",
    });
  });

  test("per-object and total budgets leave entries unverified and the run incomplete", () => {
    const { root } = archived({ "scripts/a.txt": "a".repeat(50), "scripts/b.txt": "b".repeat(50) });
    const perObject = verify(root, "head", { limits: { objectBytes: 10 } });
    expect(Object.values(states(perObject))).toEqual(["unverified", "unverified"]);
    expect(perObject.reasons.join(" ")).toContain("per-object verification limit");
    const total = verify(root, "head", { limits: { totalBytes: 60 } });
    expect(Object.values(states(total)).sort()).toEqual(["unverified", "verified"]);
    expect(total.reasons.join(" ")).toContain("budget is spent");
  });

  test("a read that writes more than its metadata promised fails closed", () => {
    const { root } = archived({ "scripts/a.txt": "a".repeat(64) });
    // Metadata claims 64 bytes; the real object reader is given a smaller output budget than the
    // frame needs, as if Git produced more than promised: spawnSync stops it, nothing verifies.
    expect(
      defaultObjectReader(root).digests(
        [{ commit: git(root, "rev-parse", "HEAD~1"), path: "scripts/a.txt" }],
        16,
      ),
    ).toBeUndefined();
    const lying = spying(root, { digests: () => [{ size: 4096, sha256: sha("x") }] });
    expect(codes(verify(root, "head", { objects: lying.objects }))).toEqual(["entry-mismatch"]);
  });

  test("malformed, truncated or failed reads are incomplete, never verified", () => {
    const { root } = archived({ "scripts/a.txt": "a" });
    for (const override of [
      { info: () => undefined },
      { info: () => [] },
      { digests: () => undefined },
      { digests: () => [] },
    ] satisfies Partial<ObjectReader>[]) {
      const v = verify(root, "head", { objects: spying(root, override).objects });
      expect(Object.values(states(v))).toEqual(["unverified"]);
      expect(v.reasons.length).toBeGreaterThan(0);
      expect(v.problems).toEqual([]);
    }
  });
});

describe("durable anchoring", () => {
  /** main: A (adds scripts/a.txt); feature: F (adds scripts/f.txt); HEAD on feature. */
  function branches() {
    const root = init();
    write(root, "scripts/a.txt", "a\n");
    const a = commitAll(root, "A");
    git(root, "checkout", "-q", "-b", "feature");
    write(root, "scripts/f.txt", "f\n");
    const f = commitAll(root, "F");
    git(root, "rm", "-q", "scripts/a.txt", "scripts/f.txt");
    commitAll(root, "archive");
    write(
      root,
      "evidence/b.json",
      manifest([entry("scripts/a.txt", a, "a\n"), entry("scripts/f.txt", f, "f\n")]),
    );
    return { root, a, f };
  }

  test("a feature-only commit passes HEAD-only checks but is rejected against the retained base", () => {
    const { root } = branches();
    publishMain(root);
    expect(states(verify(root, "head"))).toEqual({
      "scripts/a.txt": "verified",
      "scripts/f.txt": "verified",
    });
    const v = verify(root, RETAINED);
    expect(states(v)).toEqual({ "scripts/a.txt": "verified", "scripts/f.txt": "failed" });
    expect(codes(v)).toEqual(["entry-not-retained"]);
  });

  test("squash merge: the feature commit is not retained, the squash commit is", () => {
    const root = init();
    write(root, "scripts/keep.txt", "k\n");
    commitAll(root, "base");
    git(root, "checkout", "-q", "-b", "feature");
    write(root, "scripts/f.txt", "f\n");
    const f = commitAll(root, "F");
    git(root, "checkout", "-q", "main");
    git(root, "merge", "-q", "--squash", "feature");
    const s = commitAll(root, "squash F");
    git(root, "branch", "-q", "-D", "feature");
    git(root, "rm", "-q", "scripts/f.txt");
    commitAll(root, "archive");
    publishMain(root);
    write(root, "evidence/b.json", manifest([entry("scripts/f.txt", f, "f\n")]));
    expect(codes(verify(root, RETAINED))).toEqual(["entry-not-retained"]);
    write(root, "evidence/b.json", manifest([entry("scripts/f.txt", s, "f\n")]));
    expect(states(verify(root, RETAINED))).toEqual({ "scripts/f.txt": "verified" });
  });

  test("divergent history: only commits the retained base has pass", () => {
    const { root, a, f } = branches();
    git(root, "checkout", "-q", "main");
    write(root, "scripts/m.txt", "m\n");
    commitAll(root, "main moves on");
    publishMain(root);
    git(root, "checkout", "-q", "feature");
    // `git add -A` on main committed the manifest; checking out feature removed it.
    write(
      root,
      "evidence/b.json",
      manifest([entry("scripts/a.txt", a, "a\n"), entry("scripts/f.txt", f, "f\n")]),
    );
    expect(states(verify(root, RETAINED))).toEqual({
      "scripts/a.txt": "verified",
      "scripts/f.txt": "failed",
    });
  });

  test("a missing anchor is incomplete with a fetch instruction and never falls back to HEAD", () => {
    const { root } = archived({ "scripts/a.txt": "a" });
    git(root, "update-ref", "-d", "refs/remotes/origin/main");
    const v = verify(root, RETAINED);
    expect(Object.values(states(v))).toEqual(["unverified"]);
    expect(v.reasons.join(" ")).toContain("git fetch origin main");
    expect(v.reasons.join(" ")).toContain("no fallback to HEAD");
  });

  test("a trusted caller-supplied base wins; a malformed or unknown one is incomplete", () => {
    const { root } = archived({ "scripts/a.txt": "a" });
    const main = git(root, "rev-parse", "main");
    git(root, "update-ref", "-d", "refs/remotes/origin/main");
    expect(Object.values(states(verify(root, RETAINED, { retainedBase: main })))).toEqual([
      "verified",
    ]);
    for (const bad of ["main", "abc", "f".repeat(40)]) {
      const v = verify(root, RETAINED, { retainedBase: bad });
      expect(Object.values(states(v))).toEqual(["unverified"]);
      expect(v.reasons.join(" ")).toContain("caller-supplied retained base");
    }
  });

  test("an anchor with an unsafe ref name is refused by the policy schema", () => {
    for (const anchor of [
      { remote: "origin", branch: "../x" },
      { remote: "-o", branch: "main" },
      "tail",
    ])
      expect(() =>
        parseHygienePolicy(
          JSON.stringify({
            schema: "comforge-hygiene-policy/v1",
            files: { ignoreDirectories: [], archive: { directoryNames: [], patterns: [] } },
            localOnly: { patterns: [], tracked: [] },
            pathSets: {},
            rules: [
              {
                id: "refs",
                type: "reference-integrity",
                severity: "error",
                sources: ["docs/**/*.md"],
                references: { prefixes: ["scripts"], extensions: ["txt"] },
                archive: { manifests: ["evidence/b.json"], roots: ["scripts/"], anchor },
              },
            ],
          }),
          "comforge.hygiene.json",
        ),
      ).toThrow(PolicyError);
  });

  test("a retained anchor in a shallow clone is incomplete", () => {
    const { root } = archived({ "scripts/a.txt": "a" });
    commitAll(root, "tip");
    const clone = mkdtempSync(join(tmpdir(), "comforge-durable-shallow-"));
    dirs.push(clone);
    git(clone, "clone", "-q", "--depth", "1", `file://${root}`, ".");
    write(
      clone,
      "evidence/b.json",
      manifest([entry("scripts/a.txt", git(root, "rev-parse", "HEAD~2"), "a")]),
    );
    const v = verify(clone, RETAINED);
    expect(Object.values(states(v))).toEqual(["unverified"]);
    expect(v.reasons.join(" ")).toContain("--unshallow");
  });

  test("through the hygiene engine: a durable anchor rejects a feature-only citation", async () => {
    const { root } = branches();
    publishMain(root);
    write(root, "docs/r.md", "Status: done. See `scripts/f.txt`.\n");
    const report: Report = await runHygiene({
      repo: openRepository(root),
      loaded: parseHygienePolicy(
        JSON.stringify({
          schema: "comforge-hygiene-policy/v1",
          files: { ignoreDirectories: [".git"], archive: { directoryNames: [], patterns: [] } },
          localOnly: { patterns: [], tracked: [] },
          pathSets: {},
          rules: [
            {
              id: "refs",
              type: "reference-integrity",
              severity: "error",
              sources: ["docs/**/*.md"],
              references: { prefixes: ["scripts"], extensions: ["txt"] },
              archive: { manifests: ["evidence/b.json"], roots: ["scripts/"], anchor: RETAINED },
            },
          ],
        }),
        "comforge.hygiene.json",
      ),
      mode: "validate",
    });
    expect(report.outcome).toBe("fail");
    expect(report.findings.map((f) => f.code).sort()).toEqual([
      "archive-failed",
      "entry-not-retained",
    ]);
  });
});
