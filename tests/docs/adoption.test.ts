import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ADOPTION_AGENTS, ADOPTION_CAPABILITIES, CAPABILITY_IDS } from "../../packages/cli/src/adoption.ts";
import { HOOK_CLIENTS } from "../../packages/cli/src/hooks/clients.ts";
import { PACKAGE_NAMES } from "../../tooling/release/packages.ts";

// The adoption catalog is what doctor reports and what the website's setup prompt offers: its
// claims must match the docs, the package registry and the clients the CLI supports.

const REPO = path.resolve(import.meta.dir, "../..");
const catalog = JSON.parse(readFileSync(path.join(REPO, "docs/capabilities.json"), "utf8")) as {
  capabilities: { id: string }[];
};
const semver = (v: string) => v.split(".").map(Number);

describe("adoption catalog", () => {
  test("every capability names a public capability, an existing guide and registry packages", () => {
    const ids = new Set(catalog.capabilities.map((c) => c.id));
    for (const c of ADOPTION_CAPABILITIES) {
      expect(ids.has(c.catalog)).toBe(true);
      expect(existsSync(path.join(REPO, c.docs))).toBe(true);
      for (const [pkg, version] of Object.entries(c.requires)) {
        expect(PACKAGE_NAMES as readonly string[]).toContain(pkg);
        expect(semver(version)).toHaveLength(3);
      }
    }
    expect(ADOPTION_CAPABILITIES.map((c) => c.id)).toEqual([...CAPABILITY_IDS]);
  });

  test("test-driven development is opt-in only: in no profile, never recommended", () => {
    const tdd = ADOPTION_CAPABILITIES.filter((c) => /\btdd\b|test-driven|test-first/i.test(`${c.id} ${c.label} ${c.summary}`));
    expect(tdd.map((c) => c.id)).toEqual(["tdd", "tdd-recovery", "tdd-focused-runs"]);
    for (const c of tdd) expect([c.optIn, c.profiles]).toEqual([true, []]);
    // Every opt-in capability is TDD; nothing else hides from the profiles this way.
    expect(ADOPTION_CAPABILITIES.filter((c) => c.optIn).map((c) => c.id)).toEqual(tdd.map((c) => c.id));
  });

  test("integrations are claimed only for the clients agent install supports", () => {
    const integrated = ADOPTION_AGENTS.filter((a) => a.integration).map((a) => a.id);
    expect(integrated).toEqual([...HOOK_CLIENTS]);
    for (const c of ADOPTION_CAPABILITIES) if (c.agents !== "any") for (const a of c.agents) expect(integrated).toContain(a);
  });

  test("the generated copy the website reads equals the source", () => {
    const generated = JSON.parse(readFileSync(path.join(REPO, "docs/reference/inventory/adoption.json"), "utf8"));
    expect(generated.capabilities).toEqual(JSON.parse(JSON.stringify(ADOPTION_CAPABILITIES)));
    expect(generated.agents).toEqual(JSON.parse(JSON.stringify(ADOPTION_AGENTS)));
  });
});
