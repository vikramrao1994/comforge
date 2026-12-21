/**
 * Every glyph the window names is in the bundle (issue #208): a name missing from `ICONS` makes
 * the icon component ask an icon service, which the content security policy refuses.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { ICONS } from "../icon-names.ts";

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) return f === "test" ? [] : files(p);
    return /\.(vue|ts)$/.test(f) ? [p] : [];
  });

test("every i-lucide name in the window's sources is bundled", () => {
  const used = new Set(files("ui").flatMap((f) => [...readFileSync(f, "utf8").matchAll(/i-lucide-([a-z0-9-]+)/g)].map((m) => m[1] as string)));
  const missing = [...used].filter((n) => !(ICONS as readonly string[]).includes(n)).sort();
  expect(missing).toEqual([]);
});
