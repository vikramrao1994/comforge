/**
 * The site's capability vocabulary: one meaning, one glyph, one size per role (#123).
 *
 * Consumers: the homepage overview (`pages/index.vue`), the layer chapters (`CapabilityList`),
 * the workflow's modules (`FlagshipWorkflow`) and the artifact demo's verify action
 * (`ArtifactLifecycle`). A glyph is never reused for an unrelated concept; a control's own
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

export interface Capability {
  key: CapabilityKey;
  title: string;
  to: string;
}

/**
 * The homepage overview: navigational, one line each, in the order the page then explains them.
 * Validation (architecture, hygiene) and security are capabilities and gates, not layers: the four
 * layers stay context, governance, artifacts and ledger (`CapabilityList`).
 */
export const CAPABILITIES: Capability[] = [
  {
    key: "architecture",
    title: "Architecture validation",
    to: "#validation",
  },
  {
    key: "hygiene",
    title: "Repository hygiene",
    to: "/docs/concepts/repository-policy",
  },
  {
    key: "knowledge",
    title: "Engineering knowledge",
    to: "#knowledge",
  },
  {
    key: "retrieval",
    title: "Lexical and hybrid retrieval",
    to: "/docs/recipes/12-knowledge-retrieval",
  },
  {
    key: "governance",
    title: "Governed operations",
    to: "#governance",
  },
  {
    key: "security",
    title: "Agent security",
    to: "/security",
  },
  {
    key: "evidence",
    title: "Verifiable evidence",
    to: "#artifacts",
  },
  {
    key: "ledger",
    title: "Durable operations",
    to: "#ledger",
  },
];
