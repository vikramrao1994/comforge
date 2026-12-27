<script setup lang="ts">
/**
 * Who imports whom (issue #223), as the pinned analyzers counted it from the source: read when this is
 * opened or asked for, never in the background. Importers stand above what they import; the lines
 * of the chosen domain are drawn strong. The table under it says the same in words. An analyzer
 * that did not read everything is said first.
 */
import { computed, nextTick, onMounted, ref } from "vue";
import { domainFlow } from "../../actorSources.ts";
import ActorHandoff from "../../components/ActorHandoff.vue";
import AppNotice from "../../components/AppNotice.vue";
import EmptyState from "../../components/EmptyState.vue";
import IconAction from "../../components/IconAction.vue";
import SkeletonRows from "../../components/SkeletonRows.vue";
import StatusTag from "../../components/StatusTag.vue";
import { centre, completeness, type Edge, graphOf } from "../../architecture.ts";
import { clockTime } from "../../model.ts";
import type { RepositoryHandle } from "../../types.ts";
import { type Place, useWorkspace } from "../../workspaceStore.ts";

const props = defineProps<{ place: Place; handle: RepositoryHandle | null }>();
const emit = defineEmits<{ open: [tab: string, focus?: string] }>();
const workspace = useWorkspace();
const known = computed(() => workspace.of(props.place));
const picture = computed(() => known.value.architecture);
const graph = computed(() => graphOf(known.value.policies.architecture?.value ?? null, picture.value?.plan ?? null));
const complete = computed(() => (picture.value ? completeness(picture.value.plan) : null));
const problem = computed(() => known.value.architectureProblem);
const missing = computed(() => problem.value?.code === "config-missing");
const findings = computed(() => (picture.value?.plan.findings ?? []).filter((f) => !f.rule.startsWith("coverage/")));
const query = ref("");
const chosen = ref<string | null>(null);
const matches = computed(() => new Set(graph.value.nodes.filter((n) => `${n.id} ${n.root} ${n.description}`.toLowerCase().includes(query.value.trim().toLowerCase())).map((n) => n.id)));
const current = computed(() => graph.value.nodes.find((n) => n.id === chosen.value) ?? null);
/** What the chosen domain imports, against the policy's own list (#227, R2): counted, not run. */
const flow = computed(() => {
  const n = current.value;
  return n ? domainFlow({ id: n.id, imports: n.imports, findings: n.findings.filter((f) => !f.rule.startsWith("coverage/")).map((f) => f.message), complete: complete.value?.label.tone === "ok" }) : null;
});
/** Which way a domain stands to the chosen one: imported by it, or importing it. */
const direction = (id: string) => (!current.value || id === current.value.id ? null : current.value.imports.some((e) => e.to === id) ? "imported" : current.value.importedBy.some((e) => e.from === id) ? "imports" : null);
const touches = (e: Edge) => current.value !== null && (e.from === current.value.id || e.to === current.value.id);
const near = computed(() => new Set(graph.value.edges.filter(touches).flatMap((e) => [e.from, e.to])));
const lines = computed(() =>
  graph.value.edges.map((e) => {
    const [a, b] = [e.from, e.to].map((id) => centre(graph.value.nodes.find((n) => n.id === id) as (typeof graph.value.nodes)[number])) as [{ x: number; y: number }, { x: number; y: number }];
    const middle = (a.y + b.y) / 2;
    return { ...e, d: `M ${a.x} ${a.y * 100} C ${a.x} ${middle * 100}, ${b.x} ${middle * 100}, ${b.x} ${b.y * 100}` };
  }),
);
/** What is read is the folder as it is: another commit since then is another picture. */
const moved = computed(() => Boolean(picture.value && props.handle?.head && picture.value.head !== props.handle.head));
const read = () => props.handle && workspace.analyse(props.place, props.handle.handle, props.handle.head);
onMounted(() => {
  if (!picture.value || moved.value) void read();
});
async function onKey(event: KeyboardEvent) {
  const nodes = graph.value.nodes;
  const at = nodes.findIndex((n) => n.id === (chosen.value ?? nodes[0]?.id));
  const here = nodes[at];
  if (!here) return;
  const vertical = (step: number) => nodes.filter((n) => n.row === here.row + step).sort((a, b) => Math.abs(centre(a).x - centre(here).x) - Math.abs(centre(b).x - centre(here).x))[0];
  const next = { ArrowRight: nodes[at + 1], ArrowLeft: nodes[at - 1], ArrowDown: vertical(1), ArrowUp: vertical(-1), Home: nodes[0], End: nodes.at(-1) }[event.key];
  if (!next) return;
  event.preventDefault();
  chosen.value = next.id;
  await nextTick();
  document.getElementById(`domain-${next.id}`)?.focus();
}
</script>

<template>
  <section aria-labelledby="architecture-title">
    <div class="section-head">
      <h2 id="architecture-title">Architecture</h2>
      <span class="bar">
        <small v-if="picture" class="muted">The folder as it was at {{ clockTime(new Date(picture.at).toISOString()) }}<template v-if="picture.head"> on <code>{{ picture.head.slice(0, 7) }}</code></template></small>
        <IconAction action="refresh" label="Read the source again" :pending="known.analysing" @click="read" />
      </span>
    </div>
    <EmptyState v-if="missing" title="No architecture policy" body="It names the repository's domains and which of them may import which. Setup proposes one from the folders it finds; you see it before anything is written." icon="i-lucide-network">
      <UButton icon="i-lucide-arrow-right" @click="emit('open', 'governance', 'setup')">Preview setup</UButton>
    </EmptyState>
    <AppNotice v-else-if="problem" :tone="problem.code === 'audit-running' ? 'warn' : 'error'">{{ problem.message }}</AppNotice>
    <SkeletonRows v-if="known.analysing && !picture" label="Reading the source's imports…" />
    <template v-if="picture && complete">
      <AppNotice v-if="moved" tone="warn">The repository is at another commit now. Read it again for its present imports.</AppNotice>
      <p class="audit-line"><StatusTag :label="complete.label" /><span>{{ complete.detail }}</span></p>
      <div class="toolbar"><UInput v-model="query" class="search" type="search" icon="i-lucide-search" placeholder="Find a domain" aria-label="Find a domain" maxlength="100" /></div>
      <div v-if="picture.plan.plan" class="graph" :data-chosen="current ? '' : undefined" :style="{ '--graph-rows': graph.rows }" @keydown="onKey">
        <svg class="graph-lines" :viewBox="`0 0 100 ${graph.rows * 100}`" preserveAspectRatio="none" aria-hidden="true">
          <path v-for="l in lines" :key="`${l.from}>${l.to}`" :d="l.d" class="graph-line" :data-near="touches(l) || undefined" :data-unlisted="!l.listed || undefined" />
        </svg>
        <button
          v-for="(n, i) in graph.nodes"
          :id="`domain-${n.id}`"
          :key="n.id"
          type="button"
          class="graph-node"
          :style="{ '--x': `${centre(n).x}%`, '--y': `${(centre(n).y / graph.rows) * 100}%` }"
          :aria-pressed="current?.id === n.id"
          :title="n.id"
          :tabindex="(current ? current.id === n.id : i === 0) ? 0 : -1"
          :data-near="near.has(n.id) || undefined"
          :data-far="(current && current.id !== n.id && !near.has(n.id)) || !matches.has(n.id) || undefined"
          @click="chosen = current?.id === n.id ? null : n.id"
        >
          <span class="graph-dir" :data-on="direction(n.id) || undefined" aria-hidden="true"><UIcon :name="direction(n.id) === 'imports' ? 'i-lucide-chevrons-up' : 'i-lucide-chevrons-down'" /></span>
          <span class="graph-name">{{ n.id }}</span>
          <small aria-hidden="true">{{ n.imports.length }} ↓ {{ n.importedBy.length }} ↑</small>
          <span class="sr-only">: imports {{ n.imports.length }}, imported by {{ n.importedBy.length }}<template v-if="n.findings.length">, {{ n.findings.length }} reported</template></span>
          <UIcon v-if="n.findings.some((f) => !f.rule.startsWith('coverage/'))" name="i-lucide-triangle-alert" class="size-3.5 graph-flag" aria-hidden="true" />
        </button>
      </div>
      <section v-if="current" class="finding-inspector graph-inspector" aria-labelledby="domain-title">
        <div class="graph-inspector-head"><h3 id="domain-title">{{ current.id }}</h3><small class="muted">{{ current.description }}</small><UButton size="sm" color="neutral" variant="outline" icon="i-lucide-scale" @click="emit('open', 'governance', 'architecture')">Its rules</UButton></div>
        <ActorHandoff v-if="flow" :handoff="flow" />
        <dl class="facts">
          <dt>Imports</dt>
          <dd>{{ current.imports.map((e) => `${e.to} (${e.files})${e.listed ? "" : ", not listed"}`).join(" · ") || "no other domain" }}</dd>
          <dt>Imported by</dt>
          <dd>{{ current.importedBy.map((e) => `${e.from} (${e.files})`).join(" · ") || "no other domain" }}</dd>
          <dt>May import</dt>
          <dd>{{ current.mayImport.join(", ") || "nothing" }}</dd>
          <dt>Folder</dt>
          <dd><code>{{ current.root }}</code></dd>
        </dl>
        <p v-if="current.imports.some((e) => !e.listed)" class="pref-note">Not listed: the policy's <code>mayImport</code> does not name it. The rule may leave out type-only imports, or hold an exception; the findings below are what it reported.</p>
      </section>
      <section v-if="findings.length" class="group-block" aria-labelledby="architecture-findings">
        <h3 id="architecture-findings">What the rules reported</h3>
        <ul class="evidence-list">
          <li v-for="f in findings.slice(0, 50)" :key="`${f.rule}${f.path}${f.line}${f.message}`" class="evidence-row">
            <span class="evidence-title">{{ f.message }}</span>
            <StatusTag :label="{ text: f.severity === 'error' ? 'Stops the check' : 'Warns', tone: f.severity === 'error' ? 'error' : 'warn' }" still />
            <small class="muted evidence-detail"><code>{{ f.path }}{{ f.line ? `:${f.line}` : "" }}</code> · {{ f.rule }}</small>
          </li>
        </ul>
        <p v-if="findings.length > 50" class="pref-note">The first 50 of {{ findings.length }}.</p>
      </section>
      <details class="group-block">
        <summary>The same as a table</summary>
        <table class="table">
          <caption class="sr-only">Imports between domains, in importing files</caption>
          <thead><tr><th scope="col">Domain</th><th scope="col">Imports</th><th scope="col">Imported by</th></tr></thead>
          <tbody>
            <tr v-for="n in graph.nodes" :key="n.id">
              <th scope="row">{{ n.id }}</th>
              <td>{{ n.imports.map((e) => `${e.to} (${e.files})`).join(", ") || "—" }}</td>
              <td>{{ n.importedBy.map((e) => `${e.from} (${e.files})`).join(", ") || "—" }}</td>
            </tr>
          </tbody>
        </table>
        <ul v-if="picture.plan.plan?.declaredRelationships?.length">
          <li v-for="r in picture.plan.plan.declaredRelationships" :key="`${r.from}${r.to}`">Declared, not analysed: {{ r.from }} → {{ r.to }} ({{ r.kind }}). {{ r.reason }}</li>
        </ul>
      </details>
    </template>
  </section>
</template>
