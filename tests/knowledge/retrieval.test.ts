import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// This repository searched with its own PUBLISHED packages (harness/, decision 0002): the
// representative searches cite the expected documents; a stale index refuses; uncommitted text
// is labelled; a policy change rebuilds; and the CLI and the MCP server give the same ranking.
// Lexical retrieval only: no model, no network, no credential.

const REPO = path.resolve(import.meta.dir, "../..");
const CLI = path.join(REPO, "harness/node_modules/@comforge/cli/dist/cli.js");
const MCP = path.join(REPO, "harness/node_modules/@comforge/mcp/dist/bin.js");
const installed = existsSync(CLI) && existsSync(path.join(REPO, "harness/node_modules/@comforge/knowledge"));

interface Answer {
  freshness: { status: string; head: string; indexedHead: string };
  results: { document: { path: string; committed: boolean; gitState: string; docType: string; lastCommit: { oid: string } | null } }[];
  policy?: string;
  error?: string;
  detail?: { reason?: string };
}
function knowledge(cwd: string, ...args: string[]): { code: number; json: Answer & Record<string, unknown> } {
  const r = spawnSync(process.execPath, [CLI, "knowledge", ...args, "--json"], { cwd, encoding: "utf8" });
  return { code: r.status ?? -1, json: JSON.parse(r.stdout || r.stderr) };
}
const paths = (a: Answer) => a.results.map((r) => r.document.path);

describe.skipIf(!installed)("this repository's knowledge, through the published harness", () => {
  const fixture = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures/retrieval-cases.json"), "utf8")) as {
    cases: { area: string; query: string; docType?: string; expect: string; within: number }[];
  };

  test("the committed corpus policy is the one in force, and the index follows the checkout", () => {
    const { code, json } = knowledge(REPO, "status");
    expect(code).toBe(0);
    expect(json.policy).toBe("comforge.knowledge.json");
    expect(["current", "refreshed"]).toContain(json.freshness.status);
    expect(json.freshness.indexedHead).toBe(json.freshness.head);
  });

  test("every representative search cites its document, with provenance", () => {
    const misses: string[] = [];
    for (const c of fixture.cases) {
      const { code, json } = knowledge(REPO, "search", c.query, "--limit", "5", ...(c.docType ? ["--doc-type", c.docType] : []));
      expect(code).toBe(0);
      expect(["current", "refreshed"]).toContain(json.freshness.status);
      const found = paths(json);
      if (!found.slice(0, c.within).includes(c.expect)) misses.push(`"${c.query}" → ${found.slice(0, 3).join(", ")}; expected ${c.expect} within ${c.within}`);
      for (const r of json.results) expect(typeof r.document.committed).toBe("boolean");
    }
    expect(misses).toEqual([]);
    // Every area of the knowledge map is searched at least once.
    const areas = new Set(fixture.cases.map((c) => c.area));
    for (const area of ["architecture", "decisions", "engineering", "security", "frontend", "operations", "agents", "benchmarks"])
      expect([...areas]).toContain(area);
  });

  test("document types and domains from the policy filter the search", () => {
    const skills = knowledge(REPO, "search", "release", "--doc-type", "skill", "--limit", "5").json;
    expect(skills.results.length).toBeGreaterThan(0);
    expect(skills.results.every((r) => r.document.path.startsWith("skills/") && r.document.docType === "skill")).toBe(true);
    const decisions = knowledge(REPO, "search", "harness", "--domain", "decisions", "--limit", "5").json;
    expect(decisions.results.length).toBeGreaterThan(0);
    expect(decisions.results.every((r) => r.document.path.startsWith("docs/decisions/"))).toBe(true);
  });
});

describe.skipIf(!installed)("freshness and parity in a scratch repository", () => {
  let root: string;
  const git = (...args: string[]) => {
    const r = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      cwd: root,
      encoding: "utf8",
    });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "comforge-knowledge-retrieval-"));
    git("init", "--quiet", "-b", "main");
    mkdirSync(path.join(root, "docs/decisions"), { recursive: true });
    mkdirSync(path.join(root, "skills/release"), { recursive: true });
    writeFileSync(
      path.join(root, "docs/decisions/0001-retry-budget.md"),
      "# 0001 — Retry budget\n\nStatus: accepted.\n\nA write is retried three times, then recovered.\n",
    );
    writeFileSync(path.join(root, "docs/guide.md"), "# Guide\n\nHow to recover an interrupted write.\n");
    writeFileSync(path.join(root, "skills/release/SKILL.md"), "# release\n\nPlan the release with a release intent.\n");
    // This repository's own corpus policy and configuration, so the scratch world is the same shape.
    cpSync(path.join(REPO, "comforge.knowledge.json"), path.join(root, "comforge.knowledge.json"));
    cpSync(path.join(REPO, "comforge.config.json"), path.join(root, "comforge.config.json"));
    writeFileSync(path.join(root, ".gitignore"), ".comforge/\n");
    git("add", ".");
    git("commit", "--quiet", "-m", "docs: initial");
    // The MCP server reads the configuration and the corpus policy from the base branch.
    git("update-ref", "refs/remotes/origin/main", "HEAD");
  });
  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  test("a committed document is evidence at the indexed head; an edit and a new file are labelled", () => {
    const first = knowledge(root, "search", "retry budget").json;
    expect(first.freshness.status).toBe("refreshed");
    expect(first.freshness.indexedHead).toBe(git("rev-parse", "HEAD"));
    expect(first.results[0]?.document).toMatchObject({ path: "docs/decisions/0001-retry-budget.md", committed: true, docType: "decision" });
    expect(first.results[0]?.document.lastCommit?.oid).toBe(git("rev-parse", "HEAD"));
    expect(knowledge(root, "search", "retry budget").json.freshness.status).toBe("current");

    writeFileSync(path.join(root, "docs/draft.md"), "# Draft\n\nA retry budget of five was proposed.\n");
    const refreshed = knowledge(root, "search", "retry budget proposed").json;
    expect(refreshed.freshness.status).toBe("refreshed");
    const draft = refreshed.results.find((r) => r.document.path === "docs/draft.md");
    expect(draft?.document).toMatchObject({ committed: false, gitState: "untracked" });
    rmSync(path.join(root, "docs/draft.md"));
  });

  test("a refresh that fails refuses with index-stale; --allow-stale answers and says stale", () => {
    knowledge(root, "index");
    const index = path.join(root, ".git/index");
    chmodSync(index, 0o000);
    try {
      const refused = knowledge(root, "search", "retry budget");
      expect(refused.code).toBe(1);
      expect(refused.json.error).toBe("stale");
      expect(refused.json.detail?.reason).toBe("index-stale");
      expect(refused.json.results).toBeUndefined();
      const allowed = knowledge(root, "search", "retry budget", "--allow-stale");
      expect(allowed.code).toBe(0);
      expect(allowed.json.freshness.status).toBe("stale");
      expect(paths(allowed.json)).toContain("docs/decisions/0001-retry-budget.md");
    } finally {
      chmodSync(index, 0o644);
    }
    expect(knowledge(root, "search", "retry budget").json.freshness.status).toBe("current");
  });

  test("the MCP server and the CLI rank the same documents", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MCP, "--repository", root, "--profile", "read-only", "--toolset", "knowledge", "--offline"],
      stderr: "pipe",
    });
    const client = new Client({ name: "retrieval-test", version: "0.0.0" });
    await client.connect(transport);
    try {
      const capabilities = await client.callTool({ name: "comforge_capabilities", arguments: {} });
      const repository = (JSON.parse((capabilities.content as { text: string }[])[0]?.text ?? "{}").data.repositories as string[])[0] as string;
      for (const [query, docType] of [
        ["retry budget", undefined],
        ["recover interrupted write", undefined],
        ["release intent", "skill"],
      ] as const) {
        const cli = knowledge(root, "search", query, ...(docType ? ["--doc-type", docType] : [])).json;
        const answer = await client.callTool({
          name: "comforge_knowledge_search",
          arguments: { repository, query, ...(docType ? { docType: [docType] } : {}) },
        });
        const mcp = JSON.parse((answer.content as { text: string }[])[0]?.text ?? "{}");
        expect(mcp.ok).toBe(true);
        expect(mcp.data.untrusted).toBe(true);
        expect((mcp.data.results as { document: { path: string } }[]).map((r) => r.document.path)).toEqual(paths(cli));
        expect(paths(cli).length).toBeGreaterThan(0);
        expect(["current", "refreshed"]).toContain(mcp.data.freshness.status);
        expect(mcp.data.freshness.indexedHead).toBe(cli.freshness.indexedHead);
      }
      const other = await client.callTool({ name: "comforge_knowledge_search", arguments: { repository: "another-repository", query: "retry" } });
      expect(JSON.stringify(other.content)).toContain("repository-not-served");
    } finally {
      await client.close();
    }
  }, 60_000);

  test("a changed corpus policy rebuilds the index instead of serving the old one", () => {
    const before = knowledge(root, "status").json as unknown as { policyDigest: string; index: { documents: number } };
    expect(before.index.documents).toBe(3);
    const file = path.join(root, "comforge.knowledge.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    config.policy.prefixes = ["docs/"];
    writeFileSync(file, JSON.stringify(config));
    const after = knowledge(root, "status").json as unknown as { policyDigest: string; index: { documents: number }; lastRun: { added: number } };
    expect(after.policyDigest).not.toBe(before.policyDigest);
    expect(after.index.documents).toBe(2);
    expect(after.lastRun.added).toBe(2);
    expect(paths(knowledge(root, "search", "release intent").json)).not.toContain("skills/release/SKILL.md");
  });
});
