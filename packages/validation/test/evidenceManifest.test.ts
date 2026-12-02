/**
 * Evidence manifests against real Git repositories: an archived reference resolves only when the
 * exact bytes are recoverable from a commit reachable from HEAD, and every way that can fail is a
 * finding or an incomplete result, never a pass.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { exitStatus, type Report } from "../src/contracts.ts";
import { runHygiene } from "../src/hygiene.ts";
import {
  digestCatFileBatch,
  EVIDENCE_MANIFEST_SCHEMA,
  type EvidenceManifest,
  parseBatchCheck,
  serializeEvidenceManifest,
  verifyEvidenceManifests,
} from "../src/index.ts";
import { parseHygienePolicy } from "../src/policy.ts";
import { defaultObjectReader, openRepository, type StagedChange } from "../src/repository.ts";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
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
const sha = (content: string | Uint8Array): string =>
  createHash("sha256").update(content).digest("hex");

const RUN = "export const run = 1;\n";
const BINARY = new Uint8Array([0, 1, 2, 255, 10, 0, 13, 10]);

/**
 * A repository whose history holds `scripts/diag/run.ts`, a duplicate of it, a binary output and
 * a side-branch-only file, all removed from HEAD; `docs/report.md` still cites them.
 */
function history(): { root: string; added: string; side: string } {
  const root = mkdtempSync(join(tmpdir(), "comforge-evidence-"));
  roots.push(root);
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "test@example.com");
  git(root, "config", "user.name", "Test");
  git(root, "config", "commit.gpgsign", "false");
  write(root, "scripts/diag/run.ts", RUN);
  write(root, "scripts/diag/copy.ts", RUN);
  write(root, "scripts/diag/out.bin", BINARY);
  write(
    root,
    "docs/report.md",
    "Status: done. See `scripts/diag/run.ts` and `scripts/diag/copy.ts`.\n",
  );
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "add");
  const added = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "-b", "side");
  write(root, "scripts/diag/side.ts", "export const side = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "side");
  const side = git(root, "rev-parse", "HEAD");
  git(root, "checkout", "-q", "main");
  git(root, "rm", "-q", "scripts/diag/run.ts", "scripts/diag/copy.ts", "scripts/diag/out.bin");
  git(root, "commit", "-q", "-m", "archive");
  return { root, added, side };
}

const entry = (
  path: string,
  commit: string,
  content: string | Uint8Array,
  over: Partial<EvidenceManifest["entries"][number]> = {},
) => ({
  path,
  commit,
  sha256: sha(content),
  bytes: typeof content === "string" ? Buffer.byteLength(content) : content.length,
  kind: path.split(".").pop() ?? "file",
  retention: "archived" as const,
  ...over,
});
const manifest = (entries: EvidenceManifest["entries"], batch = "batch-1"): string =>
  serializeEvidenceManifest({ schema: EVIDENCE_MANIFEST_SCHEMA, batch, entries });

function policy(archive?: object) {
  return parseHygienePolicy(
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
          references: { prefixes: ["scripts"], extensions: ["ts"] },
          ...(archive && { archive }),
        },
      ],
    }),
    "comforge.hygiene.json",
  );
}
const ARCHIVE = { manifests: ["evidence/batch-1.json"], roots: ["scripts/"], anchor: "head" };

async function run(root: string, mode: "validate" | "check" = "validate", staged?: StagedChange[]) {
  return runHygiene({
    repo: openRepository(root, staged ? { staged } : {}),
    loaded: policy(ARCHIVE),
    mode,
  });
}
const codes = (r: Report): string[] => r.findings.map((f) => f.code ?? "").sort();

describe("evidence manifests", () => {
  test("a reference resolves through a verified entry, duplicates keep their own path", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([
        entry("scripts/diag/copy.ts", added, RUN, { retention: "duplicate" }),
        entry("scripts/diag/out.bin", added, BINARY),
        entry("scripts/diag/run.ts", added, RUN),
      ]),
    );
    const r = await run(root);
    expect(r.outcome).toBe("pass");
    expect(exitStatus(r)).toBe(0);
    const v = verifyEvidenceManifests(openRepository(root), ARCHIVE.manifests, ARCHIVE.roots, {
      anchor: "head",
    });
    expect([...v.entries.values()].map((e) => e.state)).toEqual([
      "verified",
      "verified",
      "verified",
    ]);
  });

  test("without a manifest the removed target is still missing (existing behaviour)", async () => {
    const { root } = history();
    const r = await runHygiene({ repo: openRepository(root), loaded: policy(), mode: "validate" });
    expect(codes(r)).toEqual(["missing", "missing"]);
  });

  test("a cited path with no entry stays missing", async () => {
    const { root, added } = history();
    write(root, "evidence/batch-1.json", manifest([entry("scripts/diag/run.ts", added, RUN)]));
    const r = await run(root);
    expect(r.outcome).toBe("fail");
    expect(r.findings.map((f) => [f.code, f.message.includes("copy.ts")])).toEqual([
      ["missing", true],
    ]);
  });

  test.each([
    ["wrong sha256", { sha256: "0".repeat(64) }, "entry-mismatch"],
    ["wrong length", { bytes: 3 }, "entry-mismatch"],
    ["wrong path for the commit", { path: "scripts/diag/elsewhere.ts" }, "entry-unrecoverable"],
  ])("%s fails the entry and the reference", async (_name, over, code) => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([
        entry("scripts/diag/copy.ts", added, RUN),
        entry("scripts/diag/run.ts", added, RUN, over as object),
      ]),
    );
    const r = await run(root);
    expect(r.outcome).toBe("fail");
    expect(codes(r)).toContain(code);
    if (!("path" in over)) expect(codes(r)).toContain("archive-failed");
  });

  test("a commit that does not exist is unrecoverable", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([
        entry("scripts/diag/copy.ts", added, RUN),
        entry("scripts/diag/run.ts", "f".repeat(40), RUN),
      ]),
    );
    expect(codes(await run(root))).toEqual(["archive-failed", "entry-unreachable"]);
  });

  test("a commit only on another branch is not reachable from HEAD", async () => {
    const { root, added, side } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([
        entry("scripts/diag/copy.ts", added, RUN),
        entry("scripts/diag/run.ts", added, RUN),
        entry("scripts/diag/side.ts", side, "export const side = 1;\n"),
      ]),
    );
    expect(codes(await run(root))).toEqual(["entry-unreachable"]);
  });

  test("a directory at the recorded path is not a file", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([
        entry("scripts/diag/copy.ts", added, RUN),
        entry("scripts/diag/run.ts", added, RUN),
        entry("scripts/diag", added, RUN, { kind: "dir" }),
      ]),
    );
    expect(codes(await run(root))).toEqual(["entry-unrecoverable"]);
  });

  test.each([
    ["not JSON", "{", "manifest-malformed"],
    [
      "wrong schema",
      JSON.stringify({ schema: "x", batch: "b", entries: [] }),
      "manifest-malformed",
    ],
    [
      "path traversal",
      `${JSON.stringify({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries: [{ path: "../etc/passwd", commit: "a".repeat(40), sha256: "a".repeat(64), bytes: 1, kind: "ts", retention: "archived" }] }, null, 2)}\n`,
      "manifest-malformed",
    ],
    [
      "absolute path",
      `${JSON.stringify({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries: [{ path: "/etc/passwd", commit: "a".repeat(40), sha256: "a".repeat(64), bytes: 1, kind: "ts", retention: "archived" }] }, null, 2)}\n`,
      "manifest-malformed",
    ],
    [
      "control character (cat-file line protocol)",
      `${JSON.stringify({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries: [{ path: "scripts/a\nHEAD:x", commit: "a".repeat(40), sha256: "a".repeat(64), bytes: 1, kind: "ts", retention: "archived" }] }, null, 2)}\n`,
      "manifest-malformed",
    ],
    [
      "abbreviated commit",
      `${JSON.stringify({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries: [{ path: "scripts/a.ts", commit: "HEAD", sha256: "a".repeat(64), bytes: 1, kind: "ts", retention: "archived" }] }, null, 2)}\n`,
      "manifest-malformed",
    ],
    [
      "unknown field",
      `${JSON.stringify({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries: [{ path: "scripts/a.ts", commit: "a".repeat(40), sha256: "a".repeat(64), bytes: 1, kind: "ts", retention: "archived", verified: true }] }, null, 2)}\n`,
      "manifest-malformed",
    ],
  ])("a manifest with %s is refused and resolves nothing", async (_name, text, code) => {
    const { root } = history();
    write(root, "evidence/batch-1.json", text);
    const r = await run(root);
    expect(r.outcome).toBe("fail");
    expect(codes(r)).toEqual([code, "missing", "missing"]);
  });

  test("a non-canonical manifest is refused even when every entry is true", async () => {
    const { root, added } = history();
    const entries = [
      entry("scripts/diag/run.ts", added, RUN),
      entry("scripts/diag/copy.ts", added, RUN),
    ];
    write(
      root,
      "evidence/batch-1.json",
      JSON.stringify({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries }),
    );
    expect(codes(await run(root))).toEqual(["manifest-noncanonical", "missing", "missing"]);
  });

  test("a path listed twice, in one manifest or across two, is refused", async () => {
    const { root, added } = history();
    const e = entry("scripts/diag/run.ts", added, RUN);
    write(
      root,
      "evidence/batch-1.json",
      `${JSON.stringify({ schema: EVIDENCE_MANIFEST_SCHEMA, batch: "b", entries: [e, e] }, null, 2)}\n`,
    );
    expect(codes(await run(root))).toContain("manifest-malformed");

    write(root, "evidence/batch-1.json", manifest([e, entry("scripts/diag/copy.ts", added, RUN)]));
    write(root, "evidence/batch-2.json", manifest([e], "batch-2"));
    const r = await runHygiene({
      repo: openRepository(root),
      loaded: policy({ ...ARCHIVE, manifests: ["evidence/batch-1.json", "evidence/batch-2.json"] }),
      mode: "validate",
    });
    expect(codes(r)).toEqual(["archive-failed", "manifest-conflict"]);
  });

  test("an entry outside the permitted roots is refused", async () => {
    const { root, added } = history();
    write(root, "evidence/batch-1.json", manifest([entry("scripts/diag/run.ts", added, RUN)]));
    const r = await runHygiene({
      repo: openRepository(root),
      loaded: policy({ ...ARCHIVE, roots: ["evaluation/"] }),
      mode: "validate",
    });
    expect(codes(r)).toEqual(["archive-failed", "entry-outside-roots", "missing"]);
  });

  test("an entry whose path is still in the tree is refused", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([entry("docs/report.md", added, "x"), entry("scripts/diag/run.ts", added, RUN)]),
    );
    const r = await runHygiene({
      repo: openRepository(root),
      loaded: policy({ ...ARCHIVE, roots: ["scripts/", "docs/"] }),
      mode: "validate",
    });
    expect(codes(r)).toEqual(["entry-still-present", "missing"]);
  });

  test("a missing manifest file is a finding, not an empty archive", async () => {
    const { root } = history();
    expect(codes(await run(root))).toEqual(["manifest-unreadable", "missing", "missing"]);
  });

  test("shallow history is incomplete (exit 4), never verified", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([
        entry("scripts/diag/copy.ts", added, RUN),
        entry("scripts/diag/run.ts", added, RUN),
      ]),
    );
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "manifest");
    const clone = mkdtempSync(join(tmpdir(), "comforge-evidence-shallow-"));
    roots.push(clone);
    git(clone, "clone", "-q", "--depth", "1", `file://${root}`, ".");
    const r = await run(clone);
    expect(r.outcome).toBe("incomplete");
    expect(exitStatus(r)).toBe(4);
    expect(r.findings).toEqual([]);
    expect(r.reasons.join(" ")).toContain("git fetch --unshallow");
  });

  test("git unavailable is incomplete, never verified", async () => {
    const { root, added } = history();
    write(root, "evidence/batch-1.json", manifest([entry("scripts/diag/run.ts", added, RUN)]));
    const r = await runHygiene({
      repo: openRepository(root, { git: () => ({ status: 128, stdout: "" }) }),
      loaded: policy(ARCHIVE),
      mode: "validate",
    });
    expect(r.outcome).not.toBe("pass");
    expect(r.reasons.join(" ")).toContain("archived evidence entries cannot be verified");
  });

  test("a failed blob read is incomplete, never verified", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([
        entry("scripts/diag/copy.ts", added, RUN),
        entry("scripts/diag/run.ts", added, RUN),
      ]),
    );
    const r = await runHygiene({
      repo: openRepository(root, {
        objects: { ...defaultObjectReader(root), digests: () => undefined },
      }),
      loaded: policy(ARCHIVE),
      mode: "validate",
    });
    expect(r.outcome).toBe("incomplete");
    expect(r.findings).toEqual([]);
  });

  test("check mode verifies only when a manifest is staged or a staged source needs it", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([entry("scripts/diag/run.ts", added, "tampered")]),
    );
    let reads = 0;
    const real = defaultObjectReader(root);
    const counting = (staged: StagedChange[]) =>
      runHygiene({
        repo: openRepository(root, {
          staged,
          objects: {
            info: (specs) => {
              reads++;
              return real.info(specs);
            },
            digests: real.digests,
          },
        }),
        loaded: policy(ARCHIVE),
        mode: "check",
      });
    expect((await counting([{ path: "docs/other.md", status: "M" }])).findings).toEqual([]);
    expect(reads).toBe(0);
    expect(codes(await counting([{ path: "evidence/batch-1.json", status: "A" }]))).toContain(
      "entry-mismatch",
    );
    expect(reads).toBe(1);
  });

  test("the report is deterministic", async () => {
    const { root, added } = history();
    write(
      root,
      "evidence/batch-1.json",
      manifest([entry("scripts/diag/run.ts", added, RUN, { bytes: 1 })]),
    );
    expect(JSON.stringify(await run(root))).toBe(JSON.stringify(await run(root)));
  });
});

describe("batch output parsing", () => {
  test("digests blobs without copying, treats trees and missing objects as absent", () => {
    const enc = new TextEncoder();
    const out = enc.encode(
      `${"a".repeat(40)} blob 3\nabc\nx:y missing\n${"b".repeat(40)} tree 0\n\n`,
    );
    expect(digestCatFileBatch(out, 3)).toEqual([{ size: 3, sha256: sha("abc") }, null, null]);
  });
  test.each([
    ["truncated content", `${"a".repeat(40)} blob 9\nabc\n`],
    ["missing terminator", `${"a".repeat(40)} blob 3\nabcX`],
    ["garbage header", "garbage\n"],
    ["trailing output beyond the requested objects", `${"a".repeat(40)} blob 1\na\nextra`],
  ])("refuses %s", (_name, text) => {
    expect(digestCatFileBatch(new TextEncoder().encode(text), 1)).toBeUndefined();
  });
  test("batch-check metadata", () => {
    expect(parseBatchCheck("blob 3\nx:y missing\ntree 0\n", 3)).toEqual([
      { type: "blob", size: 3 },
      null,
      { type: "tree", size: 0 },
    ]);
    expect(parseBatchCheck("blob three\n", 1)).toBeUndefined();
    expect(parseBatchCheck("", 2)).toBeUndefined();
  });
});
