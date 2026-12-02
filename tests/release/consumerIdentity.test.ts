import { describe, expect, test } from "bun:test";
import { RELEASE_IDENTITY } from "../../packages/cli/src/commands/consumer";
import { PACKAGES } from "../../tooling/release/packages";

// `comforge consumer` ships inside the CLI and cannot read the release registry, so it carries its
// own copy of each package's release identity. A package missing from that copy cannot be read
// back, recorded or verified by any consumer (cli 0.13.0 shipped without @comforge/validation).
describe("consumer release identity", () => {
  test("names exactly the released packages, with their tag prefix, npm workflow and release branch", () => {
    const expected = Object.fromEntries(
      Object.values(PACKAGES).map((p) => [p.name, { tagPrefix: p.tagPrefix, workflow: p.npmWorkflow, branch: p.releaseBranch }]),
    );
    expect(RELEASE_IDENTITY).toEqual(expected);
  });
});
