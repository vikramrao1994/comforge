import { describe, expect, it } from "vitest";
import { docRoute, resolveDocLink, siteAnchor } from "../../lib/routes";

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
  it("turns a GitHub heading anchor into the id the site gives the same heading", () => {
    // "## 2. Run it" is #2-run-it on GitHub and #_2-run-it on the site (Nuxt Content).
    expect(siteAnchor("2-run-it")).toBe("_2-run-it");
    // "## Recipe 12 — find" is #recipe-12--find on GitHub, #recipe-12-find on the site.
    expect(siteAnchor("recipe-12--find")).toBe("recipe-12-find");
    expect(siteAnchor("plain")).toBe("plain");
    expect(resolveDocLink("#2-run-it", ctx)).toBe("#_2-run-it");
    expect(resolveDocLink("../reference/cli.md#1-install", ctx)).toBe("/docs/api/cli#_1-install");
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
