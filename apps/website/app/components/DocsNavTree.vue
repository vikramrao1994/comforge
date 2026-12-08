<script setup lang="ts">
// The documentation tree, in docs/pages.json order: the desktop sidebar and the mobile menu are
// both this component. Sub-groups (Resources, Project) are native <details>, so they open and
// close without JavaScript; the one holding the current page starts open.
const props = defineProps<{ current: string }>();
const { groups } = useDocsNav();
const holds = (docs: { route: string }[]) => docs.some((d) => d.route === props.current);
</script>

<template>
  <div>
    <div v-for="g in groups" :key="g.id" class="mb-5">
      <h2 class="mb-1 px-2 text-xs font-semibold uppercase tracking-wide text-muted">{{ g.title }}</h2>
      <ul v-if="g.docs.length">
        <li v-for="d in g.docs" :key="d.route">
          <NuxtLink
            :to="d.route"
            class="block rounded px-2 py-1 text-toned hover:bg-elevated hover:text-highlighted"
            :class="{ 'bg-elevated font-medium text-highlighted': d.route === current }"
            :aria-current="d.route === current ? 'page' : undefined"
          >{{ d.label }}</NuxtLink>
        </li>
      </ul>
      <details v-for="s in g.subs" :key="s.id" class="docs-sub" :open="holds(s.docs) || undefined">
        <summary class="flex cursor-pointer list-none items-center justify-between rounded px-2 py-1 text-toned hover:bg-elevated hover:text-highlighted">
          <span>{{ s.title }}</span>
          <UIcon name="i-lucide-chevron-right" class="docs-sub-icon size-4 shrink-0" aria-hidden="true" />
        </summary>
        <ul class="ml-2 border-l border-default pl-2">
          <li v-for="d in s.docs" :key="d.route">
            <NuxtLink
              :to="d.route"
              class="block rounded px-2 py-1 text-toned hover:bg-elevated hover:text-highlighted"
              :class="{ 'bg-elevated font-medium text-highlighted': d.route === current }"
              :aria-current="d.route === current ? 'page' : undefined"
            >{{ d.label }}</NuxtLink>
          </li>
        </ul>
      </details>
    </div>
  </div>
</template>

<style scoped>
/* The chevron turns to show the open state; the change is instant, so there is nothing to reduce. */
.docs-sub[open] .docs-sub-icon {
  transform: rotate(90deg);
}
</style>
