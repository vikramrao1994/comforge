/**
 * Freshness end to end in workerd (`wrangler dev`, local bindings only). The production freshness
 * code runs inside the snapshot Durable Object; GitHub's `commits/main` answer is scripted by the
 * test-only route in test/support/testWorker.ts, so no case depends on the network.
 *
 * Reproduces the production symptom of issue #106 (an anonymous lookup refused by GitHub's rate
 * limit: every read says `unknown`, `referenceHead: null`) and proves the transitions:
 * unknown → snapshot after the bounded backoff, snapshot → behind after main moves, with
 * status, search and get agreeing and upstream lookups bounded.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { FAILURE_TTL_MS, SUCCESS_TTL_MS } from "../../src/freshness.ts";
import { APP, authorize, callTool, HOST, type Running, startWorker } from "../support/client.ts";

const CONFIG = "wrangler.test.jsonc";
const wranglerBin = path.join(APP, "node_modules", ".bin", "wrangler");

function run(cmd: string, args: string[]) {
  const r = spawnSync(cmd, args, {
    cwd: APP,
    encoding: "utf8",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

interface Freshness {
  status: string;
  indexedHead: string | null;
  referenceHead?: string | null;
}

const tmp = mkdtempSync(path.join(tmpdir(), "knowledge-mcp-fresh-"));
const STATE = path.join(tmp, "state");
let worker: Running;
let token = "";
let revision = "";

async function github(answer?: Record<string, unknown>) {
  const r = await fetch(`${worker.base}/__test/github`, {
    method: answer ? "POST" : "GET",
    headers: { host: HOST, "content-type": "application/json" },
    ...(answer ? { body: JSON.stringify(answer) } : {}),
  });
  return (await r.json()) as { lookups: number; authorized: number };
}

/** status, search and get, each returning its freshness block. */
async function readAll(): Promise<Freshness[]> {
  const out: Freshness[] = [];
  for (const [name, args] of [
    ["comforge_knowledge_status", {}],
    ["comforge_knowledge_search", { query: "freshness" }],
    ["comforge_knowledge_get", { path: "docs/decisions/0009-remote-knowledge-on-workers.md" }],
  ] as const) {
    const r = await callTool(worker.base, token, name, { repository: "comforge", ...args });
    expect({ name, error: r.result?.isError ?? false }).toEqual({ name, error: false });
    const data = (r.result?.structuredContent as { data?: { freshness?: Freshness } }).data;
    out.push(data?.freshness as Freshness);
  }
  return out;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeAll(async () => {
  run("bun", ["scripts/snapshot.ts", "--revision", "HEAD"]);
  run("bun", [
    "build.ts",
    "--entry",
    "test/support/testWorker.ts",
    "--outfile",
    "dist-test/worker.js",
  ]);
  revision = JSON.parse(
    readFileSync(path.join(APP, ".snapshot", "manifest.json"), "utf8"),
  ).revision;
  mkdirSync(STATE, { recursive: true });
  const control = path.join(tmp, "control.json");
  writeFileSync(
    control,
    JSON.stringify({
      schema: "comforge-knowledge-mcp-control/v1",
      revokedLogicalDigests: [],
      revokedRevisions: [],
      minimumPolicyVersion: 1,
    }),
  );
  run(wranglerBin, [
    "kv",
    "key",
    "put",
    "control/v1",
    "--path",
    control,
    "--binding",
    "KNOWLEDGE_CONTROL",
    "-c",
    CONFIG,
    "--local",
    "--persist-to",
    STATE,
  ]);
  worker = await startWorker({ config: CONFIG, port: 8793, persist: STATE });
  token = (await authorize(worker.base, 1001)).tokens?.access_token ?? "";
}, 180_000);

afterAll(async () => {
  await worker?.stop();
});

describe("freshness through the Worker", () => {
  test(
    "rate limited → unknown; recovers → snapshot; main moves → behind; lookups bounded",
    async () => {
      expect(token).not.toBe("");
      // GitHub's documented primary rate-limit answer to an anonymous caller.
      await github({
        status: 403,
        body: '{"message":"API rate limit exceeded"}',
        headers: {
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 1),
        },
      });
      const failing = await readAll();
      for (const f of failing)
        expect(f).toMatchObject({ status: "unknown", referenceHead: null, indexedHead: revision });
      // Three reads, one upstream lookup: the failure is reused, not retried per call.
      expect((await github()).lookups).toBe(1);
      expect((await github()).authorized).toBe(0);

      await github({ body: "@revision" });
      await wait(FAILURE_TTL_MS + 1_000);
      const recovered = await readAll();
      for (const f of recovered)
        expect(f).toMatchObject({
          status: "snapshot",
          referenceHead: revision,
          indexedHead: revision,
        });
      expect((await github()).lookups).toBe(2);

      const moved = "f".repeat(40);
      await github({ body: moved });
      await wait(SUCCESS_TTL_MS + 1_000);
      const behind = await readAll();
      for (const f of behind)
        expect(f).toMatchObject({ status: "behind", referenceHead: moved, indexedHead: revision });
      expect((await github()).lookups).toBe(3);

      // One metadata-only line per lookup, with the reason; never a body, token or secret.
      const lines = worker
        .log()
        .split("\n")
        .filter((l) => l.includes('"knowledge-freshness"'));
      expect(lines.length).toBe(3);
      expect(lines[0]).toContain('"reason":"rate_limited"');
      expect(lines[0]).toContain('"token":"absent"');
      expect(lines[0]).toContain('"rateRemaining":0');
      expect(lines[1]).toContain('"reason":"ok"');
      // What the Worker wrote (one JSON record per line); wrangler's own banner lists the local
      // test variables and is not the Worker's output.
      const log = worker
        .log()
        .split("\n")
        .filter((l) => l.startsWith("{"))
        .join("\n");
      expect(log).toContain('"type":"mcp-tool"');
      expect(worker.log()).not.toContain("API rate limit exceeded");
      expect(log).not.toContain("test-secret-not-a-credential");
      expect(log).not.toContain("test-pepper-");
    },
    FAILURE_TTL_MS + SUCCESS_TTL_MS + 60_000,
  );
});

describe("canonical engineering reports are served (issue #106, revision 1)", () => {
  test("the docs-dx-002 report: search by ticket, get by ticket and path, outline and a section", async () => {
    const name = "docs-dx-002";
    const path = `docs/reports/${name}.md`;
    // The index derives the ticket from the committed file name, upper-cased.
    const ticket = name.toUpperCase();
    const search = await callTool(worker.base, token, "comforge_knowledge_search", {
      repository: "comforge",
      query: ticket,
    });
    const hits = (
      search.result?.structuredContent as {
        data?: { results?: { document: { path: string; docType: string; ticketId: string } }[] };
      }
    ).data?.results;
    expect(hits?.[0]?.document).toMatchObject({ path, docType: "report", ticketId: ticket });

    type Got = {
      status: string;
      document: { path: string; committed: boolean };
      outline: { heading: string }[];
      sections: { heading: string; content: string }[];
    };
    const get = async (args: Record<string, unknown>) =>
      (
        (
          await callTool(worker.base, token, "comforge_knowledge_get", {
            repository: "comforge",
            ...args,
          })
        ).result?.structuredContent as { data?: Got }
      ).data as Got;
    const byTicket = await get({ ticket });
    expect(byTicket).toMatchObject({ status: "ok", document: { path, committed: true } });
    expect(byTicket.outline.length).toBeGreaterThan(3);
    const section = await get({
      path,
      mode: "sections",
      sections: ["Information architecture"],
    });
    expect(section.sections[0]?.heading).toContain("Information architecture");
    expect(section.sections[0]?.content.length).toBeGreaterThan(100);
  });

  test("raw evidence is not in the corpus", async () => {
    const r = await callTool(worker.base, token, "comforge_knowledge_get", {
      repository: "comforge",
      path: "evidence/docs-dx-002/README.md",
    });
    expect(r.text).not.toContain("inventory-before.json");
  });
});
