<script setup lang="ts">
/**
 * The one status strip (top bar, every screen): the listener's state, its heartbeat's age, and
 * what needs the person. Only the listener's state and the count of what needs the person are a
 * live region, and only their words changing is announced: the heartbeat's age changes on every
 * refresh and is never announced.
 */
import { computed } from "vue";
import { runtimeLabel, shortTime } from "../model.ts";
import { strip } from "../presentation.ts";
import { useDispatcher } from "../store.ts";
import StatusTag from "./StatusTag.vue";

const store = useDispatcher();
const s = computed(() => strip(store.runtime, store.status, runtimeLabel(store.runtime)));
</script>

<template>
  <div class="strip" aria-label="Dispatcher status">
    <UBadge v-if="store.stale" color="warning" variant="subtle" icon="i-lucide-triangle-alert" role="status">Out of date · last read {{ shortTime(store.lastRefreshed) }}</UBadge>
    <span role="status" aria-live="polite" class="row">
      <StatusTag :label="s.runtime" />
      <span v-if="store.configured" class="count"><strong>{{ s.needsYou }}</strong> need{{ s.needsYou === 1 ? "s" : "" }} you</span>
    </span>
    <template v-if="store.configured">
      <span class="sep wide" aria-hidden="true" />
      <span class="count wide"><strong>{{ s.active }}</strong> active</span>
      <span class="count wide"><strong>{{ s.decisions }}</strong> open decision{{ s.decisions === 1 ? "" : "s" }}</span>
      <span class="sep wide" aria-hidden="true" />
      <span class="count wide" :title="store.runtime?.heartbeat?.at ? `Last heartbeat ${shortTime(store.runtime.heartbeat.at)}` : undefined">{{ s.heartbeat }}<template v-if="s.heartbeatStale"> · late</template></span>
    </template>
  </div>
</template>
