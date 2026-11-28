import { afterEach, describe, expect, test } from "bun:test";
import type { DocType } from "../src/contracts.ts";
import { parseDocument } from "../src/parseDocument.ts";
import {
  assertPolicy,
  DEFAULT_POLICY,
  type KnowledgePolicy,
  policyDigest,
  ticketGrammar,
} from "../src/policy.ts";
import { parseQuery } from "../src/search.ts";
import { createKnowledgeService } from "../src/service.ts";
import { cleanupStack, createDocsFixture, sqlite, TEST_POLICY } from "./fixtureRepo.ts";

const cleanups = cleanupStack();
afterEach(() => cleanups.run());

const withPolicy = (change: Partial<KnowledgePolicy>): KnowledgePolicy => ({
  ...TEST_POLICY,
  ...change,
});

describe("policyDigest", () => {
  test("is a stable SHA-256 of the policy data", () => {
    const digest = policyDigest(TEST_POLICY);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(policyDigest(structuredClone(TEST_POLICY))).toBe(digest);
    expect(policyDigest(DEFAULT_POLICY)).not.toBe(digest);
  });

  test("does not depend on object key order, at any depth", () => {
    const reorder = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(reorder);
      if (value && typeof value === "object")
        return Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .reverse()
            .map(([k, v]) => [k, reorder(v)]),
        );
      return value;
    };
    const shuffled = reorder(TEST_POLICY) as KnowledgePolicy;
    expect(Object.keys(shuffled)).not.toEqual(Object.keys(TEST_POLICY));
    expect(policyDigest(shuffled)).toBe(policyDigest(TEST_POLICY));
  });

  test("ignores an optional field that is explicitly undefined", () => {
    const rules = [{ prefix: "docs/security/", paths: undefined, type: "security" as const }];
    const plain = [{ prefix: "docs/security/", type: "security" as const }];
    expect(policyDigest(withPolicy({ docTypeRules: rules }))).toBe(
      policyDigest(withPolicy({ docTypeRules: plain })),
    );
  });

  test("changes when any rule changes", () => {
    const base = policyDigest(TEST_POLICY);
    const changes: Record<string, Partial<KnowledgePolicy>> = {
      version: { version: 2 },
      pathspecs: { pathspecs: [...TEST_POLICY.pathspecs, "extra"] },
      prefixes: { prefixes: ["docs/"] },
      shallowPrefixes: { shallowPrefixes: [{ prefix: "wiki/", depth: 3 }] },
      rootFiles: { rootFiles: ["README.md"] },
      excludedSegments: { excludedSegments: ["scratch"] },
      excludedFiles: { excludedFiles: [] },
      archiveSegment: { archiveSegment: "old" },
      maxDocumentBytes: { maxDocumentBytes: 1024 },
      ticketPattern: { ticketPattern: "ACME-\\d+" },
      docTypeRules: { docTypeRules: [...TEST_POLICY.docTypeRules].reverse() },
      domain: { domain: { ...TEST_POLICY.domain, root: "top" } },
      domainByTop: {
        domain: { ...TEST_POLICY.domain, byTop: { ...TEST_POLICY.domain.byTop, extra: "x" } },
      },
      bundlePrefixes: { bundle: { ...TEST_POLICY.bundle, prefixes: ["docs/"] } },
      bundleEmail: { bundle: { ...TEST_POLICY.bundle, keepEmailDomains: ["example.com"] } },
    };
    const digests = Object.entries(changes).map(([name, change]) => {
      const digest = policyDigest(withPolicy(change));
      expect({ name, same: digest === base }).toEqual({ name, same: false });
      return digest;
    });
    expect(new Set(digests).size).toBe(digests.length);
  });
});

describe("assertPolicy", () => {
  test("accepts the shared test policy and the default policy and returns the same object", () => {
    expect(assertPolicy(TEST_POLICY)).toBe(TEST_POLICY);
    expect(assertPolicy(DEFAULT_POLICY)).toBe(DEFAULT_POLICY);
  });

  test("refuses absolute, traversal, dotted and backslash paths in every path list", () => {
    const bad = ["/etc", "docs/../../x", "../docs", "docs/./a", "docs\\a", ""];
    for (const path of bad) {
      expect(() => assertPolicy(withPolicy({ pathspecs: [path] }))).toThrow(TypeError);
      expect(() => assertPolicy(withPolicy({ prefixes: [`${path}/`] }))).toThrow(TypeError);
      expect(() => assertPolicy(withPolicy({ rootFiles: [path] }))).toThrow(TypeError);
      expect(() => assertPolicy(withPolicy({ excludedFiles: [path] }))).toThrow(TypeError);
      expect(() =>
        assertPolicy(withPolicy({ shallowPrefixes: [{ prefix: path, depth: 2 }] })),
      ).toThrow(TypeError);
      expect(() =>
        assertPolicy(withPolicy({ bundle: { ...TEST_POLICY.bundle, prefixes: [path] } })),
      ).toThrow(TypeError);
      expect(() =>
        assertPolicy(withPolicy({ bundle: { ...TEST_POLICY.bundle, rootFiles: [path] } })),
      ).toThrow(TypeError);
    }
  });

  test("refuses a policy with no pathspec", () => {
    expect(() => assertPolicy(withPolicy({ pathspecs: [] }))).toThrow("at least one pathspec");
  });

  test("refuses a document size cap outside 1 byte to 8 MiB", () => {
    for (const maxDocumentBytes of [0, -1, Number.NaN, 8 * 1024 * 1024 + 1])
      expect(() => assertPolicy(withPolicy({ maxDocumentBytes }))).toThrow("maxDocumentBytes");
    expect(assertPolicy(withPolicy({ maxDocumentBytes: 1 })).maxDocumentBytes).toBe(1);
    expect(assertPolicy(withPolicy({ maxDocumentBytes: 8 * 1024 * 1024 })).maxDocumentBytes).toBe(
      8 * 1024 * 1024,
    );
  });

  test("refuses a capture group in the ticket pattern but allows non-capturing constructs", () => {
    expect(() => assertPolicy(withPolicy({ ticketPattern: "(ACME)-\\d+" }))).toThrow(
      "capture groups",
    );
    expect(() => assertPolicy(withPolicy({ ticketPattern: "ACME-(\\d+)" }))).toThrow(
      "capture groups",
    );
    for (const ticketPattern of ["(?:ACME|GLOBEX)-\\d+", "ACME-\\d+(?![A-Za-z])"])
      expect(assertPolicy(withPolicy({ ticketPattern })).ticketPattern).toBe(ticketPattern);
  });

  test("refuses a ticket pattern or document-type stem that is not a regular expression", () => {
    expect(() => assertPolicy(withPolicy({ ticketPattern: "ACME-[" }))).toThrow(SyntaxError);
    expect(() =>
      assertPolicy(withPolicy({ docTypeRules: [{ stem: "report[", type: "report" }] })),
    ).toThrow(SyntaxError);
  });

  test("a service refuses a bad policy before touching the repository", () => {
    const fixture = createDocsFixture();
    cleanups.defer(() => fixture.cleanup());
    expect(() =>
      createKnowledgeService({
        startDir: fixture.root,
        sqlite,
        policy: withPolicy({ pathspecs: ["/etc"] }),
      }),
    ).toThrow(TypeError);
  });
});

describe("ticket grammar", () => {
  const docs = (ticketPattern: string) => withPolicy({ ticketPattern });
  const parse = (policy: KnowledgePolicy, path: string, text: string) =>
    parseDocument(path, text, policy).metadata;

  test("the default grammar reads PREFIX-NNN ids, with an optional letter suffix", () => {
    expect(parse(TEST_POLICY, "docs/a.md", "# DEMO-042 — Retry budget\n").ticketId).toBe(
      "DEMO-042",
    );
    expect(parse(TEST_POLICY, "docs/a.md", "# WIDGET-CACHE-007b — Cache\n").ticketId).toBe(
      "WIDGET-CACHE-007B",
    );
    expect(parse(TEST_POLICY, "docs/DEMO-042-notes.md", "# Notes\n")).toMatchObject({
      ticketId: "DEMO-042",
      ticketSource: "filename",
    });
    expect(parse(TEST_POLICY, "docs/a.md", "# ACME-12 — too few digits\n").ticketId).toBeNull();
  });

  test("a custom grammar is honoured by heading and filename parsing", () => {
    const acme = docs("ACME-\\d{1,6}");
    expect(parse(acme, "docs/a.md", "# ACME-12 — Short id\n")).toMatchObject({
      ticketId: "ACME-12",
      ticketSource: "h1",
      domain: "acme",
    });
    expect(parse(acme, "docs/ACME-4501-notes.md", "# Notes\n")).toMatchObject({
      ticketId: "ACME-4501",
      ticketSource: "filename",
    });
    expect(parse(acme, "docs/a.md", "# DEMO-042 — Not this grammar\n").ticketId).toBeNull();
    expect(parse(acme, "docs/ACME-12-x.md", "# ACME-13 — Disagrees\n").ticketSource).toBe(
      "h1_filename_conflict",
    );
  });

  test("a grammar with a different separator works the same way", () => {
    const hash = docs("[A-Z]{2,5}#\\d+");
    expect(parse(hash, "docs/a.md", "# GLX#77 — Hash ids\n")).toMatchObject({
      ticketId: "GLX#77",
      ticketSource: "h1",
    });
    expect(parse(hash, "docs/GLX#8-notes.md", "# Notes\n").ticketId).toBe("GLX#8");
  });

  test("a custom grammar is honoured by query parsing, and the default one is not applied", () => {
    const acme = docs("ACME-\\d{1,6}");
    expect(parseQuery("what changed in ACME-12 and ACME-4501?", acme).tickets).toEqual([
      "ACME-12",
      "ACME-4501",
    ]);
    // Without the grammar the id is ordinary words.
    const plain = parseQuery("what changed in ACME-12", TEST_POLICY);
    expect(plain.tickets).toEqual([]);
    expect(plain.terms).toContain("acme");
    expect(parseQuery("see GLX#77 notes", docs("[A-Z]{2,5}#\\d+")).tickets).toEqual(["GLX#77"]);
  });

  test("grammars are cached per pattern, so two policies keep their own", () => {
    const a = ticketGrammar(docs("ACME-\\d+"));
    expect(ticketGrammar(docs("ACME-\\d+"))).toBe(a);
    expect(ticketGrammar(docs("GLOBEX-\\d+"))).not.toBe(a);
  });

  test("end to end: a repository with its own ticket scheme is searched and fetched by it", () => {
    const fixture = createDocsFixture();
    cleanups.defer(() => fixture.cleanup());
    fixture.write("docs/work/retry-notes.md", "# ACME-7 — Retry budget\n\nbackoffzqword body\n");
    fixture.write("docs/work/ACME-12-cache.md", "# Cache\n\ncachezqword body\n");
    fixture.write("docs/work/mention.md", "# Mention\n\nSee ACME-7 for the backoff.\n");
    fixture.commitAll("initial");
    const service = createKnowledgeService({
      startDir: fixture.root,
      sqlite,
      policy: docs("ACME-\\d{1,6}"),
    });
    cleanups.defer(() => service.close());

    const top = service.search({ query: "ACME-7" }).results[0];
    expect(top?.document.path).toBe("docs/work/retry-notes.md");
    expect(top?.matchedBy).toContain("ticket");
    expect(service.get({ ticket: "ACME-12" }).status).toBe("ok");
    expect(service.get({ ticket: "acme-7" }).status).toBe("ok");
    expect(service.search({ query: "", domain: ["acme"], limit: 20 }).results).toHaveLength(2);
  });
});

describe("document type and domain rules", () => {
  const meta = (path: string, text = "# Title\n") =>
    parseDocument(path, text, TEST_POLICY).metadata;
  const type = (path: string, text?: string): DocType => meta(path, text).docType;

  test("the first matching rule wins, and each rule kind matches what it names", () => {
    expect(type("docs/security/threat-report.md")).toBe("security"); // prefix beats stem
    expect(type("notes/decisions/choice.md")).toBe("decision");
    expect(type("GUIDE.md")).toBe("guide"); // exact path, compared lower-cased
    expect(type("docs/work/cache-report.md")).toBe("report");
    expect(type("docs/work/cache-audit.md")).toBe("audit");
    expect(type("docs/work/system-architecture-overview.md")).toBe("architecture");
    expect(type("docs/work/cache-reports.md")).toBe("document"); // stem is anchored by its regex
  });

  test("a document with a ticket and no rule is a report; without a ticket it is a document", () => {
    expect(type("docs/work/misc.md", "# DEMO-042 — Misc\n")).toBe("report");
    expect(type("docs/work/misc.md", "# Misc\n")).toBe("document");
    const reordered = withPolicy({
      docTypeRules: [{ stem: "report", type: "audit" }, ...TEST_POLICY.docTypeRules],
    });
    expect(parseDocument("docs/a-report.md", "# A\n", reordered).metadata.docType).toBe("audit");
  });

  test("an empty rule list leaves only the ticket fallback", () => {
    const bare = withPolicy({ docTypeRules: [] });
    expect(parseDocument("docs/security/a.md", "# A\n", bare).metadata.docType).toBe("document");
    expect(parseDocument("docs/a.md", "# TEST-123 — A\n", bare).metadata.docType).toBe("report");
  });

  test("domain: the ticket family wins, then nested roots, top-level mapping and the root name", () => {
    expect(meta("docs/work/a.md", "# WIDGET-CACHE-001 — A\n").domain).toBe("widget");
    expect(meta("docs/security/a.md").domain).toBe("security"); // second segment of a nested root
    expect(meta("docs/a.md").domain).toBe("docs"); // too shallow for a nested root
    expect(meta("notes/a.md").domain).toBe("notebook"); // byTop mapping
    expect(meta("wiki/a.md").domain).toBe("wiki");
    expect(meta("other/a.md").domain).toBe("other"); // unmapped top-level directory
    expect(meta("README.md").domain).toBe("repository"); // policy.domain.root
    expect(
      parseDocument(
        "README.md",
        "# R\n",
        withPolicy({ domain: { ...TEST_POLICY.domain, root: "top" } }),
      ).metadata.domain,
    ).toBe("top");
  });

  test("directory and archive handling follow the policy's archive segment", () => {
    expect(meta("docs/work/archive/old.md").directory).toBe("docs/work");
    expect(meta("README.md").directory).toBe(".");
    const fixture = createDocsFixture();
    cleanups.defer(() => fixture.cleanup());
    fixture.write("docs/work/archive/old.md", "# Old\n\narchivedzqword\n");
    fixture.write("docs/work/history/old.md", "# Older\n\nhistoricalzqword\n");
    fixture.commitAll("initial");
    const service = createKnowledgeService({
      startDir: fixture.root,
      sqlite,
      policy: withPolicy({ archiveSegment: "history" }),
    });
    cleanups.defer(() => service.close());
    expect(service.search({ query: "archivedzqword" }).results).toHaveLength(1);
    expect(service.search({ query: "historicalzqword" }).results).toHaveLength(0);
  });
});
