import { expect, test } from "bun:test";
import pkg from "../package.json" with { type: "json" };
import { PACKAGE_VERSION } from "../src/commands/agent.ts";

// PACKAGE_VERSION is a literal (a bundled host has no package.json to read); this keeps it honest.
test("PACKAGE_VERSION equals the package version", () => {
  expect(PACKAGE_VERSION).toBe(pkg.version);
});
