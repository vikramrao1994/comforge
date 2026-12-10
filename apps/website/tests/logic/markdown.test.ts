import { describe, expect, it } from "vitest";
import { markdownProblems } from "../../lib/markdown";

const check = (md: string) => markdownProblems(md, "docs/x.md");

describe("Markdown the site renders like GitHub", () => {
  it("accepts the HTML the docs use: kept anchors, sub, line breaks, details", () => {
    expect(
      check(
        [
          '<a id="old-anchor"></a>',
          "",
          "## Heading",
          "",
          "<sub>small print with `code`</sub>",
          "",
          "<details>\n<summary>More</summary>\n\nText.\n\n</details>",
          "",
          "<!-- a comment -->",
          "",
          "Text<br/>more, and `<script>` in code is only text.",
          "",
          "```html\n<script>alert(1)</script>\n```",
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it.each([
    ["a script", "<script>alert(1)</script>", /<script> is not allowed/],
    ["an image element", '<img src="x" onerror="alert(1)">', /<img> is not allowed/],
    ["an iframe", '<iframe src="https://example.com"></iframe>', /<iframe> is not allowed/],
    ["a style element", "<style>body{display:none}</style>", /<style> is not allowed/],
    ["an event handler", '<a id="x" onclick="alert(1)">x</a>', /attribute onclick/],
    ["a javascript: link", '<a href="javascript:alert(1)">x</a>', /javascript: URL/],
    ["inline style", '<sub style="color:red">x</sub>', /attribute style/],
  ])("refuses %s with the file and line", (_name, html, why) => {
    const problems = check(`# T\n\n${html}\n`);
    expect(problems.join("\n")).toMatch(why);
    expect(problems[0]).toMatch(/^docs\/x\.md:3: /);
  });

  it.each([
    "NOTE",
    "TIP",
    "IMPORTANT",
    "WARNING",
    "CAUTION",
  ])("refuses a GitHub [!%s] alert, which the site would show as text, and says what to write", (kind) => {
    const [problem] = check(`# T\n\n> [!${kind}]\n> Read this.\n`);
    expect(problem).toMatch(
      new RegExp(`^docs/x\\.md:3: GitHub alert \\[!${kind}\\] is not rendered`),
    );
    expect(problem).toMatch(/> \*\*[A-Z][a-z]+:\*\* …$/);
  });

  it("accepts an ordinary blockquote, and an alert shown as an example in code", () => {
    expect(check("> **Note:** read this.\n\n```md\n> [!NOTE]\n> x\n```\n")).toEqual([]);
  });
});
