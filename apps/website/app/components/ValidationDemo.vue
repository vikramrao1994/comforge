<script setup lang="ts">
// The homepage validation demo: recorded fixtures, each verdict computed at build time by the
// pinned published @comforge/validation from a graph its own analyzers recorded
// (lib/validationDemo.ts). Dependency validation only: authorization decisions are PolicyExplorer's.
import data from "../../.generated/data/validation.json";

type Case = (typeof data.cases)[number];
const languages = data.languages;
const kinds = [
  { id: "allowed", label: "Allowed import" },
  { id: "forbidden", label: "Forbidden dependency" },
  { id: "incomplete", label: "Incomplete coverage" },
];
const language = ref(languages.find((l) => l.status === "published")?.id ?? "typescript");
const kind = ref("allowed");
const current = computed<Case | undefined>(() =>
  data.cases.find((c) => c.language === language.value && c.kind === kind.value),
);
const tone: Record<string, { cls: string; icon: string; label: string }> = {
  pass: { cls: "text-success", icon: "i-lucide-circle-check", label: "pass" },
  fail: { cls: "text-error", icon: "i-lucide-circle-x", label: "fail" },
  incomplete: { cls: "text-warning", icon: "i-lucide-circle-help", label: "incomplete" },
};
// Announced only after the reader changes a selection, never at load.
const announcement = ref("");
watch([language, kind], () => {
  const c = current.value;
  if (c) announcement.value = `${c.language} ${c.kind}: ${c.outcome}, exit ${c.exit}`;
});
const lines = computed(() => (current.value?.source.text ?? "").replace(/\n$/, "").split("\n"));
const stateLabel: Record<string, string> = {
  published: "published",
  implemented: "implemented, not released",
  planned: "planned",
};
</script>

<template>
  <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]" data-testid="validation-demo">
    <div class="min-w-0 space-y-5">
      <fieldset>
        <legend class="mb-2 text-sm font-medium text-highlighted">Language</legend>
        <div class="space-y-2">
          <label
            v-for="l in languages"
            :key="l.id"
            class="flex min-h-11 items-start gap-3 rounded-md border border-default p-3 text-sm has-[:checked]:border-(--ui-primary) has-[:checked]:bg-elevated has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--ui-primary) has-[:disabled]:cursor-not-allowed"
            :class="l.status === 'published' ? 'cursor-pointer' : 'text-muted'"
          >
            <input v-model="language" type="radio" name="validation-language" :value="l.id" :disabled="l.status !== 'published'" class="mt-1 accent-(--ui-primary)">
            <span>
              <span class="block font-medium">{{ l.label }}</span>
              <span class="text-xs text-muted">{{ stateLabel[l.status] }}<template v-if="l.status !== 'published'"> — not in the published {{ data.engine.version }}; no demo</template></span>
            </span>
          </label>
        </div>
      </fieldset>
      <fieldset>
        <legend class="mb-2 text-sm font-medium text-highlighted">Case</legend>
        <div class="space-y-2">
          <label v-for="k in kinds" :key="k.id" class="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-default p-3 text-sm has-[:checked]:border-(--ui-primary) has-[:checked]:bg-elevated has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--ui-primary)">
            <input v-model="kind" type="radio" name="validation-case" :value="k.id" class="accent-(--ui-primary)">
            <span>{{ k.label }}</span>
          </label>
        </div>
      </fieldset>
    </div>

    <div v-if="current" class="min-w-0 space-y-4">
      <p class="sr-only" aria-live="polite" data-testid="validation-announcement">{{ announcement }}</p>
      <div>
        <p class="mb-1 font-mono text-xs text-muted">{{ current.source.file }}</p>
        <pre class="overflow-x-auto rounded-lg code-surface p-4 font-mono text-xs leading-relaxed" tabindex="0" :aria-label="`Source of ${current.source.file}`"><span
          v-for="(line, i) in lines"
          :key="i"
          class="block"
          :class="i + 1 === current.source.focusLine ? 'font-bold' : 'opacity-80'"
        ><span class="select-none pr-3 text-(--site-code-muted)">{{ i + 1 === current.source.focusLine ? "▸" : " " }}{{ String(i + 1).padStart(2, " ") }}</span>{{ line }}</span></pre>
      </div>
      <div>
        <p class="mb-1 text-xs text-muted">Graph edges from this file (<code class="font-mono">comforge-dependency-graph/v1</code>)</p>
        <ul class="divide-y divide-(--ui-border) rounded-md border border-default font-mono text-xs">
          <li v-for="(e, i) in current.edges" :key="i" class="flex flex-wrap gap-x-2 px-3 py-2">
            <span class="text-muted">line {{ e.line }}</span>
            <span class="text-highlighted">{{ e.specifier }}</span>
            <span aria-hidden="true">→</span>
            <span>{{ e.to ?? "no file" }}</span>
            <span class="text-muted">({{ e.kind }}, {{ e.resolution }})</span>
          </li>
        </ul>
      </div>
      <div class="rounded-lg border border-default p-4">
        <Transition name="state" mode="out-in">
          <div :key="current.id">
            <p class="flex items-center gap-2 text-xl font-bold">
              <UIcon :name="tone[current.outcome]?.icon ?? 'i-lucide-circle'" :class="tone[current.outcome]?.cls" aria-hidden="true" />
              <span data-testid="validation-outcome">{{ tone[current.outcome]?.label ?? current.outcome }}</span>
              <span class="font-mono text-sm font-normal text-muted">exit {{ current.exit }}</span>
            </p>
            <ul v-if="current.findings.length" class="mt-2 space-y-1 text-sm">
              <li v-for="f in current.findings" :key="f.rule + f.line"><code class="font-mono text-xs">{{ f.severity }} {{ f.rule }}:{{ f.line }}</code> — {{ f.message }}</li>
            </ul>
            <ul v-else-if="current.reasons.length" class="mt-2 space-y-1 text-sm">
              <li v-for="r in current.reasons" :key="r">Incomplete: {{ r }} — the policy marks unresolved imports <code class="font-mono text-xs">incomplete</code>, so missing facts never pass.</li>
            </ul>
            <p v-else class="mt-2 text-sm text-muted">Every import resolves and every dependency is allowed by the policy.</p>
          </div>
        </Transition>
      </div>
      <p class="text-xs text-muted">
        Recorded fixture <code class="font-mono">{{ current.id }}</code>: graph exported by the published {{ data.engine.package }} {{ data.engine.version }}, verdict computed by the same engine at build time (<code class="font-mono">{{ current.command }}</code>). Nothing here runs code or touches a repository.
      </p>
    </div>
  </div>
</template>
