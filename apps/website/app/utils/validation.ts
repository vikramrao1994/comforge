/**
 * How the site names a language's validation state, for the homepage list and `ValidationDemo`
 * alike. The states come from the published `@comforge/validation` and the repository at build
 * time (lib/validationDemo.ts); this file only words them.
 */
export const LANGUAGE_STATE_LABEL: Record<string, string> = {
  published: "published",
  implemented: "implemented, not released",
  planned: "planned",
};

export interface LanguageStatus {
  label: string;
  status: string;
  analysis: string;
}

export interface LanguageRow {
  label: string;
  state: string;
  published: boolean;
  note: string;
}

/** The homepage list: every analyzer's state, then the supplied-graph path for any other language. */
export function languageRows(languages: LanguageStatus[]): LanguageRow[] {
  return [
    ...languages.map((l) => ({
      label: l.label,
      state: LANGUAGE_STATE_LABEL[l.status] ?? l.status,
      published: l.status === "published",
      note: l.analysis,
    })),
    {
      label: "Any other language",
      state: "your graph",
      published: false,
      note: "supply a comforge-dependency-graph/v1 (--graph): diagnostic unless your policy trusts its producer",
    },
  ];
}

/** The published languages in prose ("TypeScript, Rust and Go"), for the demo's server fallback. */
export function publishedLanguageList(languages: LanguageStatus[]): string {
  return languages
    .filter((l) => l.status === "published")
    .map((l) => l.label.split(" / ")[0])
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");
}
