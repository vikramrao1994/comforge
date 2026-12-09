<script setup lang="ts">
import MiniSearch from "minisearch";

interface Doc { id: string; title: string; section: string; type: string; headings: string; keywords: string; text: string }

const open = ref(false);
const term = ref("");
const loading = ref(false);
const failed = ref(false);
const index = shallowRef<MiniSearch<Doc> | null>(null);

async function load() {
  if (index.value || loading.value) return;
  loading.value = true;
  try {
    const res = await fetch("/search-index.json");
    const list = (await res.json()) as Doc[];
    const built = new MiniSearch<Doc>({
      // keywords: synonyms, interfaces, error codes and commands a page names (scripts/sync.ts).
      fields: ["title", "keywords", "headings", "text", "section"],
      storeFields: ["title", "section", "type"],
      searchOptions: { boost: { title: 4, keywords: 3, headings: 2 }, prefix: true, fuzzy: 0.15 },
    });
    built.addAll(list);
    index.value = built;
  } catch {
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

watch(open, (v) => v && load());
const toggle = () => (open.value = !open.value);
// Both bindings explicitly: "meta" follows the platform guess, ctrl_k is always Control+K.
defineShortcuts({ meta_k: toggle, ctrl_k: toggle, "/": () => (open.value = true) });

const results = computed(() => {
  if (!index.value || !term.value.trim()) return [];
  return index.value.search(term.value).slice(0, 12).map((r) => ({
    id: r.id as string,
    label: r.title as string,
    // What kind of page it is, then where it sits: "Guide · Guides", "Recipe · Recipes (CI reproductions)".
    suffix: `${r.type as string} · ${r.section as string}`,
    to: r.id as string,
    icon: "i-lucide-file-text",
    onSelect: () => (open.value = false),
  }));
});
const groups = computed(() => [{ id: "results", label: term.value ? "Results" : "", items: results.value, ignoreFilter: true }]);
</script>

<template>
  <UModal v-model:open="open" title="Search documentation" description="Search every page of the documentation" :ui="{ content: 'sm:max-w-2xl' }">
    <UButton color="neutral" variant="outline" icon="i-lucide-search" class="gap-2" aria-keyshortcuts="Meta+K Control+K /" data-testid="search-open"><!-- icon-role: the search control; searching the site is the same meaning as retrieval, so it keeps the glyph -->
      <!-- Icon only from lg to xl, where the main nav shares the header row. -->
      <span class="sr-only md:not-sr-only md:text-muted lg:sr-only xl:not-sr-only">Search docs</span>
      <span class="hidden gap-0.5 md:inline-flex lg:hidden xl:inline-flex" aria-hidden="true"><UKbd value="meta" /><UKbd value="K" /></span>
    </UButton>
    <template #content>
      <UCommandPalette
        v-model:search-term="term"
        :groups="groups"
        :loading="loading"
        placeholder="Search documentation…"
        close
        class="h-96"
        data-testid="search-palette"
        @update:open="open = $event"
      >
        <template #empty>
          <p class="p-4 text-sm text-muted">
            {{ failed ? "The search index could not be loaded." : term ? `No results for “${term}”.` : "Type to search the documentation." }}
          </p>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>
