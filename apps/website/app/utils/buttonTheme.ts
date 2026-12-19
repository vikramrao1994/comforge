/**
 * Buttons of the shared design language (#192): the owner's design system's chip, as Nuxt UI's
 * button theme, so every UButton on the site (app.config.ts) and in the desktop window
 * (apps/desktop/vite.config.ts) is the same control without a wrapper component.
 *
 * - Every button is a pill and presses (`.chip`: 999 px, scale 0.97 on `--motion-fast`, none with
 *   reduced motion).
 * - A secondary button (neutral, outline) is the quiet chip: an ink tint and a hairline of the same
 *   ink instead of a drawn frame, in the action ink (`.chip-secondary`).
 * - A primary button keeps the solid action fill; a tertiary (ghost, link) keeps no chrome.
 *
 * The look lives in main.css (`.chip`, `.chip-secondary`); this module only says which buttons
 * carry it. Nuxt UI's sizes are kept: the window is denser than the design system's 40 px floor.
 */
export const BUTTON_THEME = {
  slots: { base: "chip" },
  compoundVariants: [{ color: "neutral" as const, variant: "outline" as const, class: "chip-secondary" }],
};
