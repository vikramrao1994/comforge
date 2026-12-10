/**
 * The setup prompt generator's catalog, built from the CLI's adoption catalog
 * (packages/cli/src/adoption.ts) and the recorded releases. A capability is `released` only when
 * every package version it requires has an npm record, so the site never offers what npm does not
 * have yet; it is shown as "next release" instead. Pure (no I/O), so the unit tests cover it.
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

/** Never offered by the setup prompt, whatever the catalog says. */
const EXCLUDED = /tdd|test-driven/i;

export function buildAdoption(
  catalog: CatalogInput,
  packages: readonly { name: string; released: string | null }[],
): { data: AdoptionData; problems: string[] } {
  const problems: string[] = [];
  const known = new Map(packages.map((p) => [p.name, p.released]));
  const capabilities = catalog.capabilities.map((c) => {
    if (EXCLUDED.test(c.id) || EXCLUDED.test(c.label))
      problems.push(`adoption: ${c.id} is test-driven development, which onboarding never offers`);
    let released = true;
    for (const [name, minimum] of Object.entries(c.requires)) {
      if (!known.has(name)) {
        problems.push(
          `adoption: ${c.id} requires ${name}, which is not a package of this repository`,
        );
        released = false;
        continue;
      }
      const v = known.get(name);
      if (!v || !semverAtLeast(v, minimum)) released = false;
    }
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
      requires: Object.entries(c.requires).map(([n, v]) => `${n} ${v}`),
    };
  });
  return {
    data: {
      agents: catalog.agents.map((a) => ({ ...a })),
      languages: catalog.languages.map((l) => ({ ...l })),
      capabilities: capabilities.filter((c) => !EXCLUDED.test(c.id)),
    },
    problems,
  };
}
