/**
 * Every glyph the window names is in the bundle (issue #208): a name missing from `ICONS` makes
 * the icon component ask an icon service, which the content security policy refuses.
 */
import { expect, test } from "vitest";
import { ICONS } from "../icon-names.ts";

const raw = import.meta.glob(["../**/*.{vue,ts}", "!./**"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;

test("every i-lucide name in the window's sources is bundled", () => {
  const used = new Set(Object.values(raw).flatMap((text) => [...text.matchAll(/i-lucide-([a-z0-9-]+)/g)].map((m) => m[1] as string)));
  const missing = [...used].filter((n) => !(ICONS as readonly string[]).includes(n)).sort();
  expect(missing).toEqual([]);
});
