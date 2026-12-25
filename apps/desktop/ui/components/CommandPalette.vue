<script setup lang="ts">
/**
 * Cmd/Ctrl+K: search places, repositories, jobs and knowledge, and go there. Nothing here
 * approves, publishes or writes: every item opens a screen (ui/commands.ts). On the native
 * <dialog> element, with the combobox and listbox pattern; focus returns to where it was.
 */
import { computed, nextTick, ref, watch } from "vue";
import { type Command, commands } from "../commands.ts";
import { useDispatcher } from "../store.ts";
import { localName, useWorkspace } from "../workspaceStore.ts";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const store = useDispatcher();
const dialog = ref<HTMLDialogElement | null>(null);
const input = ref<HTMLInputElement | null>(null);
const query = ref("");
const active = ref(0);
let opener: HTMLElement | null = null;

const repositories = computed(() =>
  Object.entries(store.config?.config?.repositories ?? {}).map(([key, r]) => ({ key, repository: r.repository })),
);
const workspace = useWorkspace();
const local = computed(() => workspace.unrouted.map((l) => ({ handle: l.handle, name: localName(l) })));
/** The repository on screen, else the one opened last: what "here" means, said by its name. */
const here = computed(() => {
  const { repositoryKey, handle } = store.route;
  if (!repositoryKey && handle) {
    const folder = local.value.find((l) => l.handle === handle);
    if (folder) return { key: null, ...folder };
  }
  const known = repositories.value.find((r) => r.key === (repositoryKey ?? workspace.last));
  return known ? { key: known.key, handle: null, name: known.repository } : null;
});
const items = computed(() => commands(query.value, { repositories: repositories.value, jobs: store.jobs, local: local.value, here: here.value, waiting: store.inbox.length }));
watch(items, () => {
  active.value = 0;
});

watch(
  () => props.open,
  async (open) => {
    await nextTick();
    if (!dialog.value) return;
    if (open && !dialog.value.open) {
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      query.value = "";
      dialog.value.showModal();
      void workspace.loadLocal();
      await nextTick();
      input.value?.focus();
    } else if (!open && dialog.value.open) dialog.value.close();
  },
);
function closed() {
  // A close event that arrives while the dialog is open is about an earlier close (the browser
  // fires it in a later task: Escape, then Cmd+K at once): it must not close the reopened palette.
  if (dialog.value?.open) return;
  emit("close");
  opener?.focus();
  opener = null;
}
function choose(c: Command | undefined) {
  if (!c) return;
  opener = null;
  emit("close");
  store.go(c.target);
}
function onKey(event: KeyboardEvent) {
  const n = items.value.length;
  if (event.key === "ArrowDown" && n) {
    event.preventDefault();
    active.value = (active.value + 1) % n;
  } else if (event.key === "ArrowUp" && n) {
    event.preventDefault();
    active.value = (active.value - 1 + n) % n;
  } else if (event.key === "Enter") {
    event.preventDefault();
    choose(items.value[active.value]);
  }
}
const optionId = (i: number) => `palette-option-${i}`;
</script>

<template>
  <dialog ref="dialog" class="palette" aria-label="Go to" @close="closed" @cancel="closed">
    <div class="palette-field">
      <UIcon name="i-lucide-search" class="palette-glyph" aria-hidden="true" />
      <label for="palette-input" class="sr-only">Go to a screen, repository, job or knowledge search</label>
      <input
        id="palette-input"
        ref="input"
        v-model="query"
        class="palette-input"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded="true"
        aria-controls="palette-list"
        :aria-activedescendant="items.length ? optionId(active) : undefined"
        placeholder="Go to a screen, repository or job, or search knowledge…"
        maxlength="200"
        spellcheck="false"
        @keydown="onKey"
      />
      <kbd class="kbd">Esc</kbd>
    </div>
    <ul id="palette-list" class="palette-list" role="listbox" aria-label="Places">
      <li
        v-for="(c, i) in items"
        :id="optionId(i)"
        :key="c.id"
        role="option"
        class="palette-option"
        :aria-selected="i === active"
        @mousemove="active = i"
        @click="choose(c)"
      >
        <span class="palette-group">{{ c.group }}</span>
        <span class="palette-label">{{ c.label }}</span>
        <span v-if="c.hint" class="palette-hint">{{ c.hint }}</span>
      </li>
      <li v-if="!items.length" class="palette-empty" role="presentation">Nothing matches. Type two characters or more to search knowledge.</li>
    </ul>
    <p class="palette-foot muted">↑ ↓ to move · Enter to open · nothing here approves or publishes</p>
  </dialog>
</template>
