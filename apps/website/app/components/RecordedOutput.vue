<script setup lang="ts">
// What the published CLI printed for one chapter's task, shown on request beside its schematic
// (components/CapabilityList.vue). The text is copied by scripts/sync.ts from the guide that owns
// the task (lib/traces.ts), never typed here. Closed by default, no autoplay; without JavaScript
// the schematic and the guide's link stay, and the guide holds this same output.
import traces from "../../.generated/data/traces.json";
import { ICON_ROLE } from "~/utils/capabilities";

const props = defineProps<{ trace: string }>();
const t = traces.find((x) => x.key === props.trace);
const open = ref(false);
const id = `recorded-${props.trace}`;
</script>

<template>
  <div v-if="t" class="border-t border-default pt-2 text-sm" data-testid="recorded-output">
    <button
      type="button"
      class="inline-flex min-h-11 items-center gap-2 font-medium text-highlighted underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
      :aria-expanded="open"
      :aria-controls="id"
      @click="open = !open"
    >
      <UIcon name="i-lucide-terminal" :class="ICON_ROLE.functional" aria-hidden="true" />
      {{ open ? "Hide the recorded output" : "Show the recorded output" }}
    </button>
    <Transition name="state">
      <div v-if="open" :id="id" class="mt-1">
        <p class="font-mono text-xs uppercase tracking-wide text-toned">Recorded output · not a simulation</p>
        <pre class="mt-2 overflow-x-auto rounded-md border border-default bg-elevated p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-default"><code><span class="select-none text-muted" aria-hidden="true">$ </span>{{ t.command }}
{{ t.output }}</code></pre>
        <p class="mt-2 text-muted">
          {{ t.notice }}
          <NuxtLink :to="t.page" class="font-medium text-primary underline underline-offset-4">Where this comes from</NuxtLink>
        </p>
      </div>
    </Transition>
  </div>
</template>
