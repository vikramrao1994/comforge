// The Comforge developer website: static-first (every route prerendered), public content only,
// no server endpoints, no credentials. Content comes from .generated/ (bun scripts/sync.ts).
import { wgslVitePlugin } from "@vgpu/wgsl/loader-vite";
import { siteUrl as resolveSiteUrl } from "./lib/site";

const siteUrl = resolveSiteUrl();

export default defineNuxtConfig({
  compatibilityDate: "2026-12-01",
  // The site is its own workspace: never type-check or watch the package monorepo around it.
  workspaceDir: import.meta.dirname,
  modules: ["@nuxt/ui", "@nuxt/content"],
  // Fira Sans (OFL 1.1, @fontsource/fira-sans): the face of the shared design language (main.css
  // --font-sans), Latin, the three weights it uses, served from the site itself.
  css: [
    "@fontsource/fira-sans/latin-400.css",
    "@fontsource/fira-sans/latin-500.css",
    "@fontsource/fira-sans/latin-600.css",
    "~/assets/css/main.css",
  ],
  devtools: { enabled: false },
  telemetry: false,
  runtimeConfig: { public: { siteUrl, repository: "https://github.com/vikramrao1994/comforge" } },
  app: {
    head: {
      htmlAttrs: { lang: "en" },
      titleTemplate: "%s · Comforge",
      meta: [
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "color-scheme", content: "light dark" },
        { property: "og:site_name", content: "Comforge" },
        { name: "twitter:card", content: "summary" },
      ],
      link: [{ rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    },
  },
  // Icons are bundled at build time: no runtime request to an icon API. The scan reads templates
  // by default; the capability registry, the verbs and the scenes (.ts files) name glyphs too, so they are scanned as
  // well, or their glyphs would render as empty boxes.
  icon: {
    provider: "none",
    serverBundle: "local",
    clientBundle: {
      scan: {
        globInclude: [
          "**/*.{vue,jsx,tsx,md,mdc,mdx,yml,yaml}",
          "**/utils/{capabilities,homepage}.ts",
          "**/lib/scenes.ts",
          "lib/scenes.ts",
        ],
      },
      sizeLimitKb: 256,
    },
  },
  colorMode: { preference: "system", fallback: "dark", storageKey: "comforge-color-mode" },
  ui: {
    fonts: false,
    theme: { colors: ["primary", "neutral", "success", "warning", "error", "info"] },
  },
  content: {
    build: {
      markdown: {
        toc: { depth: 3, searchDepth: 3 },
        highlight: {
          theme: {
            default: "github-light-high-contrast",
            light: "github-light-high-contrast",
            dark: "github-dark-high-contrast",
          },
          langs: ["sh", "bash", "json", "ts", "js", "yaml", "md", "toml", "diff"],
        },
      },
    },
    experimental: { sqliteConnector: "native" },
  },
  nitro: {
    preset: "static",
    prerender: { crawlLinks: true, failOnError: true, routes: ["/", "/sitemap.xml", "/showcase"] },
  },
  routeRules: { "/**": { prerender: true } },
  vite: { plugins: [wgslVitePlugin({ minify: true })] },
  typescript: { strict: true },
  experimental: { payloadExtraction: true },
});
