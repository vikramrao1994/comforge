<script setup lang="ts">
/**
 * One actor in its context (issue #227): who acts and as what, what is observed, the recorded thing
 * it is about, the handoff that led here, and where all of it is read from, on request. One per
 * focused context; lists use `ActorAvatar` and their own words. A change of record is shown once
 * (motion.ts `beats`): the thing held arrives, and the change is said once to assistive technology.
 * It offers no action of its own and starts nothing: actions are its slot's, from the screen.
 */
import { computed } from "vue";
import { type ActorPresentation, KINDS, objectKey, ROLES } from "../actors.ts";
import { type Handoff } from "../actorSources.ts";
import { identity } from "../agents.ts";
import type { Fact } from "../execution.ts";
import { shortTime } from "../model.ts";
import { beats, leaveAtOnce } from "../motion.ts";
import ActorAvatar from "./ActorAvatar.vue";
import ActorHandoff from "./ActorHandoff.vue";
import ContextObject from "./ContextObject.vue";
import FactGroup from "./FactGroup.vue";
import StatusTag from "./StatusTag.vue";

const props = withDefaults(defineProps<{ actor: ActorPresentation; handoff?: Handoff | null; size?: 44 | 64; plain?: boolean; tag?: boolean; compact?: boolean; held?: boolean }>(), {
  handoff: null,
  size: 44,
  plain: false,
  // The state in words, where no tag beside the scene already says it.
  tag: false,
  // On a screen whose own content is the point: one row, 32 px, nothing below it but the source.
  compact: false,
  // The thing held, where the screen does not already show it beside the scene.
  held: true,
});
const { beat, said } = beats(() => props.actor);
// The person has no role word: "You" says who, and what is asked says as what.
const role = computed(() => (props.actor.role === "neutral" || props.actor.kind === "human" ? null : ROLES[props.actor.role]));
// A runner that is only configured: named as that, whoever acts, and never as the one at work.
const configured = computed(() => (props.actor.clientSource === "configured" ? identity(props.actor.actualClient).name : null));
/** Which end of the handoff the actor is, if it is one: the same kind and role. */
const onLine = computed<"from" | "to" | null>(() => {
  const h = props.held ? props.handoff : null;
  if (!h) return null;
  const is = (e: { kind: string; role: string }) => e.kind === props.actor.kind && (e.role === props.actor.role || e.kind === "human");
  return is(h.to) && h.status === "done" ? "to" : is(h.from) ? "from" : is(h.to) ? "to" : null;
});
const facts = computed<Fact[]>(() => {
  const a = props.actor;
  return [
    { icon: "i-lucide-bot", label: "What acts", value: `${KINDS[a.kind].name}. ${KINDS[a.kind].note}` },
    ...(role.value ? [{ icon: role.value.icon, label: "Shown as", value: `${role.value.name}: ${role.value.does.toLowerCase()}. A way of showing a responsibility, not another worker.` }] : []),
    ...(a.actualClient ? [{ icon: "i-lucide-plug", label: a.clientSource === "recorded" ? "Client, as recorded" : "Client, as configured", value: `${identity(a.actualClient).name}${a.clientNote ? ` · ${a.clientNote}` : ""}` }] : []),
    ...(a.model ? [{ icon: "i-lucide-hash", label: "Model, as approved", value: a.model }] : []),
    ...(a.attemptId ? [{ icon: "i-lucide-rotate-ccw", label: "Attempt", value: String(a.attemptId) }] : []),
    ...(a.head ? [{ icon: "i-lucide-hash", label: "Commit", value: a.head.slice(0, 12) }] : []),
    { icon: "i-lucide-file-text", label: "Read from", value: a.source },
    ...(a.sourceTime ? [{ icon: "i-lucide-clock", label: "Recorded", value: shortTime(a.sourceTime) }] : []),
    ...(a.freshness === "fresh" ? [] : [{ icon: "i-lucide-clock-alert", label: "Freshness", value: a.freshness === "stale" ? "Out of date: from the last read that worked" : "Not known" }]),
  ];
});
</script>

<template>
  <div class="actor-scene" :data-state="actor.state" :data-kind="actor.kind" :data-size="size" :data-compact="compact || undefined" :data-lined="onLine || undefined">
    <!-- Where the actor is one end of the handoff below, the line draws it: it is not drawn twice. -->
    <ActorAvatar v-if="!onLine" :actor="actor" :size="compact ? 32 : size" :still="beat.beat === 'none'" />
    <div class="actor-words">
      <div class="actor-who"><b v-if="role">{{ role.name }}</b><span>{{ actor.who }}</span><small v-if="configured">{{ configured }} configured<template v-if="actor.clientNote"> · {{ actor.clientNote }}</template></small><StatusTag v-if="tag" :label="actor.label" still /><slot name="beside" />
        <!-- Where it is read from, on request, on the same line: it costs no row of its own. -->
        <details class="actor-source">
          <summary>About {{ actor.kind === "human" ? "this step" : "this actor" }}</summary>
          <FactGroup :facts="facts" />
        </details>
      </div>
      <p v-if="!plain" class="actor-activity">{{ actor.activityLabel }}</p>
      <p v-if="actor.reason && tag" class="actor-reason">{{ actor.reason }}</p>
      <!-- What it holds comes in once, when a record brought it; a refresh that read the same keeps the element. -->
      <div v-if="held && actor.object && !handoff" class="actor-held">
        <Transition name="arrive" :css="beat.beat === 'arrival'" @leave="leaveAtOnce">
          <ContextObject v-if="actor.object" :key="objectKey(actor.object) ?? ''" :object="actor.object" />
        </Transition>
      </div>
      <ActorHandoff v-if="held && handoff" :handoff="handoff" :size="32" :focus="onLine" />
      <slot />
      <span class="sr-only" role="status">{{ said }}</span>
    </div>
  </div>
</template>
