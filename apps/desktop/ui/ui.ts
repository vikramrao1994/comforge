/**
 * Nuxt UI for this window: its router stub and its icon component, the parts of
 * `@nuxt/ui/vue-plugin` that need no inline style. Two parts are replaced, because the window's
 * content security policy allows no inline style: the colour scale Nuxt UI injects as a
 * `<style>` element at start is `palette.css` instead, and the colour mode (which inserts a
 * temporary `<style>` on every change) is `appearance.ts`: a class on the root, no style element.
 */
import icons from "@nuxt/ui/runtime/vue/plugins/icons.js";
import router from "@nuxt/ui/runtime/vue/plugins/router.js";
import type { App } from "vue";
import { installAppearance } from "./appearance.ts";
import { registerIcons } from "./icons.ts";

export default {
  install(app: App) {
    registerIcons();
    app.use(router, {}).use(icons);
    installAppearance();
  },
};
