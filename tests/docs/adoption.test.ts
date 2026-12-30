import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ADOPTION_AGENTS, ADOPTION_CAPABILITIES, ADOPTION_COMMANDS, ADOPTION_PATHS, CAPABILITY_IDS } from "../../packages/cli/src/adoption.ts";
import { COMMANDS } from "../../packages/cli/src/commands/agent.ts";
import { HOOK_CLIENTS } from "../../packages/cli/src/hooks/clients.ts";
import { PLAN_CAPABILITIES, PROFILE_CAPABILITIES } from "../../packages/cli/src/onboardingPlan.ts";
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

  test("a path promises exactly what its plan proposes, and nothing opt-in", () => {
    for (const p of ADOPTION_PATHS) {
      const planned = p.capabilities.filter((c) => (PLAN_CAPABILITIES as readonly string[]).includes(c));
      expect(planned.sort()).toEqual([...PROFILE_CAPABILITIES[p.id]].sort());
      // Decision search needs no file of its own, so a plan has nothing to write for it.
      expect(p.capabilities.filter((c) => !planned.includes(c))).toEqual(p.id === "assurance" ? [] : ["knowledge"]);
      for (const id of p.capabilities) expect(ADOPTION_CAPABILITIES.find((c) => c.id === id)?.optIn).toBeUndefined();
    }
    for (const c of ADOPTION_COMMANDS) expect(COMMANDS.map((x) => x.name as string)).toContain(c.id);
  });

  test("Studio offers the same paths, parts and words", () => {
    const studio = readFileSync(path.join(REPO, "apps/desktop/ui/onboarding.ts"), "utf8");
    for (const p of ADOPTION_PATHS) for (const text of [`id: "${p.id}"`, `label: "${p.label}"`, `"${p.summary}"`]) expect(studio).toContain(text);
    for (const id of PLAN_CAPABILITIES) expect(studio).toContain(`{ id: "${id}", label: `);
  });

  test("the generated copy the website reads equals the source", () => {
    const generated = JSON.parse(readFileSync(path.join(REPO, "docs/reference/inventory/adoption.json"), "utf8"));
    expect(generated.capabilities).toEqual(JSON.parse(JSON.stringify(ADOPTION_CAPABILITIES)));
    expect(generated.agents).toEqual(JSON.parse(JSON.stringify(ADOPTION_AGENTS)));
    expect(generated.paths).toEqual(JSON.parse(JSON.stringify(ADOPTION_PATHS)));
    expect(generated.commands).toEqual(JSON.parse(JSON.stringify(ADOPTION_COMMANDS)));
  });
});
