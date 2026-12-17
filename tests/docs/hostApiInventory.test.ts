import { expect, test } from "bun:test";
import { apiContracts } from "../../tooling/docs/contracts";
import { renderAll } from "../../tooling/docs/generate";

/**
 * The host-facing subpaths are the ones a consumer composes by hand, so the generated API
 * inventory has to name every runtime export of each of them. `checkReference` (reference.test.ts)
 * already compares the generated files byte for byte and says only that one is stale; this names
 * the exports a regeneration would add, which is what a contributor needs when the drift is an
 * export they just wrote.
 */
const HOST_FACING = ["@comforge/dispatch/control", "@comforge/mcp"] as const;

test("the generated API inventory names every runtime export of the host-facing subpaths", async () => {
  const api = await apiContracts();
  const inventory = (await renderAll())["api.md"] as string;
  const missing: string[] = [];
  for (const specifier of HOST_FACING)
    for (const entry of api.filter((e) => e.specifier === specifier))
      if (!inventory.includes(`| \`${entry.name}\` |`)) missing.push(`${specifier}: ${entry.name}`);
  expect(missing).toEqual([]);
});
