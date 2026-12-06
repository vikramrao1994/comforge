import nav from "../../.generated/data/docs.json";

export type DocEntry = (typeof nav)["docs"][number];

/** The documentation tree, in section order; only docs pages import it. */
export function useDocsNav() {
  const groups = new Map<string, DocEntry[]>();
  for (const d of nav.docs) {
    const list = groups.get(d.section) ?? [];
    list.push(d);
    groups.set(d.section, list);
  }
  const titles = nav.sectionTitles as Record<string, string>;
  return {
    docs: nav.docs,
    sections: nav.sectionOrder
      .filter((s) => groups.has(s))
      .map((s) => ({ id: s, title: titles[s] ?? s, docs: groups.get(s) ?? [] })),
  };
}
