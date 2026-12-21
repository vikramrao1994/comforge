<script setup lang="ts">
/**
 * An agent's face (issue #201, R8): an original geometric robot in inline SVG, one silhouette for
 * every runner, its accent the runner's identity (`--agent-*` tokens, main.css), never its
 * status. One source for the website and Comforge Studio (#203): the window imports this file,
 * `utils/agentIdentity.ts` and main.css by path, and nothing here may reach the window's bridge. A small badge carries the status tone; the words beside the avatar say it (the avatar is
 * decorative and hidden from assistive technology whenever text next to it names the agent; give
 * `label` where nothing does). The eyes are lit only for an observed activity (running,
 * verifying), and change with one transition when the recorded state changes: nothing loops.
 */
import type { AgentIdentity, Expression, Tone } from "../utils/agentIdentity";

withDefaults(
  defineProps<{
    identity: AgentIdentity;
    /** 18 and 20: Comforge Studio's inline rows. */
    size?: 18 | 20 | 24 | 32 | 44 | 64;
    /** The status tone of the badge; none: no badge. */
    tone?: Tone | null;
    active?: boolean;
    /** An accessible name, only where no adjacent text names the agent. */
    label?: string;
    /** From the recorded state (`expressionOf`); none: a neutral face. */
    expression?: Expression;
  }>(),
  { size: 32, tone: null, active: false, label: undefined, expression: "idle" },
);
</script>

<template>
  <span class="agent-avatar" :data-variant="identity.variant" :data-size="size" :data-active="active || undefined" :data-expression="expression">
    <svg :width="size" :height="size" viewBox="0 0 32 32" :role="label ? 'img' : undefined" :aria-label="label" :aria-hidden="label ? undefined : 'true'" focusable="false">
      <line class="antenna" x1="16" y1="3.5" x2="16" y2="7.5" />
      <circle class="antenna-tip" cx="16" cy="3" r="1.7" />
      <rect class="ear" x="2.5" y="14" width="2.5" height="6" rx="1.2" />
      <rect class="ear" x="27" y="14" width="2.5" height="6" rx="1.2" />
      <rect class="head" x="5" y="7.5" width="22" height="19" rx="6" />
      <rect class="visor" x="8.5" y="12" width="15" height="8.5" rx="4.25" />
      <circle class="eye" cx="13" cy="16.25" r="1.75" />
      <circle class="eye" cx="19" cy="16.25" r="1.75" />
      <line class="mouth" x1="13" y1="23" x2="19" y2="23" />
    </svg>
    <span v-if="tone" class="agent-badge" :data-tone="tone" aria-hidden="true" />
  </span>
</template>
