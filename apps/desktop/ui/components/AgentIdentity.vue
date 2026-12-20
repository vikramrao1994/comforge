<script setup lang="ts">
/**
 * An agent with its name and observed state (issue #201, R8–R10): the avatar (decorative), the
 * runner's name, and the state in words, with the attempt and when it was recorded where the
 * layout has room. "Configured" says the runner was not recorded yet; nothing here says a runner
 * is online, available or using a given model.
 */
import { computed } from "vue";
import { type AgentPresence, expressionOf, identity } from "../agents.ts";
import { shortTime } from "../model.ts";
import AgentAvatar from "../../../website/app/components/AgentAvatar.vue";

const props = withDefaults(defineProps<{ presence: AgentPresence; size?: 24 | 32 | 44 | 64; detail?: boolean; showState?: boolean }>(), {
  size: 24,
  detail: false,
  showState: true,
});
// Configured, not recorded: the runner is named as configured, and its face is not attributed.
const sourceText = computed(() => (props.presence.source === "configured" ? "configured" : ""));
const face = computed(() => (props.presence.source === "recorded" ? props.presence.identity : identity(null)));
</script>

<template>
  <span class="agent-identity" :data-size="size">
    <AgentAvatar :identity="face" :size="size" :tone="presence.label.tone" :active="presence.source === 'recorded' && presence.active" :expression="expressionOf(presence.state)" />
    <span class="agent-words">
      <span class="agent-name">{{ presence.identity.name }}<small v-if="sourceText" class="agent-source">({{ sourceText }})</small></span>
      <span v-if="showState" class="agent-state" :data-tone="presence.label.tone">{{ presence.label.text }}<template v-if="detail && presence.attempt"> · attempt {{ presence.attempt }}</template><template v-if="detail && presence.at"> · <time :datetime="presence.at">{{ shortTime(presence.at) }}</time></template></span>
    </span>
  </span>
</template>
