import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildSnapshot } from "../../scripts/snapshot.ts";
import { sha256Hex } from "../../src/snapshotFormat.ts";
import { verifySnapshot } from "../../src/verifySnapshot.ts";
import { headSnapshot, REPO } from "../support/fixture.ts";

const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};

/** A throwaway repository with the real corpus policy and the given files, committed. */
function fixtureRepo(files: Record<string, string>, options: { symlink?: [string, string] } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "knowledge-fixture-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "fixture@example.com");
  git(dir, "config", "user.name", "Fixture");
  const policy = spawnSync("git", ["show", "HEAD:comforge.knowledge.json"], {
    cwd: REPO,
    encoding: "utf8",
  }).stdout;
  writeFileSync(path.join(dir, "comforge.knowledge.json"), policy);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  if (options.symlink) symlinkSync(options.symlink[1], path.join(dir, options.symlink[0]));
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "fixture");
  return dir;
}

const DOC = "# A decision\n\nThe owner decides. Deterministic code governs.\n";

describe("the snapshot builder", () => {
  test("two builds of one commit are byte-identical", async () => {
    const a = await headSnapshot();
    const b = await buildSnapshot({ repo: REPO, revision: a.manifest.revision });
    expect(b.snapshotText).toBe(a.snapshotText);
    expect(b.manifestText).toBe(a.manifestText);
    expect(a.manifest.snapshot.sha256).toBe(sha256Hex(a.snapshotText));
  });

  test("serves docs/ only: no agent instructions, skills, package READMEs or root files", async () => {
    const { manifest } = await headSnapshot();
    expect(manifest.sources.length).toBe(manifest.bundle.documents);
    for (const s of manifest.sources) {
      expect(s.path.startsWith("docs/")).toBe(true);
      expect(s.oid).toMatch(/^[0-9a-f]{40}$/);
    }
    expect(manifest.sources.some((s) => /(^|\/)(CLAUDE|AGENTS)\.md$/.test(s.path))).toBe(false);
  });

  test("reads only committed blobs: an uncommitted file is not indexed", async () => {
    const dir = fixtureRepo({ "docs/decisions/0001-a.md": DOC });
    writeFileSync(path.join(dir, "docs", "untracked.md"), "# Untracked\n\nnot committed\n");
    const r = await buildSnapshot({ repo: dir, revision: "HEAD" });
    expect(r.manifest.sources.map((s) => s.path)).toEqual(["docs/decisions/0001-a.md"]);
  });

  test("a symlink in the corpus is excluded, never followed", async () => {
    const dir = fixtureRepo({ "docs/a.md": DOC }, { symlink: ["docs/link.md", "/etc/hosts"] });
    const r = await buildSnapshot({ repo: dir, revision: "HEAD" });
    expect(r.manifest.sources.map((s) => s.path)).toEqual(["docs/a.md"]);
    expect(r.manifest.bundle.exclusions.symlink).toBe(1);
  });

  test("a secret-shaped value in a document fails the build closed", async () => {
    const dir = fixtureRepo({
      "docs/leak.md": `# Leak\n\ntoken: ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}\n`,
    });
    await expect(buildSnapshot({ repo: dir, revision: "HEAD" })).rejects.toMatchObject({
      code: "corpus-secret",
    });
  });

  test("a personal email address is redacted before indexing; example domains stay", async () => {
    const dir = fixtureRepo({
      "docs/people.md": "# People\n\nWrite to someone@personal-mail.io or ops@example.com.\n",
    });
    const r = await buildSnapshot({ repo: dir, revision: "HEAD" });
    expect(r.manifest.bundle.personalDataRedactions).toBe(1);
    expect(r.snapshotText).not.toContain("someone@personal-mail.io");
    expect(r.snapshotText).toContain("ops@example.com");
  });

  test("the policy comes from the commit, never the working tree", async () => {
    const dir = fixtureRepo({ "docs/a.md": DOC });
    writeFileSync(path.join(dir, "comforge.knowledge.json"), "{ not json");
    const r = await buildSnapshot({ repo: dir, revision: "HEAD" });
    expect(r.manifest.sources.length).toBe(1);
  });

  test("an invalid committed policy is refused", async () => {
    const dir = fixtureRepo({ "docs/a.md": DOC });
    writeFileSync(path.join(dir, "comforge.knowledge.json"), "{ not json");
    git(dir, "commit", "-q", "-am", "break policy");
    await expect(buildSnapshot({ repo: dir, revision: "HEAD" })).rejects.toMatchObject({
      code: "policy-invalid",
    });
  });
});

describe("snapshot verification (build and Worker)", () => {
  test("the built snapshot verifies", async () => {
    const { snapshotText, manifestText } = await headSnapshot();
    expect(verifySnapshot(snapshotText, manifestText).manifest.revision).toMatch(/^[0-9a-f]{40}$/);
  });

  test("every tampering is refused with a closed reason", async () => {
    const { snapshotText, manifestText } = await headSnapshot();
    const m = () => JSON.parse(manifestText);
    const resign = (text: string, mutate: (x: ReturnType<typeof m>) => void = () => {}) => {
      const x = m();
      x.snapshot.sha256 = sha256Hex(text);
      x.snapshot.bytes = Buffer.byteLength(text);
      mutate(x);
      return JSON.stringify(x);
    };
    const truncated = snapshotText.slice(0, snapshotText.length - 100);
    const cases: [string, string, string][] = [
      ["truncated", truncated, manifestText],
      ["one byte changed", snapshotText.replace("Comforge", "Comforgf"), manifestText],
      ["manifest not JSON", snapshotText, "{"],
      [
        "another repository",
        snapshotText,
        resign(snapshotText, (x) => {
          x.repository = "someone/else";
        }),
      ],
      [
        "wrong logical digest",
        snapshotText,
        resign(snapshotText, (x) => {
          x.bundle.logicalDigest = "0".repeat(64);
        }),
      ],
      [
        "wrong policy digest",
        snapshotText,
        resign(snapshotText, (x) => {
          x.corpusPolicy.digest = "1".repeat(64);
        }),
      ],
      [
        "secret findings recorded",
        snapshotText,
        resign(snapshotText, (x) => {
          x.safety.secretRedactions = 1;
        }),
      ],
    ];
    // The policy text changed, the snapshot re-signed: its bytes no longer match the manifest.
    const swapped = JSON.parse(snapshotText);
    const policy = JSON.parse(swapped.policy ?? swapped.policyText);
    policy.policy.bundle.prefixes = ["docs/", "skills/"];
    swapped.policyText = JSON.stringify(policy);
    const swappedText = `${JSON.stringify(swapped)}\n`;
    cases.push(["policy text swapped", swappedText, resign(swappedText)]);
    // …and with the manifest's policy hash re-signed too: the digest no longer matches.
    cases.push([
      "policy text and hash swapped",
      swappedText,
      resign(swappedText, (x) => {
        x.corpusPolicy.sha256 = sha256Hex(swapped.policyText);
      }),
    ]);
    for (const [name, text, manifest] of cases)
      expect({
        name,
        threw: (() => {
          try {
            verifySnapshot(text, manifest);
            return null;
          } catch (e) {
            return (e as Error).message;
          }
        })(),
      }).toEqual({
        name,
        threw: expect.stringMatching(/^[a-z-]+$/),
      });
  });
});
