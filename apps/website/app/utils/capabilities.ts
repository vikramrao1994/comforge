/**
 * The site's capability vocabulary: one meaning, one glyph, one size per role (#123).
 *
 * Consumers: the artifact demo's verify action (`ArtifactLifecycle`) and the validation verdicts
 * (`ValidationVerdicts`). A glyph is never reused for an unrelated concept; a control's own
 * glyph (search, copy, theme, playback) is a function, not a capability, and stays with it.
 * Icons are lucide from the locally bundled set (no runtime request), drawn in the inherited
 * text colour: no colour tile, gradient or per-feature hue.
 */

/** Glyph size per role. The glyph is not the target: an interactive target stays at least 44 px. */
export const ICON_ROLE = {
  /** Beside a section's kicker, with a 12 px gap (`gap-3`). */
  section: "size-8",
  /** Beside a feature or group title. */
  feature: "size-5",
  /** Inside running text or a control (arrows, status). */
  functional: "size-4",
} as const;

export const CAPABILITY_ICONS = {
  knowledge: "i-lucide-book-open",
  retrieval: "i-lucide-search",
  architecture: "i-lucide-network",
  hygiene: "i-lucide-folder-check",
  security: "i-lucide-shield-check",
  governance: "i-lucide-git-pull-request",
  evidence: "i-lucide-fingerprint",
  ledger: "i-lucide-history",
} as const;

export type CapabilityKey = keyof typeof CAPABILITY_ICONS;
