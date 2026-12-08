import { describe, expect, test } from "bun:test";
import { anchorProblems, checkPages, h2Headings, manifestProblems, type PageManifest } from "../../tooling/docs/pages";

const HOWTO = [
  "# Do the thing",
  "",
  "## Before you begin",
  "",
  "## 1. Install",
  "",
  "```sh",
  "## not a heading",
  "```",
  "",
  "## Verify it worked",
  "",
  "## Troubleshooting",
  "",
  "## Next steps",
].join("\n");

const manifest = (pages: PageManifest["pages"]): PageManifest => ({
  schema: "comforge-docs-pages/v1",
  groups: [
    { id: "guides", title: "Guides" },
    { id: "resources", title: "Resources", subs: [{ id: "recipes", title: "Recipes" }] },
  ],
  pages,
});

const howto = (source: string, task = "do-thing") => ({
  source,
  group: "guides",
  type: "how-to" as const,
  task,
  audience: ["maintainer" as const],
  interfaces: ["cli" as const],
});

describe("page manifest", () => {
  test("h2 headings outside fenced code", () => {
    expect(h2Headings(HOWTO)).toEqual(["Before you begin", "1. Install", "Verify it worked", "Troubleshooting", "Next steps"]);
  });

  test("a complete how-to is clean", () => {
    expect(manifestProblems(manifest([howto("docs/a.md")]), ["docs/a.md"], () => HOWTO)).toEqual([]);
  });

  test("a how-to without the required sections is named section by section", () => {
    const problems = manifestProblems(manifest([howto("docs/a.md")]), ["docs/a.md"], () => "# A");
    expect(problems).toHaveLength(5);
    expect(problems[0]).toContain("Before you begin");
  });

  test("every page is listed once, in a known group, and owns a unique task", () => {
    const problems = manifestProblems(
      manifest([
        howto("docs/a.md"),
        howto("docs/b.md"),
        howto("docs/b.md", "other"),
        { source: "docs/c.md", group: "nowhere", type: "reference" },
        { source: "docs/d.md", group: "resources", type: "reproduction" },
        { source: "docs/gone.md", group: "guides", type: "reference" },
      ]),
      ["docs/a.md", "docs/b.md", "docs/c.md", "docs/d.md", "docs/e.md"],
      () => HOWTO,
    );
    expect(problems.join("\n")).toContain("task do-thing is already owned by docs/a.md");
    expect(problems.join("\n")).toContain("docs/b.md is listed 2 times");
    expect(problems.join("\n")).toContain("unknown group nowhere");
    expect(problems.join("\n")).toContain("group resources needs a sub");
    expect(problems.join("\n")).toContain("docs/gone.md is listed but is not a page");
    expect(problems.join("\n")).toContain("docs/e.md is not listed");
  });

  test("a frozen anchor must survive as a heading or an explicit <a id>", () => {
    const now = new Set(["kept", "also-kept"]);
    expect(anchorProblems({ "docs/a.md": ["kept", "lost"], "docs/gone.md": ["x"] }, (s) => (s === "docs/a.md" ? now : null))).toEqual([
      'docs/a.md#lost: the anchor is gone; keep the heading or add <a id="lost"></a>',
      "docs/gone.md: the page is gone; 1 anchors pointed into it",
    ]);
  });

  test("this repository's docs pass", () => {
    expect(checkPages()).toEqual([]);
  });
});
