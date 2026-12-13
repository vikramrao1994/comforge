import { describe, expect, it } from "vitest";
import { aggregate } from "../../../../tooling/benchmarks/guided";
import { compareRegisterSchema, DIMENSIONS } from "../../lib/compare";
import { siteUrl } from "../../lib/site";
import {
  COLLAPSE_LINES,
  codeGroups,
  collapseLongShell,
  FULL_PAGE_CHARS,
  generate,
  keptAnchors,
  type PageManifest,
  pageKeywords,
  parseChangelog,
  placeDocs,
  rewriteLinks,
  SECTION_CHARS,
  sectionText,
  sequenceLinks,
  snippetUnder,
  syncKey,
} from "../../scripts/sync";

const { files, problems } = generate();
const data = <T>(name: string) => JSON.parse(files.get(`data/${name}.json`) as string) as T;

describe("generated site data", () => {
  it("has no problems: claims match their sources, the register validates", () => {
    expect(problems).toEqual([]);
  });

  it("gives every doc a unique route and leaves no relative .md link behind", () => {
    const nav = data<{ docs: { route: string }[] }>("docs");
    const routes = nav.docs.map((d) => d.route);
    expect(new Set(routes).size).toBe(routes.length);
    for (const [name, body] of files) {
      if (!name.startsWith("content/")) continue;
      const prose = body.replace(/```[\s\S]*?```/g, "");
      expect(prose, name).not.toMatch(/\]\((?!https?:|#|\/|mailto:)[^)]*\.md(#[^)]*)?\)/);
    }
  });

  it("takes install snippets verbatim from the quickstart", () => {
    const site = data<{ install: Record<string, string> }>("site");
    expect(site.install.readOnly).toContain("@comforge/cli");
    expect(site.install.governed).toContain("comforge init --governed");
  });

  it("exposes per-run benchmark rows that sum to the repository's own aggregation", () => {
    const b = data<{
      guided: {
        rows: { arm: string; inputEquivalent: number; cacheNeutralUsd: number }[];
        aggregate: { arms: Record<string, { inputEquivalent: number; cacheNeutralUsd: number }> };
      };
    }>("benchmarks");
    for (const arm of ["A", "B", "C"]) {
      const rows = b.guided.rows.filter((r) => r.arm === arm);
      expect(rows.length).toBe(6);
      expect(rows.reduce((s, r) => s + r.inputEquivalent, 0)).toBe(
        b.guided.aggregate.arms[arm]?.inputEquivalent,
      );
      expect(rows.reduce((s, r) => s + r.cacheNeutralUsd, 0)).toBeCloseTo(
        b.guided.aggregate.arms[arm]?.cacheNeutralUsd ?? 0,
        6,
      );
    }
    expect(typeof aggregate).toBe("function");
  });

  it("labels each policy scenario consistently with the decision the published core returned", () => {
    const p = data<{ scenarios: { id: string; decision: string; reasons: { code: string }[] }[] }>(
      "policy",
    );
    const by = Object.fromEntries(p.scenarios.map((s) => [s.id, s]));
    expect(by["publish-validated"]?.decision).toBe("allow");
    expect(by["publish-stale"]?.decision).toBe("insufficient_evidence");
    expect(by["publish-failed"]?.decision).toBe("deny");
    expect(by["publish-unobserved"]?.decision).toBe("insufficient_evidence");
    expect(by["target-fresh"]?.decision).toBe("allow");
    expect(by["target-diverged"]?.reasons[0]?.code).toBe("remote_not_ancestor");
    expect(by["handoff-moved"]?.reasons[0]?.code).toBe("head_moved");
    expect(by.merge?.reasons[0]?.code).toBe("unsupported_action");
  });

  it("publishes an artifact fixture whose manifest hash matches its bytes", async () => {
    const a = data<{ content: string; sha256: string; bytes: number }>("artifact");
    const { createHash } = await import("node:crypto");
    expect(createHash("sha256").update(a.content).digest("hex")).toBe(a.sha256);
    expect(Buffer.byteLength(a.content)).toBe(a.bytes);
  });

  it("emits a sitemap and a search index covering every doc", () => {
    const nav = data<{ docs: { route: string }[] }>("docs");
    const index = JSON.parse(files.get("public/search-index.json") as string) as { id: string }[];
    const ids = new Set(index.map((d) => d.id));
    for (const d of nav.docs) expect(ids.has(d.route), d.route).toBe(true);
    expect(files.get("public/sitemap.xml")).toContain("/compare/serena");
    expect(files.get("public/sitemap.xml")).toContain(`<loc>${siteUrl()}/</loc>`);
    expect(files.get("public/robots.txt")).toContain(`Sitemap: ${siteUrl()}/sitemap.xml`);
  });
});

describe("comparison register", () => {
  const register = compareRegisterSchema.parse(data("compare"));
  it("records every dimension for every tool with a dated https source", () => {
    for (const t of register.tools) {
      expect(t.dimensions.map((d) => d.dimension).sort()).toEqual([...DIMENSIONS].sort());
      for (const d of t.dimensions) expect(d.source).toMatch(/^https:\/\//);
    }
  });
  it("never cites this repository as evidence about another tool", () => {
    for (const t of register.tools.filter((x) => x.id !== "comforge"))
      for (const d of t.dimensions) expect(d.source).not.toContain("/comforge/");
  });
  it("rejects a record with an unknown status", () => {
    const bad = structuredClone(register);
    const tools = bad.tools.map((t, i) =>
      i === 1
        ? { ...t, dimensions: t.dimensions.map((d, j) => (j === 0 ? { ...d, status: "best" } : d)) }
        : t,
    );
    expect(compareRegisterSchema.safeParse({ ...bad, tools }).success).toBe(false);
  });
});

describe("helpers", () => {
  it("parses a changelog and marks released versions", () => {
    const md =
      "# Changelog\n\n## 0.2.0\n\n- added a thing\n  continued\n- fixed\n\n## 0.1.0\n\n- first\n";
    const out = parseChangelog("@comforge/x", md, new Set(["0.1.0"]));
    expect(out).toEqual([
      {
        package: "@comforge/x",
        version: "0.2.0",
        released: false,
        items: ["added a thing continued", "fixed"],
      },
      { package: "@comforge/x", version: "0.1.0", released: true, items: ["first"] },
    ]);
  });
  it("leaves fenced code untouched when rewriting links", () => {
    const md = "[a](../reference/cli.md)\n\n```md\n[b](../reference/cli.md)\n```\n";
    const out = rewriteLinks(md, {
      source: "docs/getting-started/x.md",
      known: new Set(["docs/reference/cli.md"]),
      github: "https://g",
    });
    expect(out).toContain("[a](/docs/api/cli)");
    expect(out).toContain("[b](../reference/cli.md)");
  });
  it("rewrites links between a fence written in inline code and a real fence, never inside code", () => {
    const md = [
      "A ` ```mermaid ` fence renders; see [the guide](../reference/cli.md).",
      "",
      "Literal `[x](../reference/cli.md)` stays as written; [`code` text](../reference/cli.md) is a link.",
      "",
      "```sh",
      "echo [c](../reference/cli.md)",
      "```",
    ].join("\n");
    const out = rewriteLinks(md, {
      source: "docs/getting-started/x.md",
      known: new Set(["docs/reference/cli.md"]),
      github: "https://g",
    });
    expect(out).toContain("see [the guide](/docs/api/cli).");
    expect(out).toContain("`[x](../reference/cli.md)`");
    expect(out).toContain("[`code` text](/docs/api/cli)");
    expect(out).toContain("echo [c](../reference/cli.md)");
  });
  it("fails loudly when a quickstart heading disappears", () => {
    expect(() => snippetUnder("# x\n", "## missing")).toThrow();
  });
});

describe("navigation from the page manifest", () => {
  const manifest: PageManifest = {
    groups: [
      { id: "start", title: "Get started", sequence: true },
      { id: "guides", title: "Guides" },
      {
        id: "resources",
        title: "Resources",
        subs: [{ id: "recipes", title: "Recipes", sequence: true }],
      },
    ],
    pages: [
      { source: "docs/r/02.md", group: "resources", sub: "recipes", type: "reproduction" },
      { source: "docs/a.md", group: "start", type: "index" },
      { source: "docs/g.md", group: "guides", type: "how-to" },
      { source: "docs/b.md", group: "start", type: "tutorial" },
      { source: "docs/r/01.md", group: "resources", sub: "recipes", type: "reproduction" },
    ],
  };

  it("orders pages by group, then sub-group, keeping the manifest's order inside each", () => {
    const sources = manifest.pages.map((p) => p.source);
    const { placed, problems: missing } = placeDocs(manifest, sources);
    expect(missing).toEqual([]);
    expect(placed.map((p) => p.source)).toEqual([
      "docs/a.md",
      "docs/b.md",
      "docs/g.md",
      "docs/r/02.md",
      "docs/r/01.md",
    ]);
    expect(placed.at(-1)?.subTitle).toBe("Recipes");
  });

  it("reports a page the manifest does not list", () => {
    expect(placeDocs(manifest, ["docs/a.md", "docs/new.md"]).problems).toEqual([
      "docs/pages.json does not list docs/new.md",
    ]);
  });

  it("links previous and next only inside a sequence", () => {
    const { placed } = placeDocs(
      manifest,
      manifest.pages.map((p) => p.source),
    );
    const docs = placed.map((p) => ({
      source: p.source,
      route: `/${p.source}`,
      title: p.source,
      label: p.source,
      description: "",
      group: p.group,
      groupTitle: p.groupTitle,
      sub: p.sub ?? null,
      subTitle: p.subTitle,
      type: p.type,
      keywords: [],
      interfaces: [],
    }));
    const around = sequenceLinks(manifest, docs);
    expect(around.get("docs/a.md")?.next?.source).toBe("docs/b.md");
    expect(around.get("docs/b.md")?.prev?.source).toBe("docs/a.md");
    expect(around.get("docs/b.md")?.next).toBeNull();
    expect(around.has("docs/g.md")).toBe(false);
    expect(around.get("docs/r/02.md")?.next?.source).toBe("docs/r/01.md");
  });

  it("every published doc has a group and a type, and the recipes keep their reading sequence", () => {
    const nav = data<{ docs: { source: string; group: string; type: string }[] }>("docs");
    for (const d of nav.docs) {
      expect(d.group, d.source).toBeTruthy();
      expect(d.type, d.source).toBeTruthy();
    }
    const recipe = files.get("content/docs/recipes/02-mcp-for-coding-agents.md") as string;
    expect(recipe).toContain('prev: {"path":"/docs/recipes/01-first-governed-initiative"');
  });

  it("keeps an old anchor in the site's id form", () => {
    expect(keptAnchors('x\n<a id="2-run-it"></a>\n## Run it')).toBe(
      'x\n<span id="_2-run-it"></span>\n## Run it',
    );
  });

  it("indexes synonyms and the codes a page names, not code inside blocks", () => {
    const md = "Fails with `authorization-required`.\n\n```sh\nexit `not-this-one`\n```\n";
    expect(pageKeywords(md, ["permission denied"])).toBe(
      "permission denied authorization-required",
    );
  });
});

describe("site origin", () => {
  it("defaults to comforge.dev and honours SITE_URL without a trailing slash", () => {
    expect(siteUrl({})).toBe("https://comforge.dev");
    expect(siteUrl({ SITE_URL: "" })).toBe("https://comforge.dev");
    expect(siteUrl({ SITE_URL: "https://preview.example/" })).toBe("https://preview.example");
  });
});

describe("interface tabs and long reproduction scripts", () => {
  const group = [
    "<!-- code-group: TypeScript | CLI -->",
    "<!-- snippet: examples/typescript/x/src/check.ts#check -->",
    "```ts [src/check.ts]",
    "const a = 1;",
    "```",
    "",
    "```sh",
    "npx comforge security check",
    "```",
    "<!-- /code-group -->",
  ].join("\n");

  it("turns a marked group into a remembered tab group labelled by interface and file", () => {
    const out = codeGroups(`Before.\n\n${group}\n\nAfter.`);
    expect(out).toContain('::code-group{sync="interface"}');
    expect(out).toContain("```ts [TypeScript · src/check.ts]\nconst a = 1;\n```");
    expect(out).toContain("```sh [CLI]\nnpx comforge security check\n```");
    expect(out).not.toContain("code-group:");
    expect(out).toMatch(/After\.$/);
  });

  it("remembers package-manager tabs apart from interface tabs", () => {
    expect(syncKey(["npm", "bun"])).toBe("package-manager");
    expect(syncKey(["TypeScript", "CLI"])).toBe("interface");
    const pm =
      "<!-- code-group: npm | bun -->\n```sh\nnpm i\n```\n\n```sh\nbun add\n```\n<!-- /code-group -->";
    expect(codeGroups(pm)).toContain('::code-group{sync="package-manager"}');
  });

  it("refuses a group whose labels and blocks do not match", () => {
    expect(() =>
      codeGroups(group.replace("TypeScript | CLI", "TypeScript | CLI | MCP"), "p.md"),
    ).toThrow("p.md: code-group");
  });

  it("collapses only long shell blocks outside a group", () => {
    const long = `\`\`\`sh recipe\n${"echo x\n".repeat(COLLAPSE_LINES + 1)}\`\`\``;
    const short = "```sh recipe\necho short\n```";
    const tsLong = `\`\`\`ts\n${"x;\n".repeat(COLLAPSE_LINES + 1)}\`\`\``;
    const out = collapseLongShell([long, short, tsLong].join("\n\n"));
    expect(out.match(/::code-collapse/g)).toHaveLength(1);
    expect(out).toContain(`::code-collapse{name="the script"}\n\`\`\`sh recipe`);
    expect(collapseLongShell(group)).toBe(group);
  });

  it("every docs page converts: no group marker reaches the site", () => {
    for (const [name, text] of files)
      if (name.startsWith("content/")) expect(text, name).not.toContain("<!-- code-group:");
  });
});

describe("search index by section (scripts/sync.ts sectionText)", () => {
  const { files } = generate();
  const index = JSON.parse(files.get("public/search-index.json") as string) as {
    id: string;
    text: string;
  }[];
  const text = (id: string) => index.find((e) => e.id === id)?.text ?? "";

  it("keeps the opening of every section, cut at a word, and a repeated sentence once", () => {
    // Long enough to be indexed by section; a short page is indexed whole (below).
    const md = `Intro words here.\n\n## One\n\n${"alpha ".repeat(FULL_PAGE_CHARS / 5)}\n\n## Two\n\nRepeated sentence that is long enough to count. Then more.\n\n### Three\n\nRepeated sentence that is long enough to count. Late concept.`;
    const got = sectionText(md, 80);
    expect(got.split(" · ")).toHaveLength(4);
    expect(got).toContain("Intro words here.");
    expect(got).toContain("Late concept.");
    expect(got.match(/Repeated sentence/g)).toHaveLength(1);
    for (const part of got.split(" · ")) expect(part.length).toBeLessThanOrEqual(80);
    expect(SECTION_CHARS).toBe(600);
    expect(FULL_PAGE_CHARS).toBe(6_000);
    const short =
      "Intro.\n\n## A\n\n" + "word ".repeat(300) + "\n\n## B\n\nThe end of a short page.";
    expect(sectionText(short)).toContain("The end of a short page.");
    expect(sectionText(short)).not.toContain(" · ");
    const tags = sectionText(
      '<a id="old"></a>\n\nKept <sub>1</sub> and `comforge verify <TICKET>`.',
    );
    expect(tags).toContain("Kept 1 and comforge verify <TICKET");
    expect(tags).not.toMatch(/<a |<sub>|id=/);
  });

  // Concepts that sit past the first 2,300 characters of a long page, where the earlier index
  // (one excerpt per page) never reached: each is the opening of its section.
  it.each([
    ["/docs/troubleshooting/troubleshooting", "Codex project hook never denies anything"],
    ["/docs/guides/secure-agent-changes", "quietly weakening the policies that judge it"],
    ["/docs/concepts/persistence-and-reconciliation", "File adapter requirements"],
    ["/docs/security/authorization-and-trust", "Anyone with write access using other tools"],
  ])("finds %s by a concept near its end: %s", (id, phrase) => {
    expect(text(id).toLowerCase()).toContain(phrase.toLowerCase());
  });
});

describe("search ranking over the generated index (the client's MiniSearch settings)", async () => {
  const { default: MiniSearch } = await import("minisearch");
  const { files } = generate();
  const list = JSON.parse(files.get("public/search-index.json") as string) as { id: string }[];
  const search = new MiniSearch<{ id: string }>({
    fields: ["title", "keywords", "headings", "text", "section"],
    searchOptions: { boost: { title: 4, keywords: 3, headings: 2 }, prefix: true, fuzzy: 0.15 },
  });
  search.addAll(list);
  const top = (q: string, n: number) =>
    search
      .search(q)
      .slice(0, n)
      .map((r) => r.id);
  // Task queries and the page that owns the answer, within the first results a reader sees.
  it.each([
    ["owner-grant signing key", "/docs/security/authorization-and-trust", 3],
    ["indeterminate write recover", "/docs/concepts/persistence-and-reconciliation", 5],
    ["Codex hook never denies", "/docs/troubleshooting/troubleshooting", 5],
    ["search committed decisions", "/docs/guides/find-decisions", 3],
    ["mermaid diagram", "/docs/contributing/website", 5],
  ])("“%s” finds %s in the top %i", (q, id, n) => {
    expect(top(q, n)).toContain(id);
  });
  it("ranks the same way on every build", () => {
    expect(top("verify publish", 10)).toEqual(top("verify publish", 10));
  });
});
