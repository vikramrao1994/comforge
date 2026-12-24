import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ui from "@nuxt/ui/vite";
import vue from "@vitejs/plugin-vue";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { BUTTON_THEME } from "../website/app/utils/buttonTheme.ts";
import { ICONS } from "./ui/icon-names.ts";

/** `virtual:icons`: the named glyphs of the installed Lucide set, and nothing else of it. */
function icons(): Plugin {
  const id = "\0virtual:icons";
  return {
    name: "comforge-desktop-icons",
    resolveId: (source) => (source === "virtual:icons" ? id : null),
    load(loaded) {
      if (loaded !== id) return null;
      const file = createRequire(import.meta.url).resolve("@iconify-json/lucide/icons.json");
      const all = JSON.parse(readFileSync(file, "utf8"));
      // A name is a glyph or an alias of one (Lucide renames keep the old name as an alias).
      const aliases: Record<string, { parent: string }> = {};
      const glyphs: Record<string, unknown> = {};
      for (const name of ICONS) {
        const alias = all.aliases?.[name];
        const glyph = all.icons[alias ? alias.parent : name];
        if (!glyph) throw new Error(`not in the installed Lucide set: ${name}`);
        if (alias) aliases[name] = alias;
        glyphs[alias ? alias.parent : name] = glyph;
      }
      const subset = {
        prefix: all.prefix,
        width: all.width,
        height: all.height,
        icons: glyphs,
        aliases,
      };
      return `export default ${JSON.stringify(subset)};`;
    },
  };
}

// A static bundle loaded from the application itself: no dev server in a packaged build, no
// inline script or style (the window's content security policy allows neither). Nuxt UI runs in
// its plain Vue mode: the same components and theme as the website, without Nuxt.
export default defineConfig({
  plugins: [
    vue(),
    // The site's button theme (the shared design language's chip), from its one owner.
    ui({
      router: false,
      ui: { colors: { primary: "slate", neutral: "slate" }, button: BUTTON_THEME },
    }),
    icons(),
  ],
  clearScreen: false,
  server: { port: 5183, strictPort: true, fs: { allow: [".."] } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  // CSS is read as text by the design test (`?raw`); Vitest returns it empty unless included.
  test: {
    environment: "happy-dom",
    include: ["ui/test/**/*.test.ts"],
    setupFiles: ["ui/test/setup.ts"],
    css: { include: [/\.css(\?|$)/] },
  },
});
