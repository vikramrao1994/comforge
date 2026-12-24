<script setup lang="ts">
/**
 * Recorded events, newest first, bounded. An event read after the list is shown slides in once
 * (`list` transition); the events present when it mounts do not animate, and a refresh that reads
 * nothing new changes nothing.
 */
import { leaveAtOnce } from "../motion.ts";
import { computed } from "vue";
import { eventText, shortTime } from "../model.ts";
import type { DispatchEvent } from "../types.ts";

const props = withDefaults(defineProps<{ events: DispatchEvent[]; limit?: number; context?: boolean }>(), { limit: 50, context: false });
const shown = computed(() => props.events.slice(0, props.limit));
</script>

<template>
  <TransitionGroup tag="ol" name="list" @leave="leaveAtOnce" class="timeline">
    <li v-for="event in shown" :key="event.eventId">
      <time :datetime="event.at">{{ shortTime(event.at) }}</time>
      <template v-if="context">{{ event.repository }} {{ event.ticket }} · </template>{{ eventText(event) }}
    </li>
  </TransitionGroup>
</template>
