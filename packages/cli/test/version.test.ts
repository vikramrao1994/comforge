import { expect, test } from "bun:test";
import validationPkg from "../../validation/package.json" with { type: "json" };
import pkg from "../package.json" with { type: "json" };
import { PACKAGE_VERSION } from "../src/commands/agent.ts";
import { ANALYZER_PEERS, VALIDATION_PEER_VERSION } from "../src/commands/validation.ts";

// PACKAGE_VERSION is a literal (a bundled host has no package.json to read); this keeps it honest.
test("PACKAGE_VERSION equals the package version", () => {
  expect(PACKAGE_VERSION).toBe(pkg.version);
});

// init pins it for repositories without a package.json (npx --package=@comforge/validation@…).
test("VALIDATION_PEER_VERSION equals the validation peer dependency", () => {
  expect(VALIDATION_PEER_VERSION).toBe(pkg.peerDependencies["@comforge/validation"]);
});

// The analyzer peers init installs through npx are the ranges @comforge/validation declares.
test("ANALYZER_PEERS match the validation package's optional peers", () => {
  const peers = validationPkg.peerDependencies as Record<string, string>;
  for (const spec of Object.values(ANALYZER_PEERS).flat()) {
    const at = spec.lastIndexOf("@");
    expect(peers[spec.slice(0, at)]).toBe(spec.slice(at + 1));
  }
});
