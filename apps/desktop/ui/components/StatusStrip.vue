<script setup lang="ts">
/**
 * The one status strip (top bar, every screen), kept to what must always be in view (#201): the
 * dispatcher's state (this application's, or one running outside it), a late heartbeat only when
 * it is late, and how fresh this window's last read is. Three different facts, never merged: the
 * application can be fine while the dispatcher is not listening, and a dispatcher can be listening
 * while this window's last read failed. What needs the person is on Overview's badge and is still
 * announced here, in words, as a polite live region; the read time is never announced.
 */
import { computed } from "vue";
import { clockTime, runtimeLabel, shortTime } from "../model.ts";
import { strip } from "../presentation.ts";
import { useDispatcher } from "../store.ts";
import StatusTag from "./StatusTag.vue";

const store = useDispatcher();
const s = computed(() => strip(store.runtime, store.status, runtimeLabel(store.runtime)));
// The dispatcher's state comes from the same read: from one that failed it is as last read, not "ok".
const shown = computed(() => (store.stale ? { text: `${s.value.runtime.text} · as last read`, tone: "neutral" as const } : s.value.runtime));
const lateHeartbeat = computed(() => store.configured && s.value.heartbeatStale && ["listening", "external", "paused", "draining"].includes(String(store.runtime?.state)));
</script>

<template>
  <div class="strip" aria-label="Dispatcher status">
    <span role="status" aria-live="polite" class="row">
      <span class="strip-label">Dispatcher</span>
      <StatusTag :label="shown" />
      <span v-if="store.configured" class="sr-only">{{ s.needsYou }} need{{ s.needsYou === 1 ? "s" : "" }} you</span>
    </span>
    <UBadge v-if="lateHeartbeat" color="warning" variant="subtle" icon="i-lucide-triangle-alert" :title="store.runtime?.heartbeat?.at ? `Last heartbeat ${shortTime(store.runtime.heartbeat.at)}` : undefined">Heartbeat late · {{ s.heartbeat.replace("heartbeat ", "") }}</UBadge>
    <UBadge v-if="store.stale" color="warning" variant="subtle" icon="i-lucide-triangle-alert" role="status">Out of date · last read {{ clockTime(store.lastRefreshed) }}</UBadge>
    <span v-else-if="store.lastRefreshed" class="count wide" title="When this window last read the dispatcher's record">Read {{ clockTime(store.lastRefreshed) }}</span>
  </div>
</template>
