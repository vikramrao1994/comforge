<script setup lang="ts">
const route = useRoute();
const { site, repository, shortCommit, commit } = useSite();
const menuOpen = ref(false);
watch(() => route.path, () => (menuOpen.value = false));
const path = computed(() => route.path.replace(/\/$/, "") || "/");

const { data: page } = await useAsyncData(`doc:${path.value}`, () => queryCollection("docs").path(path.value).first());
if (!page.value) throw createError({ statusCode: 404, statusMessage: "Page not found", fatal: true });

// Previous and next exist only inside a reading sequence (docs/pages.json marks it).
const around = computed(() => (page.value?.prev || page.value?.next ? [page.value.prev, page.value.next] : null));
const crumbs = computed(() => [page.value?.group, page.value?.sub].filter((c): c is string => Boolean(c)));

useSeoMeta({
  title: () => page.value?.title ?? "Documentation",
  description: () => page.value?.description || `Comforge documentation: ${page.value?.title}`,
  ogTitle: () => page.value?.title,
});

const toc = computed(() => page.value?.body?.toc?.links ?? []);
// Code blocks scroll horizontally instead of wrapping, so keyboard users must be able to focus them.
function focusableCode() {
  for (const pre of document.querySelectorAll<HTMLElement>(".prose-content pre")) {
    if (pre.scrollWidth > pre.clientWidth) {
      pre.tabIndex = 0;
      pre.setAttribute("role", "region");
      pre.setAttribute("aria-label", "Code (scrollable)");
    }
  }
}
onMounted(focusableCode);
watch(() => route.path, () => nextTick(focusableCode));
const versionContext = computed(() => site.packages.filter((p) => p.released).map((p) => `${p.id} ${p.released}`).join(" · "));
</script>

<template>
  <div v-if="page" class="mx-auto grid max-w-7xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[15rem_minmax(0,1fr)_13rem]">
    <aside class="hidden lg:block">
      <nav aria-label="Documentation" class="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto pr-2 text-sm">
        <DocsNavTree :current="path" />
      </nav>
    </aside>

    <article class="min-w-0">
      <UCollapsible v-model:open="menuOpen" class="mb-6 lg:hidden" data-testid="docs-menu">
        <UButton color="neutral" variant="outline" block trailing-icon="i-lucide-chevron-down" :ui="{ trailingIcon: 'transition-transform duration-(--motion-base) group-data-[state=open]:rotate-180' }" class="group justify-between">
          Documentation menu
        </UButton>
        <template #content>
          <nav aria-label="Documentation (menu)" class="mt-2 max-h-[60vh] overflow-y-auto rounded-(--radius-group) border border-(--border-subtle) p-2 text-sm">
            <DocsNavTree :current="path" />
          </nav>
        </template>
      </UCollapsible>
      <nav aria-label="Breadcrumb" class="mb-2 text-sm">
        <ol class="flex flex-wrap items-center gap-x-1.5 text-muted">
          <li><NuxtLink to="/docs" class="hover:text-highlighted">Docs</NuxtLink></li>
          <li v-for="c in crumbs" :key="c" class="flex items-center gap-x-1.5"><UIcon name="i-lucide-chevron-right" class="size-3.5" aria-hidden="true" /><span>{{ c }}</span></li>
          <li class="flex items-center gap-x-1.5"><UIcon name="i-lucide-chevron-right" class="size-3.5" aria-hidden="true" /><span class="font-medium text-primary">{{ page.pageType }}</span></li>
        </ol>
      </nav>
      <div class="prose-content max-w-[75ch]">
        <ContentRenderer :value="page" />
      </div>
      <nav v-if="around" aria-label="Previous and next page" class="mt-12 grid gap-4 border-t border-default pt-6 sm:grid-cols-2">
        <NuxtLink v-if="around[0]" :to="around[0].path" class="rounded-(--radius-group) border border-(--border-subtle) p-4 hover:border-(--ui-primary)">
          <span class="text-xs text-muted">Previous</span>
          <span class="block font-medium">{{ around[0].title }}</span>
        </NuxtLink>
        <span v-else />
        <NuxtLink v-if="around[1]" :to="around[1].path" class="rounded-(--radius-group) border border-(--border-subtle) p-4 text-right hover:border-(--ui-primary)">
          <span class="text-xs text-muted">Next</span>
          <span class="block font-medium">{{ around[1].title }}</span>
        </NuxtLink>
      </nav>
      <footer class="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
        <a :href="page.editUrl" target="_blank" rel="noopener" class="inline-flex items-center gap-1 hover:text-highlighted">
          <UIcon name="i-lucide-pencil" aria-hidden="true" /> Edit this page on GitHub
        </a>
        <span>Source: <a :href="`${repository}/blob/${commit}/${page.source}`" class="font-mono underline underline-offset-2">{{ page.source }}</a> at <span class="font-mono">{{ shortCommit }}</span></span>
        <span class="w-full text-xs">Published releases: {{ versionContext }}</span>
      </footer>
    </article>

    <aside class="hidden xl:block">
      <nav v-if="toc.length" aria-label="On this page" class="sticky top-20 text-sm">
        <h2 class="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">On this page</h2>
        <ul class="space-y-1">
          <li v-for="l in toc" :key="l.id">
            <a :href="`#${l.id}`" class="block text-toned hover:text-highlighted">{{ l.text }}</a>
            <ul v-if="l.children" class="ml-3 mt-1 space-y-1">
              <li v-for="c in l.children" :key="c.id"><a :href="`#${c.id}`" class="block text-muted hover:text-highlighted">{{ c.text }}</a></li>
            </ul>
          </li>
        </ul>
      </nav>
    </aside>
  </div>
</template>
