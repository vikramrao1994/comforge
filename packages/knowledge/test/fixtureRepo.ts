import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isolatedGitEnv } from "../src/gitEnvironment.ts";
import { DEFAULT_TICKET_PATTERN, type KnowledgePolicy } from "../src/policy.ts";
import { runtimeSqlite } from "../src/runtime.ts";

/** The runtime's built-in SQLite, opened once per test file. */
export const sqlite = await runtimeSqlite();

/**
 * The one synthetic corpus policy the tests share: deep `docs/` and `notes/` trees, a shallow
 * `wiki/`, two root files, two excluded directory names, one excluded generated file and a
 * handful of document-type rules.
 */
export const TEST_POLICY: KnowledgePolicy = {
  version: 1,
  pathspecs: ["docs", "notes", "wiki", "README.md", "GUIDE.md"],
  prefixes: ["docs/", "notes/"],
  shallowPrefixes: [{ prefix: "wiki/", depth: 2 }],
  rootFiles: ["README.md", "GUIDE.md"],
  excludedSegments: ["scratch", "vendor"],
  excludedFiles: ["notes/INDEX.md"],
  archiveSegment: "archive",
  maxDocumentBytes: 64 * 1024,
  ticketPattern: DEFAULT_TICKET_PATTERN,
  docTypeRules: [
    { prefix: "docs/security/", type: "security" },
    { prefix: "notes/decisions/", type: "decision" },
    { paths: ["guide.md"], type: "guide" },
    { stem: "(^|-)report$", type: "report" },
    { stem: "(^|-)audit$", type: "audit" },
    { stem: "architecture", type: "architecture" },
  ],
  domain: {
    nestedRoots: ["docs"],
    byTop: { notes: "notebook", wiki: "wiki" },
    root: "repository",
  },
  bundle: {
    prefixes: ["docs/", "notes/"],
    rootFiles: ["README.md"],
    keepEmailDomains: ["example.com", "bots.example.org"],
  },
};

export interface DocsFixture {
  root: string;
  write: (rel: string, content: string) => void;
  remove: (rel: string) => void;
  /** Runs git in the fixture and returns stdout; throws with stderr on failure. */
  git: (args: string[]) => string;
  commitAll: (message: string) => void;
  head: () => string;
  cleanup: () => void;
}

function runGit(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: isolatedGitEnv(process.env),
  });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

/**
 * A throwaway git repository for indexing tests. The temp root is realpath-resolved because
 * macOS reports /var as /private/var, and the index identity uses realpaths.
 */
export function createDocsFixture(): DocsFixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "comforge-knowledge-test-")));
  try {
    runGit(root, ["init", "-q"]);
    runGit(root, ["config", "user.email", "test@example.com"]);
    runGit(root, ["config", "user.name", "Test"]);
    runGit(root, ["config", "commit.gpgsign", "false"]);
    // The default index lives in the worktree; keep `git add -A` from committing it.
    mkdirSync(join(root, ".git", "info"), { recursive: true });
    writeFileSync(join(root, ".git", "info", "exclude"), ".comforge/\n");
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return {
    root,
    write(rel, content) {
      const full = join(root, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content);
    },
    remove(rel) {
      unlinkSync(join(root, rel));
    },
    git: (args) => runGit(root, args),
    commitAll(message) {
      runGit(root, ["add", "-A"]);
      runGit(root, ["commit", "-q", "-m", message]);
    },
    head: () => runGit(root, ["rev-parse", "HEAD"]).trim(),
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Cleanup stack shared by a test file: register with `defer`, run in `afterEach`. */
export function cleanupStack() {
  const cleanups: Array<() => void> = [];
  return {
    defer(fn: () => void): void {
      cleanups.push(fn);
    },
    run(): void {
      while (cleanups.length > 0) cleanups.pop()?.();
    },
  };
}
