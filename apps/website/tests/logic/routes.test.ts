import { describe, expect, it } from "vitest";
import { docRoute, resolveDocLink } from "../../lib/routes";

const known = new Set([
  "docs/README.md",
  "docs/reference/cli.md",
  "docs/integrations/README.md",
  "docs/getting-started/overview.md",
  "docs/recipes/README.md",
]);
const ctx = { source: "docs/getting-started/overview.md", known, github: "https://github.com/o/r" };

describe("docRoute", () => {
  it("maps sections to site routes", () => {
    expect(docRoute("docs/README.md")).toBe("/docs");
    expect(docRoute("docs/reference/README.md")).toBe("/docs/api");
    expect(docRoute("docs/reference/cli.md")).toBe("/docs/api/cli");
    expect(docRoute("docs/integrations/README.md")).toBe("/integrations");
    expect(docRoute("docs/integrations/codex.md")).toBe("/integrations/codex");
    expect(docRoute("docs/recipes/12-knowledge-retrieval.md")).toBe(
      "/docs/recipes/12-knowledge-retrieval",
    );
  });
  it("refuses a non-doc", () => expect(() => docRoute("README.md")).toThrow());
});

describe("resolveDocLink", () => {
  it("keeps absolute URLs and anchors", () => {
    expect(resolveDocLink("https://x.dev/a", ctx)).toBe("https://x.dev/a");
    expect(resolveDocLink("#top", ctx)).toBe("#top");
  });
  it("routes doc links and keeps their anchor", () => {
    expect(resolveDocLink("../reference/cli.md#lifecycle", ctx)).toBe("/docs/api/cli#lifecycle");
    expect(resolveDocLink("../integrations/README.md", ctx)).toBe("/integrations");
    expect(resolveDocLink("../recipes/", ctx)).toBe("/docs/recipes");
  });
  it("sends repository files to GitHub and assets to the static copy", () => {
    expect(resolveDocLink("../../evidence/x.json", ctx)).toBe(
      "https://github.com/o/r/blob/main/evidence/x.json",
    );
    expect(resolveDocLink("../../packages/cli", ctx)).toBe(
      "https://github.com/o/r/tree/main/packages/cli",
    );
    expect(resolveDocLink("../assets/charts/a.svg", ctx, true)).toBe("/docs-assets/charts/a.svg");
  });
});
