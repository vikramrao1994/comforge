/**
 * Icons are bundled, as on the website (no request to an icon service: the window's content
 * security policy allows none). Only the glyphs named in `ICONS` are in the bundle: the build
 * reads them out of the installed Lucide set (`virtual:icons`, see vite.config.ts).
 */

import subset from "virtual:icons";
import { addCollection } from "@iconify/vue";

export function registerIcons(): void {
  addCollection(subset as Parameters<typeof addCollection>[0]);
}
