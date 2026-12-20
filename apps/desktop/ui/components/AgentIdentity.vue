<script setup lang="ts">
/**
 * An agent with its name and observed state (issue #201, R8–R10): the avatar (decorative), the
 * runner's name, and the state in words, with the attempt and when it was recorded where the
 * layout has room. "Configured" says the runner was not recorded yet; nothing here says a runner
 * is online, available or using a given model.
 */
import { computed } from "vue";
import type { AgentPresence } from "../agents.ts";
import { shortTime } from "../model.ts";
import AgentAvatar from "./AgentAvatar.vue";

const props = withDefaults(defineProps<{ presence: AgentPresence; size?: 24 | 32 | 44 | 64; detail?: boolean }>(), { size: 24, detail: false });
// Configured, not recorded: before a start that is all there is; after one, the record is silent.
const sourceText = computed(() => {
  if (props.presence.source !== "configured") return "";
  return ["approval", "queued", "blocked-before-launch", "cancelled"].includes(props.presence.state) ? "configured, not started" : "configured; the record names no agent";
});
</script>

<template>
  <span class="agent-identity" :data-size="size">
    <AgentAvatar :identity="presence.identity" :size="size" :tone="presence.label.tone" :active="presence.active" />
    <span class="agent-words">
      <span class="agent-name">{{ presence.identity.name }}<small v-if="sourceText" class="agent-source">({{ sourceText }})</small></span>
      <span class="agent-state" :data-tone="presence.label.tone">{{ presence.label.text }}<template v-if="detail && presence.attempt"> · attempt {{ presence.attempt }}</template><template v-if="detail && presence.at"> · <time :datetime="presence.at">{{ shortTime(presence.at) }}</time></template></span>
    </span>
  </span>
</template>
