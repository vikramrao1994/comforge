import { describe, expect, test } from "bun:test";
import { type ProbeHost, probeEnvironment } from "../src/envProbe.ts";

// Issue #206 R4: the owner's probes, through a fake host: no network, nothing launched.

function host(over: Partial<ProbeHost> = {}): ProbeHost & { reached: string[] } {
  const reached: string[] = [];
  return {
    home: "/var/empty/acct",
    env: { PATH: "/usr/bin:relative" },
    platform: "linux",
    exists: () => false,
    list: () => [],
    reach: async (h, port) => {
      reached.push(`${h}:${port}`);
      return true;
    },
    reached,
    ...over,
  };
}

describe("#206 R4: environment probes", () => {
  test("network: one connection to GitHub's API host, nothing else", async () => {
    const h = host();
    expect((await probeEnvironment(h)).network).toBe("reachable");
    expect(h.reached).toEqual(["api.github.com:443"]);
    expect((await probeEnvironment(host({ reach: async () => false }))).network).toBe(
      "unreachable",
    );
  });

  test("browser: Playwright's cache, then Chrome or Chromium, else not found", async () => {
    expect(await probeEnvironment(host())).toMatchObject({
      browser: "not-found",
      browserKind: null,
    });
    expect(
      await probeEnvironment(
        host({
          list: (d) => (d === "/var/empty/acct/.cache/ms-playwright" ? ["chromium-1200"] : []),
        }),
      ),
    ).toMatchObject({ browser: "found", browserKind: "playwright" });
    expect(
      await probeEnvironment(host({ exists: (f) => f === "/usr/bin/chromium" })),
    ).toMatchObject({ browser: "found", browserKind: "chromium" });
    // A relative PATH entry is never searched.
    expect(
      await probeEnvironment(host({ exists: (f) => f === "relative/chromium" })),
    ).toMatchObject({ browser: "not-found" });
  });
});
