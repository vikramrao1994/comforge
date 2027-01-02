/**
 * The setup prompt generator's catalog, built from the CLI's adoption catalog
 * (packages/cli/src/adoption.ts) and the recorded releases. A capability is `released` only when
 * every package version it requires has an npm record, so the site never offers what npm does not
 * have yet; it is shown as "next release" instead. Opt-in capabilities (test-driven development)
 * are in no profile, so only an explicit custom choice includes them. Pure (no I/O), so the unit
 * tests cover it.
 */
import type { AdoptionCapabilityData, AdoptionData, CatalogInput } from "./adoptionTypes";
import { docRoute } from "./routes";

export type { AdoptionCapabilityData, AdoptionData, CatalogInput };

export function semverAtLeast(version: string, minimum: string): boolean {
  const a = version.split(".").map((x) => Number.parseInt(x, 10) || 0);
  const b = minimum.split(".").map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** Test-driven development is only ever an explicit opt-in. */
const TDD = /tdd|test-driven/i;

export function buildAdoption(
  catalog: CatalogInput,
  packages: readonly { name: string; released: string | null }[],
): { data: AdoptionData; problems: string[] } {
  const problems: string[] = [];
  const known = new Map(packages.map((p) => [p.name, p.released]));
  /** Every version in `requires` is on npm; an unknown package is a problem and never released. */
  const isReleased = (id: string, requires: Readonly<Record<string, string>>) => {
    let released = true;
    for (const [name, minimum] of Object.entries(requires)) {
      if (!known.has(name)) {
        problems.push(
          `adoption: ${id} requires ${name}, which is not a package of this repository`,
        );
        released = false;
        continue;
      }
      const v = known.get(name);
      if (!v || !semverAtLeast(v, minimum)) released = false;
    }
    return released;
  };
  const versions = (requires: Readonly<Record<string, string>>) =>
    Object.entries(requires).map(([n, v]) => `${n} ${v}`);
  for (const p of catalog.paths)
    for (const id of p.capabilities) {
      const c = catalog.capabilities.find((x) => x.id === id);
      if (!c) problems.push(`adoption: the path ${p.id} names ${id}, which is not a capability`);
      else if (c.optIn) problems.push(`adoption: ${id} is opt-in, so no path may include it`);
    }
  const capabilities = catalog.capabilities.map((c) => {
    const optIn = c.optIn === true;
    if ((TDD.test(c.id) || TDD.test(c.label)) && !optIn)
      problems.push(`adoption: ${c.id} is test-driven development, which is only ever opt-in`);
    if (optIn && c.profiles.length > 0)
      problems.push(
        `adoption: ${c.id} is opt-in, so it cannot be in a profile (${c.profiles.join(", ")})`,
      );
    const released = isReleased(c.id, c.requires);
    let route = "";
    try {
      route = docRoute(c.docs);
    } catch {
      problems.push(`adoption: ${c.id} names ${c.docs}, which is not a doc`);
    }
    return {
      id: c.id,
      label: c.label,
      summary: c.summary,
      agents: c.agents === "any" ? ("any" as const) : [...c.agents],
      languages: c.languages === "any" ? ("any" as const) : [...c.languages],
      profiles: [...c.profiles],
      prerequisites: [...c.prerequisites],
      docs: route,
      released,
      requires: versions(c.requires),
      optIn,
    };
  });
  return {
    data: {
      agents: catalog.agents.map((a) => ({ ...a })),
      languages: catalog.languages.map((l) => ({ ...l })),
      capabilities,
      paths: catalog.paths.map((p) => ({ ...p, capabilities: [...p.capabilities] })),
      commands: catalog.commands.map((c) => ({
        id: c.id,
        released: isReleased(c.id, c.requires),
        requires: versions(c.requires),
      })),
    },
    problems,
  };
}
