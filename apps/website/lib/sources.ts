/**
 * Every repository path the website is generated from (scripts/sync.ts reads only these). The
 * website workflow's path filter must cover each one, so a change to any source rebuilds and
 * re-checks the site; tests/release/workflowPolicy.test.ts enforces that. Dependency-free so the
 * root test suite can import it without installing the website.
 */
export const WEBSITE_SOURCES = [
  "apps/website/**",
  "docs/**",
  "evidence/benchmarks/**",
  "releases/records/**",
  "releases/baseline/**",
  "packages/*/package.json",
  "packages/*/CHANGELOG.md",
  "tooling/benchmarks/guided.ts",
  ".github/workflows/website.yml",
  "wrangler.jsonc",
  ".node-version",
] as const;
