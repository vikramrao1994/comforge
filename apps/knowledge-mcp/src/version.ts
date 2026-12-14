/**
 * This host's version and the exact published packages it is built against. A literal on purpose:
 * a bundler cannot resolve a runtime read of package.json. test/version.test.ts fails when any of
 * these differs from package.json or the installed packages.
 */
export const HOST_VERSION = "0.1.0";

export const PINNED = {
  "@comforge/knowledge": "0.1.2",
  "@comforge/mcp": "0.16.0",
  "@modelcontextprotocol/server": "2.5.0",
  "@cloudflare/workers-oauth-provider": "1.4.0",
} as const;
