import site from "../../.generated/data/site.json";

export type SiteData = typeof site;

/** Facts derived from the repository at build time by scripts/sync.ts. */
export function useSite() {
  const config = useRuntimeConfig();
  const repository = config.public.repository as string;
  const commit = site.generatedFrom.commit;
  return {
    site,
    repository,
    commit,
    shortCommit: commit.slice(0, 7),
    released: (id: string) => site.packages.find((p) => p.id === id)?.released ?? null,
  };
}
