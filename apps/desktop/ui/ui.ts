/**
 * Nuxt UI for this window: its router stub and its icon component, the parts of
 * `@nuxt/ui/vue-plugin` that need no inline style. Two parts are replaced, because the window's
 * content security policy allows no inline style: the colour scale Nuxt UI injects as a
 * `<style>` element at start is `palette.css` instead, and the colour mode (which inserts a
 * temporary `<style>` on every change) is the few lines below: the theme follows the system.
 */
import icons from "@nuxt/ui/runtime/vue/plugins/icons.js";
import router from "@nuxt/ui/runtime/vue/plugins/router.js";
import type { App } from "vue";
import { registerIcons } from "./icons.ts";

export default {
  install(app: App) {
    registerIcons();
    app.use(router, {}).use(icons);
    // The website's dark values hang on `.dark`: set it from the system preference, and keep it.
    const dark = window.matchMedia?.("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.classList.toggle("dark", dark?.matches === true);
    apply();
    dark?.addEventListener("change", apply);
  },
};
