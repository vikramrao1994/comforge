<script setup lang="ts">
const { repository, released } = useSite();
const route = useRoute();
const open = ref(false);
watch(() => route.path, () => (open.value = false));
// The header carries the five ways in (#190, #203): what it is, how work flows, the optional
// Comforge Studio (still at /desktop), the docs and the evidence. Everything else is one level down: in the footer, in
// the menu on a narrow screen, and linked from the page it belongs to.
const links = [
  { label: "Overview", to: "/" },
  { label: "Workflows", to: "/workflows" },
  { label: "Studio", to: "/desktop" },
  { label: "Docs", to: "/docs" },
  { label: "Benchmarks", to: "/benchmarks" },
];
const further = [
  { label: "Integrations", to: "/integrations" },
  { label: "Security", to: "/security" },
  { label: "Compare", to: "/compare" },
  { label: "Architecture", to: "/architecture" },
  { label: "Changelog", to: "/changelog" },
];
const active = (to: string) => (to === "/" ? route.path === "/" : route.path === to || route.path.startsWith(`${to}/`));
</script>

<template>
  <header class="sticky top-0 z-40 border-b border-default bg-default/90 backdrop-blur">
    <div class="mx-auto flex min-h-14 max-w-7xl flex-wrap items-center gap-x-4 px-4 sm:px-6">
      <NuxtLink to="/" class="rounded focus-visible:outline-2 focus-visible:outline-(--ui-primary)" aria-label="Comforge home">
        <SiteLogo />
      </NuxtLink>
      <UBadge v-if="released('cli')" color="neutral" variant="subtle" size="sm" class="hidden font-mono sm:inline-flex" :title="`Latest published @comforge/cli`">
        cli {{ released("cli") }}
      </UBadge>
      <nav aria-label="Main" class="ml-4 hidden lg:block">
        <ul class="flex flex-wrap items-center gap-1">
          <li v-for="l in links" :key="l.to">
            <NuxtLink
              :to="l.to"
              class="rounded-md px-3 py-2 text-sm font-medium text-muted hover:text-highlighted focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
              :class="{ 'text-highlighted': active(l.to) }"
              :aria-current="active(l.to) ? 'page' : undefined"
            >{{ l.label }}</NuxtLink>
          </li>
        </ul>
      </nav>
      <div class="ml-auto flex flex-wrap items-center gap-1">
        <DocsSearch />
        <ThemeToggle />
        <UButton :to="repository" target="_blank" rel="noopener" color="neutral" variant="ghost" aria-label="Comforge on GitHub" class="hidden p-1.5 sm:inline-flex">
          <!-- A file of its own: as an icon it was 400 B of every page's document (#239, R3). -->
          <span class="size-5 bg-current" style="mask: url(/github-mark.svg) center / contain no-repeat" aria-hidden="true" />
        </UButton>
        <UButton icon="i-lucide-menu" color="neutral" variant="ghost" class="lg:hidden" aria-label="Open menu" :aria-expanded="open" aria-controls="mobile-nav" @click="open = true" />
      </div>
    </div>
    <USlideover v-model:open="open" title="Menu" side="right" :ui="{ content: 'max-w-xs' }">
      <template #body>
        <nav id="mobile-nav" aria-label="Main">
          <ul class="space-y-1">
            <li v-for="l in [...links, ...further]" :key="l.to">
              <NuxtLink :to="l.to" class="block rounded-md px-3 py-2 font-medium hover:bg-elevated" :aria-current="active(l.to) ? 'page' : undefined">{{ l.label }}</NuxtLink>
            </li>
            <li><a :href="repository" class="block rounded-md px-3 py-2 font-medium hover:bg-elevated" target="_blank" rel="noopener">GitHub</a></li>
          </ul>
        </nav>
      </template>
    </USlideover>
  </header>
</template>
