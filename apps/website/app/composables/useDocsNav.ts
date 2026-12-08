import nav from "../../.generated/data/docs.json";

export type DocEntry = (typeof nav)["docs"][number];

export interface NavSub {
  id: string;
  title: string;
  docs: DocEntry[];
}
export interface NavGroup {
  id: string;
  title: string;
  /** Pages directly in the group. */
  docs: DocEntry[];
  /** Sub-groups (Resources, Project), each a collapsible list. */
  subs: NavSub[];
}

/** The documentation tree in the order docs/pages.json gives it; only docs pages import it. */
export function useDocsNav() {
  const groups: NavGroup[] = nav.groups
    .map((g) => ({
      id: g.id,
      title: g.title,
      docs: nav.docs.filter((d) => d.group === g.id && !d.sub),
      subs: g.subs
        .map((s) => ({ id: s.id, title: s.title, docs: nav.docs.filter((d) => d.group === g.id && d.sub === s.id) }))
        .filter((s) => s.docs.length > 0),
    }))
    .filter((g) => g.docs.length > 0 || g.subs.length > 0);
  return { docs: nav.docs, groups };
}
