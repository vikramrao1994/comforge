import { describe, expect, test } from "bun:test";
import { keepAnchors } from "../../tooling/docs/generate";
import { anchors } from "../../tooling/docs/links";

describe("keepAnchors", () => {
  const page = "<!-- generated -->\n\n# Tools (`@comforge/mcp` 0.12.3)\n\n## `@comforge/cli` 0.18.3\n\ntext\n";

  test("keeps a frozen versioned anchor above the heading it was renamed to", () => {
    const out = keepAnchors(page, ["comforgecli-0182", "tools-comforgemcp-0122"]);
    expect(out).toContain('<a id="comforgecli-0182"></a>\n\n## `@comforge/cli` 0.18.3');
    expect(out).toContain('<a id="tools-comforgemcp-0122"></a>\n\n# Tools');
    const now = anchors(out);
    for (const a of ["comforgecli-0182", "comforgecli-0183", "tools-comforgemcp-0122"]) expect(now.has(a)).toBe(true);
  });

  test("an unmatched anchor goes above the first heading; a present one changes nothing", () => {
    expect(keepAnchors(page, ["comforgecli-0183"])).toBe(page);
    expect(keepAnchors(page, ["gone"])).toContain('<a id="gone"></a>\n\n# Tools');
  });
});
