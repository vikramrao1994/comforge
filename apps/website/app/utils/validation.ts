/**
 * How the site names a language's validation state, for `ValidationDemo`. The states come from the published `@comforge/validation` and the repository at build
 * time (lib/validationDemo.ts); this file only words them.
 */
export const LANGUAGE_STATE_LABEL: Record<string, string> = {
  published: "published",
  implemented: "implemented, not released",
  planned: "planned",
};
