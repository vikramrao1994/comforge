/**
 * Appearance: the theme and the motion preference, the window's own presentation choices.
 *
 * - The theme is the website's: its dark values hang on `.dark` (main.css). "System" follows the
 *   operating system and keeps following it when it changes.
 * - Motion: "system" honours the operating system's reduced-motion setting (main.css collapses the
 *   motion tokens under `prefers-reduced-motion`); "reduce" collapses them here, whatever the
 *   system says, through `data-motion="reduce"` on the root (styles.css). Scripts ask
 *   `reducedMotion()` instead of reading either source themselves.
 *
 * Nothing native is involved: these change how the window draws, never what it may do, so they
 * live in the window's own storage. An unreadable or unknown stored value is the default.
 */
import { ref } from "vue";

export type Theme = "system" | "light" | "dark";
export type Motion = "system" | "reduce";
export interface Appearance {
  theme: Theme;
  motion: Motion;
}

const KEY = "comforge-desktop-appearance";
const DEFAULT: Appearance = { theme: "system", motion: "system" };

function read(): Appearance {
  try {
    const raw = JSON.parse(
      globalThis.localStorage?.getItem(KEY) ?? "null",
    ) as Partial<Appearance> | null;
    return {
      theme: raw?.theme === "light" || raw?.theme === "dark" ? raw.theme : "system",
      motion: raw?.motion === "reduce" ? "reduce" : "system",
    };
  } catch {
    return { ...DEFAULT };
  }
}

/** The current choice, shared by every consumer. */
export const appearance = ref<Appearance>(read());

const media = (query: string) => globalThis.matchMedia?.(query) ?? null;
let systemDark: MediaQueryList | null = null;
let systemReduced: MediaQueryList | null = null;

function apply(): void {
  const root = globalThis.document?.documentElement;
  if (!root) return;
  const { theme, motion } = appearance.value;
  root.classList.toggle(
    "dark",
    theme === "dark" || (theme === "system" && systemDark?.matches === true),
  );
  if (motion === "reduce") root.dataset.motion = "reduce";
  else delete root.dataset.motion;
}

/** Whether motion is reduced now, by the person's choice or the system's. */
export function reducedMotion(): boolean {
  return appearance.value.motion === "reduce" || systemReduced?.matches === true;
}

export function setAppearance(next: Partial<Appearance>): void {
  appearance.value = { ...appearance.value, ...next };
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(appearance.value));
  } catch {
    // Storage refused: the choice holds until the window closes.
  }
  apply();
}

/** Installed once at start: reads the choice, applies it, and follows the system's changes. */
export function installAppearance(): void {
  appearance.value = read();
  systemDark = media("(prefers-color-scheme: dark)");
  systemReduced = media("(prefers-reduced-motion: reduce)");
  systemDark?.addEventListener?.("change", apply);
  apply();
}
