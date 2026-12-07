import { describe, expect, test } from "bun:test";
import { checkSnippets, extractRegion, renderSnippets } from "../../tooling/docs/snippets";

const SOURCE = [
  'import { a } from "x";',
  "// #region use",
  "export function use() {",
  "  // #region inner",
  "  return a;",
  "  // #endregion inner",
  "}",
  "// #endregion use",
  "",
  "function main() {",
  "  // #region call",
  "  use();",
  "  // #endregion call",
  "}",
  "",
].join("\n");

const FILE = "examples/typescript/demo/src/main.ts";
const read = (rel: string) => (rel === FILE ? SOURCE : undefined);

describe("region extraction", () => {
  test("a region's lines, without nested markers", () => {
    expect(extractRegion(SOURCE, "use")).toBe("export function use() {\n  return a;\n}");
  });
  test("an indented region is dedented", () => {
    expect(extractRegion(SOURCE, "call")).toBe("use();");
  });
  test("the whole file drops every marker", () => {
    expect(extractRegion(SOURCE)).not.toContain("#region");
    expect(extractRegion(SOURCE)).toStartWith('import { a } from "x";');
  });
  test("an unknown or unclosed region is an error, not an empty snippet", () => {
    expect(() => extractRegion(SOURCE, "missing")).toThrow('no "// #region missing"');
    expect(() => extractRegion("// #region open\nx\n", "open")).toThrow("never closed");
  });
});

describe("rendering a page", () => {
  const page = (body: string) => `# Page\n\n<!-- snippet: ${FILE}#call -->\n${body}\n\nAfter.\n`;

  test("fills an empty block with the region, the language and the example-relative filename", () => {
    const r = renderSnippets("docs/p.md", page("```ts\n```"), read);
    expect(r.problems).toEqual([]);
    // The example has no package.json in this fixture, so the title falls back to the file's own directory.
    expect(r.text).toContain(`<!-- snippet: ${FILE}#call -->\n\`\`\`ts [main.ts]\nuse();\n\`\`\`\n\nAfter.`);
  });
  test("is idempotent, so a rendered page is not drift", () => {
    const once = renderSnippets("docs/p.md", page("```ts\nstale\n```"), read).text;
    expect(renderSnippets("docs/p.md", once, read).text).toBe(once);
  });
  test("replaces stale content (drift is what --check reports)", () => {
    const stale = page("```ts [main.ts]\nuse(1);\n```");
    expect(renderSnippets("docs/p.md", stale, read).text).not.toBe(stale);
  });
  test("refuses a marker without a block, a missing file, a source outside examples/ and a missing region", () => {
    expect(renderSnippets("p.md", `<!-- snippet: ${FILE}#call -->\ntext\n`, read).problems[0]).toContain("followed directly by a fenced block");
    expect(renderSnippets("p.md", "<!-- snippet: examples/typescript/none.ts -->\n```ts\n```\n", read).problems[0]).toContain("does not exist");
    expect(renderSnippets("p.md", "<!-- snippet: packages/core/src/index.ts -->\n```ts\n```\n", read).problems[0]).toContain("from examples/ only");
    expect(renderSnippets("p.md", `<!-- snippet: ${FILE}#nope -->\n\`\`\`ts\n\`\`\`\n`, read).problems[0]).toContain('no "// #region nope"');
  });
});

describe("the repository", () => {
  test("every snippet in the docs matches its example", () => {
    expect(checkSnippets()).toEqual([]);
  });
});
