import { afterEach, describe, expect, test } from "bun:test";
import type { Runtime } from "@comforge/cli";
import type { HostServices } from "../src/host.ts";
import { baseConfig, connect, createWorld, principal, type World } from "./harness.ts";

const ORIGIN = "https://ghe.example.test";

let world: World | undefined;
afterEach(() => {
  world?.dispose();
  world = undefined;
});

/** The harness host with every GitHub request's origin recorded before the fake answers it. */
function recordingHost(w: World, seen: string[]): HostServices {
  return w.host({
    runtime: (b): Runtime => {
      const rt = w.rt(b.root);
      const inner = rt.fetchImpl as typeof fetch;
      return {
        ...rt,
        fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
          const url = new URL(String(input instanceof Request ? input.url : input));
          seen.push(url.origin);
          // The fake answers only on the public origin; the request's own origin is what counts.
          return inner(new URL(`${url.pathname}${url.search}`, "https://api.github.com"), init);
        }) as typeof fetch,
      };
    },
  });
}

describe("checkout-bound reads use the trusted configuration's API origin", () => {
  test("comforge_issue and comforge_prs go to repository.apiOrigin, as writes do", async () => {
    world = createWorld({
      config: baseConfig({
        repository: {
          owner: "acme",
          name: "widgets",
          baseBranch: "main",
          remote: "origin",
          apiOrigin: ORIGIN,
        },
      }),
    });
    const seen: string[] = [];
    const s = await connect({
      repositories: [world.binding],
      host: recordingHost(world, seen),
      principal: principal(["executor", "publisher"]),
      transport: "stdio",
    });
    const issue = world.specIssue("DEMO-101");
    const read = await s.call("comforge_issue", { repository: "widgets", number: issue });
    expect(read.isError).toBe(false);
    const prs = await s.call("comforge_prs", { repository: "widgets" });
    expect(prs.isError).toBe(false);
    expect(seen.length).toBeGreaterThan(0);
    expect([...new Set(seen)]).toEqual([ORIGIN]);
    await s.close();
  });

  test("without apiOrigin the reads keep the public default", async () => {
    world = createWorld();
    const seen: string[] = [];
    const s = await connect({
      repositories: [world.binding],
      host: recordingHost(world, seen),
      principal: principal(["executor", "publisher"]),
      transport: "stdio",
    });
    const issue = world.specIssue("DEMO-102");
    expect((await s.call("comforge_issue", { repository: "widgets", number: issue })).isError).toBe(
      false,
    );
    expect([...new Set(seen)]).toEqual(["https://api.github.com"]);
    await s.close();
  });
});
