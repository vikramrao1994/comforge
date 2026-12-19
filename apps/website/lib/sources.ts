/**
 * Every repository path the website is generated from (scripts/sync.ts reads only these). The
 * CI impact classifier (tooling/ci/impact.ts) runs the website job for a change to any of them,
 * and the Cloudflare build watch paths are this list (docs/contributing/ci.md); tests/ci enforces
 * both. Dependency-free so the root tooling and tests can import it without installing the
 * website.
 */
export const WEBSITE_SOURCES = [
  "apps/website/**",
  "docs/**",
  "evidence/benchmarks/**",
  "releases/records/**",
  "releases/baseline/**",
  // The desktop application's release records: the Desktop page and the update feed.
  "releases/desktop/**",
  "packages/*/package.json",
  "packages/*/CHANGELOG.md",
  "tooling/benchmarks/guided.ts",
  // The palette (PALETTE): part of every Mermaid diagram's digest (lib/diagrams.ts).
  "tooling/brand/brand.ts",
  ".github/workflows/ci.yml",
  "wrangler.jsonc",
  ".node-version",
] as const;
