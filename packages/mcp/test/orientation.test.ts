import { describe, expect, test } from "bun:test";
import { createFakeGitHub, TOKEN } from "../../github/test/fakeGitHub.ts";
import type { KnowledgeHost, RemoteHost } from "../src/host.ts";
import { baseConfig, connect, createWorld, principal } from "./harness.ts";

// 0.26.0 (issue #241): the start of a task through comforge_context with orient. The CLI's own
// projection where there is a checkout; without one, only what the host shows this principal, with
// every local fact named as unavailable.

const REVISION = "d".repeat(40);
const TASK = "why did we choose a file ledger";
const answer = (marker: string) => ({
  freshness: { status: "current" },
  results: [
    {
      document: {
        path: `docs/${marker}.md`,
        docType: "decision",
        contentOid: "e".repeat(40),
        gitState: "committed",
        lastCommit: { oid: "f".repeat(40) },
      },
      sections: [{ heading: "Decision", lines: { start: 1, end: 4 } }],
    },
  ],
});
const knowledgeFor = (allowed: string, search: () => unknown): KnowledgeHost => ({
  source: (repository, p) =>
    p.id === allowed
      ? { search, get: () => ({}), status: () => ({ repository: repository.id }) }
      : undefined,
});
function remoteOptions(knowledge?: KnowledgeHost) {
  const gh = createFakeGitHub();
  const text = `${JSON.stringify(baseConfig())}\n`;
  gh.files.set(`${REVISION}:comforge.config.json`, text);
  const remote: RemoteHost = {
    trustedConfig: () => ({ revision: REVISION, text, observedAt: Date.now() }),
    credentials: () => TOKEN,
    fetchImpl: gh.fetchImpl,
  };
  return {
    gh,
    options: {
      repositories: [],
      remoteRepositories: [{ id: "widgets", owner: "acme", name: "widgets" }],
      remote,
      host: {
        runtime: () => {
          throw new Error("no runtime for a checkout-free repository");
        },
      },
      principal: principal(["read-only"]),
      transport: "http" as const,
      ...(knowledge ? { knowledge } : {}),
    },
  };
}

describe("with a checkout", () => {
  test("is the CLI's projection for the same task, and runs nothing but git", async () => {
    const world = createWorld();
    const s = await connect({
      repositories: [world.binding],
      host: world.host(),
      principal: principal(["read-only"]),
      transport: "stdio",
    });
    try {
      const r = await s.call("comforge_context", {
        repository: "widgets",
        task: TASK,
        orient: true,
      });
      expect(r.isError).toBe(false);
      const cli = (await world.cli(["orient", "--task", TASK, "--agent"], world.primary)).json;
      const { surface, repository, task, permissions } = r.body.data;
      expect(surface).toBe("mcp");
      expect({ repository, permissions, class: task.intent }).toEqual({
        repository: cli.repository,
        permissions: cli.permissions,
        class: cli.task.intent,
      });
      // This server serves no knowledge: that is said, whatever the checkout could do.
      expect(r.body.data.missing.map((m: { id: string }) => m.id)).toContain("knowledge");
      expect(JSON.stringify(r.body)).not.toContain(world.primary);
    } finally {
      await s.close();
      world.dispose();
    }
  });
});

describe("without a checkout", () => {
  test("points at the base revision and its decisions, and says what is not visible", async () => {
    const { options } = remoteOptions(knowledgeFor(principal(["read-only"]).id, () => answer("a")));
    const s = await connect(options);
    const r = await s.call("comforge_context", { repository: "widgets", task: TASK, orient: true });
    expect(r.isError).toBe(false);
    expect(r.body.data).toMatchObject({
      surface: "mcp-remote",
      repository: { head: null, setup: null, base: { commit: REVISION } },
      facts: [{ kind: "decision", source: "docs/a.md", freshness: "current" }],
      handoff: { commit: null },
    });
    expect(r.body.data.missing.map((m: { id: string }) => m.id)).toEqual(["checkout"]);
    expect(r.body.data.skills[0].state).toBe("unknown");
    await s.close();
  });

  test("another principal's knowledge is not shown, and a failing source leaks no message", async () => {
    const other = await connect(
      remoteOptions(knowledgeFor("someone-else", () => answer("secret"))).options,
    );
    const hidden = await other.call("comforge_context", {
      repository: "widgets",
      task: TASK,
      orient: true,
    });
    expect(hidden.body.data.facts).toEqual([]);
    expect(JSON.stringify(hidden.body)).not.toContain("secret");
    await other.close();
    const failing = await connect(
      remoteOptions(
        knowledgeFor(principal(["read-only"]).id, () => {
          throw Object.assign(new Error("/private/host/path"), { name: "KnowledgeError" });
        }),
      ).options,
    );
    const r = await failing.call("comforge_context", {
      repository: "widgets",
      task: TASK,
      orient: true,
    });
    expect(r.isError).toBe(false);
    expect(JSON.stringify(r.body)).not.toContain("/private/host/path");
    expect(r.body.data.missing.map((m: { id: string }) => m.id)).toContain("knowledge");
    await failing.close();
  });

  test("everything local about it still needs a checkout", async () => {
    const s = await connect(remoteOptions().options);
    for (const input of [{}, { task: TASK }, { initiative: "ACME-101" }]) {
      const r = await s.call("comforge_context", { repository: "widgets", ...input });
      expect([r.isError, r.body.code]).toEqual([true, "checkout-required"]);
    }
    const alone = await s.call("comforge_context", { repository: "widgets", orient: true });
    expect(alone.isError).toBe(true);
    await s.close();
  });
});
