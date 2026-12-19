import { BUTTON_THEME } from "./utils/buttonTheme";

export default defineAppConfig({
  ui: {
    // Palette families for Nuxt UI's tinted variants; the exact action and surface values are the
    // semantic tokens in assets/css/main.css.
    colors: { primary: "slate", neutral: "slate" },
    // Every button is the shared design language's chip (utils/buttonTheme.ts).
    button: BUTTON_THEME,
    // Icons beside a code block's filename. Nuxt UI defaults to the vscode-icons set, which this
    // site does not bundle (icons are bundled at build time, never fetched): use lucide, which it
    // does, for every extension and label the documentation uses.
    prose: {
      codeIcon: {
        ts: "i-lucide-file-code",
        js: "i-lucide-file-code",
        mjs: "i-lucide-file-code",
        json: "i-lucide-file-json",
        txt: "i-lucide-file-text",
        md: "i-lucide-file-text",
        yml: "i-lucide-file-cog",
        yaml: "i-lucide-file-cog",
        toml: "i-lucide-file-cog",
        sh: "i-lucide-terminal",
        npm: "i-lucide-package",
        terminal: "i-lucide-terminal",
      },
    },
  },
});
