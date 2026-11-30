import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { buildKnowledgeBundle, openKnowledgeBundle } from "../../packages/knowledge/src/bundle.ts";
import { bundleSource, DEFAULT_POLICY, GetInputSchema, SearchInputSchema, serviceSource } from "../../packages/knowledge/src/index.ts";
import { runtimeSqlite } from "../../packages/knowledge/src/runtime.ts";
import { INPUTS, KNOWLEDGE_LIMITS, KNOWLEDGE_TOOLS } from "../../packages/mcp/src/contracts.ts";
import { type CheckoutKnowledge, createCheckoutKnowledge } from "../../packages/mcp/src/knowledge.ts";
import { connect, createWorld, principal, type World } from "../../packages/mcp/test/harness.ts";

// The knowledge tools with the real @comforge/knowledge package behind them: the request
// contract is the package's own, and two repositories with the same identity, ticket ids,
// file names and text never see each other's documents.

type Json = { properties: Record<string, Record<string, unknown>>; required?: string[] };
// The schemas come from two packages, each with its own zod types; the JSON Schema is the contract.
const jsonSchema = (schema: unknown) => z.toJSONSchema(schema as never, { io: "input" }) as unknown as Json;
/** A tool's input schema without the routing field the server adds. */
const request = (tool: keyof typeof INPUTS): Json => {
  const json = jsonSchema(INPUTS[tool]);
  expect(json.properties.repository).toBeDefined();
  expect(json.required).toContain("repository");
  delete json.properties.repository;
  const required = (json.required ?? []).filter((r) => r !== "repository");
  if (required.length > 0) json.required = required;
  else delete json.required;
  return json;
};

describe("the tool requests are the knowledge package's own contracts", () => {
  test("search: every field, bound, default and description is identical", () => {
    expect(request("comforge_knowledge_search")).toEqual(jsonSchema(SearchInputSchema));
  });

  test("get: identical except maxBytes (capped by one result's bound) and the server's own known", () => {
    const own = jsonSchema(GetInputSchema);
    expect(own.properties.maxBytes?.maximum).toBe(60_000);
    (own.properties.maxBytes as Record<string, unknown>).maximum = KNOWLEDGE_LIMITS.maxGetBytes;
    // `known` is the server's own (0.8.0): it compares digests and never reaches the package.
    const served = request("comforge_knowledge_get");
    expect(served.properties.known).toBeDefined();
    delete served.properties.known;
    expect(served).toEqual(own);
    expect(KNOWLEDGE_LIMITS.maxGetBytes).toBeLessThan(60_000);
  });

  test("status takes the repository and nothing else", () => {
    expect(Object.keys(jsonSchema(INPUTS.comforge_knowledge_status).properties)).toEqual(["repository"]);
  });

  test("the package's source is what the host interface expects", () => {
    expect(typeof serviceSource).toBe("function");
    expect([...KNOWLEDGE_TOOLS].sort()).toEqual(["comforge_knowledge_get", "comforge_knowledge_search", "comforge_knowledge_status"]);
  });
});

const REPORT = (unique: string) =>
  `# DEMO-001 — Cache decision report\n\n## Verdict\n\nA — adopt the write-through cache.\n\n## Findings\n\nThe shared invalidation protocol was measured. Marker ${unique}.\n`;

let worlds: World[] = [];
let knowledge: CheckoutKnowledge | null = null;
afterEach(() => {
  knowledge?.close();
  knowledge = null;
  for (const w of worlds) w.dispose();
  worlds = [];
});

/** Two checkouts with the same GitHub identity, file names, ticket ids and headings. */
async function twoRepositories() {
  const [a, b] = [createWorld(), createWorld()];
  worlds = [a, b];
  for (const [w, marker] of [
    [a, "alphaonly"],
    [b, "betaonly"],
  ] as const) {
    w.commitFile(w.primary, "docs/DEMO-001-report.md", REPORT(marker), "report");
    w.sh(w.primary, "git", "push", "--quiet", "origin", "main");
  }
  const alpha = { ...a.binding, id: "alpha" };
  const beta = { ...b.binding, id: "beta" };
  const runtime = (binding: { id: string; root: string }) => (binding.id === "alpha" ? a : b).rt(binding.root);
  knowledge = await createCheckoutKnowledge({ repositories: [alpha, beta], runtime });
  if (!knowledge) throw new Error("the workspace's @comforge/knowledge did not load");
  const server = (who = principal(["read-only"]), transport: "stdio" | "http" = "stdio") =>
    connect({ repositories: [alpha, beta], host: { runtime }, principal: who, transport, knowledge: knowledge as CheckoutKnowledge });
  return { a, b, alpha, beta, server };
}

describe("two repositories behind one server stay apart", () => {
  test("identical ticket ids, file names and text: each search, read and status answers from its own repository", async () => {
    const { a, b, server } = await twoRepositories();
    const s = await server();
    for (const [id, own, other] of [
      ["alpha", "alphaonly", "betaonly"],
      ["beta", "betaonly", "alphaonly"],
    ] as const) {
      const found = await s.call("comforge_knowledge_search", { repository: id, query: "shared invalidation protocol" });
      expect(found.isError).toBe(false);
      expect(found.body.data.results.length).toBe(1);
      expect(found.body.data.results[0].document.path).toBe("docs/DEMO-001-report.md");
      expect(found.body.data.results[0].document.committed).toBe(true);
      expect(["current", "refreshed"]).toContain(found.body.data.freshness.status);
      const read = await s.call("comforge_knowledge_get", { repository: id, ticket: "DEMO-001", mode: "full" });
      expect(read.body.data.status).toBe("ok");
      expect(read.text).toContain(own);
      expect(read.text).not.toContain(other);
      // Each marker is findable only in its own repository.
      expect((await s.call("comforge_knowledge_search", { repository: id, query: own })).body.data.results.length).toBe(1);
      expect((await s.call("comforge_knowledge_search", { repository: id, query: other })).body.data.results).toEqual([]);
      const status = await s.call("comforge_knowledge_status", { repository: id });
      expect([status.body.data.source, status.body.data.documents, status.body.data.retrieval]).toEqual(["index", 1, "lexical"]);
      // Neither checkout's location is part of any answer, on any transport.
      for (const text of [found.text, read.text, status.text]) {
        expect(text).not.toContain(a.root);
        expect(text).not.toContain(b.root);
      }
    }
    await s.close();
    // One index per repository, inside that repository's own checkout.
    for (const w of [a, b]) expect(existsSync(path.join(w.primary, ".comforge", "knowledge", "index.sqlite"))).toBe(true);
  });

  test("a principal without a repository cannot tell it from one that does not exist", async () => {
    const { server } = await twoRepositories();
    const s = await server(principal(["read-only"], ["alpha"]));
    const shape = async (repository: string) => {
      const r = await s.call("comforge_knowledge_search", { repository, query: "betaonly" });
      expect(r.isError).toBe(true);
      return r.text.split(repository).join("<id>");
    };
    expect(await shape("beta")).toBe(await shape("missing"));
    expect(await shape("beta")).toContain("repository-not-served");
    expect((await s.call("comforge_knowledge_search", { repository: "alpha", query: "betaonly" })).body.data.results).toEqual([]);
    expect((await s.call("comforge_capabilities")).body.data.knowledge.repositories).toEqual(["alpha"]);
    await s.close();
  });

  test("working-tree text is readable and marked as not committed", async () => {
    const { a, server } = await twoRepositories();
    a.commitFile(a.primary, "docs/DEMO-002-report.md", "# DEMO-002 — Draft\n\nLocal only draftmarker.\n", "local draft");
    const s = await server();
    const committedLocally = await s.call("comforge_knowledge_search", { repository: "alpha", query: "draftmarker" });
    expect(committedLocally.body.data.results[0].document.committed).toBe(true);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(path.join(a.primary, "docs", "DEMO-003-report.md"), "# DEMO-003 — Untracked\n\nUntracked scratchmarker.\n");
    const untracked = await s.call("comforge_knowledge_search", { repository: "alpha", query: "scratchmarker" });
    expect(untracked.body.data.results[0].document.committed).toBe(false);
    expect(untracked.body.data.results[0].document.gitState).toBe("untracked");
    expect((await s.call("comforge_knowledge_search", { repository: "beta", query: "scratchmarker" })).body.data.results).toEqual([]);
    await s.close();
  });
});

describe("the corpus policy is the one committed at the trusted base", () => {
  const POLICY = (prefix: string) =>
    `${JSON.stringify({
      schema: "comforge-knowledge-config/v1",
      policy: {
        version: 1,
        pathspecs: [prefix],
        prefixes: [`${prefix}/`],
        shallowPrefixes: [],
        rootFiles: [],
        excludedSegments: [],
        excludedFiles: [],
        archiveSegment: "archive",
        maxDocumentBytes: 65536,
        ticketPattern: "[A-Z]+-\\d+",
        docTypeRules: [],
        domain: { nestedRoots: [prefix], byTop: {}, root: "repository" },
        bundle: { prefixes: [`${prefix}/`], rootFiles: [], keepEmailDomains: [] },
      },
    })}\n`;

  test("a policy only in the working tree or on a local commit changes nothing; one pushed to the base takes effect", async () => {
    const { a, server } = await twoRepositories();
    const s = await server();
    const digest = async () => (await s.call("comforge_knowledge_status", { repository: "alpha" })).body.data.policyDigest;
    const before = await digest();
    a.commitFile(a.primary, "notes/DEMO-009-report.md", "# DEMO-009 — Notes\n\nA notesmarker outside the default corpus.\n", "notes");
    a.commitFile(a.primary, "comforge.knowledge.json", POLICY("notes"), "local policy");
    expect(await digest()).toBe(before);
    expect((await s.call("comforge_knowledge_search", { repository: "alpha", query: "notesmarker" })).body.data.results).toEqual([]);
    a.sh(a.primary, "git", "push", "--quiet", "origin", "main");
    expect(await digest()).not.toBe(before);
    expect((await s.call("comforge_knowledge_search", { repository: "alpha", query: "notesmarker" })).body.data.results.length).toBe(1);
    // The other repository keeps its own policy and corpus.
    expect((await s.call("comforge_knowledge_status", { repository: "beta" })).body.data.policyDigest).toBe(before);
    await s.close();
  });

  test("an invalid policy at the base serves nothing for that repository, and only that one", async () => {
    const { a, server } = await twoRepositories();
    a.commitFile(a.primary, "comforge.knowledge.json", '{"schema":"comforge-knowledge-config/v1","policy":{"version":99}}\n', "bad policy");
    a.sh(a.primary, "git", "push", "--quiet", "origin", "main");
    const s = await server();
    const refused = await s.call("comforge_knowledge_search", { repository: "alpha", query: "alphaonly" });
    expect([refused.body.code, refused.body.detail.reason]).toEqual(["index-unavailable", "policy-invalid"]);
    expect((await s.call("comforge_knowledge_search", { repository: "beta", query: "betaonly" })).body.data.results.length).toBe(1);
    await s.close();
  });
});

describe("a checkout-free repository is served from a verified bundle", () => {
  test("snapshot, behind and unknown are labelled; a bundle of another repository answers nothing", async () => {
    const world = createWorld();
    worlds = [world];
    world.commitFile(world.primary, "docs/DEMO-001-report.md", REPORT("bundlemarker"), "report");
    const revision = world.sh(world.primary, "git", "rev-parse", "HEAD");
    const sqlite = await runtimeSqlite();
    const file = path.join(world.root, "widgets.bundle.sqlite");
    buildKnowledgeBundle({ root: world.primary, repository: "acme/widgets", revision, policy: DEFAULT_POLICY, sqlite, outFile: file });
    const open = (repository: string) => openKnowledgeBundle({ file, sqlite, policy: DEFAULT_POLICY, expect: { repository } });
    let head: string | null | undefined;
    const sources: Record<string, ReturnType<typeof bundleSource>> = {
      widgets: bundleSource(open("acme/widgets"), { reference: () => (head === undefined ? {} : { referenceHead: head }) }),
      // The same file offered for another repository: refused when opened, so it answers nothing.
      gadgets: bundleSource(open("acme/gadgets")),
    };
    const s = await connect({
      repositories: [],
      remoteRepositories: [
        { id: "widgets", owner: "acme", name: "widgets" },
        { id: "gadgets", owner: "acme", name: "gadgets" },
      ],
      remote: {
        trustedConfig: () => {
          throw new Error("not read");
        },
        credentials: () => undefined,
      },
      host: { runtime: () => world.rt() },
      principal: principal(["read-only"]),
      transport: "http",
      knowledge: { source: (repository) => sources[repository.id] },
    });
    // With no checkout at all, the knowledge tools are still listed beside the evidence reads.
    const names = (await s.client.listTools()).tools.map((t) => t.name);
    for (const tool of KNOWLEDGE_TOOLS) expect(names).toContain(tool);
    expect(names).not.toContain("comforge_status");

    const search = () => s.call("comforge_knowledge_search", { repository: "widgets", query: "bundlemarker" });
    const snapshot = await search();
    expect(snapshot.body.data.results.length).toBe(1);
    expect([snapshot.body.data.freshness.status, snapshot.body.data.freshness.indexedHead]).toEqual(["snapshot", revision]);
    head = "f".repeat(40);
    expect((await search()).body.data.freshness.status).toBe("behind");
    head = null;
    expect((await search()).body.data.freshness.status).toBe("unknown");
    const status = await s.call("comforge_knowledge_status", { repository: "widgets" });
    expect([status.body.data.source, status.body.data.bundle.revision, status.body.data.bundle.repository]).toEqual(["bundle", revision, "acme/widgets"]);
    expect(status.text).not.toContain(world.root);

    const other = await s.call("comforge_knowledge_search", { repository: "gadgets", query: "bundlemarker" });
    expect([other.body.code, other.body.detail.reason]).toEqual(["index-unavailable", "repository-mismatch"]);
    expect(other.text).not.toContain("DEMO-001");
    await s.close();
    for (const source of Object.values(sources)) source.close();
  });
});
