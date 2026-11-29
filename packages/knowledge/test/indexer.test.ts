import { afterEach, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { classifyPath, scanRepository } from "../src/discovery.ts";
import { parseDocument } from "../src/parseDocument.ts";
import { policyDigest } from "../src/policy.ts";
import { resolveRepository } from "../src/repository.ts";
import { createKnowledgeService, type KnowledgeService } from "../src/service.ts";
import { type KnowledgeDatabase, openDatabase } from "../src/sqlite.ts";
import { INDEX_FILE, openIndexDatabase } from "../src/store/database.ts";
import { applySnapshot } from "../src/store/indexWriter.ts";
import {
  cleanupStack,
  createDocsFixture,
  type DocsFixture,
  sqlite,
  TEST_POLICY,
} from "./fixtureRepo.ts";

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

function openFixture(): DocsFixture {
  const fixture = createDocsFixture();
  cleanups.defer(() => fixture.cleanup());
  return fixture;
}

function openService(root: string): KnowledgeService {
  const service = createKnowledgeService({ startDir: root, sqlite, policy: TEST_POLICY });
  cleanups.defer(() => service.close());
  return service;
}

function pathsOf(service: KnowledgeService, query: string): string[] {
  return service.search({ query, limit: 20 }).results.map((hit) => hit.document.path);
}

function rawIndex(root: string): KnowledgeDatabase {
  const db = openDatabase(sqlite, join(root, INDEX_FILE), { readonly: false });
  cleanups.defer(() => db.close());
  return db;
}

function scalar(db: KnowledgeDatabase, sql: string, ...params: string[]): number {
  return (db.query(sql).get(...params) as { n: number }).n;
}

// Built at run time so no secret-shaped literal is stored in this file.
const SECRET_ANTHROPIC_LIKE = `sk-ant-${"QwErTy".repeat(5)}`;
const SECRET_GITHUB = `ghp_${"Ab3Cd4".repeat(6)}`;
const SECRET_BEARER = "Zq7Lm2".repeat(6);
const SECRET_PEM_BODY = "Zm9vYmFy".repeat(8);
const SECRET_PEM = `-----BEGIN ${"PRIVATE KEY"}-----\n${SECRET_PEM_BODY}\n-----END ${"PRIVATE KEY"}-----`;
const FTS_PROBE = '"qwertyqwertyqwertyqwertyqwerty"';

describe("indexing a worktree", () => {
  test("initial index: three committed documents are indexed with committed git state", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# Alpha\n\nalpha body\n");
    fixture.write("docs/b.md", "# Beta\n\nbeta body\n");
    fixture.write("notes/c.md", "# Gamma\n\ngamma body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const status = service.status();
    expect(status.index.documents).toBe(3);
    expect(status.index.byGitState).toEqual({ committed: 3 });
    const committed = service.search({ query: "", gitState: ["committed"], limit: 20 }).results;
    expect(committed).toHaveLength(3);
    expect(committed.every((hit) => hit.document.gitState === "committed")).toBe(true);
    expect(committed.every((hit) => hit.document.committed)).toBe(true);
  });

  test("idempotence: a second refresh is current, and refresh after rebuild is current", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\nbody\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    service.refresh();
    const second = service.refresh();
    expect(second.freshness.status).toBe("current");
    expect(second.counts).toBeNull();

    service.rebuild();
    expect(service.refresh().freshness.status).toBe("current");
  });

  test("untracked document: a new uncommitted file is searchable with untracked git state", () => {
    const fixture = openFixture();
    fixture.write("docs/base.md", "# Base\n\nbase body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.write("docs/work/DEMO-041-report.md", "# DEMO-041 — Fresh\n\nThe untrackedzqmarker.\n");
    const results = service.search({ query: "untrackedzqmarker" }).results;
    expect(results[0]?.document.path).toBe("docs/work/DEMO-041-report.md");
    expect(results[0]?.document.gitState).toBe("untracked");
    expect(results[0]?.document.committed).toBe(false);
  });

  test("modified committed document: new words are found, old words disappear", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\noldzqword here\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.write("docs/a.md", "# A\n\nnewzqword here\n");
    const hits = service.search({ query: "newzqword" }).results;
    expect(hits[0]?.document.path).toBe("docs/a.md");
    expect(hits[0]?.document.gitState).toBe("modified");
    expect(pathsOf(service, "oldzqword")).toEqual([]);
  });

  test("repeated edits to an already-dirty file: only the latest content is searchable", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\ninitial text\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.write("docs/a.md", "# A\n\nfirstzqedit text\n");
    service.refresh();
    fixture.write("docs/a.md", "# A\n\nsecondzqedit text\n");
    service.refresh();

    expect(pathsOf(service, "firstzqedit")).toEqual([]);
    expect(pathsOf(service, "secondzqedit")).toEqual(["docs/a.md"]);
  });

  test("rename via git mv and commit: counted as renamed, old path gone, new path resolves", () => {
    const fixture = openFixture();
    fixture.write("docs/old-name.md", "# Old\n\nrenamezqbody\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.git(["mv", "docs/old-name.md", "docs/new-name.md"]);
    fixture.commitAll("rename");
    const result = service.refresh();

    expect(result.counts?.renamed).toBeGreaterThanOrEqual(1);
    expect(service.get({ path: "docs/old-name.md" }).status).toBe("not_found");
    expect(service.get({ path: "docs/new-name.md" }).status).toBe("ok");
  });

  test("deletion and commit: the removed document leaves search and get", () => {
    const fixture = openFixture();
    fixture.write("docs/gone.md", "# Gone\n\ndeletedzqword here\n");
    fixture.write("docs/keep.md", "# Keep\n\nkeep body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.remove("docs/gone.md");
    fixture.commitAll("delete");

    expect(pathsOf(service, "deletedzqword")).toEqual([]);
    expect(service.get({ path: "docs/gone.md" }).status).toBe("not_found");
  });

  test("duplicate content at two paths: both documents are indexed with equal content ids", () => {
    const fixture = openFixture();
    const body = "# Twin\n\nidentical content twinzqmarker\n";
    fixture.write("docs/one.md", body);
    fixture.write("docs/two.md", body);
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const hits = service.search({ query: "twinzqmarker", limit: 20 }).results;
    const byPath = new Map(hits.map((hit) => [hit.document.path, hit.document.contentOid]));
    expect(byPath.size).toBe(2);
    expect(byPath.get("docs/one.md")).toMatch(/^[0-9a-f]{40}$/);
    expect(byPath.get("docs/two.md")).toBe(byPath.get("docs/one.md"));
  });

  test("branch switch: a branch-only document appears and disappears with the checked-out branch", () => {
    const fixture = openFixture();
    fixture.write("docs/base.md", "# Base\n\nbase body\n");
    fixture.commitAll("initial");
    const main = fixture.git(["rev-parse", "--abbrev-ref", "HEAD"]).trim();
    const service = openService(fixture.root);
    service.refresh();

    fixture.git(["checkout", "-q", "-b", "feature-b"]);
    fixture.write("docs/b-only.md", "# B only\n\nbranchonlyzqword\n");
    fixture.commitAll("b only");

    fixture.git(["checkout", "-q", main]);
    expect(pathsOf(service, "branchonlyzqword")).toEqual([]);
    expect(service.status().repository.branch).toBe(main);

    fixture.git(["checkout", "-q", "feature-b"]);
    expect(pathsOf(service, "branchonlyzqword")).toEqual(["docs/b-only.md"]);
    expect(service.status().repository.branch).toBe("feature-b");
  });

  test("revert: discarding local edits restores the committed state and the original words", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\noriginalzqtext\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.write("docs/a.md", "# A\n\nchangedzqtext\n");
    const edited = service.search({ query: "changedzqtext" }).results[0];
    expect(edited?.document.gitState).toBe("modified");
    expect(edited?.document.committed).toBe(false);

    fixture.git(["checkout", "--", "docs/a.md"]);
    const restored = service.search({ query: "originalzqtext" }).results;
    expect(restored[0]?.document.path).toBe("docs/a.md");
    expect(restored[0]?.document.gitState).toBe("committed");
    expect(restored[0]?.document.committed).toBe(true);
    expect(pathsOf(service, "changedzqtext")).toEqual([]);
  });

  test("detached HEAD: status reports the repository as detached", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\nbody\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.git(["checkout", "-q", "--detach"]);
    expect(service.status().repository.detached).toBe(true);
  });

  test("full rebuild: every existing document is reparsed and search still works", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\nrebuildzqalpha\n");
    fixture.write("docs/b.md", "# B\n\nbody b\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();
    const documents = service.status().index.documents;

    const result = service.rebuild();
    expect(result.counts?.updated).toBe(documents);
    expect(pathsOf(service, "rebuildzqalpha")).toEqual(["docs/a.md"]);
  });

  test("parser version change: every stored document is reparsed on the next refresh", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\nbody a\n");
    fixture.write("docs/b.md", "# B\n\nbody b\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();
    const documents = service.status().index.documents;

    rawIndex(fixture.root).run("UPDATE meta SET value = '0' WHERE key = 'parser_version'");

    expect(service.refresh().counts?.updated).toBe(documents);
  });

  test("parser fallback: a throwing splitter yields one fallback section holding the full text", () => {
    const text = "# Title\n\nFallback body text.\n";
    const parsed = parseDocument("docs/x.md", text, TEST_POLICY, () => {
      throw new Error("boom");
    });
    expect(parsed.parseStatus).toBe("fallback");
    expect(parsed.sections).toHaveLength(1);
    expect(parsed.sections[0]?.body).toBe(text);
  });

  test("transaction rollback: a failed apply leaves the previous projection untouched", () => {
    const fixture = openFixture();
    fixture.write("docs/base.md", "# Base\n\nbasezqtext\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    const identity = resolveRepository(fixture.root);
    const index = openIndexDatabase(identity, {
      sqlite,
      policyDigest: policyDigest(TEST_POLICY),
    });
    cleanups.defer(() => index.db.close());
    const countBefore = scalar(index.db, "SELECT COUNT(*) AS n FROM document");

    fixture.write("docs/added.md", "# Added\n\nrollbackzqmarker\n");
    expect(() =>
      index.db.transaction(() =>
        applySnapshot(
          index.db,
          scanRepository(fixture.root, TEST_POLICY),
          () => {
            throw new Error("injected");
          },
          { full: false, now: new Date().toISOString(), policy: TEST_POLICY },
        ),
      ),
    ).toThrow("injected");

    expect(scalar(index.db, "SELECT COUNT(*) AS n FROM document")).toBe(countBefore);
    expect(
      scalar(index.db, "SELECT COUNT(*) AS n FROM document WHERE path = ?", "docs/added.md"),
    ).toBe(0);
    expect(
      scalar(
        index.db,
        "SELECT COUNT(*) AS n FROM section_fts WHERE section_fts MATCH ?",
        '"rollbackzqmarker"',
      ),
    ).toBe(0);
  });

  test("concurrent writers: two processes indexing at once both succeed and leave a consistent index", async () => {
    const fixture = openFixture();
    fixture.write("docs/base.md", "# Base\n\nbase body\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();
    fixture.write("docs/concurrent.md", "# Concurrent\n\nconcurrentzqmarker\n");

    const scriptDir = mkdtempSync(join(tmpdir(), "comforge-knowledge-script-"));
    cleanups.defer(() => rmSync(scriptDir, { recursive: true, force: true }));
    const src = resolve(import.meta.dir, "..", "src");
    const script = join(scriptDir, "index.ts");
    writeFileSync(
      script,
      [
        `import { createKnowledgeService } from ${JSON.stringify(join(src, "service.ts"))};`,
        `import { runtimeSqlite } from ${JSON.stringify(join(src, "runtime.ts"))};`,
        `import { TEST_POLICY } from ${JSON.stringify(join(import.meta.dir, "fixtureRepo.ts"))};`,
        `const s = createKnowledgeService({ startDir: process.argv[2] as string,`,
        "  sqlite: await runtimeSqlite(), policy: TEST_POLICY });",
        "s.refresh();",
        "s.close();",
      ].join("\n"),
    );
    const spawn = () =>
      Bun.spawn([process.execPath, script, fixture.root], { stdout: "pipe", stderr: "pipe" });
    const first = spawn();
    const second = spawn();
    const [firstCode, secondCode] = await Promise.all([first.exited, second.exited]);

    expect({ first: firstCode, second: secondCode }).toEqual({ first: 0, second: 0 });
    expect(service.refresh().freshness.status).toBe("current");
    expect(pathsOf(service, "concurrentzqmarker")).toEqual(["docs/concurrent.md"]);
  }, 30_000);
});

describe("what is indexed", () => {
  test("oversized document: not searchable and counted as oversized", () => {
    const fixture = openFixture();
    fixture.write("docs/base.md", "# Base\n\nbase body\n");
    fixture.write("docs/big.md", "x".repeat(TEST_POLICY.maxDocumentBytes + 1024));
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    expect(pathsOf(service, "")).not.toContain("docs/big.md");
    expect(service.status().lastRun?.exclusions.oversized).toBe(1);
  });

  test("excluded paths: excluded segments, the excluded file and non-Markdown are never indexed", () => {
    const fixture = openFixture();
    fixture.write("docs/ok.md", "# Ok\n\nokzqword\n");
    fixture.write("docs/scratch/x.md", "# Scratch\n\nexcludedzqscratch\n");
    fixture.write("docs/api/vendor/y.md", "# Vendor\n\nexcludedzqvendor\n");
    fixture.write("notes/INDEX.md", "# Generated\n\nexcludedzqgenerated\n");
    fixture.write("docs/notes.txt", "excludedzqtext\n");
    fixture.write("docs/.env.md", "# Env\n\nexcludedzqenv\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    expect(pathsOf(service, "")).toEqual(["docs/ok.md"]);
    for (const word of [
      "excludedzqscratch",
      "excludedzqvendor",
      "excludedzqgenerated",
      "excludedzqtext",
      "excludedzqenv",
    ])
      expect(pathsOf(service, word)).toEqual([]);
    const exclusions = service.status().lastRun?.exclusions ?? {};
    expect(exclusions["excluded-directory"]).toBe(2);
    expect(exclusions.generated).toBe(1);
    expect(exclusions["not-markdown"]).toBe(1);
    expect(exclusions["environment-file"]).toBe(1);
  });

  test("the policy decides the corpus: prefixes, shallow prefixes and root files", () => {
    const fixture = openFixture();
    fixture.write("docs/deep/er/a.md", "# Deep\n\ncorpuszqdeep\n");
    fixture.write("notes/n.md", "# Note\n\ncorpuszqnote\n");
    fixture.write("wiki/page.md", "# Wiki page\n\ncorpuszqwiki\n");
    fixture.write("wiki/sub/page.md", "# Too deep\n\ncorpuszqwikideep\n");
    fixture.write("README.md", "# Readme\n\ncorpuszqroot\n");
    fixture.write("OTHER.md", "# Other root file\n\ncorpuszqother\n");
    fixture.write("src/inside.md", "# Source tree\n\ncorpuszqsrc\n");
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    expect(pathsOf(service, "").sort()).toEqual([
      "README.md",
      "docs/deep/er/a.md",
      "notes/n.md",
      "wiki/page.md",
    ]);
    for (const word of ["corpuszqwikideep", "corpuszqother", "corpuszqsrc"])
      expect(pathsOf(service, word)).toEqual([]);
  });

  test("classifyPath names why a path is refused", () => {
    const reason = (p: string) => classifyPath(p, TEST_POLICY);
    expect(reason("docs/a.md")).toBeNull();
    expect(reason("wiki/a.md")).toBeNull();
    expect(reason("wiki/a/b.md")).toBe("outside-allowlist");
    expect(reason("README.md")).toBeNull();
    expect(reason("elsewhere/a.md")).toBe("outside-allowlist");
    expect(reason("docs/scratch/a.md")).toBe("excluded-directory");
    expect(reason("notes/INDEX.md")).toBe("generated");
    expect(reason("docs/a.txt")).toBe("not-markdown");
    expect(reason("docs/.env.local.md")).toBe("environment-file");
    expect(reason("docs/../secret.md")).toBe("invalid-path");
    expect(reason("/etc/hosts.md")).toBe("invalid-path");
    expect(reason("docs\\a.md")).toBe("invalid-path");
  });

  test("symlink escape: a link to a file outside the repository is never read", () => {
    const fixture = openFixture();
    fixture.write("docs/ok.md", "# Ok\n\nokzqword\n");
    const outsideDir = mkdtempSync(join(tmpdir(), "comforge-knowledge-outside-"));
    cleanups.defer(() => rmSync(outsideDir, { recursive: true, force: true }));
    const outsideFile = join(outsideDir, "outside.md");
    writeFileSync(outsideFile, "# Outside\n\noutsidezqsecret\n");
    symlinkSync(outsideFile, join(fixture.root, "docs", "link.md"));
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    expect(pathsOf(service, "outsidezqsecret")).toEqual([]);
    expect(pathsOf(service, "")).not.toContain("docs/link.md");
    expect(service.status().lastRun?.exclusions.symlink).toBe(1);
  });
});

describe("secret redaction", () => {
  test("credential values never reach results, snippets, sections or FTS rows", () => {
    const fixture = openFixture();
    fixture.write(
      "docs/deploy.md",
      [
        "# Deploy notes",
        "",
        `The API key is ${SECRET_ANTHROPIC_LIKE} for the stagingzqrun.`,
        `The CI token is ${SECRET_GITHUB} here.`,
        `Authorization: Bearer ${SECRET_BEARER}`,
        SECRET_PEM,
        "",
        "Set SERVICE_TOKEN_SECRET in the environment before starting the server.",
        "",
      ].join("\n"),
    );
    fixture.commitAll("initial");
    const service = openService(fixture.root);

    const full = JSON.stringify(service.get({ path: "docs/deploy.md", mode: "full" }));
    const search = JSON.stringify(service.search({ query: "stagingzqrun" }));
    expect(full).toContain("[REDACTED:");
    const secrets = [SECRET_ANTHROPIC_LIKE, SECRET_GITHUB, SECRET_BEARER, SECRET_PEM_BODY];
    for (const secret of secrets) {
      expect(full).not.toContain(secret);
      expect(search).not.toContain(secret);
    }

    const raw = rawIndex(fixture.root);
    const bodies = (raw.query("SELECT body FROM section").all() as { body: string }[]).map(
      (row) => row.body,
    );
    for (const secret of secrets) expect(bodies.some((body) => body.includes(secret))).toBe(false);
    expect(
      scalar(raw, "SELECT COUNT(*) AS n FROM section_fts WHERE section_fts MATCH ?", FTS_PROBE),
    ).toBe(0);

    expect(service.status().index.documentsWithRedactions).toBe(1);
    // An environment variable NAME is documentation, not a secret value.
    expect(pathsOf(service, "SERVICE_TOKEN_SECRET")).toEqual(["docs/deploy.md"]);
  });

  test("a secret removed from a document leaves no section row behind", () => {
    const fixture = openFixture();
    fixture.write("docs/rotate.md", `# Rotate\n\nold key ${SECRET_ANTHROPIC_LIKE} in use.\n`);
    fixture.commitAll("initial");
    const service = openService(fixture.root);
    service.refresh();

    fixture.write("docs/rotate.md", "# Rotate\n\nclean text rotatezqclean only.\n");
    service.refresh();

    const raw = rawIndex(fixture.root);
    const bodies = (raw.query("SELECT body FROM section").all() as { body: string }[]).map(
      (row) => row.body,
    );
    expect(bodies.some((body) => body.includes(SECRET_ANTHROPIC_LIKE))).toBe(false);
    expect(
      scalar(raw, "SELECT COUNT(*) AS n FROM section_fts WHERE section_fts MATCH ?", FTS_PROBE),
    ).toBe(0);
  });
});

describe("worktree identity", () => {
  test("a linked worktree has its own index and identity", () => {
    const fixture = openFixture();
    fixture.write("docs/base.md", "# Base\n\nbase body\n");
    fixture.commitAll("initial");

    const parent = mkdtempSync(join(tmpdir(), "comforge-knowledge-worktree-"));
    cleanups.defer(() => rmSync(parent, { recursive: true, force: true }));
    const worktreePath = join(parent, "wt");
    fixture.git(["worktree", "add", "-q", worktreePath, "-b", "wt"]);
    mkdirSync(join(worktreePath, "docs"), { recursive: true });
    writeFileSync(join(worktreePath, "docs", "wt-only.md"), "# Worktree only\n\nworktreezqonly\n");

    const worktreeService = openService(worktreePath);
    const mainService = openService(fixture.root);
    expect(pathsOf(worktreeService, "worktreezqonly")).toEqual(["docs/wt-only.md"]);
    expect(pathsOf(mainService, "worktreezqonly")).toEqual([]);
    expect(worktreeService.identity.root).not.toBe(mainService.identity.root);
  });

  test("an index database copied from another worktree is rebuilt, not served", () => {
    const source = openFixture();
    source.write("docs/a.md", "# A\n\nbody a\n");
    source.write("docs/b.md", "# B\n\nbody b\n");
    source.write("docs/c.md", "# C\n\nbody c\n");
    source.commitAll("initial");
    const sourceService = openService(source.root);
    sourceService.refresh();
    sourceService.close();

    const target = openFixture();
    target.write("docs/x.md", "# X\n\nbody x\n");
    target.write("docs/y.md", "# Y\n\nbody y\n");
    target.commitAll("initial");
    mkdirSync(join(target.root, ".comforge", "knowledge"), { recursive: true });
    copyFileSync(join(source.root, INDEX_FILE), join(target.root, INDEX_FILE));

    const targetService = openService(target.root);
    expect(targetService.status().index.documents).toBe(2);
    expect(pathsOf(targetService, "")).not.toContain("docs/a.md");
  });

  test("an explicit indexFile is honoured and the default location is left alone", () => {
    const fixture = openFixture();
    fixture.write("docs/a.md", "# A\n\nbody a\n");
    fixture.commitAll("initial");
    const dir = mkdtempSync(join(tmpdir(), "comforge-knowledge-index-"));
    cleanups.defer(() => rmSync(dir, { recursive: true, force: true }));
    const indexFile = join(dir, "custom.sqlite");
    const service = createKnowledgeService({
      startDir: fixture.root,
      sqlite,
      policy: TEST_POLICY,
      indexFile,
    });
    cleanups.defer(() => service.close());

    expect(pathsOf(service, "")).toEqual(["docs/a.md"]);
    expect(Bun.file(indexFile).size).toBeGreaterThan(0);
    expect(Bun.file(join(fixture.root, INDEX_FILE)).size).toBe(0);
  });
});
