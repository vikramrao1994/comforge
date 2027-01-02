/** Issue #241, R1: a setup asked for where there is no checkout is named as local, with the way on. */
import { expect, test } from "bun:test";
import { classifyIntent, projectOrientation } from "@comforge/cli";

test("a remote server names a setup as local work, and passes no approval on", () => {
  const task = "set up comforge in this repository";
  const o = projectOrientation({
    surface: "mcp-remote",
    task,
    repository: {
      id: "acme/widgets",
      head: null,
      branch: null,
      changes: null,
      base: { ref: "origin/main", commit: null },
      setup: null,
    },
    intent: classifyIntent(task, undefined, { state: false }),
    route: null,
    permissions: { writes: "refused", capabilities: [], source: "the trusted configuration" },
    facts: [],
    skills: [],
    initiative: null,
    missing: [],
  });
  expect(o.task.intent).toBe("onboarding");
  expect(o.next).toMatch(/^local only: .*comforge onboarding inspect/);
  expect(o.handoff.constraints).toContain(
    "an approval given to another session is not one for this session",
  );
});
