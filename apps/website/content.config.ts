import { resolve } from "node:path";
import { defineCollection, defineContentConfig } from "@nuxt/content";
import { z } from "zod";

// Generated from the repository's docs/ by scripts/sync.ts; never edited here.
export default defineContentConfig({
  collections: {
    docs: defineCollection({
      type: "page",
      source: { cwd: resolve(".generated/content"), include: "**/*.md" },
      schema: z.object({
        source: z.string(),
        editUrl: z.string(),
        section: z.string(),
        group: z.string(),
        sub: z.string(),
        pageType: z.string(),
        prev: z.object({ path: z.string(), title: z.string() }).nullable(),
        next: z.object({ path: z.string(), title: z.string() }).nullable(),
      }),
    }),
  },
});
