import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAPABILITY_ICONS, ICON_ROLE } from "../../app/utils/capabilities";

// The installed, locally bundled lucide set: a glyph that is not in it renders nothing.
const lucide = JSON.parse(
  readFileSync(
    new URL("../../node_modules/@iconify-json/lucide/icons.json", import.meta.url),
    "utf8",
  ),
) as { icons: Record<string, unknown>; aliases?: Record<string, unknown> };

describe("capability vocabulary", () => {
  it("gives every capability its own glyph, from the bundled set", () => {
    const glyphs = Object.values(CAPABILITY_ICONS);
    expect(new Set(glyphs).size).toBe(glyphs.length);
    for (const g of glyphs) {
      const name = g.replace(/^i-lucide-/, "");
      expect(name in lucide.icons || name in (lucide.aliases ?? {}), g).toBe(true);
    }
  });
  it("has one size per role, the section glyph 32 px and the feature glyph 20 px", () => {
    expect(ICON_ROLE).toEqual({ section: "size-8", feature: "size-5", functional: "size-4" });
  });
});
